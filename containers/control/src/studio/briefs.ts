// Un dossier des spécifications du Studio tenu au pas d'un jeu de briefs
// (spec docs/superpowers/specs/2026-12-06-studio-briefs-sync-design.md).
//
// L'orchestrateur lit le jeu par son montage en lecture seule et écrit le
// Studio ; il n'écrit jamais le jeu lui-même : l'hôte le fait (verbe
// `brief-sync`), si le fichier n'a pas bougé depuis la lecture. Une paire
// (un document, un fichier `.md`) se tient par l'identifiant du document ;
// le relevé de la dernière passe (révision, hash) vit dans l'état de
// l'orchestrateur, qui survit à la recréation du contrôle.
//
// Décision 102 : un document du Studio ne passe qu'une fois posé (son
// `updatedAt` a une minute), jamais vide. Décision 104 : changé des deux
// côtés depuis la dernière passe, il n'est écrit d'aucun côté.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostApi } from "../orchestrator/host-client.ts";
import { briefFile, isBriefPath, isSetName, writeAtomic } from "../../../../shared/src/ticket/brief-links.ts";
import { object, readStudioCredential, StudioError, studioRequest, type Obj } from "../../../../shared/src/studio-http.ts";
import { studioId, type BriefsStudio, type StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";

export const SETTLE_MS = 60_000;
const PASS_MS = 60_000;
const DOC_MAX = 800_000;
const TITLE_MAX = 200;
const MAX_PROBLEMS = 64;

type Pair = { id: string; path: string; revision: string; updatedAt: string; hash: string };
type Pending = { path: string; hash: string; key: string; body: { kind: "document"; title: string; content: string; parentId: string | null } };
type State = { version: 1; scope: string; pairs: Pair[]; pending: Pending[] };
type Node = { id: string; parentId: string | null; kind: "folder" | "document"; title: string; updatedAt: string };
type Doc = { id: string; path: string; updatedAt: string };
type Local = { hash: string; bytes: number };

export type BriefSyncDeps = {
  settings: StudioSettings & { briefs: BriefsStudio };
  // Le dossier des briefs tel que le contrôle le monte (lecture seule).
  store: string;
  // Le fichier du relevé, dans l'état de l'orchestrateur.
  stateFile: string;
  host: Pick<HostApi, "syncBrief">;
  // Un fichier lié à des tickets a changé : l'orchestrateur les arrête (brief-changed).
  noteChange: (ticket: string, change: number, paths: string[]) => Promise<void>;
  send?: typeof fetch;
  now?: () => number;
};

export type BriefSyncResult = { problems: string[]; retryAfterMs: number; quota?: boolean };

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function parseNodes(raw: unknown): Node[] {
  if (!Array.isArray(raw)) throw new StudioError("unreadable Studio specifications.");
  return raw.map((n) => {
    const o = object(n);
    if (!studioId(o.id) || !(o.parentId === null || studioId(o.parentId)) || (o.kind !== "folder" && o.kind !== "document") ||
      typeof o.title !== "string" || o.title === "" || typeof o.updatedAt !== "string" || Number.isNaN(Date.parse(o.updatedAt))) {
      throw new StudioError("unreadable Studio specification node.");
    }
    return { id: o.id, parentId: o.parentId as string | null, kind: o.kind, title: o.title, updatedAt: o.updatedAt };
  });
}

function parseDocument(raw: Obj, id: string): { content: string; revision: string; updatedAt: string } {
  const n = object(raw.node);
  if (n.id !== id || n.kind !== "document" || typeof n.content !== "string" || typeof n.revision !== "string" || typeof n.updatedAt !== "string") {
    throw new StudioError("unreadable Studio document.");
  }
  return { content: n.content, revision: n.revision, updatedAt: n.updatedAt };
}

// Le dossier par son chemin de titres : un titre exact l'emporte, sinon le seul
// qui lui ressemble (casse et espaces ignorés), comme `lookup?path=`.
function findFolder(nodes: Node[], folder: string): string | null | undefined {
  let at: string | null = null;
  for (const segment of folder === "" ? [] : folder.split("/")) {
    const children = nodes.filter((n) => n.parentId === at && n.kind === "folder");
    const exact = children.filter((n) => n.title === segment);
    const loose = children.filter((n) => n.title.trim().toLowerCase() === segment.toLowerCase());
    const match = exact.length === 1 ? exact[0] : exact.length === 0 && loose.length === 1 ? loose[0] : undefined;
    if (match === undefined) return undefined;
    at = match.id;
  }
  return at;
}

function report(problems: string[], message: string) {
  if (problems.length < MAX_PROBLEMS) problems.push(message);
  else if (problems.length === MAX_PROBLEMS) problems.push("Studio briefs: additional documents also need attention.");
}

// Les documents sous le dossier, chacun avec son chemin de fichier ; ceux dont
// un titre n'est pas un segment de chemin, ou dont le chemin est pris deux fois,
// sont dits une fois et laissés.
function documentsUnder(nodes: Node[], folderId: string | null, problems: string[]): Map<string, Doc> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const found: Doc[] = [];
  for (const n of nodes) {
    if (n.kind !== "document") continue;
    const titles: string[] = [n.title];
    let parent = n.parentId;
    let depth = 0;
    while (parent !== folderId && parent !== null && depth++ < 64) {
      const p = byId.get(parent);
      if (p === undefined) break;
      titles.unshift(p.title);
      parent = p.parentId;
    }
    if (parent !== folderId) continue;
    const path = `${titles.join("/")}.md`;
    if (titles.some((t) => t.includes("/")) || !isBriefPath(path)) {
      report(problems, `Studio brief "${titles.join(" / ").slice(0, 100)}": its title cannot be a file name of the set (letters, digits, space, ".", "_", "-"); it is not synced.`);
      continue;
    }
    found.push({ id: n.id, path, updatedAt: n.updatedAt });
  }
  const count = new Map<string, number>();
  for (const d of found) count.set(d.path, (count.get(d.path) ?? 0) + 1);
  const docs = new Map<string, Doc>();
  for (const d of found) {
    if (count.get(d.path)! > 1) report(problems, `Studio brief ${d.path}: several Studio documents have this title; rename one to sync them.`);
    else docs.set(d.id, d);
  }
  return docs;
}

// Les fichiers `.md` du jeu, sans suivre de lien.
function listMarkdown(store: string, set: string): Map<string, Local> {
  const files = new Map<string, Local>();
  const root = join(store, set);
  const st = lstatSync(root, { throwIfNoEntry: false });
  if (st === undefined || !st.isDirectory()) return files;
  const walk = (rel: string) => {
    for (const name of readdirSync(join(root, rel)).sort()) {
      const path = rel === "" ? name : `${rel}/${name}`;
      const s = lstatSync(join(root, path));
      if (s.isDirectory()) walk(path);
      else if (s.isFile() && name.endsWith(".md") && isBriefPath(path)) {
        const f = briefFile(store, `${set}/${path}`);
        if (f !== null) files.set(path, { hash: createHash("sha256").update(readFileSync(f.file)).digest("hex"), bytes: f.bytes });
      }
    }
  };
  walk("");
  return files;
}

function loadState(file: string, scope: string): State {
  const empty: State = { version: 1, scope, pairs: [], pending: [] };
  if (!existsSync(file)) return empty;
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as State;
    if (v.version !== 1 || !Array.isArray(v.pairs) || !Array.isArray(v.pending)) return empty;
    // Un autre dossier, un autre jeu ou une autre origine : un nouveau départ.
    return v.scope === scope ? v : empty;
  } catch {
    return empty;
  }
}

export function createBriefSync(d: BriefSyncDeps) {
  const { origin, backlog, credential, briefs } = d.settings;
  const { folder, set } = briefs;
  const send = d.send ?? fetch;
  const now = d.now ?? Date.now;
  const scope = `${origin} ${backlog} ${folder} ${set}`;
  const label = `Studio briefs (${folder === "" ? "root" : folder} ↔ ${set})`;

  return async (signal?: AbortSignal): Promise<BriefSyncResult> => {
    const problems: string[] = [];
    // L'heure du Studio (l'en-tête Date de sa dernière réponse) : « posé depuis
    // une minute » se compte sur son horloge, celle qui date ses documents,
    // pas sur celle de l'hôte, qu'une VM mise en veille peut laisser en retard.
    let studioNow: { at: number; local: number } | null = null;
    const clock = () => studioNow === null ? now() : studioNow.at + (now() - studioNow.local);
    const dated: typeof fetch = async (input, init) => {
      const response = await send(input, init);
      const at = Date.parse(response.headers.get("date") ?? "");
      if (!Number.isNaN(at)) studioNow = { at, local: now() };
      return response;
    };
    try {
      if (!isSetName(set)) throw new StudioError("the brief set name is invalid. Check project.briefs.studio.");
      let token: string;
      try {
        token = readStudioCredential(credential);
      } catch {
        throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
      }
      const api = (path: string, write?: Parameters<typeof studioRequest>[4], key?: string) => {
        const withKey: typeof fetch = key === undefined ? dated
          : (input, init) => dated(input, { ...init, headers: { ...(init?.headers as Record<string, string>), "idempotency-key": key } });
        return studioRequest(new URL(`/api/v1/${path}`, origin), token, withKey, signal, write, "Brief sync");
      };
      const state = loadState(d.stateFile, scope);
      const save = () => writeAtomic(d.stateFile, `${JSON.stringify(state, null, 2)}\n`);
      const readDoc = async (id: string) => parseDocument(await api(`specs/${id}`), id);
      // L'hôte écrit le jeu ; un fichier lié à des tickets les arrête. undefined : le fichier a bougé.
      const toSet = async (path: string, text: string | null, expect: string | null): Promise<string | null | undefined> => {
        const r = await d.host.syncBrief(set, path, text, expect);
        if (r.outcome === "moved") return undefined;
        for (const t of r.change?.tickets ?? []) await d.noteChange(t.ticket, r.change!.number, t.paths);
        return r.hash;
      };
      const adopt = (pair: Pair, node: { revision: string; updatedAt: string }, hash: string, path = pair.path) =>
        Object.assign(pair, { revision: node.revision, updatedAt: node.updatedAt, hash, path });
      const created = (raw: Obj) => {
        const r = object(raw.node);
        if (!studioId(r.id) || typeof r.revision !== "string" || typeof r.updatedAt !== "string") throw new StudioError("unreadable created document.");
        return { id: r.id, revision: r.revision, updatedAt: r.updatedAt };
      };

      // Les créations dont la réponse s'est perdue : la même clé, le même corps.
      for (const p of [...state.pending]) {
        try {
          const r = created(await api(`backlogs/${backlog}/specs`, { method: "POST", data: p.body }, p.key));
          state.pairs.push({ ...r, path: p.path, hash: p.hash });
        } catch (e) {
          // Un refus définitif du Studio : la commande est oubliée, le fichier
          // redevient nouveau. Une coupure ou un quota : elle reste.
          if (!(e instanceof StudioError && e.status >= 400 && e.status < 500 && ![401, 429].includes(e.status))) throw e;
          report(problems, `Studio brief ${set}/${p.path}: the Studio refused its creation (${e.message})`);
        }
        state.pending = state.pending.filter((x) => x !== p);
        save();
      }

      const nodes = parseNodes((await api(`backlogs/${backlog}/specs`)).nodes);
      const folderId = findFolder(nodes, folder);
      if (folderId === undefined) throw new StudioError(`folder "${folder}" not found in ${backlog}'s specifications. Check project.briefs.studio.`);
      const docs = documentsUnder(nodes, folderId, problems);
      const files = listMarkdown(d.store, set);
      const settled = (doc: Doc) => clock() - Date.parse(doc.updatedAt) >= SETTLE_MS;
      const conflict = (path: string) => report(problems,
        `Studio brief ${set}/${path}: changed in the Studio and in the set since the last sync. Make both texts equal to sync it again.`);
      const readLocal = (path: string) => readFileSync(briefFile(d.store, `${set}/${path}`)!.file, "utf8");
      const tooBig = (path: string, local: Local) => {
        if (local.bytes <= DOC_MAX) return false;
        report(problems, `Studio brief ${set}/${path}: over 800 KB, the Studio cannot hold it.`);
        return true;
      };
      const patch = async (pair: Pair, local: Local) => {
        if (tooBig(pair.path, local)) return;
        try {
          const n = object((await api(`specs/${pair.id}`, { method: "PATCH", data: { content: readLocal(pair.path), revision: pair.revision } })).node);
          if (typeof n.revision !== "string" || typeof n.updatedAt !== "string") throw new StudioError("unreadable changed document.");
          adopt(pair, { revision: n.revision, updatedAt: n.updatedAt }, local.hash);
        } catch (e) {
          // Le Studio a changé sous la passe : la suivante le voit.
          if (!(e instanceof StudioError && e.status === 409)) throw e;
        }
      };
      const fatal = (e: unknown) => e instanceof StudioError && [401, 429].includes(e.status);
      const failed = (path: string, e: unknown) => report(problems, `Studio brief ${set}/${path}: ${e instanceof Error ? e.message : String(e)}`);

      // Les paires du relevé. Une paire qui n'est pas gardée est oubliée.
      const keep: Pair[] = [];
      for (const pair of state.pairs) {
        try {
          const doc = docs.get(pair.id);
          const local = files.get(pair.path);
          const localChanged = (local?.hash ?? null) !== pair.hash;
          if (doc === undefined) {
            // À la corbeille ou sorti du dossier : le fichier part, sauf s'il a
            // changé dans le jeu (il sera recréé au Studio, rien ne se perd).
            if (local !== undefined && !localChanged && await toSet(pair.path, null, pair.hash) === undefined) keep.push(pair);
            continue;
          }
          const studioChanged = doc.updatedAt !== pair.updatedAt;
          if (local === undefined) {
            if (!studioChanged) {
              await api(`specs/${pair.id}`, { method: "DELETE" });
              continue;
            }
            // Retiré du jeu mais changé au Studio : le Studio l'emporte.
            keep.push(pair);
            if (settled(doc)) {
              const n = await readDoc(pair.id);
              if (n.content.trim() !== "") {
                const hash = await toSet(doc.path, n.content, files.get(doc.path)?.hash ?? null);
                if (hash) adopt(pair, n, hash, doc.path);
              }
            }
            continue;
          }
          keep.push(pair);
          if (!studioChanged && doc.path === pair.path) {
            if (localChanged) await patch(pair, local);
            continue;
          }
          if (!settled(doc)) continue;
          const n = await readDoc(pair.id);
          if (n.revision === pair.revision && doc.path === pair.path) {
            pair.updatedAt = n.updatedAt;
            if (localChanged) await patch(pair, local);
            continue;
          }
          if (localChanged) {
            if (sha(n.content) === local.hash && doc.path === pair.path) adopt(pair, n, local.hash);
            else conflict(pair.path);
            continue;
          }
          if (n.content.trim() === "") continue;
          if (doc.path !== pair.path) {
            // Renommé ou déplacé au Studio : le fichier change de chemin.
            const hash = await toSet(doc.path, n.content, files.get(doc.path)?.hash ?? null);
            if (!hash) continue;
            await toSet(pair.path, null, pair.hash);
            adopt(pair, n, hash, doc.path);
          } else {
            const hash = await toSet(pair.path, n.content, pair.hash);
            if (hash) adopt(pair, n, hash);
          }
        } catch (e) {
          if (fatal(e)) throw e;
          if (!keep.includes(pair)) keep.push(pair);
          failed(pair.path, e);
        }
      }
      state.pairs = keep;
      save();

      const pairedIds = new Set(state.pairs.map((p) => p.id));
      const pairedPaths = new Set(state.pairs.map((p) => p.path));
      // Les documents nouveaux du Studio.
      for (const doc of docs.values()) {
        if (pairedIds.has(doc.id)) continue;
        try {
          if (pairedPaths.has(doc.path)) {
            report(problems, `Studio brief ${set}/${doc.path}: another Studio document is already synced with this file.`);
            continue;
          }
          pairedPaths.add(doc.path);
          const local = files.get(doc.path);
          if (local !== undefined) {
            // Des deux côtés sans relevé (la première passe) : jamais une copie.
            const n = await readDoc(doc.id);
            if (sha(n.content) === local.hash) state.pairs.push({ id: doc.id, path: doc.path, revision: n.revision, updatedAt: n.updatedAt, hash: local.hash });
            else conflict(doc.path);
          } else if (settled(doc)) {
            const n = await readDoc(doc.id);
            if (n.content.trim() === "") continue;
            const hash = await toSet(doc.path, n.content, null);
            if (hash) state.pairs.push({ id: doc.id, path: doc.path, revision: n.revision, updatedAt: n.updatedAt, hash });
          }
          save();
        } catch (e) {
          if (fatal(e)) throw e;
          failed(doc.path, e);
        }
      }

      // Les fichiers nouveaux du jeu ; un sous-dossier du jeu devient un dossier du Studio.
      const folders = new Map<string, string | null>([["", folderId]]);
      const folderOf = async (dir: string): Promise<string | null> => {
        if (folders.has(dir)) return folders.get(dir)!;
        const cut = dir.lastIndexOf("/");
        const parentId = await folderOf(cut === -1 ? "" : dir.slice(0, cut));
        const title = dir.slice(cut + 1);
        let id = nodes.find((n) => n.kind === "folder" && n.parentId === parentId && n.title === title)?.id;
        if (id === undefined) {
          const r = object((await api(`backlogs/${backlog}/specs`, { method: "POST", data: { kind: "folder", title, parentId } }, randomUUID())).node);
          if (!studioId(r.id)) throw new StudioError("unreadable created folder.");
          id = r.id;
          nodes.push({ id, parentId, kind: "folder", title, updatedAt: new Date(clock()).toISOString() });
        }
        folders.set(dir, id);
        return id;
      };
      for (const [path, local] of files) {
        if (pairedPaths.has(path)) continue;
        try {
          const cut = path.lastIndexOf("/");
          const title = path.slice(cut + 1, -".md".length);
          if (tooBig(path, local)) continue;
          if (title === "" || title.length > TITLE_MAX) {
            report(problems, `Studio brief ${set}/${path}: its name cannot be a Studio title (1 to 200 characters).`);
            continue;
          }
          const parentId = await folderOf(cut === -1 ? "" : path.slice(0, cut));
          // La commande est gardée avant l'envoi : une réponse perdue se rejoue.
          const pending: Pending = { path, hash: local.hash, key: randomUUID(), body: { kind: "document", title, content: readLocal(path), parentId } };
          state.pending.push(pending);
          save();
          const r = created(await api(`backlogs/${backlog}/specs`, { method: "POST", data: pending.body }, pending.key));
          state.pending = state.pending.filter((x) => x !== pending);
          state.pairs.push({ ...r, path, hash: local.hash });
          save();
        } catch (e) {
          if (fatal(e)) throw e;
          failed(path, e);
        }
      }
      return { problems, retryAfterMs: PASS_MS };
    } catch (error) {
      const issue = error instanceof StudioError ? error : new StudioError(error instanceof Error ? error.message : "unexpected error.");
      return {
        problems: [...problems, `${label}: ${issue.message}`],
        retryAfterMs: issue.retryAfterMs || PASS_MS, ...(issue.status === 429 && { quota: true }),
      };
    }
  };
}
