import { existsSync, mkdirSync, readdirSync, readFileSync, linkSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { checkDependsOn } from "../../../../shared/src/ticket/depends.ts";
import { studioId, studioKey, studioOrigin, type StudioSource } from "../../../../shared/src/ticket/studio-source.ts";
import { StudioOutbox, outboxFolder } from "../studio/outbox.ts";
import type { Connector } from "./connector.ts";
import { formatDocument, parseDocument } from "./header.ts";
import {
  ConnectorError,
  ConnectorNotFound,
  isBranchBase,
  isCommentId,
  isCoverLine,
  isExecutorName,
  isGesture,
  isLabel,
  isRank,
  isRepoName,
  isSeq,
  isSprint,
  isStudioView,
  isSubtaskId,
  isTicketId,
  isTitle,
  parseComment,
  parseMission,
  parseOptions,
  parsePreparation,
  parseRequest,
  parseRevision,
  parseRun,
  parseSubtask,
  parseTicket,
  PREPARATION_PHASES,
  REVISION_FILES,
  RUN_KINDS,
  RUN_OUTCOMES,
} from "../../../../shared/src/ticket/model.ts";
import type { Comment, MissionFile, Preparation, Problem, Repo, Request, Revision, RevisionFile, Run, SplitItem, Sprint, StudioView, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";

// Au-delà, un fichier n'est pas chargé : une base qui enfle ne doit pas
// épuiser la mémoire de la forge.
const MAX_BYTES = 1024 * 1024;

// Un entier décimal devient un nombre ; toute autre valeur reste une chaîne,
// que le parseur du modèle refuse.
const num = (v: string | undefined): number | string | undefined => (v !== undefined && /^[0-9]+$/.test(v) ? Number(v) : v);
// Une valeur vide est `null` ; une clé absente reste `undefined` (refusée).
const orNull = (v: string | undefined): string | null | undefined => (v === "" ? null : v);
// Un champ venu avec le lot 3 de #240 : absent d'un enregistrement d'avant, il vaut null.
const newer = (v: string | undefined): string | null => (v === undefined || v === "" ? null : v);

// Le sprint et le rang qu'écrit le pont du Studio (`studio-sprint`, `studio-sprint-state`,
// `studio-rank`) : absents, le ticket n'en dit rien ; vides, il n'est dans aucun sprint.
function planningOf(fields: Record<string, string>): Pick<Ticket, "sprint" | "rank"> {
  const out: Pick<Ticket, "sprint" | "rank"> = {};
  if (fields["studio-sprint"] !== undefined) {
    out.sprint = fields["studio-sprint"] === "" ? null : { name: fields["studio-sprint"], state: fields["studio-sprint-state"] ?? "" };
  }
  if (fields["studio-rank"] !== undefined) out.rank = newer(fields["studio-rank"]);
  return out;
}
export type StudioPlanning = { sprint: Sprint | null; rank: string | null };
// Une ligne `studio-` de l'en-tête qu'a rendu le Studio, copiée dans ticket.md.
export type StudioLine = [key: string, value: string];
const STUDIO_LINE = /^studio-[a-z-]+$/;

// Ce que le Studio dit de la tâche (lignes `studio-key`, `studio-title`, `studio-priority`, `studio-status`), pour que
// le Pilote voie l'écart avec la copie du runtime. Un reflet : une ligne illisible vaut null, jamais un ticket illisible.
function studioViewOf(fields: Record<string, string>): Pick<Ticket, "studio"> {
  const view = { key: fields["studio-key"], title: null, priority: null, status: null, ...studioStateOf(fields) };
  return isStudioView(view) ? { studio: view } : {};
}
function studioStateOf(fields: Record<string, string>): Partial<StudioView> {
  const out: Partial<StudioView> = {};
  const title = fields["studio-title"];
  if (title !== undefined && isStudioView({ key: "AA-1", title, priority: null, status: null })) out.title = title;
  if (/^[0-4]$/.test(fields["studio-priority"] ?? "")) out.priority = Number(fields["studio-priority"]);
  try {
    const { name, category } = JSON.parse(fields["studio-status"] ?? "") as { name?: unknown; category?: unknown };
    const status = { name, category } as StudioView["status"];
    if (isStudioView({ key: "AA-1", title: null, priority: null, status })) out.status = status;
  } catch { /* absente ou illisible : null */ }
  return out;
}
// L'heure de modification d'un fichier, en ISO 8601.
const mtimeOf = (path: string): string => new Date(statSync(path).mtimeMs).toISOString();

// Les sous-tâches d'un découpage dans un seul fichier (#240, lot 4) : chacune
// ouvre par `=== item <k>`, puis son en-tête (`repository`, `title`, une ligne
// `cover` par point couvert), une ligne vide et son texte. Une ligne d'un texte
// qui commence par `=== item ` (derrière des barres obliques inverses) prend une
// barre de plus à l'écriture et en perd une à la lecture : le texte revient à l'octet.
const ITEM_LINE = /^\\*=== item /;
const escapeItemText = (t: string): string => t.split("\n").map((l) => (ITEM_LINE.test(l) ? `\\${l}` : l)).join("\n");
const unescapeItemText = (t: string): string => t.split("\n").map((l) => (/^\\+=== item /.test(l) ? l.slice(1) : l)).join("\n");

function formatItems(items: SplitItem[]): string {
  return items.map((it, i) => {
    const head = [
      `=== item ${i + 1}`, `repository: ${it.repository}`, `title: ${it.title}`, ...it.covers.map((c) => `cover: ${c}`),
      // Le sort d'une sous-tâche dans une version du plan d'un ticket parti (T-146) ; absents d'une version d'avant.
      ...(it.subtask === undefined ? [] : [`subtask: ${it.subtask}`, `fate: ${it.fate}`]),
    ];
    // Chaque texte est suivi d'un saut de ligne que la lecture retire.
    return `${head.join("\n")}\n\n${escapeItemText(it.text)}\n`;
  }).join("");
}

function parseItems(body: string, path: string): unknown[] {
  const bad = (why: string): never => {
    throw new ConnectorError(`${path}: ${why}`);
  };
  const lines = body.split("\n");
  if (!/^=== item [1-9][0-9]*$/.test(lines[0] ?? "")) bad("a split starts with a line \"=== item 1\"");
  const out: unknown[] = [];
  let i = 0;
  while (i < lines.length && /^=== item [1-9][0-9]*$/.test(lines[i]!)) {
    i++;
    const fields: Record<string, string> = {};
    const covers: string[] = [];
    for (; i < lines.length && lines[i] !== ""; i++) {
      // `[^\n]`, comme header.ts : `.` ne prend pas U+2028 ni U+2029, qu'un titre peut tenir.
      const m = /^([a-z][a-z-]*): ([^\n]*)$/.exec(lines[i]!);
      if (!m) bad(`item ${out.length + 1}: header line is not "key: value"`);
      if (m![1] === "cover") covers.push(m![2]!);
      else if (Object.hasOwn(fields, m![1]!)) bad(`item ${out.length + 1}: header key repeated: ${m![1]}`);
      else fields[m![1]!] = m![2]!;
    }
    i++; // la ligne vide
    const start = i;
    while (i < lines.length && !/^=== item [1-9][0-9]*$/.test(lines[i]!)) i++;
    // Avant l'item suivant, le saut de ligne qui suit le texte est celui que
    // la coupure en lignes a mangé ; le dernier va jusqu'à la fin et perd le sien.
    let text = lines.slice(start, i).join("\n");
    if (i >= lines.length) text = text.replace(/\n$/, "");
    out.push({
      repository: fields.repository, title: fields.title, text: unescapeItemText(text), covers,
      ...(fields.subtask === undefined ? {} : { subtask: fields.subtask, fate: fields.fate }),
    });
  }
  return out;
}

// Lit un fichier après avoir vérifié sa taille.
function readText(path: string): string {
  if (statSync(path).size > MAX_BYTES) throw new ConnectorError(`${path}: file is over 1 MiB`);
  return readFileSync(path, "utf8");
}

function readDocument(path: string): { fields: Record<string, string>; body: string } {
  return parseDocument(readText(path));
}

// `name:base, name:base` ; chaque paire se coupe au PREMIER « : » (une base
// peut valoir `stack:T-2`, un nom de dépôt ne contient jamais « : »).
function parseRepositories(value: string | undefined): unknown {
  if (value === undefined) return undefined;
  if (value === "") return [];
  return value.split(", ").map((pair) => {
    const colon = pair.indexOf(":");
    return colon === -1 ? { name: pair, base: "" } : { name: pair.slice(0, colon), base: pair.slice(colon + 1) };
  });
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (e) {
    // Un dossier absent est vide ; toute autre erreur (droits, E/S) se signale.
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw new ConnectorError(`cannot read ${dir}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const idNumber = (id: string): number => Number(id.slice(id.lastIndexOf("-") + 1).split(".").pop());

const str = (v: number | null | string): string => (v === null ? "" : String(v));
const formatRepositories = (repos: Repo[]): string => repos.map((r) => `${r.name}:${r.base}`).join(", ");

// Réécrit un fichier par un fichier temporaire du même dossier (même
// système de fichiers, donc `renameSync` est atomique). Le nom commence par
// `.tmp-` : il ne passe aucune garde d'id, un reste de crash n'est jamais un
// enregistrement.
// Le suffixe est aléatoire : un pid se répète après un redémarrage (container).
// Le contenu est refusé au-delà de MAX_BYTES, la taille que `readText` accepte :
// un fichier plus gros serait écrit puis illisible.
function checkSize(path: string, content: string): void {
  if (Buffer.byteLength(content, "utf8") > MAX_BYTES) throw new ConnectorError(`${path}: content is over 1 MiB`);
}

function replaceFile(path: string, content: string): void {
  checkSize(path, content);
  const tmp = join(path, "..", `.tmp-${randomUUID()}`);
  writeFileSync(tmp, content, { flag: "wx" });
  renameSync(tmp, path);
}

// Prend `path` avec un contenu déjà complet : on écrit un fichier temporaire du
// même dossier, puis `linkSync` le publie sous son nom, atomiquement (EEXIST
// si le nom est pris). Jamais de fichier vide visible, même après un crash.
// Le temporaire créé par cet appel est retiré ensuite : la règle « rien n'est
// supprimé » vaut pour les enregistrements.
function claimFile(path: string, content: string): void {
  checkSize(path, content);
  const tmp = join(path, "..", `.tmp-${randomUUID()}`);
  writeFileSync(tmp, content, { flag: "wx" });
  try {
    linkSync(tmp, path);
  } finally {
    unlinkSync(tmp);
  }
}

const isExists = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === "EEXIST";

// Prend le premier numéro libre au-dessus du plus grand déjà présent ;
// `attempt(n)` crée l'objet et lève EEXIST si quelqu'un l'a pris entre-temps,
// auquel cas on recommence avec le numéro suivant.
function claimNext(highest: () => number, attempt: (n: number) => void): number {
  let n = highest() + 1;
  for (;;) {
    try {
      attempt(n);
      return n;
    } catch (e) {
      if (!isExists(e)) throw e;
      n = Math.max(n, highest()) + 1;
    }
  }
}

type Draft = Parameters<Connector["createTicket"]>[0];
// Only fixed diagnostics and validated local ticket IDs may reach the Studio channel.
export class StudioBaseError extends ConnectorError {}

export interface MarkdownBase extends Connector {
  studioTargets(origin: string): { ticket: string; source: StudioSource }[];
  studioOutbox(ticket: string, source: StudioSource, token: string): StudioOutbox;
  assertStudioTarget(ticket: string, source: StudioSource): void;
  scanStudioImports(origin: string): { hasTicket(uuid: string): boolean; ticketOf(uuid: string): string | undefined; problems: string[] };
  // Les lignes `studio-` d'une tâche importée (son sprint, son rang, son état dans le
  // Studio), telles que le Studio les rend à chaque lecture de l'epic : elles
  // remplacent celles de ticket.md, `studio-origin` à part, qui reste celle de la
  // configuration. ticket.md ne change que si elles ont changé, et garde alors sa
  // date : ce n'est pas un changement du ticket.
  setStudioHeader(origin: string, ticket: string, uuid: string, lines: readonly StudioLine[]): boolean;
  // L'UUID décide, la clé suit : une tâche déjà importée revue sous une autre clé
  // (backlog renommé) met à jour la clé et le backlog enregistrés, ticket et reçu.
  setStudioKey(origin: string, ticket: string, uuid: string, key: string, backlog: string): boolean;
  // `lines` : l'en-tête reçu avec le détail de la tâche ; le ticket et son reçu le portent.
  importStudioTicket(source: StudioSource, draft: Draft, lines?: readonly StudioLine[]): string;
  resumeStudioTicket(origin: string, uuid: string): string | null;
  recoverStudioImports(origin: string): string[];
  // L'autre sens : un ticket local (le Pilote, un écran, la main) devient une
  // tâche du Studio. Sa commande de création est gardée avant l'envoi, sa clé
  // d'idempotence comprise, puis l'identité rendue rejoint le ticket.
  studioExportCandidates(origin: string, repository: string): string[];
  pendingStudioExports(origin: string): StudioExport[];
  prepareStudioExport(origin: string, ticket: string, body: Record<string, unknown>): StudioExport;
  adoptStudioTicket(ticket: string, source: StudioSource): void;
  // Un refus certain du Studio n'a rien créé : la commande gardée part.
  dropStudioExport(origin: string, ticket: string): void;
}

export type StudioExport = { ticket: string; key: string; body: Record<string, unknown> };

export function openMarkdownBase(dir: string, opts: { prefix?: string; now?: () => Date } = {}): MarkdownBase {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new ConnectorError(`ticket base ${dir} is not a folder`);
  const prefix = opts.prefix ?? "T";
  if (!isTicketId(`${prefix}-1`)) throw new ConnectorError(`invalid ticket prefix: ${JSON.stringify(prefix)}`);
  const now = opts.now ?? (() => new Date());
  const ticketDir = (id: string): string => {
    if (!isTicketId(id)) throw new ConnectorError(`invalid ticket id: ${JSON.stringify(id)}`);
    return join(dir, id);
  };

  // L'id lu dans l'en-tête doit être celui de l'emplacement du fichier.
  function same<T extends { id: string }>(record: T, expected: string, path: string): T {
    if (record.id !== expected) {
      throw new ConnectorError(`${path}: header id ${record.id} does not match its location (${expected})`);
    }
    return record;
  }

  // Un ticket inconnu est une ConnectorError pour toute opération, une lecture
  // de ses sous-tâches, demandes, commentaires ou fichiers de mission comprise
  // (le contrat, docs/connector.md) : jamais une liste vide.
  function requireTicket(id: string): void {
    if (!existsSync(join(ticketDir(id), "ticket.md"))) throw new ConnectorNotFound(`ticket not found: ${id}`);
  }

  // La ligne `chain` d'un en-tête : du JSON d'une ligne ; illisible, une erreur du ticket (jamais l'option posée).
  function chainOf(value: string, path: string, line = "chain"): unknown {
    try {
      return JSON.parse(value);
    } catch {
      throw new ConnectorError(`${path}: the ${line} line is not valid JSON`);
    }
  }

  // Les options d'un en-tête : du JSON d'une ligne ; illisible, une erreur du ticket (jamais une option cochée par défaut).
  function optionsOf(value: string, path: string): unknown {
    try {
      return JSON.parse(value);
    } catch {
      throw new ConnectorError(`${path}: the options line is not valid JSON`);
    }
  }

  function loadTicket(id: string): Ticket {
    const path = join(ticketDir(id), "ticket.md");
    requireTicket(id);
    const { fields, body } = readDocument(path);
    return same(parseTicket({
      id: fields.id,
      title: fields.title,
      description: body,
      status: fields.status,
      priority: num(fields.priority),
      repositories: parseRepositories(fields.repositories),
      updatedAt: lastChange(id),
      // Absentes d'un ticket d'avant (décision 80) : null.
      gesture: newer(fields.gesture), createdBy: newer(fields["created-by"]),
      // Ce que le pont du Studio sait de sa planification ; absents d'un ticket qui n'en vient pas.
      ...planningOf(fields),
      ...studioViewOf(fields),
      // Les tickets attendus (T-12) : `depends-on: T-3,T-5` ; absent, aucun.
      ...(fields["depends-on"] ? { dependsOn: fields["depends-on"].split(",") } : {}),
      // « Enchaîner » (T-134) : `chain: {"by":"…","at":"…"}` ; absent, l'option n'est pas posée.
      ...(fields.chain ? { chain: chainOf(fields.chain, path) } : {}),
      // « Faire passer maintenant » (T-134) : `pass: {"by":"…","at":"…","interrupted":{…}}` ; absent, pas de marque.
      ...(fields.pass ? { pass: chainOf(fields.pass, path, "pass") } : {}),
      // La pause du ticket (T-145) : `parked: {"by":"…","at":"…"}` ; absent, le ticket n'est pas en pause.
      ...(fields.parked ? { parked: chainOf(fields.parked, path, "parked") } : {}),
      // Le changement ouvert (T-146) : `changing: {"by":"…","at":"…","file":"spec","revision":2}` ; absent, aucun.
      ...(fields.changing ? { changing: chainOf(fields.changing, path, "changing") } : {}),
      // Le ticket annulé qu'il reprend (T-146) : `resumes: T-7` ; absent, il n'en reprend aucun.
      ...(fields.resumes ? { resumes: fields.resumes } : {}),
      // Les options cochées (T-133) : `options: {"launch":{"by":"…","at":"…"}}` ; absent, aucune.
      ...(fields.options ? { options: optionsOf(fields.options, path) } : {}),
    }), id, path);
  }

  // La date du dernier changement d'un ticket (#240, lot 3) : la plus récente
  // heure de modification de ses fichiers, ceux de ses dossiers compris. Un
  // changement à la main en est un ; un ticket d'avant l'a aussi. Un reste de
  // crash (`.tmp-`) ne compte pas.
  function lastChange(id: string): string {
    const top = ticketDir(id);
    let latest = 0;
    const look = (folder: string, depth: number): void => {
      for (const name of entries(folder)) {
        if (name.startsWith(".tmp-")) continue;
        const path = join(folder, name);
        // Un lien qui ne mène nulle part ne compte pas : il ne fait pas échouer la lecture.
        let st;
        try {
          st = statSync(path);
        } catch {
          continue;
        }
        if (st.isDirectory()) {
          if (depth === 0) look(path, 1);
        } else if (st.mtimeMs > latest) latest = st.mtimeMs;
      }
    };
    look(top, 0);
    return new Date(latest).toISOString();
  }

  const sortKey = (t: Ticket): number => (t.priority === 0 ? 5 : t.priority);

  function numbered(folder: string, suffix: string): { n: string; path: string }[] {
    const out: { n: string; path: string }[] = [];
    for (const name of entries(folder)) {
      if (!name.endsWith(suffix)) continue;
      const n = name.slice(0, -suffix.length);
      if (isSeq(n)) out.push({ n, path: join(folder, name) });
    }
    return out.sort((a, b) => Number(a.n) - Number(b.n));
  }

  function loadSubtasks(ticket: string): Subtask[] {
    return numbered(join(ticketDir(ticket), "subtasks"), ".md")
      .map(({ n, path }) => {
        const { fields, body } = readDocument(path);
        return same(parseSubtask({
          id: fields.id,
          ticket,
          repository: fields.repository,
          position: num(fields.position),
          rank: num(fields.rank),
          status: fields.status,
          kind: fields.kind,
          fixes: orNull(fields.fixes),
          reason: orNull(fields.reason),
          branch: orNull(fields.branch),
          pr: orNull(fields.pr),
          title: newer(fields.title),
          text: body,
        }), `${ticket}.${n}`, path);
      })
      .sort((a, b) => a.rank - b.rank);
  }

  function loadRequestFile(ticket: string, n: string): Request {
    const folder = join(ticketDir(ticket), "requests");
    const path = join(folder, `${n}.md`);
    const { fields, body } = readDocument(path);
    const answerPath = join(folder, `${n}.answer.md`);
    const answer = existsSync(answerPath) ? readText(answerPath) : null;
    // La réponse reste le texte brut de `<n>.answer.md`, qu'un humain peut écrire
    // à la main ; sa révision, son heure et son nom sont à côté (#240, lot 4).
    // Sans ce fichier, une réponse d'avant : révision 1, ni heure ni nom.
    const metaPath = join(folder, `${n}.answered.md`);
    const meta = answer !== null && existsSync(metaPath) ? readDocument(metaPath).fields : null;
    return same(parseRequest({
      id: fields.id,
      ticket,
      // Vide : une question du Pilote sur le ticket entier (#240, lot 4).
      subtask: newer(fields.subtask),
      text: body,
      recommended: orNull(fields.recommended),
      answer,
      // Une demande d'avant n'a pas d'`at` : son fichier, écrit une fois à son
      // ouverture et jamais réécrit (la réponse en est un autre), en a l'heure.
      at: newer(fields.at) ?? mtimeOf(path),
      context: newer(fields.context),
      ...(newer(fields.type) !== null && { type: newer(fields.type) }),
      revision: answer === null ? 0 : meta === null ? 1 : num(meta.revision),
      answeredAt: meta === null ? null : newer(meta.at),
      answeredBy: meta === null ? null : newer(meta.by),
    }), n, path);
  }

  function loadRequests(ticket: string): Request[] {
    return numbered(join(ticketDir(ticket), "requests"), ".md").map(({ n }) => loadRequestFile(ticket, n));
  }

  // Relit seulement le fichier qu'on vient d'écrire.
  function loadRequest(ticket: string, n: string): Request {
    if (!existsSync(join(ticketDir(ticket), "requests", `${n}.md`))) throw new ConnectorNotFound(`request not found: ${n}`);
    return loadRequestFile(ticket, n);
  }

  function loadComment(ticket: string, id: string): Comment {
    const path = join(ticketDir(ticket), "comments", `${id}.md`);
    if (!existsSync(path)) throw new ConnectorNotFound(`comment not found: ${id}`);
    const { fields, body } = readDocument(path);
    return same(
      parseComment({
        id: fields.id, ticket, author: fields.author, kind: fields.kind, subtask: newer(fields.subtask), at: fields.at, text: body,
        gesture: newer(fields.gesture), by: newer(fields.by),
      }),
      id,
      path,
    );
  }

  function loadComments(ticket: string): Comment[] {
    const folder = join(ticketDir(ticket), "comments");
    const out: Comment[] = [];
    for (const name of entries(folder)) {
      const id = name.slice(0, -".md".length);
      if (!name.endsWith(".md") || !isCommentId(id)) continue;
      out.push(loadComment(ticket, id));
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  function readOrNull(ticket: string, file: string): string | null {
    const path = join(ticketDir(ticket), `${file}.md`);
    return existsSync(path) ? readText(path) : null;
  }

  // Les passages (#240, lot 3) : `runs/<n>.md`, un en-tête sans texte.
  function loadRun(ticket: string, n: string): Run {
    const path = join(ticketDir(ticket), "runs", `${n}.md`);
    if (!existsSync(path)) throw new ConnectorNotFound(`run not found: ${n}`);
    const { fields } = readDocument(path);
    return same(parseRun({
      id: fields.id, ticket, subtask: fields.subtask, executor: fields.executor, kind: fields.kind,
      startedAt: fields.started, endedAt: orNull(fields.ended), outcome: orNull(fields.outcome),
    }), n, path);
  }

  function loadRuns(ticket: string): Run[] {
    return numbered(join(ticketDir(ticket), "runs"), ".md").map(({ n }) => loadRun(ticket, n));
  }

  // La préparation d'un ticket sur un écran (#240, lot 4) : `preparation.md`, un en-tête sans texte.
  function loadPreparation(ticket: string): Preparation | null {
    const path = join(ticketDir(ticket), "preparation.md");
    if (!existsSync(path)) return null;
    const { fields } = readDocument(path);
    return parsePreparation({
      ticket, phase: fields.phase, at: fields.at, openedBy: newer(fields["opened-by"]),
      interviewEndedAt: newer(fields["interview-ended"]), pilotReadAt: newer(fields["pilot-read"]), pilotWroteAt: newer(fields["pilot-wrote"]),
    });
  }

  // Les versions : `revisions/<file>-<n>.md`, un en-tête, la note sur une ligne,
  // puis le texte d'une spec ou les sous-tâches d'un découpage.
  const REVISION_NAME = /^(spec|split)-([1-9][0-9]{0,8})\.md$/;
  function loadRevision(ticket: string, file: RevisionFile, n: number): Revision {
    const path = join(ticketDir(ticket), "revisions", `${file}-${n}.md`);
    if (!existsSync(path)) throw new ConnectorNotFound(`${file} version not found: ${n}`);
    const { fields, body } = readDocument(path);
    if (fields.revision !== String(n)) throw new ConnectorError(`${path}: header revision ${fields.revision} does not match its name (${n})`);
    const cut = body.indexOf("\n\n");
    const note = cut === -1 ? body.replace(/\n$/, "") : body.slice(0, cut);
    const rest = cut === -1 ? "" : body.slice(cut + 2);
    return parseRevision({
      ticket, file, revision: n, note, at: fields.at, approvedAt: newer(fields.approved), approvedBy: newer(fields.by), optionBy: newer(fields["option-by"]),
      text: file === "spec" ? rest : null, items: file === "split" ? parseItems(rest, path) : null,
    });
  }

  function loadRevisions(ticket: string): Revision[] {
    const found: { file: RevisionFile; n: number }[] = [];
    for (const name of entries(join(ticketDir(ticket), "revisions"))) {
      const m = REVISION_NAME.exec(name);
      if (m) found.push({ file: m[1] as RevisionFile, n: Number(m[2]) });
    }
    found.sort((a, b) => REVISION_FILES.indexOf(a.file) - REVISION_FILES.indexOf(b.file) || a.n - b.n);
    return found.map((r) => loadRevision(ticket, r.file, r.n));
  }

  function subtaskById(id: string): Subtask {
    if (!isSubtaskId(id)) throw new ConnectorError(`invalid sub-task id: ${JSON.stringify(id)}`);
    const found = loadSubtasks(id.slice(0, id.indexOf("."))).find((s) => s.id === id);
    if (!found) throw new ConnectorNotFound(`sub-task not found: ${id}`);
    return found;
  }

  // Réécrit l'en-tête d'une sous-tâche avec les champs changés, corps intact.
  function rewriteSubtask(id: string, change: Partial<Subtask>): Subtask {
    const s = parseSubtask({ ...subtaskById(id), ...change });
    const path = join(ticketDir(s.ticket), "subtasks", `${id.slice(id.indexOf(".") + 1)}.md`);
    // On part des lignes existantes : une ligne ajoutée à la main survit, l'ordre est gardé.
    const current = readDocument(path);
    const fields: Record<string, string> = { ...current.fields };
    for (const key of Object.keys(change) as (keyof Subtask)[]) fields[key] = str(s[key] as number | string | null);
    replaceFile(path, formatDocument(fields, current.body));
    return subtaskById(id);
  }

  function ticketDocument({ title, description, priority, repositories }: Draft, extra: Record<string, string>) {
    const { gesture, "created-by": by } = extra;
    if (title === "" || /[\r\n]/.test(title)) throw new ConnectorError("ticket title must be one non-empty line");
    if (gesture !== undefined && !isGesture(gesture)) throw new ConnectorError(`invalid gesture: ${JSON.stringify(gesture)}`);
    if (by !== undefined && !isLabel(by)) throw new ConnectorError("by must be one line of at most 64 bytes");
    for (const r of repositories) {
      if (!isRepoName(r.name)) throw new ConnectorError(`invalid repository name: ${JSON.stringify(r.name)}`);
      if (!isBranchBase(r.base)) throw new ConnectorError(`invalid base: ${JSON.stringify(r.base)}`);
    }
    // Le ticket complet passe par le parseur avant tout fichier.
    parseTicket({
      id: `${prefix}-1`, title, description, status: "todo", priority: priority ?? 0, repositories, updatedAt: now().toISOString(),
      gesture: gesture ?? null, createdBy: by ?? null,
    });
    const doc = (id: string) => formatDocument({
      id, title, status: "todo", priority: str(priority ?? 0), repositories: formatRepositories(repositories), ...extra,
    }, description);
    checkSize(dir, doc(`${prefix}-1`));
    return doc;
  }

  function reserveId(): string {
    const highest = () => entries(dir).reduce((max, name) =>
      name.startsWith(prefix + "-") && isTicketId(name) ? Math.max(max, idNumber(name)) : max, 0);
    const n = claimNext(highest, k => mkdirSync(ticketDir(`${prefix}-${k}`)));
    return `${prefix}-${n}`;
  }

  // Les lignes `studio-` reçues, vérifiées avant d'entrer dans un fichier : des clés `studio-`, jamais `studio-origin`,
  // l'identité de la tâche, et un sprint et un rang que la lecture du ticket accepte.
  function studioLines(lines: readonly StudioLine[], uuid: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of lines) {
      const [key, value] = line;
      if (!Array.isArray(line) || line.length !== 2 || typeof key !== "string" || typeof value !== "string" || !STUDIO_LINE.test(key) ||
          key === "studio-origin" || /[\r\n]/.test(value) || Object.hasOwn(out, key)) throw new ConnectorError("invalid Studio header line");
      out[key] = value;
    }
    if (out["studio-id"] !== uuid || !studioKey(out["studio-key"], out["studio-backlog"] ?? "")) throw new ConnectorError("invalid Studio header identity");
    const sprint = out["studio-sprint"] ?? "", rank = out["studio-rank"] ?? "";
    if (sprint !== "" && !isSprint({ name: sprint, state: out["studio-sprint-state"] ?? "" })) throw new ConnectorError("invalid Studio sprint");
    if (rank !== "" && !isRank(rank)) throw new ConnectorError("invalid Studio rank");
    return out;
  }

  const receipts = (origin: string) => join(dir, ".studio-imports", createHash("sha256").update(origin).digest("hex"));

  function publishReceipt(folder: string, uuid: string, content: string) {
    mkdirSync(folder, { recursive: true });
    try {
      claimFile(join(folder, uuid + ".md"), content);
    } catch (e) {
      if (!isExists(e)) throw e;
    }
  }

  // Vérifie toute la base avant la première écriture. L’index vit le temps d’un
  // tour de lecture, jusqu’à la prochaine pause. Un fichier Markdown restauré suffit.
  function studioImports(origin: string) {
    if (studioOrigin(origin) !== origin) throw new ConnectorError("invalid Studio origin");
    const known = new Map<string, string>();
    for (const name of entries(dir)) {
      if (!isTicketId(name)) continue;
      let fields: Record<string, string>;
      try {
        fields = readDocument(join(ticketDir(name), "ticket.md")).fields;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw new StudioBaseError(`Studio receipt: cannot verify ${name}/ticket.md. Repair the ticket to resume import.`);
      }
      const source = fields["studio-origin"];
      const uuid = fields["studio-id"];
      if (source === undefined && uuid === undefined) continue;
      if (source !== undefined && source !== origin) {
        throw new StudioBaseError(`${name} belongs to a different Studio origin. Restore the configured origin or select a separate Markdown base.`);
      }
      if (source !== origin || !studioId(uuid) || fields.id !== name || !studioKey(fields["studio-key"], fields["studio-backlog"] ?? "")) {
        throw new StudioBaseError(`Studio receipt: invalid provenance in ${name}/ticket.md. Repair the ticket to resume import.`);
      }
      if (known.has(uuid)) throw new StudioBaseError(`${known.get(uuid)} and ${name} have the same Studio identity. Reconcile the tickets to resume import.`);
      known.set(uuid, name);
    }
    const folder = receipts(origin);
    function resume(uuid: string): string | null {
      if (!studioId(uuid)) throw new ConnectorError("invalid Studio UUID");
      const path = join(folder, uuid + ".md");
      const existing = known.get(uuid);
      let receipt: string;
      try {
        receipt = readText(path);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        if (existing === undefined) return null;
        const restored = readText(join(ticketDir(existing), "ticket.md"));
        const { fields } = parseDocument(restored);
        if (fields.id !== existing || fields["studio-id"] !== uuid || fields["studio-origin"] !== origin) {
          throw new ConnectorError("changed Studio identity during receipt repair");
        }
        publishReceipt(folder, uuid, restored);
        receipt = readText(path); // en cas de concurrence, vérifier le gagnant
      }
      const { fields, body } = parseDocument(receipt);
      const id = fields.id;
      if (existing !== undefined && existing !== id) {
        throw new StudioBaseError(`Studio receipt for ${existing} names a different ticket. Reconcile the receipt and ticket.md to resume import.`);
      }
      if (!isTicketId(id) || fields["studio-id"] !== uuid ||
          fields["studio-origin"] !== origin || !studioKey(fields["studio-key"], fields["studio-backlog"] ?? "")) {
        throw new ConnectorError("invalid Studio receipt");
      }
      const target = join(ticketDir(id), "ticket.md");
      if (!existsSync(target)) {
        parseTicket({ id, title: fields.title, description: body, status: fields.status, priority: num(fields.priority),
          repositories: parseRepositories(fields.repositories), updatedAt: now().toISOString(),
          gesture: newer(fields.gesture), createdBy: newer(fields["created-by"]) });
        try {
          claimFile(target, receipt);
        } catch (e) {
          if (!isExists(e)) throw e;
        }
      }
      const ticket = readDocument(target).fields;
      if (ticket.id !== id || ticket["studio-id"] !== uuid || ticket["studio-origin"] !== origin) {
        throw new ConnectorError("ticket and Studio receipt disagree");
      }
      known.set(uuid, id);
      return id;
    }

    return {
      resume,
      known,
      hasTicket: (uuid: string) => known.has(uuid),
      recover() {
        const problems: string[] = [];
        const uuids = new Set(known.keys());
        for (const name of entries(folder)) {
          if (name.endsWith(".md")) uuids.add(name.slice(0, -3));
        }
        for (const uuid of uuids) {
          try {
            resume(uuid);
          } catch {
            problems.push(studioId(uuid) ? `Studio receipt ${uuid}: check the receipt and ticket.md in the Markdown base.`
              : "Studio import: invalid receipt filename in the Markdown base.");
          }
        }
        return problems;
      },
    };
  }

  const exportsOf = (origin: string) => join(dir, ".studio-exports", createHash("sha256").update(origin).digest("hex"));

  function readExport(origin: string, ticket: string): StudioExport | null {
    let raw: unknown;
    try {
      raw = JSON.parse(readText(join(exportsOf(origin), ticket + ".json")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new StudioBaseError(`Studio export of ${ticket}: unreadable pending export. Repair or remove it in .studio-exports.`);
    }
    const r = raw as Partial<StudioExport>;
    if (typeof raw !== "object" || raw === null || r.ticket !== ticket || typeof r.key !== "string" || !/^runtime-[0-9a-f-]{36}$/.test(r.key) ||
        typeof r.body !== "object" || r.body === null || Array.isArray(r.body)) {
      throw new StudioBaseError(`Studio export of ${ticket}: invalid pending export. Repair or remove it in .studio-exports.`);
    }
    return { ticket, key: r.key, body: r.body };
  }

  function provenance(ticket: string): StudioSource | null {
    requireTicket(ticket);
    const f = readDocument(join(ticketDir(ticket), "ticket.md")).fields;
    const origin = f["studio-origin"], id = f["studio-id"], key = f["studio-key"], backlog = f["studio-backlog"];
    return f.id === ticket && origin && studioOrigin(origin) === origin && studioId(id) && studioKey(key, backlog)
      ? { origin, id, key, backlog } : null;
  }

  function checkSource(ticket: string, source: StudioSource) {
    const current = provenance(ticket);
    if (!current || current.origin !== source.origin || current.id !== source.id ||
        current.key !== source.key || current.backlog !== source.backlog) {
      throw new StudioBaseError("Studio publication: ticket provenance changed.");
    }
  }

  function listAll(status?: Ticket["status"][]): { tickets: Ticket[]; problems: Problem[] } {
    const tickets: Ticket[] = [];
    const problems: Problem[] = [];
    for (const name of entries(dir)) {
      if (!isTicketId(name) || !existsSync(join(dir, name, "ticket.md"))) continue;
      try {
        const t = loadTicket(name);
        if (!status || status.includes(t.status)) tickets.push(t);
      } catch (e) {
        problems.push({ id: name, message: e instanceof Error ? e.message : String(e) });
      }
    }
    tickets.sort((a, b) => sortKey(a) - sortKey(b) || idNumber(a.id) - idNumber(b.id));
    return { tickets, problems };
  }

  return {
    studioTargets(origin) {
      const imports = studioImports(origin);
      return [...imports.known.values()].map(ticket => ({ ticket, source: provenance(ticket)! }));
    },
    assertStudioTarget(ticket, source) {
      const receipt = readDocument(join(receipts(source.origin), source.id + ".md")).fields;
      if (studioImports(source.origin).known.get(source.id) !== ticket || receipt.id !== ticket ||
          receipt["studio-id"] !== source.id || receipt["studio-origin"] !== source.origin)
        throw new StudioBaseError("Studio publication: check the import receipt.");
      checkSource(ticket, source);
    },
    studioOutbox(ticket, source, token) {
      checkSource(ticket, source);
      const box = new StudioOutbox(outboxFolder(dir, ticket, source));
      try {
        box.migrate(token);
        box.transaction(() => {
          const requests = loadRequests(ticket);
          box.capture(loadTicket(ticket), requests, () => loadSubtasks(ticket), id =>
            mtimeOf(join(ticketDir(ticket), "requests", id + ".answer.md")), mtimeOf(join(ticketDir(ticket), "ticket.md")), token);
        });
        return box;
      } catch (error) { box.db.close(); throw error; }
    },
    scanStudioImports(origin) {
      const imports = studioImports(origin);
      return { hasTicket: imports.hasTicket, ticketOf: (uuid: string) => imports.known.get(uuid), problems: imports.recover() };
    },
    resumeStudioTicket: (origin, uuid) => studioImports(origin).resume(uuid),
    setStudioHeader(origin, ticket, uuid, lines) {
      if (!isTicketId(ticket) || !studioId(uuid)) throw new ConnectorError("invalid Studio header target");
      const received = studioLines(lines, uuid);
      const path = join(ticketDir(ticket), "ticket.md");
      requireTicket(ticket);
      const current = readDocument(path);
      // Le ticket doit être celui de cette tâche, sous cette origine et cette clé (setStudioKey tient la clé, reçu compris).
      if (current.fields["studio-id"] !== uuid || current.fields["studio-origin"] !== origin ||
          current.fields["studio-key"] !== received["studio-key"] || current.fields["studio-backlog"] !== received["studio-backlog"]) {
        throw new StudioBaseError("Studio header: the ticket's provenance changed.");
      }
      // Les lignes du runtime et `studio-origin` restent à leur place ; une ligne `studio-` que le Studio ne rend plus part.
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(current.fields)) {
        if (!STUDIO_LINE.test(key) || key === "studio-origin") next[key] = value;
        else if (Object.hasOwn(received, key)) next[key] = received[key]!;
      }
      Object.assign(next, received);
      if (JSON.stringify(Object.entries(next)) === JSON.stringify(Object.entries(current.fields))) return false;
      // La date d'un ticket est celle de ses fichiers (lastChange). Les lignes `studio-` sont un reflet du Studio : les
      // recopier, à la première passe comme aux suivantes, n'est pas un changement du ticket, et le fichier garde sa date.
      const { atimeMs, mtimeMs } = statSync(path);
      replaceFile(path, formatDocument(next, current.body));
      utimesSync(path, atimeMs / 1000, mtimeMs / 1000);
      return true;
    },
    setStudioKey(origin, ticket, uuid, key, backlog) {
      if (!isTicketId(ticket) || !studioId(uuid) || !studioKey(key, backlog)) throw new ConnectorError("invalid Studio key target");
      const path = join(ticketDir(ticket), "ticket.md");
      requireTicket(ticket);
      const current = readDocument(path);
      if (current.fields["studio-id"] !== uuid || current.fields["studio-origin"] !== origin) {
        throw new StudioBaseError("Studio key: the ticket's provenance changed.");
      }
      const next = { "studio-key": key, "studio-backlog": backlog };
      let changed = false;
      // Le reçu d'abord : un arrêt entre les deux écritures laisse le ticket à
      // l'ancienne clé, et la passe suivante reprend. Le reçu garde la même
      // identité, sans quoi une restauration du ticket redonnerait l'ancienne clé.
      const receipt = join(receipts(origin), uuid + ".md");
      if (existsSync(receipt)) {
        const r = readDocument(receipt);
        if (r.fields["studio-id"] === uuid && r.fields.id === ticket &&
            Object.entries(next).some(([k, v]) => r.fields[k] !== v)) {
          replaceFile(receipt, formatDocument({ ...r.fields, ...next }, r.body));
          changed = true;
        }
      }
      if (Object.entries(next).some(([k, v]) => current.fields[k] !== v)) {
        replaceFile(path, formatDocument({ ...current.fields, ...next }, current.body));
        changed = true;
      }
      return changed;
    },
    recoverStudioImports(origin) {
      try {
        return studioImports(origin).recover();
      } catch (e) {
        if (e instanceof StudioBaseError) return [e.message];
        throw e;
      }
    },
    studioExportCandidates(origin, repository) {
      // Vérifie aussi qu'aucun ticket ne vient d'une autre origine.
      studioImports(origin);
      const out: string[] = [];
      for (const name of entries(dir)) {
        if (!isTicketId(name) || !existsSync(join(dir, name, "ticket.md"))) continue;
        const { fields } = readDocument(join(ticketDir(name), "ticket.md"));
        if (fields["studio-id"] !== undefined || fields["studio-origin"] !== undefined) continue;
        if (fields.status === "done" || fields.status === "cancelled") continue;
        const repos = parseRepositories(fields.repositories);
        if (!Array.isArray(repos) || !repos.some((r) => (r as Repo).name === repository)) continue;
        if (readExport(origin, name) !== null) continue;
        out.push(name);
      }
      return out.sort((a, b) => idNumber(a) - idNumber(b));
    },
    pendingStudioExports(origin) {
      return entries(exportsOf(origin)).filter((n) => n.endsWith(".json") && isTicketId(n.slice(0, -5)))
        .map((n) => readExport(origin, n.slice(0, -5))!).sort((a, b) => idNumber(a.ticket) - idNumber(b.ticket));
    },
    prepareStudioExport(origin, ticket, body) {
      requireTicket(ticket);
      const folder = exportsOf(origin);
      mkdirSync(folder, { recursive: true });
      try {
        claimFile(join(folder, ticket + ".json"), `${JSON.stringify({ ticket, key: `runtime-${randomUUID()}`, body })}\n`);
      } catch (e) {
        if (!isExists(e)) throw e;
      }
      // La commande gardée l'emporte : un rejeu doit renvoyer les mêmes champs.
      return readExport(origin, ticket)!;
    },
    adoptStudioTicket(ticket, source) {
      const { origin, id: uuid, backlog, key } = source;
      if (studioOrigin(origin) !== origin || !studioId(uuid) || !studioKey(key, backlog)) throw new ConnectorError("invalid Studio source");
      const imports = studioImports(origin);
      const other = imports.known.get(uuid);
      if (other !== undefined && other !== ticket) {
        throw new StudioBaseError(`${other} and ${ticket} have the same Studio identity. Reconcile the tickets to resume import.`);
      }
      const path = join(ticketDir(ticket), "ticket.md");
      requireTicket(ticket);
      const current = readDocument(path);
      if (other === undefined) {
        if (current.fields["studio-id"] !== undefined || current.fields["studio-origin"] !== undefined) {
          throw new StudioBaseError(`Studio export of ${ticket}: the ticket already has a Studio identity.`);
        }
        replaceFile(path, formatDocument({ ...current.fields, "studio-id": uuid, "studio-origin": origin, "studio-backlog": backlog, "studio-key": key }, current.body));
      }
      publishReceipt(receipts(origin), uuid, readText(path));
      // Le ticket, puis son reçu, puis seulement la commande retirée : un arrêt
      // entre deux laisse une commande que le rejeu adopte de nouveau.
      if (studioImports(origin).resume(uuid) !== ticket) throw new ConnectorError("ticket and Studio receipt disagree");
      try { unlinkSync(join(exportsOf(origin), ticket + ".json")); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    },
    dropStudioExport(origin, ticket) {
      if (!isTicketId(ticket)) throw new ConnectorError(`invalid ticket id: ${JSON.stringify(ticket)}`);
      try { unlinkSync(join(exportsOf(origin), ticket + ".json")); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    },
    importStudioTicket({ origin, id: uuid, backlog, key }, draft, lines = []) {
      if (!studioId(uuid) || !studioKey(key, backlog)) throw new ConnectorError("invalid Studio source");
      const received = lines.length === 0 ? {} : studioLines(lines, uuid);
      if (lines.length > 0 && (received["studio-key"] !== key || received["studio-backlog"] !== backlog)) throw new ConnectorError("invalid Studio header identity");
      // La lecture du détail ou de la branche peut avoir laissé le temps de
      // restaurer des tickets. Refaire la vérification juste avant l’allocation.
      const imports = studioImports(origin);
      const old = imports.resume(uuid);
      if (old !== null) return old;
      // L'origine vient de la configuration ; les autres lignes `studio-` sont celles du Studio, dans son ordre.
      const doc = ticketDocument(draft, { "studio-origin": origin, ...received, "studio-id": uuid, "studio-backlog": backlog, "studio-key": key });
      const folder = receipts(origin);
      mkdirSync(folder, { recursive: true });
      const id = reserveId();
      publishReceipt(folder, uuid, doc(id));
      return imports.resume(uuid)!;
    },
    async listTickets({ status }) {
      return listAll(status);
    },
    async getTicket({ id }) {
      return loadTicket(id);
    },
    async listSubtasks({ ticket }) {
      requireTicket(ticket);
      return loadSubtasks(ticket);
    },
    async listRequests({ ticket, open }) {
      requireTicket(ticket);
      const all = loadRequests(ticket);
      return open ? all.filter((r) => r.answer === null) : all;
    },
    async listComments({ ticket, after }) {
      requireTicket(ticket);
      const all = loadComments(ticket).filter((c) => after === undefined || c.id > after);
      return { comments: all, cursor: all.length ? all[all.length - 1].id : (after ?? null) };
    },
    async readMission({ ticket }) {
      requireTicket(ticket);
      const read = (file: string): string | null => {
        const path = join(ticketDir(ticket), `${file}.md`);
        return existsSync(path) ? readText(path) : null;
      };
      return parseMission({ spec: read("spec"), answers: read("answers"), split: read("split") });
    },
    async createTicket({ gesture, by, ...draft }) {
      const doc = ticketDocument(draft, {
        ...(gesture != null ? { gesture } : {}), ...(by != null ? { "created-by": by } : {}),
      });
      const id = reserveId();
      replaceFile(join(ticketDir(id), "ticket.md"), doc(id));
      return loadTicket(id);
    },
    async setTicketStatus({ id, status }) {
      const t = parseTicket({ ...loadTicket(id), status });
      const path = join(ticketDir(id), "ticket.md");
      // Les lignes d'en-tête existantes sont gardées ; seul le statut change.
      const current = readDocument(path);
      replaceFile(path, formatDocument({ ...current.fields, status: t.status }, current.body));
      return loadTicket(id);
    },
    async setTicketDependsOn({ id, dependsOn }) {
      loadTicket(id);
      if (!Array.isArray(dependsOn) || new Set(dependsOn).size !== dependsOn.length || !dependsOn.every(isTicketId)) {
        throw new ConnectorError("dependsOn must be a list of ticket ids, without duplicates");
      }
      checkDependsOn(id, dependsOn, listAll().tickets);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { "depends-on": _old, ...keep } = current.fields;
      replaceFile(path, formatDocument({ ...keep, ...(dependsOn.length > 0 ? { "depends-on": dependsOn.join(",") } : {}) }, current.body));
      return loadTicket(id);
    },
    async setTicketChain({ id, chain }) {
      loadTicket(id);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { chain: _old, ...keep } = current.fields;
      // Validé comme à la lecture : un auteur d'une ligne, une date ISO.
      const stamp = chain === null ? null : parseTicket({ ...loadTicket(id), chain }).chain!;
      replaceFile(path, formatDocument({ ...keep, ...(stamp === null ? {} : { chain: JSON.stringify(stamp) }) }, current.body));
      return loadTicket(id);
    },
    async setTicketParked({ id, parked }) {
      loadTicket(id);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { parked: _old, ...keep } = current.fields;
      // Validé comme à la lecture : un auteur d'une ligne et une date ISO.
      const stamp = parked === null ? null : parseTicket({ ...loadTicket(id), parked }).parked!;
      replaceFile(path, formatDocument({ ...keep, ...(stamp === null ? {} : { parked: JSON.stringify(stamp) }) }, current.body));
      return loadTicket(id);
    },
    async setTicketChanging({ id, changing }) {
      loadTicket(id);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { changing: _old, ...keep } = current.fields;
      // Validé comme à la lecture.
      const stamp = changing === null ? null : parseTicket({ ...loadTicket(id), changing }).changing!;
      replaceFile(path, formatDocument({ ...keep, ...(stamp === null ? {} : { changing: JSON.stringify(stamp) }) }, current.body));
      return loadTicket(id);
    },
    async setTicketResumes({ id, resumes }) {
      loadTicket(id);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { resumes: _old, ...keep } = current.fields;
      // Validé comme à la lecture : un numéro de ticket, jamais le ticket lui-même.
      if (resumes !== null && (resumes === id || !isTicketId(resumes))) throw new ConnectorError("resumes must be the number of another ticket");
      replaceFile(path, formatDocument({ ...keep, ...(resumes === null ? {} : { resumes }) }, current.body));
      return loadTicket(id);
    },
    async setTicketPass({ id, pass }) {
      loadTicket(id);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { pass: _old, ...keep } = current.fields;
      // Validé comme à la lecture : un auteur d'une ligne, une date ISO, une mission interrompue bien formée.
      const stamp = pass === null ? null : parseTicket({ ...loadTicket(id), pass }).pass!;
      replaceFile(path, formatDocument({ ...keep, ...(stamp === null ? {} : { pass: JSON.stringify(stamp) }) }, current.body));
      return loadTicket(id);
    },
    async setTicketOptions({ id, options }) {
      loadTicket(id);
      const clean = parseOptions(options);
      const path = join(ticketDir(id), "ticket.md");
      const current = readDocument(path);
      const { options: _old, ...keep } = current.fields;
      replaceFile(path, formatDocument({ ...keep, ...(Object.keys(clean).length > 0 ? { options: JSON.stringify(clean) } : {}) }, current.body));
      return loadTicket(id);
    },
    async setTicketPriority({ id, priority }) {
      const t = parseTicket({ ...loadTicket(id), priority });
      const path = join(ticketDir(id), "ticket.md");
      // Comme le statut : les autres lignes d'en-tête sont gardées.
      const current = readDocument(path);
      replaceFile(path, formatDocument({ ...current.fields, priority: str(t.priority) }, current.body));
      return loadTicket(id);
    },
    async createSubtask({ ticket: ticketId, repository, position, rank, kind, fixes, title, text }) {
      const t = loadTicket(ticketId);
      if (!isTitle(title)) throw new ConnectorError("a sub-task title must be one non-empty line");
      if (!isRepoName(repository) || !t.repositories.some((r) => r.name === repository)) {
        throw new ConnectorError(`repository not listed by ${ticketId}: ${JSON.stringify(repository)}`);
      }
      if (fixes !== undefined && !loadSubtasks(ticketId).some((s) => s.id === fixes)) {
        throw new ConnectorError(`fixes is not a sub-task of ${ticketId}: ${JSON.stringify(fixes)}`);
      }
      if ((kind === "fix") !== (fixes !== undefined)) {
        throw new ConnectorError("a fix sub-task needs `fixes`, and only a fix sub-task may have it");
      }
      parseSubtask({
        id: `${ticketId}.1`, ticket: ticketId, repository, position, rank, status: "ready", kind,
        fixes: fixes ?? null, reason: null, branch: null, pr: null, title, text,
      });
      const folder = join(ticketDir(ticketId), "subtasks");
      mkdirSync(folder, { recursive: true });
      const n = claimNext(
        () => Math.max(0, ...numbered(folder, ".md").map((e) => Number(e.n))),
        (k) =>
          claimFile(
            join(folder, `${k}.md`),
            formatDocument(
              {
                id: `${ticketId}.${k}`,
                repository,
                position: str(position),
                rank: str(rank),
                status: "ready",
                kind,
                fixes: fixes ?? "",
                reason: "",
                branch: "",
                pr: "",
                title,
              },
              text,
            ),
          ),
      );
      return subtaskById(`${ticketId}.${n}`);
    },
    async setSubtaskStatus({ id, status, reason }) {
      return rewriteSubtask(id, { status, reason: reason ?? null });
    },
    async setSubtaskText({ id, title, text }) {
      // Le texte d'une sous-tâche, refait par une version du plan (T-146) : validé comme à la lecture, l'en-tête et le corps réécrits.
      const s = parseSubtask({ ...subtaskById(id), title, text });
      const path = join(ticketDir(s.ticket), "subtasks", `${id.slice(id.indexOf(".") + 1)}.md`);
      const current = readDocument(path);
      replaceFile(path, formatDocument({ ...current.fields, title: s.title ?? "" }, s.text));
      return subtaskById(id);
    },
    async setSubtaskLinks({ id, branch, pr }) {
      // Un lien omis est conservé tel quel (il ne s'efface pas).
      const change: Partial<Subtask> = {};
      if (branch !== undefined) change.branch = branch;
      if (pr !== undefined) change.pr = pr;
      return rewriteSubtask(id, change);
    },
    async openRequest({ ticket: ticketId, subtask, text, recommended, context, type }) {
      loadTicket(ticketId);
      const on = subtask ?? null;
      if (on !== null && (!isSubtaskId(on) || !loadSubtasks(ticketId).some((s) => s.id === on))) {
        throw new ConnectorError(`not a sub-task of ${ticketId}: ${JSON.stringify(on)}`);
      }
      const at = now().toISOString();
      parseRequest({
        id: "1", ticket: ticketId, subtask: on, text, recommended: recommended ?? null, answer: null, at,
        context: context ?? null, revision: 0, answeredAt: null, answeredBy: null, ...(type !== undefined && { type }),
      });
      const folder = join(ticketDir(ticketId), "requests");
      mkdirSync(folder, { recursive: true });
      const n = claimNext(
        () => Math.max(0, ...numbered(folder, ".md").map((e) => Number(e.n))),
        (k) =>
          claimFile(
            join(folder, `${k}.md`),
            formatDocument({ id: String(k), subtask: on ?? "", recommended: recommended ?? "", at, ...(context ? { context } : {}), ...(type !== undefined ? { type } : {}) }, text),
          ),
      );
      return loadRequest(ticketId, String(n));
    },
    async answerRequest({ ticket: ticketId, id, text, by }) {
      requireTicket(ticketId);
      const folder = join(ticketDir(ticketId), "requests");
      if (!isSeq(id) || !existsSync(join(folder, `${id}.md`))) throw new ConnectorNotFound(`request not found: ${id}`);
      if (typeof text !== "string") throw new ConnectorError("an answer is a text");
      if (by !== undefined && by !== null && !isLabel(by)) throw new ConnectorError("by must be one line of at most 64 bytes");
      const before = loadRequest(ticketId, id);
      if (before.subtask !== null) {
        // La demande d'un développeur : une réponse, une seule.
        try {
          claimFile(join(folder, `${id}.answer.md`), text);
        } catch (e) {
          if (isExists(e)) throw new ConnectorError(`request ${id} is already answered`);
          throw e;
        }
      } else {
        // Une question du Pilote : la nouvelle réponse remplace l'ancienne (#240, lot 4).
        replaceFile(join(folder, `${id}.answer.md`), text);
      }
      // Le texte d'abord, puis sa révision : un arrêt entre les deux laisse la révision d'avant.
      replaceFile(join(folder, `${id}.answered.md`),
        formatDocument({ revision: String(before.revision + 1), at: now().toISOString(), by: by ?? "" }, ""));
      return loadRequest(ticketId, id);
    },
    async addComment({ ticket: ticketId, author, kind, subtask, text, gesture, by }) {
      loadTicket(ticketId);
      if (gesture !== undefined && gesture !== null && !isGesture(gesture)) throw new ConnectorError(`invalid gesture: ${JSON.stringify(gesture)}`);
      if (by !== undefined && by !== null && !isLabel(by)) throw new ConnectorError("by must be one line of at most 64 bytes");
      const on = subtask ?? null;
      if (on !== null && (!isSubtaskId(on) || !loadSubtasks(ticketId).some((s) => s.id === on))) {
        throw new ConnectorError(`not a sub-task of ${ticketId}: ${JSON.stringify(on)}`);
      }
      const folder = join(ticketDir(ticketId), "comments");
      mkdirSync(folder, { recursive: true });
      const at = now().toISOString();
      parseComment({ id: "000001", ticket: ticketId, author, kind, subtask: on, at, text, gesture: gesture ?? null, by: by ?? null });
      const pad = (k: number): string => String(k).padStart(6, "0");
      const n = claimNext(
        () => Math.max(0, ...entries(folder).map((f) => f.slice(0, -3)).filter(isCommentId).map(Number)),
        (k) =>
          claimFile(join(folder, `${pad(k)}.md`), formatDocument({
            id: pad(k), author, kind, subtask: on ?? "", at, ...(gesture ? { gesture } : {}), ...(by ? { by } : {}),
          }, text)),
      );
      return loadComment(ticketId, pad(n));
    },
    async listRuns({ ticket }) {
      requireTicket(ticket);
      return loadRuns(ticket);
    },
    async openRun({ ticket: ticketId, subtask, executor, kind }) {
      loadTicket(ticketId);
      if (!isSubtaskId(subtask) || !loadSubtasks(ticketId).some((s) => s.id === subtask)) {
        throw new ConnectorError(`not a sub-task of ${ticketId}: ${JSON.stringify(subtask)}`);
      }
      if (!isExecutorName(executor)) throw new ConnectorError(`invalid executor: ${JSON.stringify(executor)}`);
      if (!(RUN_KINDS as readonly string[]).includes(kind)) throw new ConnectorError(`invalid run kind: ${JSON.stringify(kind)}`);
      const started = now().toISOString();
      const folder = join(ticketDir(ticketId), "runs");
      mkdirSync(folder, { recursive: true });
      const n = claimNext(
        () => Math.max(0, ...numbered(folder, ".md").map((e) => Number(e.n))),
        (k) => claimFile(join(folder, `${k}.md`),
          formatDocument({ id: String(k), subtask, executor, kind, started, ended: "", outcome: "" }, "")),
      );
      return loadRun(ticketId, String(n));
    },
    async closeRun({ ticket: ticketId, id, outcome }) {
      requireTicket(ticketId);
      if (!isSeq(id)) throw new ConnectorNotFound(`run not found: ${JSON.stringify(id)}`);
      if (!(RUN_OUTCOMES as readonly string[]).includes(outcome)) throw new ConnectorError(`invalid run outcome: ${JSON.stringify(outcome)}`);
      const run = loadRun(ticketId, id);
      if (run.endedAt !== null) throw new ConnectorError(`run ${id} is already closed`);
      const path = join(ticketDir(ticketId), "runs", `${id}.md`);
      const current = readDocument(path);
      replaceFile(path, formatDocument({ ...current.fields, ended: now().toISOString(), outcome }, current.body));
      return loadRun(ticketId, id);
    },
    async getPreparation({ ticket }) {
      requireTicket(ticket);
      return loadPreparation(ticket);
    },
    async setPreparation({ ticket: ticketId, phase, openedBy, interviewEnded, pilotRead, pilotWrote }) {
      requireTicket(ticketId);
      if (phase !== undefined && !(PREPARATION_PHASES as readonly string[]).includes(phase)) {
        throw new ConnectorError(`invalid preparation phase: ${JSON.stringify(phase)}`);
      }
      if (openedBy !== undefined && openedBy !== null && !isLabel(openedBy)) throw new ConnectorError("openedBy must be one line of at most 64 bytes");
      for (const [k, v] of Object.entries({ interviewEnded, pilotRead, pilotWrote })) {
        if (v !== undefined && typeof v !== "boolean") throw new ConnectorError(`${k} must be a boolean`);
      }
      const current = loadPreparation(ticketId);
      if (current === null && phase === undefined) throw new ConnectorError(`${ticketId} has no preparation: the first call gives its phase`);
      const path = join(ticketDir(ticketId), "preparation.md");
      // Les lignes d'en-tête existantes sont gardées (une ligne ajoutée à la main survit).
      const fields: Record<string, string> = current === null ? {} : { ...readDocument(path).fields };
      const stamp = now().toISOString();
      if (current === null || (phase !== undefined && phase !== current.phase)) {
        fields.phase = phase!;
        fields.at = stamp;
      }
      if (current === null) fields["opened-by"] = "";
      if (openedBy !== undefined) fields["opened-by"] = openedBy ?? "";
      if (interviewEnded !== undefined) fields["interview-ended"] = interviewEnded ? stamp : "";
      else if (current === null) fields["interview-ended"] = "";
      if (pilotRead === true) fields["pilot-read"] = stamp;
      else if (current === null) fields["pilot-read"] = "";
      if (pilotWrote === true) fields["pilot-wrote"] = stamp;
      else if (current === null) fields["pilot-wrote"] = "";
      replaceFile(path, formatDocument(fields, ""));
      return loadPreparation(ticketId)!;
    },
    async addRevision({ ticket: ticketId, file, text, items, note }) {
      const t = loadTicket(ticketId);
      if (!(REVISION_FILES as readonly string[]).includes(file)) throw new ConnectorError(`invalid version file: ${JSON.stringify(file)}`);
      const at = now().toISOString();
      // La version complète passe par le parseur avant tout fichier.
      const draft = parseRevision({
        ticket: ticketId, file, revision: 1, text: text ?? null, items: items ?? null, note, at, approvedAt: null, approvedBy: null,
      });
      for (const it of draft.items ?? []) {
        if (!t.repositories.some((r) => r.name === it.repository)) {
          throw new ConnectorError(`repository not listed by ${ticketId}: ${JSON.stringify(it.repository)}`);
        }
        if (!it.covers.every(isCoverLine)) throw new ConnectorError("a covered point is one line, not empty");
      }
      const body = `${draft.note}\n\n${draft.file === "spec" ? draft.text! : formatItems(draft.items!)}`;
      // Relu avant d'exister : un découpage que la lecture ne rendrait pas à l'identique
      // n'est jamais écrit (un fichier illisible rendrait illisibles toutes les versions du ticket).
      if (draft.items !== null && JSON.stringify(parseItems(formatItems(draft.items), "the split")) !== JSON.stringify(draft.items)) {
        throw new ConnectorError("the split cannot be written so that it reads back the same");
      }
      const folder = join(ticketDir(ticketId), "revisions");
      mkdirSync(folder, { recursive: true });
      const highest = (): number => Math.max(0, ...entries(folder).map((n) => REVISION_NAME.exec(n)).filter((m) => m?.[1] === file).map((m) => Number(m![2])));
      const n = claimNext(highest, (k) => claimFile(join(folder, `${file}-${k}.md`), formatDocument({ revision: String(k), at }, body)));
      return loadRevision(ticketId, file, n);
    },
    async listRevisions({ ticket }) {
      requireTicket(ticket);
      return loadRevisions(ticket);
    },
    async approveRevision({ ticket: ticketId, file, revision, by, optionBy }) {
      requireTicket(ticketId);
      if (!(REVISION_FILES as readonly string[]).includes(file)) throw new ConnectorError(`invalid version file: ${JSON.stringify(file)}`);
      if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
        throw new ConnectorNotFound(`${file} version not found: ${JSON.stringify(revision)}`);
      }
      if (by !== undefined && by !== null && !isLabel(by)) throw new ConnectorError("by must be one line of at most 64 bytes");
      if (optionBy !== undefined && optionBy !== null && !isLabel(optionBy)) throw new ConnectorError("optionBy must be one line of at most 64 bytes");
      const v = loadRevision(ticketId, file, revision);
      if (v.approvedAt !== null) throw new ConnectorError(`${file} version ${revision} is already approved`);
      const path = join(ticketDir(ticketId), "revisions", `${file}-${revision}.md`);
      const current = readDocument(path);
      replaceFile(path, formatDocument({ ...current.fields, approved: now().toISOString(), by: by ?? "", ...(optionBy ? { "option-by": optionBy } : {}) }, current.body));
      return loadRevision(ticketId, file, revision);
    },
    async writeMission({ ticket: ticketId, file, text }) {
      const files: MissionFile[] = ["spec", "answers", "split"];
      if (!files.includes(file)) throw new ConnectorError(`invalid mission file: ${JSON.stringify(file)}`);
      loadTicket(ticketId);
      replaceFile(join(ticketDir(ticketId), `${file}.md`), text);
      return parseMission({
        spec: readOrNull(ticketId, "spec"),
        answers: readOrNull(ticketId, "answers"),
        split: readOrNull(ticketId, "split"),
      });
    },
  };
}
