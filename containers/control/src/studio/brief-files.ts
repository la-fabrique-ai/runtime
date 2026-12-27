// Les fichiers (PDF, PNG, JPEG) d'un dossier synchronisé du Studio, reçus dans le jeu à côté des briefs qui les citent
// (plan docs/superpowers/plans/2026-12-27-studio-brief-files.md).
//
// Un seul sens, du Studio vers le jeu : un fichier déposé dans le jeu ne part pas. Un fichier se suit par son
// identifiant et son `sha256`, jamais par la révision d'un brief. Il arrive au chemin que dit le lien relatif du brief :
// les titres des dossiers (ou de la base) au-dessus de lui, puis son nom. L'hôte l'écrit (verbe `brief-file`), et ne
// remplace ni ne retire que ce qu'il a lui-même écrit.
//
// L'échec d'un fichier est dit et n'arrête ni les autres, ni les briefs, déjà synchronisés quand les fichiers commencent.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostApi } from "../orchestrator/host-client.ts";
import {
  BRIEF_FILE_MAX,
  briefFileRefusal,
  isBriefFilePath,
  isSha256,
  readStudioFiles,
} from "../../../../shared/src/ticket/brief-files.ts";
import { stripHidden } from "../../../../shared/src/safe-text/title.ts";
import { briefFile, hashBrief, writeAtomic } from "../../../../shared/src/ticket/brief-links.ts";
import { studioId } from "../../../../shared/src/ticket/studio-source.ts";
import { object, StudioError, type Obj } from "../../../../shared/src/studio-http.ts";

// Ce qu'une passe fait au plus, pour ne retenir longtemps ni la suivante ni les autres ponts : le reste attend la passe d'après.
const DOWNLOADS = 20;
const PASS_BUDGET_MS = 60_000;
// Un fichier refusé n'est pas retéléchargé à chaque passe, sauf s'il change (au Studio ou dans le jeu).
const RETRY_MS = 600_000;
// Ce qui sépare les mots d'un texte où se cherche un nom de fichier, dans un lien ou une adresse.
const WORD_ENDS = /(?:%20|[\s/()<>[\]"'`#?])+/;

type TreeNode = { id: string; parentId: string | null; title: string; updatedAt: string };
type CitedFile = { id: string; path: string };
export type StudioFile = CitedFile & { updatedAt: string };
type FilePair = StudioFile & { sha256: string };
// `cited` : le chemin de chaque fichier du backlog (studioFilePaths) sous lequel les briefs ont été relus en dernier (changedNames).
type FileState = { version: 1; scope: string; pairs: FilePair[]; cited: Record<string, string> };

export type BriefFilesDeps = {
  store: string;
  set: string;
  scope: string;
  stateFile: string;
  host: Pick<HostApi, "syncBriefFile">;
  noteChange: (ticket: string, change: number, paths: string[]) => Promise<void>;
  now: () => number;
};
export type FilesPass = {
  // Une lecture JSON du Studio, et les octets d'un fichier, `size` au plus.
  api: (path: string) => Promise<Obj>;
  bytes: (path: string, size: number) => Promise<Buffer>;
  report: (message: string) => void;
  signal?: AbortSignal;
};

// Les documents `file` de la liste telle que le Studio la rend : ils ne sont pas des briefs.
export const studioFileIds = (raw: unknown): ReadonlySet<unknown> =>
  new Set((Array.isArray(raw) ? raw : []).map(object).filter((n) => n.kind === "document" && n.docType === "file").map((n) => n.id));

// Les titres d'un document, du premier sous `stop` (null : la racine) jusqu'au sien ; `inside` : il est bien sous `stop`.
function titlesUnder(byId: ReadonlyMap<string, TreeNode>, n: TreeNode, stop: string | null): { titles: string[]; inside: boolean } {
  const titles = [n.title];
  let parent = n.parentId;
  for (let depth = 0; parent !== stop && parent !== null && depth < 64; depth++) {
    const p = byId.get(parent);
    if (p === undefined) break;
    titles.unshift(p.title);
    parent = p.parentId;
  }
  return { titles, inside: parent === stop };
}

// Tous les fichiers du backlog, reçus ou non : un brief peut citer un fichier hors du dossier, ou sous un titre accentué, et
// le Studio y sert son chemin relatif comme pour les autres (changedNames). `path` est l'empreinte des dossiers au-dessus,
// puis le nom : il change avec chacun d'eux et reste court, quels que soient les titres du Studio, qui vont au relevé.
export function studioFilePaths(files: ReadonlySet<unknown>, nodes: readonly TreeNode[]): CitedFile[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const known = new Map<string, string>();
  const above = (id: string | null, depth: number): string => {
    const n = id === null || depth > 64 ? undefined : byId.get(id);
    if (n === undefined) return "";
    const hash = known.get(n.id) ?? createHash("sha256").update(JSON.stringify([above(n.parentId, depth + 1), n.title])).digest("hex");
    known.set(n.id, hash);
    return hash;
  };
  return nodes.filter((n) => files.has(n.id) && isBriefFilePath(n.title)).map((n) => ({ id: n.id, path: `${above(n.parentId, 0)}/${n.title}` }));
}

// Les fichiers sous le dossier (`files` : studioFileIds), chacun avec son chemin dans le jeu. Un titre qui n'est pas un segment de chemin (un accent), ou un chemin pris deux fois, est dit et
// laissé, comme pour un brief.
export function studioFilesUnder(files: ReadonlySet<unknown>, nodes: readonly TreeNode[], folderId: string | null, report: (message: string) => void): StudioFile[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const found: StudioFile[] = [];
  for (const n of nodes) {
    if (!files.has(n.id)) continue;
    const { titles, inside } = titlesUnder(byId, n, folderId);
    if (!inside) continue;
    const path = titles.join("/");
    if (titles.some((t) => t.includes("/")) || !isBriefFilePath(path)) {
      report(`Studio file "${stripHidden(titles.join(" / ")).slice(0, 100)}": its name or a folder above it cannot be a path of the set (letters, digits, space, ".", "_", "-"); it is not received.`);
      continue;
    }
    found.push({ id: n.id, path, updatedAt: n.updatedAt });
  }
  const count = new Map<string, number>();
  for (const f of found) count.set(f.path, (count.get(f.path) ?? 0) + 1);
  return found.filter((f) => {
    if (count.get(f.path) === 1) return true;
    report(`Studio file ${f.path}: several Studio files have this path; rename one to receive them.`);
    return false;
  });
}

// Ce que le Studio dit d'un fichier avant ses octets : son poids et son empreinte.
function describedFile(raw: Obj, id: string): { size: number; sha256: string; updatedAt: string } {
  const n = object(raw.node);
  const f = object(n.file);
  if (n.id !== id || n.docType !== "file" || typeof n.updatedAt !== "string" || !Number.isSafeInteger(f.size) || !isSha256(f.sha256)) {
    throw new StudioError("unreadable Studio file.");
  }
  const size = f.size as number;
  if (size < 1 || size > BRIEF_FILE_MAX) throw new StudioError(`the Studio says it weighs ${size} bytes; at most ${BRIEF_FILE_MAX} are received.`);
  return { size, sha256: f.sha256, updatedAt: n.updatedAt };
}

export function createBriefFiles(d: BriefFilesDeps) {
  const { set } = d;
  // Les fichiers refusés : ce qui l'a été (`key`), pourquoi, et jusqu'à quand. En mémoire : un redémarrage réessaie.
  const refused = new Map<string, { key: string; why: string; until: number }>();

  const load = (): FileState => {
    const empty: FileState = { version: 1, scope: d.scope, pairs: [], cited: {} };
    if (!existsSync(d.stateFile)) return empty;
    try {
      const v = JSON.parse(readFileSync(d.stateFile, "utf8")) as FileState;
      const sound = v.version === 1 && v.scope === d.scope && typeof v.cited === "object" && v.cited !== null && Array.isArray(v.pairs) &&
        v.pairs.every((p) => studioId(p.id) && isBriefFilePath(p.path) && isSha256(p.sha256) && typeof p.updatedAt === "string");
      return sound ? v : empty;
    } catch {
      return empty;
    }
  };
  const save = (state: FileState) => {
    const text = `${JSON.stringify(state, null, 2)}\n`;
    if (!existsSync(d.stateFile) || readFileSync(d.stateFile, "utf8") !== text) writeAtomic(d.stateFile, text);
  };

  // Renommer, déplacer, mettre à la corbeille ou restaurer un fichier change le chemin que le Studio sert dans les briefs
  // qui le citent, sans changer leur révision : rien d'autre ne le dirait à la synchro des briefs. `cites` dit si un texte
  // peut citer un fichier dans ce cas (son nom d'avant ou d'après, son adresse interne au Studio) ; `done` retient que ces
  // briefs seront relus. Le texte se découpe une fois et ses mots se cherchent dans un ensemble : des milliers de noms ne
  // coûtent pas des milliers de lectures du texte. Un nom qui a une espace se cherche par son dernier mot : au pire, un
  // brief est relu pour rien.
  function changedNames(files: readonly CitedFile[]): { cites: (text: string) => boolean; done: () => void } {
    const state = load();
    const now = Object.fromEntries(files.map((f) => [f.id, f.path]));
    const names = new Set<string>();
    for (const id of new Set([...Object.keys(state.cited), ...Object.keys(now)])) {
      const before = Object.hasOwn(state.cited, id) ? state.cited[id]! : undefined;
      if (before === now[id]) continue;
      names.add(id);
      for (const path of [before, now[id]]) if (path !== undefined) names.add(path.split(WORD_ENDS).at(-1)!);
    }
    const cites = (text: string) => names.size > 0 && text.split(WORD_ENDS).some((word) => names.has(word));
    return { cites, done: () => save({ ...state, cited: now }) };
  }

  async function sync(files: readonly StudioFile[], pass: FilesPass): Promise<void> {
    const state = load();
    const started = d.now();
    const say = (path: string, why: string) => pass.report(`Studio file ${set}/${path}: ${why}`);
    const write = async (path: string, file: { bytes: Buffer; sha256: string } | null, expect: string | null) => {
      const r = await d.host.syncBriefFile(set, path, file, expect);
      for (const t of r.change?.tickets ?? []) await d.noteChange(t.ticket, r.change!.number, t.paths);
      return r.outcome;
    };
    const why = (e: unknown) => e instanceof Error ? e.message : String(e);
    // Un jeton refusé ou un quota : rien d'autre ne passera, la passe entière le dit.
    const fatal = (e: unknown) => e instanceof StudioError && [401, 429].includes(e.status);

    // À la corbeille, ou sorti du dossier : le fichier part, si c'est encore celui que le runtime a écrit.
    const over = () => pass.signal?.aborted === true || d.now() - started >= PASS_BUDGET_MS;
    const wanted = new Set(files.map((f) => f.id));
    for (const pair of state.pairs.filter((p) => !wanted.has(p.id))) {
      if (over()) return;
      try {
        const taken = state.pairs.some((p) => p !== pair && p.path === pair.path);
        if (!taken && await write(pair.path, null, pair.sha256) === "moved") say(pair.path, "it left the Studio folder but changed in the set: it is kept, and no longer followed.");
        state.pairs = state.pairs.filter((p) => p !== pair);
        save(state);
      } catch (e) {
        say(pair.path, why(e));
      }
    }

    let downloads = 0;
    for (const f of files) {
      const pair = state.pairs.find((p) => p.id === f.id);
      const there = present(f.path);
      if (there && pair !== undefined && pair.path === f.path && pair.updatedAt === f.updatedAt) continue;
      if (downloads >= DOWNLOADS || over()) return;
      const local = there ? hashBrief(d.store, `${set}/${f.path}`) : null;
      const key = `${f.updatedAt} ${f.path} ${there ? local : "absent"}`;
      const held = refused.get(f.id);
      if (held?.key === key && d.now() < held.until) {
        say(f.path, held.why);
        continue;
      }
      refused.delete(f.id);
      const refuse = (reason: string) => {
        refused.set(f.id, { key, why: reason, until: d.now() + RETRY_MS });
        say(f.path, reason);
      };
      try {
        // Le chemin seul a changé : l'empreinte est connue. Sinon le Studio la dit.
        const known = pair !== undefined && pair.updatedAt === f.updatedAt
          ? { sha256: pair.sha256, updatedAt: pair.updatedAt, size: null }
          : describedFile(await pass.api(`specs/${f.id}`), f.id);
        if (local !== known.sha256) {
          if (there && (local === null || readStudioFiles(d.store, set).get(f.path) !== local)) {
            refuse("the set already holds something there that Runtime did not write, or that changed since: it is left as it is. Move it away to receive the Studio's file.");
            continue;
          }
          // Renommé ou déplacé : ses octets sont déjà dans le jeu. Sinon ils se téléchargent.
          let bytes = pair === undefined ? null : heldBytes(pair, known.sha256);
          if (bytes === null) {
            const size = known.size ?? describedFile(await pass.api(`specs/${f.id}`), f.id).size;
            downloads++;
            bytes = await pass.bytes(`files/${f.id}`, size);
            if (bytes.length !== size) throw new StudioError(`the Studio sent ${bytes.length} bytes of the ${size} it announced.`);
          }
          const refusal = briefFileRefusal(f.path, bytes, known.sha256);
          if (refusal !== null) {
            refuse(`${refusal}: it is not received.`);
            continue;
          }
          if (await write(f.path, { bytes, sha256: known.sha256 }, local) === "moved") {
            refuse("the set changed there during the sync: it is left as it is.");
            continue;
          }
        }
        // L'ancien chemin se libère, sauf si un autre fichier du Studio l'a pris ou va le prendre. Avant le relevé : une
        // passe coupée ici le refait, le fichier déjà à sa place.
        if (pair !== undefined && pair.path !== f.path && !files.some((x) => x.path === pair.path) && !state.pairs.some((p) => p !== pair && p.path === pair.path)) {
          if (await write(pair.path, null, pair.sha256) === "moved") say(pair.path, "it was renamed or moved in the Studio but changed in the set: the old file is kept, and no longer followed.");
        }
        state.pairs = [...state.pairs.filter((p) => p !== pair), { id: f.id, path: f.path, updatedAt: known.updatedAt, sha256: known.sha256 }];
        save(state);
      } catch (e) {
        if (fatal(e)) throw e;
        refuse(why(e));
        // Le Studio ne répond plus : les suivants attendraient chacun leur délai pour rien.
        if (e instanceof StudioError && e.kind === "network") return;
      }
    }
  }

  // Un nom que le disque refuse (trop long) n'y est pas : l'écriture par l'hôte dira pourquoi.
  function present(path: string): boolean {
    try {
      return lstatSync(join(d.store, set, path), { throwIfNoEntry: false }) !== undefined;
    } catch {
      return false;
    }
  }

  // Les octets que le jeu tient encore à l'ancien chemin d'un fichier, s'ils ont l'empreinte voulue.
  function heldBytes(pair: FilePair, sha256: string): Buffer | null {
    const f = briefFile(d.store, `${set}/${pair.path}`);
    if (pair.sha256 !== sha256 || f === null || f.bytes > BRIEF_FILE_MAX) return null;
    const bytes = readFileSync(f.file);
    return briefFileRefusal(pair.path, bytes, sha256) === null ? bytes : null;
  }

  return { changedNames, sync };
}
