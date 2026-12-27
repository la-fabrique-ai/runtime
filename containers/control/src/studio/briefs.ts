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
//
// Le fichier est le `document` que le Studio rend (spec
// 2026-12-25-studio-exchange-format-design.md) : un en-tête de lignes `studio-`
// entre deux `---`, puis le texte. L'en-tête est un reflet : le relevé reste la
// source de l'identifiant et de la révision, un fichier se reconnaît par son
// chemin, et un changement se juge sur le corps. Un en-tête effacé, abîmé ou
// recopié d'un autre fichier est réécrit à la passe suivante, sans rien arrêter.
// Un diagramme (`docType: "diagram"`, sans texte) ne reçoit jamais le format : il
// n'est, comme avant, jamais écrit dans le jeu.
//
// Seuls les types de `READ_TYPES` sont lus. Un document d'un autre type (une base, un fichier, un type à venir)
// n'est ni lu ni écrit ici (les fichiers sont reçus par brief-files.ts), et n'arrête rien ; les documents rangés sous lui gardent leur chemin. Une paire dont le type
// a cessé d'être lu est gardée telle quelle, son fichier avec, jusqu'à ce qu'il le soit de nouveau.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HostApi } from "../orchestrator/host-client.ts";
import { briefFile, isBriefPath, isSetName, writeAtomic } from "../../../../shared/src/ticket/brief-links.ts";
import { object, readStudioCredential, studioBytes, StudioError, studioRequest, type Obj } from "../../../../shared/src/studio-http.ts";
import { studioId, type BriefsStudio, type StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import { bodyOf, documentToSend } from "../../../../shared/src/ticket/envelope.ts";
import { isBriefFilePath } from "../../../../shared/src/ticket/brief-files.ts";
import { sameButFileLinks } from "../../../../shared/src/ticket/file-links.ts";
import { createBriefFiles, studioFileIds, studioFilePaths, studioFilesUnder } from "./brief-files.ts";
import { documentReader, fileOf, MIRROR, perMinute, READS_PER_MINUTE } from "./document-read.ts";
import { StudioTooOld, tooOld } from "./format.ts";

export const SETTLE_MS = 60_000;
const PASS_MS = 60_000;
const DOC_MAX = 800_000;
const TITLE_MAX = 200;
const MAX_PROBLEMS = 64;

// `hash` : le fichier tel que la synchro l'a écrit, en-tête compris (UNWRITTEN tant que l'en-tête rendu par le Studio
// n'y est pas) ; `body` : le hash de son corps, sur lequel un changement se juge. Une paire d'avant le format n'a pas
// de `body` : son fichier était le texte seul, son `hash` en tient lieu.
// `propertiesRevision` : celle des valeurs de colonne que le fichier porte (un document d'une base du Studio) ; absente sinon.
type Pair = { id: string; path: string; revision: string; updatedAt: string; hash: string; body?: string; propertiesRevision?: string };
const UNWRITTEN = "";
// Le `updatedAt` d'une paire dont le type n'est pas lu : à la reprise, le document compte pour changé au Studio, donc
// relu avant tout geste, jamais mis à la corbeille pour un fichier parti entre-temps.
export const HELD = "";

// Les types de document que la synchro lit : le seul endroit qui en décide. Un Studio d'avant les types ne rend pas
// `docType` : ses documents sont tous lus.
const READ_TYPES: ReadonlySet<unknown> = new Set(["adr", "brief", "compte-rendu", "diagram", "page", "prd"]);
const isRead = (docType: unknown) => docType === undefined || READ_TYPES.has(docType);

// Une création gardée avant le format porte `content` ; elle se rejoue telle quelle.
type Created = { kind: "document"; title: string; parentId: string | null } & ({ content: string } | { docType: "brief"; document: string });
type Pending = { path: string; hash: string; bodyHash?: string; key: string; body: Created };
type State = { version: 1; scope: string; pairs: Pair[]; pending: Pending[] };
type Node = { id: string; parentId: string | null; kind: "folder" | "document"; read: boolean; title: string; updatedAt: string; propertiesRevision?: string };
type Doc = { id: string; path: string; updatedAt: string; propertiesRevision?: string };
// Un fichier du jeu, lu une fois par passe : son texte, son hash entier, et le hash et la taille de son corps (le
// fichier entier s'il n'a pas d'en-tête). Ce qui part au Studio et ce qui se compare viennent de cette seule lecture.
type Local = { text: string; hash: string; body: string; bodyBytes: number };
// Un document lu au Studio : `document` est le fichier à écrire, null pour un diagramme ; `body` son texte.
type Read = { revision: string; updatedAt: string; document: string | null; body: string; propertiesRevision?: string };

export type BriefSyncDeps = {
  settings: StudioSettings & { briefs: BriefsStudio };
  // Le dossier des briefs tel que le contrôle le monte (lecture seule).
  store: string;
  // Le fichier du relevé, dans l'état de l'orchestrateur.
  stateFile: string;
  host: Pick<HostApi, "syncBrief" | "syncBriefFile">;
  // Un fichier lié à des tickets a changé : l'orchestrateur les arrête (brief-changed).
  noteChange: (ticket: string, change: number, paths: string[]) => Promise<void>;
  send?: typeof fetch;
  now?: () => number;
};

export type BriefSyncResult = { problems: string[]; retryAfterMs: number; quota?: boolean };

// La révision des valeurs de colonne d'un document d'une base ; absente ailleurs, et d'un Studio d'avant les bases.
const valuesOf = (o: Obj): { propertiesRevision?: string } => typeof o.propertiesRevision === "string" ? { propertiesRevision: o.propertiesRevision } : {};

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function parseNodes(raw: unknown): Node[] {
  if (!Array.isArray(raw)) throw new StudioError("unreadable Studio specifications.");
  return raw.map((n) => {
    const o = object(n);
    if (!studioId(o.id) || !(o.parentId === null || studioId(o.parentId)) || (o.kind !== "folder" && o.kind !== "document") ||
      typeof o.title !== "string" || o.title === "" || typeof o.updatedAt !== "string" || Number.isNaN(Date.parse(o.updatedAt))) {
      throw new StudioError("unreadable Studio specification node.");
    }
    return { id: o.id, parentId: o.parentId as string | null, kind: o.kind, read: isRead(o.docType), title: o.title, updatedAt: o.updatedAt, ...valuesOf(o) };
  });
}

// Le JSON fait foi (identifiant, révision, type) ; `document` est le fichier prêt à écrire. Sans lui, le Studio est
// trop ancien, sauf pour un diagramme, qui ne reçoit pas le format et garde son texte vide.
function parseDocument(raw: Obj, id: string | null): Read {
  const n = object(raw.node);
  // Avec `document`, le Studio ne rend plus `content` (la réponse reste sous la limite de taille).
  if ((id !== null && (n.id !== id || n.kind !== "document")) || typeof n.revision !== "string" || typeof n.updatedAt !== "string") {
    throw new StudioError("unreadable Studio document.");
  }
  // Le type a changé depuis la liste : ce document seul est laissé, la passe suivante le voit dans la liste.
  if (!isRead(n.docType)) throw new StudioError("its Studio type is not one this Runtime reads: the document is left as it is.");
  if (n.docType === "diagram") return { revision: n.revision, updatedAt: n.updatedAt, document: null, body: typeof n.content === "string" ? n.content : "" };
  if (typeof n.document !== "string") throw tooOld("no brief is synced");
  // Le fichier est lu par des agents : son en-tête ne porte que des lignes `studio-`, bornées et sans caractère
  // caché (studioHeaderOf), puis les colonnes d'une base, nettoyées et bornées (fileOf). Tout autre en-tête n'est pas
  // écrit : le document est dit, et laissé.
  const read = fileOf(n.document);
  if (read === null) {
    throw new StudioError("the header the Studio returned is not a header of studio- lines (a foreign key, a hidden character, or a line too long): the document is not written.");
  }
  return { revision: n.revision, updatedAt: n.updatedAt, document: read.text, body: read.body, ...valuesOf(n) };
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
// sont dits une fois et laissés. `unread` : les documents d'un type que la
// synchro ne lit pas, par identifiant, avec le chemin qu'ils auraient (null si un
// titre porte « / ») ; rien n'est dit d'eux ici. `twins` : ceux dont le chemin
// est pris deux fois.
function documentsUnder(nodes: Node[], folderId: string | null, problems: string[]): { docs: Map<string, Doc>; unread: Map<string, string | null>; twins: Set<string> } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const found: Doc[] = [];
  const unread = new Map<string, string | null>();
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
    if (!n.read) {
      unread.set(n.id, titles.some((t) => t.includes("/")) ? null : path);
      continue;
    }
    if (titles.some((t) => t.includes("/")) || !isBriefPath(path)) {
      report(problems, `Studio brief "${titles.join(" / ").slice(0, 100)}": its title cannot be a file name of the set (letters, digits, space, ".", "_", "-"); it is not synced.`);
      continue;
    }
    found.push({ id: n.id, path, updatedAt: n.updatedAt, ...valuesOf(n) });
  }
  const count = new Map<string, number>();
  for (const d of found) count.set(d.path, (count.get(d.path) ?? 0) + 1);
  const docs = new Map<string, Doc>();
  const twins = new Set<string>();
  for (const d of found) {
    if (count.get(d.path)! > 1) {
      twins.add(d.id);
      report(problems, `Studio brief ${d.path}: several Studio documents have this title; rename one to sync them.`);
    } else docs.set(d.id, d);
  }
  return { docs, unread, twins };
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
        if (f === null) continue;
        const bytes = readFileSync(f.file);
        const text = bytes.toString("utf8");
        const body = bodyOf(text);
        files.set(path, { text, hash: createHash("sha256").update(bytes).digest("hex"), body: sha(body), bodyBytes: Buffer.byteLength(body, "utf8") });
      }
    }
  };
  walk("");
  return files;
}

export function loadState(file: string, scope: string): State {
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

// Ce dont un relevé est celui : un autre dossier, un autre jeu ou une autre origine n'est pas le même.
export const scopeOf = (s: BriefSyncDeps["settings"]): string => `${s.origin} ${s.backlog} ${s.briefs.folder} ${s.briefs.set}`;

export function createBriefSync(d: BriefSyncDeps) {
  const { origin, backlog, credential, briefs } = d.settings;
  const { folder, set } = briefs;
  const send = d.send ?? fetch;
  const now = d.now ?? Date.now;
  const scope = scopeOf(d.settings);
  const label = `Studio briefs (${folder === "" ? "root" : folder} ↔ ${set})`;
  // Les PDF et les images du dossier (brief-files.ts), avec leur propre relevé à côté de celui des briefs.
  const received = createBriefFiles({
    store: d.store, set, scope, stateFile: join(dirname(d.stateFile), "studio-brief-files.json"), host: d.host, noteChange: d.noteChange, now,
  });
  // Le Studio a montré, depuis le démarrage, qu'il sert le format : rien ne lui est écrit avant.
  let formatSeen = false;
  // Ce qui se relit en nombre, d'une passe à l'autre : les documents tenus dont le texte n'a pas changé, et les nouveaux.
  const mayReread = perMinute(READS_PER_MINUTE, now);
  const mayReadNew = perMinute(READS_PER_MINUTE, now);
  // Les documents pas encore tenus : le tour de leur dernière lecture (le moins récent passe d'abord) ; et la date des
  // documents vides, tenus ou non (relus seulement une fois changés). Sans cela, cent lignes vides prendraient chaque minute.
  const lastRead = new Map<string, number>();
  const emptyAt = new Map<string, string>();
  let reads = 0;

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
      // Le relevé n'est réécrit que s'il a changé : il est gardé après chaque document, pour qu'une passe coupée
      // (un quota) ne refasse pas à la suivante ce qu'elle a déjà fait.
      let saved: string | null = existsSync(d.stateFile) ? readFileSync(d.stateFile, "utf8") : null;
      const save = () => {
        const text = `${JSON.stringify(state, null, 2)}\n`;
        if (text === saved) return;
        writeAtomic(d.stateFile, text);
        saved = text;
      };
      const read = documentReader(api);
      const readDoc = async (id: string) => {
        const n = parseDocument(await read(id), id);
        if (n.document !== null) formatSeen = true;
        return n;
      };
      // Avant la première écriture : un Studio d'avant le format prendrait un `document` pour un texte vide. Sans
      // document déjà lu, la liste des epics du backlog (celui de la config en est un) le dit, par l'en-tête de sa ligne.
      const ensureFormat = async () => {
        if (formatSeen) return;
        const { items } = await api(`items?${new URLSearchParams({ backlog, type: "epic", limit: "1", format: "document" })}`);
        if (!Array.isArray(items)) throw new StudioError("unreadable Studio item list.");
        // Un backlog sans epic ne dit rien : la réponse de l'écriture le dira (sans `document`, elle se relit par le format).
        if (items.length === 0) return;
        if (typeof object(items[0]).document !== "string") throw tooOld("no brief is synced");
        formatSeen = true;
      };
      // La réponse d'une écriture porte le document à jour ; sinon il se relit, toujours par le format.
      const written = async (raw: Obj, id: string) => typeof object(raw.node).document === "string" ? parseDocument(raw, null) : readDoc(id);
      // Ce qui s'écrit dans le jeu : un document du format, jamais vide (décision 102), jamais un diagramme.
      const writable = (n: Read): n is Read & { document: string } => n.document !== null && n.body.trim() !== "";
      // L'hôte écrit le jeu ; un fichier lié à des tickets les arrête. undefined : le fichier a bougé.
      const toSet = async (path: string, text: string | null, expect: string | null): Promise<string | null | undefined> => {
        const r = await d.host.syncBrief(set, path, text, expect);
        if (r.outcome === "moved") return undefined;
        for (const t of r.change?.tickets ?? []) await d.noteChange(t.ticket, r.change!.number, t.paths);
        return r.hash;
      };
      // Ce que la passe retire elle-même sort de ce qu'elle a lu en commençant (`files`, `docs`) : sans cela, le
      // fichier qu'elle vient de retirer ou de renommer compterait plus bas pour un fichier nouveau du jeu, et serait
      // créé une seconde fois au Studio ; le document qu'elle vient de mettre à la corbeille, pour un document nouveau.
      const removeFile = async (path: string, expect: string) => {
        const r = await toSet(path, null, expect);
        if (r !== undefined) files.delete(path);
        return r;
      };
      const adopt = (pair: Pair, node: Read, hash: string, path = pair.path) =>
        Object.assign(pair, { revision: node.revision, updatedAt: node.updatedAt, propertiesRevision: node.propertiesRevision, hash, body: sha(node.body), path });
      const created = (raw: Obj) => {
        const r = object(raw.node);
        if (!studioId(r.id) || typeof r.revision !== "string" || typeof r.updatedAt !== "string") throw new StudioError("unreadable created document.");
        return { id: r.id, revision: r.revision, updatedAt: r.updatedAt };
      };

      // Les créations dont la réponse s'est perdue : la même clé, le même corps.
      for (const p of [...state.pending]) {
        try {
          await ensureFormat();
          const r = created(await api(`backlogs/${backlog}/specs`, { method: "POST", data: p.body }, p.key));
          // Sans en-tête encore : la passe des paires l'écrit.
          state.pairs.push({ ...r, path: p.path, hash: UNWRITTEN, body: p.bodyHash ?? p.hash });
        } catch (e) {
          // Un refus définitif du Studio : la commande est oubliée, le fichier
          // redevient nouveau. Une coupure ou un quota : elle reste.
          if (!(e instanceof StudioError && e.status >= 400 && e.status < 500 && ![401, 429].includes(e.status))) throw e;
          report(problems, `Studio brief ${set}/${p.path}: the Studio refused its creation (${e.message})`);
        }
        state.pending = state.pending.filter((x) => x !== p);
        save();
      }

      const listed = (await api(`backlogs/${backlog}/specs`)).nodes;
      const nodes = parseNodes(listed);
      const fileIds = studioFileIds(listed);
      const folderId = findFolder(nodes, folder);
      if (folderId === undefined) throw new StudioError(`folder "${folder}" not found in ${backlog}'s specifications. Check project.briefs.studio.`);
      const { docs, unread, twins } = documentsUnder(nodes, folderId, problems);
      const files = listMarkdown(d.store, set);
      // Dits après les briefs : le nombre de problèmes d'une passe est borné, et ceux des briefs passent d'abord.
      const unreceived: string[] = [];
      const studioFiles = studioFilesUnder(fileIds, nodes, folderId, (message) => unreceived.push(message));
      // Un fichier renommé, déplacé ou retiré change le chemin servi dans les briefs qui le citent, à révision égale : leur
      // en-tête est tenu pour non écrit, et la passe les relit au Studio.
      const moved = received.changedNames(studioFilePaths(fileIds, nodes));
      for (const pair of state.pairs) {
        const text = files.get(pair.path)?.text;
        if (pair.body !== undefined && text !== undefined && moved.cites(text)) pair.hash = UNWRITTEN;
      }
      save();
      moved.done();
      // Posé, texte et valeurs de colonne : une ligne qu'on remplit case par case ne se relit qu'une fois.
      const settled = (doc: Doc) => clock() - Math.max(Date.parse(doc.updatedAt), Date.parse(doc.propertiesRevision ?? "") || 0) >= SETTLE_MS;
      const conflict = (path: string) => report(problems,
        `Studio brief ${set}/${path}: changed in the Studio and in the set since the last sync. Make both texts equal to sync it again.`);
      const tooBig = (path: string, local: Local) => {
        if (local.bodyBytes <= DOC_MAX) return false;
        report(problems, `Studio brief ${set}/${path}: over 800 KB, the Studio cannot hold it.`);
        return true;
      };
      // L'en-tête que le Studio rend pour ce document entre dans le fichier, dont le corps est déjà le sien : l'hôte
      // n'y voit pas un changement du brief. Tant qu'il n'y est pas (le fichier a bougé), `hash` ne le dit pas écrit.
      const rewrite = async (pair: Pair, local: Local, n: Read) => {
        Object.assign(pair, { revision: n.revision, updatedAt: n.updatedAt, body: local.body });
        if (!writable(n)) {
          Object.assign(pair, { hash: local.hash, propertiesRevision: n.propertiesRevision });
          return;
        }
        const hash = await toSet(pair.path, n.document, local.hash);
        if (hash) adopt(pair, n, hash);
      };
      // L'en-tête du fichier n'est plus celui qu'on a écrit, ou n'a jamais été écrit : il se relit au Studio.
      const refresh = async (pair: Pair, local: Local) => {
        const n = await readDoc(pair.id);
        if (n.revision === pair.revision) await rewrite(pair, local, n);
      };
      // Le fichier part entier, avec la révision du relevé : le Studio n'en prend que le corps et rend le fichier à
      // jour. Un en-tête abîmé, qu'il prendrait pour du texte, est remplacé à l'envoi (documentToSend).
      const patch = async (pair: Pair, local: Local) => {
        if (tooBig(pair.path, local)) return;
        await ensureFormat();
        try {
          // Un document d'une base : la réponse porte ses colonnes, sinon le fichier les perdrait.
          const format = docs.get(pair.id)?.propertiesRevision === undefined ? "" : MIRROR;
          const raw = await api(`specs/${pair.id}${format}`, { method: "PATCH", data: { document: documentToSend(local.text), revision: pair.revision } });
          const n = object(raw.node);
          if (typeof n.revision !== "string" || typeof n.updatedAt !== "string") throw new StudioError("unreadable changed document.");
          // Le Studio a pris le corps : le relevé le dit avant que l'en-tête rendu soit écrit.
          Object.assign(pair, { revision: n.revision, updatedAt: n.updatedAt, body: local.body, hash: UNWRITTEN });
          const now = await written(raw, pair.id);
          if (now.revision === pair.revision) await rewrite(pair, local, now);
        } catch (e) {
          // Le Studio a changé sous la passe, ou sa réponse (le texte et les colonnes) est trop grosse : la suivante le voit.
          if (!(e instanceof StudioError && (e.status === 409 || e.kind === "oversize"))) throw e;
        }
      };
      // Les deux textes égaux ; le chemin d'un fichier cité peut y être écrit autrement (`./x.png`, rendu `x.png`).
      const sameBody = (n: Read, local: Local, path: string) => sameButFileLinks(n.body, bodyOf(local.text), path);
      const fatal = (e: unknown) => e instanceof StudioTooOld || (e instanceof StudioError && [401, 429].includes(e.status));
      const failed = (path: string, e: unknown) => report(problems, `Studio brief ${set}/${path}: ${e instanceof Error ? e.message : String(e)}`);

      // Les paires du relevé. Une paire qui n'est pas gardée est oubliée.
      // Le relevé est gardé après chaque paire : celles qui sont faites, puis celles qui restent à voir.
      const keep: Pair[] = [];
      const all = state.pairs;
      // Un échange de chemins (deux bases renommées l'une en l'autre) se fait en une passe : remis à la suivante, un
      // fichier déjà remplacé par un autre passerait pour changé dans le jeu.
      const heldPaths = new Set(all.map((p) => p.path));
      const wantedPaths = new Set([...docs.values()].map((doc) => doc.path));
      const exchanged = (pair: Pair, doc: Doc) => doc.path !== pair.path && (heldPaths.has(doc.path) || wantedPaths.has(pair.path));
      // Les fichiers des paires dont le type n'est plus lu : aucun autre document ne s'écrit dessus.
      const held = new Set(all.filter((p) => unread.has(p.id)).map((p) => p.path));
      for (const [i, pair] of all.entries()) {
        try {
          if (unread.has(pair.id)) {
            // Ni retiré du jeu, ni mis à la corbeille au Studio : la paire reprend quand son type est lu de nouveau.
            pair.updatedAt = HELD;
            keep.push(pair);
            report(problems, `Studio brief ${set}/${pair.path}: its Studio document now has a type this Runtime does not read; the file is kept and no longer synced.`);
            continue;
          }
          // Son type est lu de nouveau, mais un autre document a pris son titre entre-temps : le fichier attend.
          if (pair.updatedAt === HELD && twins.has(pair.id)) {
            keep.push(pair);
            continue;
          }
          const doc = docs.get(pair.id);
          const local = files.get(pair.path);
          // Un changement se juge sur le corps ; l'en-tête seul (effacé, abîmé, recopié, ou jamais écrit) se réécrit.
          const localChanged = local === undefined || local.body !== (pair.body ?? pair.hash);
          const headerStale = local !== undefined && !localChanged && (local.hash !== pair.hash || pair.body === undefined);
          if (doc === undefined) {
            // À la corbeille ou sorti du dossier : le fichier part, sauf s'il a
            // changé dans le jeu (il sera recréé au Studio, ou dit et gardé
            // si un document non lu a son chemin : rien ne se perd).
            if (local !== undefined && !localChanged && await removeFile(pair.path, local.hash) === undefined) keep.push(pair);
            continue;
          }
          if (held.has(doc.path)) {
            keep.push(pair);
            report(problems, `Studio brief ${set}/${pair.path}: its Studio document now has the title of ${set}/${doc.path}, already synced with another document; it is no longer synced until one is renamed.`);
            continue;
          }
          const textChanged = doc.updatedAt !== pair.updatedAt;
          const studioChanged = textChanged || doc.propertiesRevision !== pair.propertiesRevision;
          if (local === undefined) {
            if (!studioChanged) {
              await api(`specs/${pair.id}`, { method: "DELETE" });
              docs.delete(pair.id);
              continue;
            }
            // Retiré du jeu mais changé au Studio : le Studio l'emporte.
            keep.push(pair);
            if (settled(doc)) {
              const n = await readDoc(pair.id);
              if (writable(n)) {
                const hash = await toSet(doc.path, n.document, files.get(doc.path)?.hash ?? null);
                if (hash) adopt(pair, n, hash, doc.path);
              }
            }
            continue;
          }
          keep.push(pair);
          // Le texte n'a changé que dans le jeu : il part ; la réponse porte les valeurs de colonne, changées ou non.
          if (!textChanged && localChanged && doc.path === pair.path) {
            await patch(pair, local);
            continue;
          }
          if (!studioChanged && doc.path === pair.path) {
            // Par lots aussi : une base entière peut avoir perdu ses en-têtes ; le relevé garde ce qui reste.
            if (headerStale && mayReread()) await refresh(pair, local);
            continue;
          }
          if (!settled(doc) || (!localChanged && emptyAt.get(pair.id) === doc.updatedAt)) continue;
          // Des valeurs ou un chemin changés, sur toute une base peut-être : par lots, sans retenir un texte.
          if (!textChanged && !localChanged && !exchanged(pair, doc) && !mayReread()) continue;
          const n = await readDoc(pair.id);
          if (n.revision === pair.revision && doc.path === pair.path) {
            pair.updatedAt = n.updatedAt;
            if (localChanged) await patch(pair, local);
            else if (headerStale || n.propertiesRevision !== pair.propertiesRevision) await rewrite(pair, local, n);
            continue;
          }
          if (localChanged) {
            // Les deux textes rendus égaux : la paire reprend, et le fichier prend l'en-tête.
            if (sameBody(n, local, pair.path) && doc.path === pair.path) await rewrite(pair, local, n);
            else conflict(pair.path);
            continue;
          }
          if (!writable(n)) {
            emptyAt.set(pair.id, n.updatedAt);
            continue;
          }
          if (doc.path !== pair.path) {
            // Renommé ou déplacé au Studio : le fichier change de chemin.
            const hash = await toSet(doc.path, n.document, files.get(doc.path)?.hash ?? null);
            if (!hash) continue;
            await removeFile(pair.path, local.hash);
            adopt(pair, n, hash, doc.path);
          } else {
            const hash = await toSet(pair.path, n.document, local.hash);
            if (hash) adopt(pair, n, hash);
          }
        } catch (e) {
          if (!keep.includes(pair)) keep.push(pair);
          if (fatal(e)) throw e;
          failed(pair.path, e);
        } finally {
          state.pairs = [...keep, ...all.slice(i + 1)];
          save();
        }
      }

      const pairedIds = new Set(state.pairs.map((p) => p.id));
      const pairedPaths = new Set(state.pairs.map((p) => p.path));
      // Les documents nouveaux du Studio.
      const waiting = [...docs.values()].filter((doc) => !pairedIds.has(doc.id)).sort((a, b) => (lastRead.get(a.id) ?? 0) - (lastRead.get(b.id) ?? 0));
      for (const doc of waiting) {
        try {
          if (pairedPaths.has(doc.path)) {
            report(problems, `Studio brief ${set}/${doc.path}: another Studio document is already synced with this file.`);
            continue;
          }
          pairedPaths.add(doc.path);
          const local = files.get(doc.path);
          if (local === undefined && (!settled(doc) || emptyAt.get(doc.id) === doc.updatedAt)) continue;
          if (!mayReadNew()) continue;
          lastRead.set(doc.id, ++reads);
          if (local !== undefined) {
            // Des deux côtés sans relevé (la première passe) : jamais une copie.
            // Le relevé perdu se retrouve par le chemin, jamais par le `studio-id` du fichier.
            const n = await readDoc(doc.id);
            if (sameBody(n, local, doc.path)) {
              const pair: Pair = { id: doc.id, path: doc.path, revision: n.revision, updatedAt: n.updatedAt, hash: UNWRITTEN, body: local.body };
              state.pairs.push(pair);
              await rewrite(pair, local, n);
            } else conflict(doc.path);
          } else {
            const n = await readDoc(doc.id);
            if (!writable(n)) {
              emptyAt.set(doc.id, n.updatedAt);
              continue;
            }
            const hash = await toSet(doc.path, n.document, null);
            if (hash) state.pairs.push({ id: doc.id, path: doc.path, revision: n.revision, updatedAt: n.updatedAt, hash, body: sha(n.body), ...valuesOf(n) });
          }
        } catch (e) {
          if (fatal(e)) throw e;
          failed(doc.path, e);
        } finally {
          save();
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
          nodes.push({ id, parentId, kind: "folder", read: true, title, updatedAt: new Date(clock()).toISOString() });
        }
        folders.set(dir, id);
        return id;
      };
      // Un fichier reçu (`screen.png`) ne réserve pas `screen.png.md` : il a son propre chemin. Un brief devenu `file` sous
      // un titre ordinaire garde le sien.
      const receivedFile = (id: string, path: string) => fileIds.has(id) && isBriefFilePath(path.slice(0, -".md".length));
      const unreadPaths = new Set([...unread].filter(([id, path]) => path !== null && !receivedFile(id, path)).map(([, path]) => path));
      for (const [path, local] of files) {
        if (pairedPaths.has(path)) continue;
        if (unreadPaths.has(path)) {
          // Peut-être son fichier d'avant, dont le relevé s'est perdu : jamais une copie.
          report(problems, `Studio brief ${set}/${path}: a Studio document of a type this Runtime does not read has this title; rename one to sync the file.`);
          continue;
        }
        try {
          const cut = path.lastIndexOf("/");
          const title = path.slice(cut + 1, -".md".length);
          if (tooBig(path, local)) continue;
          if (title === "" || title.length > TITLE_MAX) {
            report(problems, `Studio brief ${set}/${path}: its name cannot be a Studio title (1 to 200 characters).`);
            continue;
          }
          await ensureFormat();
          const parentId = await folderOf(cut === -1 ? "" : path.slice(0, cut));
          // La commande est gardée avant l'envoi : une réponse perdue se rejoue.
          // Le fichier part entier : sans en-tête, il est tout entier un corps ; un en-tête recopié d'un autre brief
          // est ignoré par le Studio, qui crée un document neuf (un brief, où qu'il soit rangé).
          const pending: Pending = {
            path, hash: local.hash, bodyHash: local.body, key: randomUUID(),
            body: { kind: "document", docType: "brief", title, document: documentToSend(local.text), parentId },
          };
          state.pending.push(pending);
          save();
          const raw = await api(`backlogs/${backlog}/specs`, { method: "POST", data: pending.body }, pending.key);
          const r = created(raw);
          state.pending = state.pending.filter((x) => x !== pending);
          const pair: Pair = { ...r, path, hash: UNWRITTEN, body: local.body };
          state.pairs.push(pair);
          save();
          // Le fichier reçoit son en-tête en retour.
          const now = await written(raw, r.id);
          if (now.revision === pair.revision) await rewrite(pair, local, now);
        } catch (e) {
          if (fatal(e)) throw e;
          failed(path, e);
        } finally {
          save();
        }
      }
      // Les fichiers en dernier : aucun de leurs échecs ne retient un brief.
      for (const message of unreceived) report(problems, message);
      await received.sync(studioFiles, {
        api, report: (message) => report(problems, message), ...(signal && { signal }),
        bytes: (path, size) => studioBytes(new URL(`/api/v1/${path}`, origin), token, dated, size, signal, "Brief sync"),
      });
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
