// Le canal local de l'orchestrateur : la session du Pilote, dans le container
// de contrôle, qui tourne en aiuser, atteignent la
// base des tickets par quelques verbes étroits, sur une socket Unix que
// l'utilisateur de l'orchestrateur possède et que le groupe d'aiuser peut
// écrire (spec §6.2, §6.5). Une requête est une ligne JSON validée à la main,
// la réponse une ligne JSON, comme l'API de l'hôte.
//
// Le canal ne rend jamais un chemin, une trace ni une credential : seulement le
// message d'une ConnectorError, d'une RuleError ou de sa propre validation ;
// un refus de l'hôte est rendu tel quel ; toute autre erreur est `internal error`.
// Rien ici n'écrit dans une session.
//
// Le même code sert une seconde socket, le canal réservé (plan 3d) : ses
// verbes sont les gestes de l'humain qui changent un statut (`shipped`,
// `merged`), et les commentaires des pairs qu'il importe de GitHub
// (`peer-comments`, plan 3e), qu'aucun client du canal du Pilote ne peut envoyer. Sa socket est
// en 600 à l'utilisateur de l'orchestrateur : seul l'hôte, qui lance le client
// sous cet utilisateur, l'atteint. Aucun verbe ne pose un statut par son nom.
import { chmodSync, chownSync, lstatSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import type { Socket } from "node:net";
import type { Connector } from "../tickets/connector.ts";
import { HostError, type HostApi } from "./host.ts";
import { ConnectorError, isBranchBase, isRepoName, isSeq, isTicketId, TICKET_STATUSES } from "../tickets/model.ts";
import type { Comment, MissionFile, Ticket, TicketStatus } from "../tickets/model.ts";
import { addFix, resolveFixed } from "./fixes.ts";
import { heldForHuman, heldReason, lastVerdict, VERDICT_AUTHOR } from "./verdicts.ts";
import { awaitsOf, lastStep, shipText, waitingSince } from "./waiting.ts";
import { activeSubtask, RuleError, stackOf } from "./rule.ts";
import { briefChangeOf, briefChangeText, isBriefChange } from "./brief-change.ts";
import { mergedOf, mergedText } from "./merged.ts";
import { emptyRepo, noBranch } from "./base-messages.ts";
import { problemText, type Problem } from "./problems.ts";
import {
  BRIEF_PATH_BYTES, hashBrief, isBriefPath, isSetName, readLinks, setTotals, splitStorePath, type BriefLink,
} from "./links.ts";

// `briefs` : le dossier des briefs (spec des briefs, §6.1) ; absent ou null,
// les verbes des briefs répondent `no brief store`.
// `host` : l'API de l'hôte, pour `cancel-subtasks` (quelles branches il a vues,
// qui tient quoi) ; absente ou null, ce verbe répond `the host does not answer`.
// `retry` : oublie les attentes d'un ticket (forge retry), rend leur nombre ;
// seul le canal réservé le sert.
export type ChannelDeps = {
  tickets: Connector; problems: () => Problem[]; log: (line: string) => void; briefs?: string | null; host?: HostApi | null;
  retry?: (ticket: string) => number;
};
export type ChannelReply = { ok: true; [k: string]: unknown } | { ok: false; error: string };

// Des plafonds contre un client emballé : une ligne, un fichier de mission (la
// limite de la base Markdown), tout autre texte.
export const CHANNEL_LINE_MAX = 2_097_152;
export const CHANNEL_FILE_MAX = 1_048_576;
export const CHANNEL_TEXT_MAX = 65_536;
const LINE_TIMEOUT_MS = 10_000;

class ChannelError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Les deux jeux de verbes : celui du Pilote, celui de l'humain (canal réservé).
export type ChannelVerbs = "pilot" | "human";
type VerbSet = Record<string, { need: string[]; may?: string[] }>;

// Les gestes de l'humain, depuis sa machine par l'hôte.
const HUMAN_VERBS: VerbSet = {
  shipped: { need: ["id", "prs"] },
  merged: { need: ["id"] },
  "peer-comments": { need: ["id", "comments"] },
  "brief-changed": { need: ["id", "change", "paths"] },
  cancel: { need: ["id"] },
  answer: { need: ["id", "request", "text"] },
  "pr-states": { need: ["id", "merged"] },
  retry: { need: ["id"] },
};

// Les champs de chaque verbe : obligatoires, puis facultatifs.
const VERBS: VerbSet = {
  tickets: { need: [], may: ["status"] },
  ticket: { need: ["id"] },
  mission: { need: ["id"] },
  problems: { need: [] },
  open: { need: ["id"] },
  "write-mission": { need: ["id", "file", "text"] },
  "create-stack": { need: ["id", "subtasks"] },
  "answer-request": { need: ["id", "request", "text"] },
  comment: { need: ["id", "text"] },
  "create-fixes": { need: ["id", "fixes"] },
  "create-ticket": { need: ["from", "title", "text"] },
  "create-tickets": { need: ["tickets"] },
  "link-briefs": { need: ["id", "briefs"] },
  "write-brief": { need: ["set", "path", "text"] },
  "cancel-subtasks": { need: ["id", "subtasks"] },
};
// Les bornes d'un jeu (spec des briefs, §6.1), que l'écriture du Pilote respecte aussi.
const SET_FILES_MAX = 5000;
const SET_BYTES_MAX = 209_715_200;
// Le plafond d'une requête de l'API de l'hôte (cli/lib/api/protocol.ts, REQUEST_MAX) :
// ce dossier n'importe pas l'API.
const HOST_REQUEST_MAX = 2_097_152;
const TICKETS_MAX = 50;
const BRIEFS_MAX = 50;
const STACK_MAX = 50;
const FIXES_MAX = 20;
const TITLE_MAX = 200;

// Un texte non vide, sous son plafond.
function text(v: unknown, what: string, max = CHANNEL_TEXT_MAX): string {
  if (typeof v !== "string" || v.trim() === "") throw new ChannelError(`${what} must be a non-empty text`);
  if (Buffer.byteLength(v, "utf8") > max) throw new ChannelError(`${what} is longer than ${max} bytes`);
  return v;
}

// `stopped` : un ticket arrêté par un brief changé est accepté aussi.
async function inSpec(tickets: Connector, id: string, what: string, also: TicketStatus[] = [], stopped = false): Promise<Ticket> {
  const t = await tickets.getTicket({ id });
  const allowed: TicketStatus[] = ["spec", ...also];
  if (!allowed.includes(t.status) && !(stopped && await stoppedByBrief(tickets, t))) {
    const list = allowed.length === 1 ? allowed[0] : `${allowed.slice(0, -1).join(", ")} or ${allowed.at(-1)}`;
    throw new ChannelError(`${id} is ${t.status}: ${what} only while the ticket is in ${list}${stopped ? ", or stopped by a changed brief" : ""}`);
  }
  return t;
}

// Un ticket `dev` ou `qa` qu'une demande de brief changé ouverte arrête (spec
// des briefs, §6.3) : le Pilote peut y mettre la spec à jour, créer des
// correctifs et annuler des sous-tâches, comme pour un ticket en revue.
export async function stoppedByBrief(tickets: Connector, t: Ticket): Promise<boolean> {
  if (t.status !== "dev" && t.status !== "qa") return false;
  return (await tickets.listRequests({ ticket: t.id, open: true })).some(isBriefChange);
}

type StackItem = { repository: string; title: string; text: string };

// Le titre d'une sous-tâche, que le Pilote écrit (#240, lot 3) : une ligne non
// vide, sans caractère de contrôle, TITLE_MAX octets au plus.
function title(v: unknown, what: string): string {
  if (typeof v !== "string" || v.trim() === "" || CONTROL.test(v) || Buffer.byteLength(v, "utf8") > TITLE_MAX) {
    throw new ChannelError(`${what} must be one line of 1 to ${TITLE_MAX} bytes`);
  }
  return v;
}

function stackItems(v: unknown): StackItem[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > STACK_MAX) {
    throw new ChannelError(`create-stack: subtasks must be a list of 1 to ${STACK_MAX} sub-tasks`);
  }
  return v.map((x, i) => {
    if (!isObj(x) || Object.keys(x).length !== 3 || !isRepoName(x.repository) || !("title" in x)) {
      throw new ChannelError(`create-stack: sub-task ${i + 1} must be {"repository", "title", "text"}`);
    }
    return {
      repository: x.repository, title: title(x.title, `create-stack: the title of sub-task ${i + 1}`),
      text: text(x.text, `create-stack: the text of sub-task ${i + 1}`),
    };
  });
}

// L'hôte, seul à écrire dans le dossier des briefs ; sans lui, rien n'y est écrit.
function hostOf(d: ChannelDeps): HostApi {
  if (d.host === undefined || d.host === null) throw new ChannelError("the host does not answer");
  return d.host;
}

// Les liens d'un ticket, posés par l'hôte (il revérifie chaque chemin).
async function writeLinksBy(host: HostApi, ticket: string, links: BriefLink[]): Promise<void> {
  try {
    await host.setLinks(ticket, links.map((l) => l.path));
  } catch (e) {
    throw new ChannelError(`the host did not set the brief links of ${ticket}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function store(d: ChannelDeps): string {
  if (d.briefs === undefined || d.briefs === null) throw new ChannelError("no brief store");
  return d.briefs;
}

// Des chemins du dossier des briefs (`<jeu>/<chemin>`), chacun un fichier, avec
// leur hash de maintenant.
function briefLinks(dir: string, v: unknown, what: string, min: number): BriefLink[] {
  if (!Array.isArray(v) || v.length < min || v.length > BRIEFS_MAX) {
    throw new ChannelError(`${what}: briefs must be a list of ${min} to ${BRIEFS_MAX} paths of the brief store`);
  }
  const seen = new Set<string>();
  return v.map((p) => {
    const hash = hashBrief(dir, p);
    if (hash === null) throw new ChannelError(`${what}: ${typeof p === "string" && p.length <= 400 ? p : "a path"} is not a file of the brief store`);
    if (seen.has(p as string)) throw new ChannelError(`${what}: ${p} is listed twice`);
    seen.add(p as string);
    return { path: p as string, hash };
  });
}

// `base` null : la branche par défaut du dépôt, que l'hôte dit (première installation, §6.1).
type NewTicket = { title: string; text: string; repository: string; base: string | null; links: BriefLink[] };

function newTickets(dir: string, v: unknown): NewTicket[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > TICKETS_MAX) {
    throw new ChannelError(`create-tickets: tickets must be a list of 1 to ${TICKETS_MAX} tickets`);
  }
  return v.map((x, i) => {
    const at = `create-tickets: ticket ${i + 1}`;
    const keys = ["title", "text", "repository", "base", "briefs"];
    if (!isObj(x) || Object.keys(x).some((k) => !keys.includes(k))) throw new ChannelError(`${at} must be {title, text, repository, base?, briefs}`);
    if (typeof x.title !== "string" || x.title.trim() === "" || /[\r\n]/.test(x.title) || Buffer.byteLength(x.title, "utf8") > TITLE_MAX) {
      throw new ChannelError(`${at}: title must be one line of at most ${TITLE_MAX} bytes`);
    }
    if (!isRepoName(x.repository)) throw new ChannelError(`${at}: repository must be a repository name`);
    const base = x.base ?? null;
    // Une pile d'un autre ticket (stack:) vient avec la partie 4.
    if (base !== null && (!isBranchBase(base) || base.startsWith("stack:"))) throw new ChannelError(`${at}: base must be a branch name`);
    return { title: x.title, text: text(x.text, `${at}: text`), repository: x.repository, base, links: briefLinks(dir, x.briefs, at, 1) };
  });
}

const samePaths = (a: BriefLink[], b: BriefLink[]) =>
  a.length === b.length && [...a].map((l) => l.path).sort().join("\0") === [...b].map((l) => l.path).sort().join("\0");

// `write-brief` (spec des briefs, §6.4) : le texte, tel quel, dans le dossier des
// briefs ; le fichier marqué comme écrit par le Pilote (un dépôt ne l'efface pas
// avant que l'humain l'ait rapporté) ; les liens des tickets qui le tiennent
// prennent le nouveau hash, sans demande : le Pilote l'a changé avec l'humain.
// Le connecteur en est prévenu s'il le veut ; son échec ne fait pas échouer le verbe.
async function writeBrief(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const dir = store(d);
  if (!isSetName(req.set)) throw new ChannelError("write-brief: set must be a brief set name (lower-case words and dashes)");
  if (!isBriefPath(req.path) || !req.path.endsWith(".md")) {
    throw new ChannelError(`write-brief: path must be a path of a brief set ending in .md (at most ${BRIEF_PATH_BYTES} bytes, never under .forge)`);
  }
  const set = req.set;
  const path = req.path;
  const body = text(req.text, "write-brief: text", CHANNEL_FILE_MAX);
  const bytes = Buffer.byteLength(body, "utf8");
  // Aucun lien sur le chemin : chaque dossier existant en est un vrai.
  const parts = [set, ...path.split("/")];
  let at = dir;
  for (const [i, name] of parts.entries()) {
    at = join(at, name);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (st === undefined) break;
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) throw new ChannelError(`write-brief: ${set}/${path} is not a file the Pilot can write`);
  }
  const target = join(dir, set, path);
  const old = lstatSync(target, { throwIfNoEntry: false });
  const totals = setTotals(dir, set);
  if (totals.files + (old ? 0 : 1) > SET_FILES_MAX || totals.bytes - (old?.size ?? 0) + bytes > SET_BYTES_MAX) {
    throw new ChannelError(`write-brief: the set ${set} would be over its bounds (${SET_FILES_MAX} files, ${SET_BYTES_MAX / 1_048_576} MiB)`);
  }
  // L'API de l'hôte porte une requête d'au plus HOST_REQUEST_MAX octets : un
  // texte qui, une fois encodé, la dépasserait est refusé ici, en le disant.
  const request = Buffer.byteLength(JSON.stringify({ op: "brief-write", set, path, text: body }), "utf8");
  if (request > HOST_REQUEST_MAX) {
    throw new ChannelError(`write-brief: the brief is too large to send to the host (${request} bytes once encoded, at most ${HOST_REQUEST_MAX}): ` +
      "fewer quotes, backslashes or control characters, or a shorter text");
  }
  const host = hostOf(d);
  const storePath = `${set}/${path}`;
  let tickets: string[];
  try {
    ({ tickets } = await host.writeBrief(set, path, body));
  } catch (e) {
    throw new ChannelError(`write-brief: the host did not write ${storePath}: ${e instanceof Error ? e.message : String(e)}`);
  }
  d.log(`write-brief ${storePath}: ${bytes} bytes`);
  if (d.tickets.briefWritten !== undefined) {
    try {
      await d.tickets.briefWritten({ set, path, text: body });
    } catch (e) {
      d.log(`write-brief ${storePath}: the connector did not take it: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { ok: true, tickets };
}

// Les tickets d'une importation (spec des briefs, §6.3). Rejouée après une
// interruption, elle ne crée que ce qui manque : un ticket du même titre et des
// mêmes liens est repris ; un ticket `todo` du même titre, du même texte et du
// même dépôt, sans fichier de liens (créé, ses liens pas encore écrits), reçoit
// ses liens.
// La base d'un ticket, vérifiée par l'hôte avant toute création : la donnée,
// ou la branche par défaut du dépôt ; refusée quand le miroir d'origine ne l'a
// pas (un dépôt vide, une branche jamais poussée), avec la phrase qui dit quoi faire.
async function checkedBase(host: HostApi, repository: string, given: string | null): Promise<string> {
  const r = await host.base(repository, given ?? undefined);
  if (r.base === null && given === null) throw new ChannelError(emptyRepo(repository));
  const base = given ?? r.base!;
  if (!r.present) throw new ChannelError(r.base === null ? emptyRepo(repository) : noBranch(repository, base));
  return base;
}

async function createTickets(d: ChannelDeps, items: NewTicket[]): Promise<ChannelReply> {
  const dir = store(d);
  const host = hostOf(d);
  // Toutes les bases d'abord : un refus ne laisse aucun ticket à moitié créé.
  const bases: string[] = [];
  for (const it of items) bases.push(await checkedBase(host, it.repository, it.base));
  const all = (await d.tickets.listTickets({})).tickets;
  const ids: string[] = [];
  let created = 0;
  for (const [i, it] of items.entries()) {
    const sameTitle = all.filter((t) => t.title === it.title && !ids.includes(t.id));
    const linked = sameTitle.find((t) => samePaths(readLinks(dir, t.id), it.links));
    const orphan = linked ?? sameTitle.find((t) => readLinks(dir, t.id).length === 0 && t.status === "todo" &&
      t.description === it.text && t.repositories.length === 1 && t.repositories[0]!.name === it.repository);
    if (orphan !== undefined) {
      if (linked === undefined) await writeLinksBy(host, orphan.id, it.links);
      ids.push(orphan.id);
      continue;
    }
    const t = await d.tickets.createTicket({
      title: it.title, description: it.text, priority: 0, repositories: [{ name: it.repository, base: bases[i]! }],
    });
    await writeLinksBy(host, t.id, it.links);
    all.push(t);
    ids.push(t.id);
    created += 1;
  }
  d.log(`create-tickets: ${created} created, ${ids.length - created} already there`);
  return { ok: true, tickets: ids };
}

function ticketId(v: unknown): string {
  if (!isTicketId(v)) throw new ChannelError("id must be a ticket id");
  return v;
}

function parse(line: string, verbs: VerbSet): { op: string; req: Obj } {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    throw new ChannelError("the request is not valid JSON");
  }
  if (!isObj(json)) throw new ChannelError("the request must be a JSON object");
  const op = json.op;
  if (typeof op !== "string") throw new ChannelError("op must be a string");
  const verb = Object.hasOwn(verbs, op) ? verbs[op] : undefined;
  // Le nom n'est répété que s'il a la forme d'un verbe.
  const named = (s: string) => (/^[a-z][a-z-]{0,30}$/.test(s) ? s : "this");
  if (verb === undefined) throw new ChannelError(`${named(op)} is not a verb of the channel`);
  const allowed = ["op", ...verb.need, ...(verb.may ?? [])];
  const extra = Object.keys(json).filter((k) => !allowed.includes(k));
  if (extra.length > 0) throw new ChannelError(`${op}: unknown field ${named(extra[0]!)}`);
  const missing = verb.need.find((k) => !(k in json));
  if (missing !== undefined) throw new ChannelError(`${op}: ${missing} is required`);
  return { op, req: json };
}

async function run(d: ChannelDeps, op: string, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  switch (op) {
    case "tickets": {
      let status: TicketStatus[] | undefined;
      if (req.status !== undefined) {
        if (!Array.isArray(req.status) || !req.status.every((s) => (TICKET_STATUSES as readonly unknown[]).includes(s))) {
          throw new ChannelError(`tickets: status must be a list of ${TICKET_STATUSES.join(", ")}`);
        }
        status = req.status as TicketStatus[];
      }
      const r = await tickets.listTickets(status ? { status } : {});
      // `waiting` : les demandes du ticket sans réponse ; illisibles, un problème.
      const problems = r.problems.map((p) => `${p.id}: ${p.message}`);
      // Les demandes ouvertes elles-mêmes : la plus ancienne dit depuis quand il attend.
      const open = await Promise.all(r.tickets.map(async (t) => {
        try {
          return await tickets.listRequests({ ticket: t.id, open: true });
        } catch (e) {
          if (!(e instanceof ConnectorError)) throw e;
          problems.push(e.message.startsWith(`${t.id}:`) ? e.message : `${t.id}: ${e.message}`);
          return [];
        }
      }));
      const waiting = open.map((x) => x.length);
      // `held` : en human-review après deux QA en échec (la borne de la boucle) ;
      // `lastQa` : le dernier verdict ; `prs` et les comptes de sous-tâches, pour
      // qu'une lecture depuis la machine de l'humain se fasse en un appel (plan d).
      // Les sous-tâches de chaque ticket, lues une fois : `more`, puis `working`.
      const subsOf = new Map<string, Awaited<ReturnType<typeof tickets.listSubtasks>>>();
      const commentsOf = new Map<string, Comment[]>();
      const more = await Promise.all(r.tickets.map(async (t) => {
        const none = {
          held: false, heldReason: null as ReturnType<typeof heldReason>, lastQa: null as "ok" | "ko" | null, prs: [] as string[], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 },
          stack: null as { repository: string; branch: string; base: string } | null, rebasing: false,
        };
        try {
          const comments = (await tickets.listComments({ ticket: t.id })).comments;
          commentsOf.set(t.id, comments);
          const subs = await tickets.listSubtasks({ ticket: t.id });
          subsOf.set(t.id, subs);
          const count = (s: string) => subs.filter((x) => x.status === s).length;
          // `stack` : le bas de la pile (sans les sous-tâches fusionnées) et la base
          // du dépôt, que l'hôte compare à son miroir d'origine ; `rebasing` : une
          // sous-tâche à rebaser n'est pas finie (conflits, tâche 5).
          const repo = t.repositories[0];
          const bottom = repo === undefined ? undefined : stackOf(subs, repo.name, mergedOf(comments))[0];
          return {
            held: heldForHuman(t, comments), heldReason: heldReason(t, comments), lastQa: lastVerdict(comments)?.verdict ?? null,
            prs: [...new Set(subs.map((x) => x.pr).filter((u): u is string => u !== null))],
            subtasks: { ready: count("ready"), inDev: count("in-dev"), done: count("done"), cancelled: count("cancelled") },
            stack: repo === undefined || bottom === undefined ? null : { repository: repo.name, branch: `agent/${bottom.id}`, base: repo.base },
            rebasing: subs.some((x) => x.reason === "rebase" && x.status !== "done" && x.status !== "cancelled"),
          };
        } catch (e) {
          if (!(e instanceof ConnectorError)) throw e;
          return none;
        }
      }));
      // `working` (#240) : chaque mission tenue sur le ticket, avec son
      // exécuteur, puis chaque sous-tâche in-dev qu'aucun ne tient (executor
      // null). Un hôte qui ne répond pas : les sous-tâches in-dev seules.
      let held: { executor: string; ticket: string; subtask: string; kind: string }[] = [];
      try {
        held = d.host ? (await d.host.status()).flatMap((e) => e.mission ? [{ executor: e.name, ...e.mission }] : []) : [];
      } catch {
        held = [];
      }
      const working = r.tickets.map((t) => {
        const mine = held.filter((h) => h.ticket === t.id).map((h) => ({ subtask: h.subtask, executor: h.executor as string | null, kind: h.kind }));
        for (const s of subsOf.get(t.id) ?? []) {
          if (s.status === "in-dev" && !mine.some((w) => w.subtask === s.id)) mine.push({ subtask: s.id, executor: null, kind: s.reason === "rebase" ? "rebase" : "dev" });
        }
        return mine;
      });
      // Les problèmes de l'orchestrateur rattachés à leur ticket ; ceux qui n'en
      // nomment aucun restent dans la liste de la réponse seulement.
      const now = d.problems();
      const own = (id: string) => now.filter((p) => p.ticket === id).map((p) => ({ code: p.code, text: p.text, retryAt: p.retryAt }));
      return {
        ok: true,
        // `repositories` : ses dépôts, que forge project lit avant d'en retirer un.
        // `updatedAt` et `waitingSince` (#240, lot 3) : dits par la base, jamais par un développeur.
        tickets: r.tickets.map((t, i) => {
          const awaits = awaitsOf(t.status, waiting[i]!, more[i]!.held);
          return {
            id: t.id, title: t.title, status: t.status, priority: t.priority, waiting: waiting[i], ...more[i],
            repositories: t.repositories.map((x) => x.name), problems: own(t.id),
            awaits, working: working[i], updatedAt: t.updatedAt, waitingSince: waitingSince(awaits, open[i]!, commentsOf.get(t.id) ?? []),
          };
        }),
        problems: [...now.map(problemText), ...problems],
      };
    }
    case "ticket": {
      const id = ticketId(req.id);
      const ticket = await tickets.getTicket({ id });
      const [subtasks, requests, comments, runs] = await Promise.all([
        tickets.listSubtasks({ ticket: id }), tickets.listRequests({ ticket: id }), tickets.listComments({ ticket: id }), tickets.listRuns({ ticket: id }),
      ]);
      const briefs = d.briefs === undefined || d.briefs === null ? [] : readLinks(d.briefs, id);
      const stuck = d.problems().filter((p) => p.ticket === id).map((p) => ({ code: p.code, text: p.text, retryAt: p.retryAt }));
      return { ok: true, ticket, subtasks, requests, comments: comments.comments, runs, briefs, problems: stuck };
    }
    case "mission":
      return { ok: true, mission: await tickets.readMission({ ticket: ticketId(req.id) }) };
    case "open": {
      const id = ticketId(req.id);
      const t = await tickets.getTicket({ id });
      if (t.status === "todo") {
        await tickets.setTicketStatus({ id, status: "spec" });
        d.log(`open ${id}: todo to spec`);
      } else if (t.status !== "spec") {
        throw new ChannelError(`${id} is ${t.status}: only a todo ticket is opened`);
      }
      return { ok: true };
    }
    case "write-mission": {
      const id = ticketId(req.id);
      const file = req.file;
      if (file !== "spec" && file !== "answers" && file !== "split") throw new ChannelError("write-mission: file must be spec, answers or split");
      const body = text(req.text, "write-mission: text", CHANNEL_FILE_MAX);
      // En revue aussi : un correctif qui change la spec la met d'abord à jour
      // (skill review), pour que la QA d'après teste contre la bonne.
      await inSpec(tickets, id, "the mission files are written", ["human-review", "pr-review"], true);
      await tickets.writeMission({ ticket: id, file: file as MissionFile, text: body });
      d.log(`write-mission ${id}: ${file}, ${Buffer.byteLength(body, "utf8")} bytes`);
      return { ok: true };
    }
    case "create-stack":
      return createStack(d, ticketId(req.id), stackItems(req.subtasks));
    case "answer-request": {
      const id = ticketId(req.id);
      if (!isSeq(req.request)) throw new ChannelError("answer-request: request must be a request number");
      await tickets.answerRequest({ ticket: id, id: req.request, text: text(req.text, "answer-request: text") });
      d.log(`answer-request ${id}: request ${req.request}`);
      return { ok: true };
    }
    case "create-fixes":
      return createFixes(d, ticketId(req.id), req.fixes);
    case "create-ticket": {
      const from = await tickets.getTicket({ id: ticketId(req.from) });
      const title = req.title;
      if (typeof title !== "string" || title.trim() === "" || /[\r\n]/.test(title) || Buffer.byteLength(title, "utf8") > TITLE_MAX) {
        throw new ChannelError(`create-ticket: title must be one line of at most ${TITLE_MAX} bytes`);
      }
      // Un point non bloquant d'une revue : un ticket neuf, `todo`, que rien ne
      // fait démarrer seul ; son texte est copié tel quel.
      const t = await tickets.createTicket({
        title, description: text(req.text, "create-ticket: text"), priority: 0, repositories: from.repositories,
      });
      d.log(`create-ticket ${t.id} from ${from.id}`);
      return { ok: true, id: t.id };
    }
    case "create-tickets": {
      const dir = store(d);
      hostOf(d);
      return createTickets(d, newTickets(dir, req.tickets));
    }
    case "write-brief":
      return writeBrief(d, req);
    case "cancel-subtasks":
      return cancelSubtasks(d, ticketId(req.id), req.subtasks);
    case "link-briefs": {
      const id = ticketId(req.id);
      const dir = store(d);
      const host = hostOf(d);
      const links = briefLinks(dir, req.briefs, "link-briefs", 0);
      await tickets.getTicket({ id });
      await writeLinksBy(host, id, links);
      d.log(`link-briefs ${id}: ${links.length} files`);
      return { ok: true };
    }
    case "comment": {
      const id = ticketId(req.id);
      await tickets.addComment({ ticket: id, author: "pilot", kind: "note", text: text(req.text, "comment: text") });
      d.log(`comment ${id}`);
      return { ok: true };
    }
    case "shipped":
      return shipped(d, ticketId(req.id), req.prs);
    case "peer-comments":
      return peerComments(d, ticketId(req.id), req.comments);
    case "brief-changed":
      return briefChanged(d, ticketId(req.id), req.change, req.paths);
    case "pr-states":
      return prStates(d, ticketId(req.id), req.merged);
    case "answer": {
      // La réponse de l'humain depuis sa machine (forge answer) ; les refus du
      // connecteur (demande absente, déjà répondue) passent tels quels.
      const id = ticketId(req.id);
      if (!isSeq(req.request)) throw new ChannelError("answer: request must be a request number");
      await tickets.answerRequest({ ticket: id, id: req.request, text: text(req.text, "answer: text") });
      d.log(`answer ${id}: request ${req.request}`);
      return { ok: true };
    }
    case "cancel": {
      // Le geste de l'humain (forge cancel) : de tout statut sauf `done`. Ses
      // branches, ses pull requests et ses liens de brief restent.
      const id = ticketId(req.id);
      const t = await tickets.getTicket({ id });
      if (t.status === "done") throw new ChannelError(`${id} is done`);
      if (t.status !== "cancelled") await tickets.setTicketStatus({ id, status: "cancelled" });
      d.log(`cancel ${id}`);
      return { ok: true };
    }
    case "merged": {
      const id = ticketId(req.id);
      const t = await tickets.getTicket({ id });
      if (t.status === "done") return { ok: true };
      if (t.status !== "pr-review") throw new ChannelError(`${id} is ${t.status}: only a ticket in pr-review is merged`);
      await tickets.setTicketStatus({ id, status: "done" });
      d.log(`merged ${id}`);
      return { ok: true };
    }
    case "retry": {
      const id = ticketId(req.id);
      if (!d.retry) throw new ChannelError("retry: the orchestrator keeps no waits here");
      const cleared = d.retry(id);
      d.log(`retry ${id}: ${cleared} wait${cleared === 1 ? "" : "s"} forgotten`);
      return { ok: true, cleared };
    }
    default:
      return { ok: true, problems: d.problems().map(problemText) };
  }
}

const PR_URL_MAX = 500;

// Les commentaires des pairs, du texte de dehors : vérifiés, plafonnés, gardés
// comme commentaires du ticket, jamais interprétés. Un ticket livré, ou revenu
// en développement pour des correctifs, en reçoit encore.
const PEER_STATUSES: TicketStatus[] = ["pr-review", "human-review", "dev", "qa"];
const PEER_TEXT_MAX = 16_384;
const GITHUB_LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

// `cancel-subtasks` (décision 46) : seulement sur un ticket arrêté par un brief
// changé, et seulement des sous-tâches jamais lancées : `ready` (une déjà
// annulée est acceptée), tenues par aucun exécuteur, dont l'hôte n'a jamais vu
// la branche (une sous-tâche rendue avec une question a du travail sur sa
// branche). Tout est vérifié avant le moindre changement.
const CANCEL_MAX = 50;
async function cancelSubtasks(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > CANCEL_MAX || !raw.every((x) => typeof x === "string")) {
    throw new ChannelError(`cancel-subtasks: subtasks must be a list of 1 to ${CANCEL_MAX} sub-task ids`);
  }
  const ticket = await tickets.getTicket({ id });
  if (!await stoppedByBrief(tickets, ticket)) {
    throw new ChannelError(`${id} is ${ticket.status}: sub-tasks are cancelled only while the ticket is stopped by a changed brief`);
  }
  if (d.host === undefined || d.host === null) throw new ChannelError("the host does not answer");
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const named = (s: unknown) => (typeof s === "string" && /^[A-Za-z0-9.-]{1,40}$/.test(s) ? s : "something");
  const list = (raw as string[]).map((sid) => {
    const s = subtasks.find((x) => x.id === sid);
    if (!s) throw new ChannelError(`cancel-subtasks: ${named(sid)} is not a sub-task of ${id}`);
    if (s.status !== "ready" && s.status !== "cancelled") throw new ChannelError(`cancel-subtasks: ${s.id} is ${s.status}: what is built or under way is never cancelled`);
    return s;
  });
  let held: Set<string>;
  let seen: Map<string, boolean>;
  try {
    held = new Set((await d.host.status()).map((e) => e.mission?.subtask).filter((x): x is string => x !== undefined));
    // Un correctif n'a pas de branche à lui : il n'est pas demandé.
    const own = list.filter((s) => s.kind === "implementation" && s.status === "ready");
    seen = new Map((await d.host.seen(own.map((s) => ({ repository: s.repository, branch: `agent/${s.id}` })))).map((b) => [b.branch, b.seen]));
  } catch (e) {
    throw new ChannelError(`the host does not answer: ${e instanceof Error ? e.message : String(e)}`);
  }
  // Une sous-tâche rendue avec une question (une demande d'un développeur) a du
  // travail sur sa branche, un correctif compris : elle n'est jamais annulée.
  const requests = await tickets.listRequests({ ticket: id });
  for (const s of list) {
    if (s.status === "cancelled") continue;
    if (held.has(s.id)) throw new ChannelError(`cancel-subtasks: ${s.id} is held by an executor`);
    if (requests.some((r) => r.subtask === s.id && !isBriefChange(r))) {
      throw new ChannelError(`cancel-subtasks: ${s.id} was handed back with a question (its work is on its branch): fix it instead`);
    }
    if (s.kind === "implementation" && seen.get(`agent/${s.id}`) === true) {
      throw new ChannelError(`cancel-subtasks: ${s.id} was handed out before (its branch exists): fix it instead`);
    }
  }
  for (const s of list) if (s.status !== "cancelled") await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
  d.log(`cancel-subtasks ${id}: ${list.filter((s) => s.status !== "cancelled").length} cancelled`);
  return { ok: true, cancelled: list.map((s) => s.id) };
}

// `pr-states` (décision 50), le geste de l'hôte que lance `forge sync` : les
// sous-tâches du ticket dont la PR est fusionnée. Chacune est une sous-tâche
// d'implémentation du ticket qui a une PR ; tout est vérifié avant d'écrire.
// Les ids pas encore notés le sont dans un commentaire de l'orchestrateur ;
// quand toutes les sous-tâches d'implémentation vivantes sont fusionnées, le
// ticket est `done`.
const PR_STATES_STATUSES = ["pr-review", "human-review", "qa", "dev"];
async function prStates(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length > STACK_MAX || !raw.every((x) => typeof x === "string")) {
    throw new ChannelError(`pr-states: merged must be a list of at most ${STACK_MAX} sub-task ids`);
  }
  const t = await tickets.getTicket({ id });
  if (t.status === "done") return { ok: true, done: true };
  if (!PR_STATES_STATUSES.includes(t.status)) throw new ChannelError(`${id} is ${t.status}: pull request states are taken in ${PR_STATES_STATUSES.join(", ")}`);
  const subtasks = await tickets.listSubtasks({ ticket: id });
  for (const sid of raw as string[]) {
    const s = subtasks.find((x) => x.id === sid);
    if (!s || s.kind !== "implementation" || s.pr === null) {
      throw new ChannelError(`pr-states: ${/^[A-Za-z0-9.-]{1,40}$/.test(sid) ? sid : "something"} is not an implementation sub-task of ${id} with a pull request`);
    }
  }
  const { comments } = await tickets.listComments({ ticket: id });
  const known = mergedOf(comments);
  const fresh = [...new Set(raw as string[])].filter((x) => !known.has(x));
  // Sur une seule sous-tâche, il en parle ; sur plusieurs, il parle du ticket (#240, lot 3).
  if (fresh.length > 0) await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: fresh.length === 1 ? fresh[0]! : null, text: mergedText(fresh) });
  for (const x of fresh) known.add(x);
  d.log(`pr-states ${id}: ${fresh.length} merged`);
  const impl = subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled");
  const done = impl.length > 0 && impl.every((s) => known.has(s.id));
  if (done) {
    await tickets.setTicketStatus({ id, status: "done" });
    d.log(`pr-states ${id}: every pull request merged, done`);
  }
  return { ok: true, done };
}

// `brief-changed` (spec des briefs, §6.3), le geste de l'hôte à un dépôt : un
// ticket `dev` ou `qa` sans demande de brief changé ouverte en reçoit une, sur
// sa sous-tâche active (ou le haut de sa pile, toutes finies) : il s'arrête
// (`stopped`). Sinon, un commentaire de l'orchestrateur (`noted`). Un ticket
// `done` ou `cancelled` : rien (`ignored`). Renvoyé avec le même numéro, rien
// de neuf : la même issue.
async function briefChanged(d: ChannelDeps, id: string, change: unknown, paths: unknown): Promise<ChannelReply> {
  if (typeof change !== "number" || !Number.isSafeInteger(change) || change < 1) throw new ChannelError("brief-changed: change must be a change number");
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > BRIEFS_MAX || !paths.every((p) => splitStorePath(p) !== null)) {
    throw new ChannelError(`brief-changed: paths must be a list of 1 to ${BRIEFS_MAX} brief paths`);
  }
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  if (t.status === "done" || t.status === "cancelled") return { ok: true, outcome: "ignored" };
  const requests = await tickets.listRequests({ ticket: id });
  if (requests.some((r) => briefChangeOf(r.text) === change)) return { ok: true, outcome: "stopped" };
  const { comments } = await tickets.listComments({ ticket: id });
  if (comments.some((c) => c.author === "orchestrator" && briefChangeOf(c.text) === change)) return { ok: true, outcome: "noted" };
  const text = briefChangeText(change, paths as string[]);
  if ((t.status === "dev" || t.status === "qa") && !requests.some((r) => r.answer === null && isBriefChange(r))) {
    const subtasks = await tickets.listSubtasks({ ticket: id });
    const on = activeSubtask(subtasks) ?? stackOf(subtasks, t.repositories[0]?.name ?? "").at(-1);
    if (on !== undefined) {
      await tickets.openRequest({ ticket: id, subtask: on.id, text });
      d.log(`brief-changed ${id}: change ${change}, stopped on ${on.id}`);
      return { ok: true, outcome: "stopped" };
    }
  }
  await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", text });
  d.log(`brief-changed ${id}: change ${change}, noted`);
  return { ok: true, outcome: "noted" };
}

async function peerComments(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new ChannelError("peer-comments: comments must be a list of 1 to 100 {key, author, subtask, where, text}");
  }
  const t = await tickets.getTicket({ id });
  if (!PEER_STATUSES.includes(t.status)) throw new ChannelError(`${id} is ${t.status}: peer comments go to a shipped ticket`);
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const items = raw.map((c, i) => {
    const n = i + 1;
    const fields = ["key", "author", "subtask", "where", "text"];
    if (!isObj(c) || Object.keys(c).some((k) => !fields.includes(k))) throw new ChannelError(`peer-comments: comment ${n} must be {key, author, subtask, where, text}`);
    const { key, author, subtask, where, text: body } = c;
    if (typeof key !== "string" || !key.startsWith("https://") || Buffer.byteLength(key, "utf8") > PR_URL_MAX ||
      CONTROL.test(key) || /\s/.test(key)) {
      throw new ChannelError(`peer-comments: comment ${n}'s key must be an https:// URL of at most ${PR_URL_MAX} bytes, without spaces`);
    }
    // null : l'humain lui-même, le compte GitHub de sa machine.
    if (author !== null && (typeof author !== "string" || !GITHUB_LOGIN.test(author))) {
      throw new ChannelError(`peer-comments: comment ${n}'s author must be a GitHub login, or null for the human`);
    }
    if (subtask !== null && !(typeof subtask === "string" && subtasks.some((s) => s.id === subtask))) {
      throw new ChannelError(`peer-comments: comment ${n}'s subtask must be a sub-task of ${id}, or null`);
    }
    if (where !== null && !(typeof where === "string" && where !== "" && Buffer.byteLength(where, "utf8") <= PR_URL_MAX && !CONTROL.test(where))) {
      throw new ChannelError(`peer-comments: comment ${n}'s where must be one line of at most ${PR_URL_MAX} bytes, or null`);
    }
    const text = typeof body === "string" ? body : "";
    if (text.trim() === "" || Buffer.byteLength(text, "utf8") > PEER_TEXT_MAX) {
      throw new ChannelError(`peer-comments: comment ${n}'s text must be a non-empty text of at most ${PEER_TEXT_MAX} bytes`);
    }
    const marker = `[github ${key}]`;
    const from = `From ${author === null ? "the human" : author}${subtask === null ? "" : `, on sub-task ${subtask}`}${where === null ? "" : ` (${where})`}:`;
    return { marker, subtask: subtask as string | null, text: `${marker}\n${from}\n\n${text}` };
  });
  // Une fois chacun : la première ligne d'un commentaire déjà gardé.
  const stored = new Set((await tickets.listComments({ ticket: id })).comments.map((c) => c.text.split("\n", 1)[0]));
  let added = 0;
  for (const item of items) {
    if (stored.has(item.marker)) continue;
    await tickets.addComment({ ticket: id, author: "peer", kind: "note", subtask: item.subtask, text: item.text });
    stored.add(item.marker);
    added++;
  }
  d.log(`peer-comments ${id}: ${added} added, ${items.length - added} already there`);
  return { ok: true, added };
}

// `shipped` : les liens des pull requests d'un ticket relu, puis le ticket en
// `pr-review`. Tout est vérifié avant la première écriture ; renvoyé, il ne
// change rien.
async function shipped(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new ChannelError("shipped: prs must be a list of 1 to 100 {subtask, url}");
  }
  const t = await tickets.getTicket({ id });
  if (t.status !== "human-review" && t.status !== "pr-review") {
    throw new ChannelError(`${id} is ${t.status}: only a reviewed ticket is shipped`);
  }
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const prs = raw.map((item, i): { subtask: string; url: string } => {
    const n = i + 1;
    if (!isObj(item) || Object.keys(item).some((k) => k !== "subtask" && k !== "url")) {
      throw new ChannelError(`shipped: pr ${n} must be {subtask, url}`);
    }
    const s = subtasks.find((x) => x.id === item.subtask);
    if (!s || s.kind !== "implementation" || s.status !== "done") {
      throw new ChannelError(`shipped: pr ${n} names ${typeof item.subtask === "string" && item.subtask.length <= 40 ? item.subtask : "something"}, ` +
        `which is not a done implementation sub-task of ${id}`);
    }
    const url = item.url;
    if (typeof url !== "string" || !url.startsWith("https://") || Buffer.byteLength(url, "utf8") > PR_URL_MAX ||
      /[\u0000-\u0020\u007f-\u009f]/.test(url)) {
      throw new ChannelError(`shipped: pr ${n}'s url must be an https:// URL of at most ${PR_URL_MAX} bytes`);
    }
    return { subtask: s.id, url };
  });
  for (const p of prs) {
    const s = subtasks.find((x) => x.id === p.subtask)!;
    if (s.pr !== p.url) await tickets.setSubtaskLinks({ id: p.subtask, pr: p.url });
  }
  if (t.status !== "pr-review") {
    // Le moment de la livraison, que waitingSince lit (#240, lot 3) : une fois,
    // même renvoyé après un statut qui n'a pas pu s'écrire.
    if (lastStep((await tickets.listComments({ ticket: id })).comments)?.kind !== "ship") {
      await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: shipText(prs.length) });
    }
    await tickets.setTicketStatus({ id, status: "pr-review" });
    d.log(`shipped ${id}: ${prs.length} pull request${prs.length === 1 ? "" : "s"}`);
  }
  return { ok: true };
}

// La pile d'un ticket en `spec`, dans l'ordre de la liste (le rang) ; la
// position compte les sous-tâches du même dépôt. Une pile interrompue reprend :
// les sous-tâches déjà là doivent être le début de la liste (même dépôt, même
// texte, dans l'ordre), les autres sont créées, puis le ticket passe `dev`.
async function createStack(d: ChannelDeps, id: string, items: StackItem[]): Promise<ChannelReply> {
  const { tickets } = d;
  const ticket = await inSpec(tickets, id, "a stack is created");
  const declared = new Set(ticket.repositories.map((r) => r.name));
  const unknown = items.find((x) => !declared.has(x.repository));
  if (unknown) throw new ChannelError(`create-stack: ${id} does not declare the repository ${unknown.repository}`);
  // Pas de pile sur une base que le miroir d'origine n'a pas (première installation, §6.1).
  const host = hostOf(d);
  for (const r of ticket.repositories.filter((x) => items.some((it) => it.repository === x.name))) {
    if (r.base.startsWith("stack:")) continue;
    await checkedBase(host, r.name, r.base);
  }
  const existing = await tickets.listSubtasks({ ticket: id });
  const prefix = existing.length <= items.length &&
    existing.every((s, i) => s.repository === items[i]!.repository && s.text === items[i]!.text && s.rank === i + 1);
  if (!prefix) throw new ChannelError(`create-stack: ${id} already has sub-tasks that are not the start of this list`);
  const ids = existing.map((s) => s.id);
  for (let i = existing.length; i < items.length; i++) {
    const { repository, title: name, text: body } = items[i]!;
    const position = items.slice(0, i + 1).filter((x) => x.repository === repository).length;
    const s = await tickets.createSubtask({ ticket: id, repository, position, rank: i + 1, kind: "implementation", title: name, text: body });
    ids.push(s.id);
  }
  await tickets.setTicketStatus({ id, status: "dev" });
  d.log(`create-stack ${id}: ${items.length} sub-tasks (${items.length - existing.length} created), ticket to dev`);
  return { ok: true, subtasks: ids };
}

// Les correctifs d'une revue, sur un ticket en `human-review` ou `pr-review` :
// toute la liste est vérifiée avant la première création ; puis un addFix par
// élément, dans l'ordre (un correctif d'une QA et d'une revue sont la même
// sous-tâche, jamais créée deux fois), puis le ticket en `dev`. Reprise avec la
// même liste, elle ne crée que ce qui manque.
async function createFixes(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  const ticket = await tickets.getTicket({ id });
  const stopped = await stoppedByBrief(tickets, ticket);
  if (ticket.status !== "human-review" && ticket.status !== "pr-review" && !stopped) {
    throw new ChannelError(`${id} is ${ticket.status}: fixes are created only for a ticket in review, or stopped by a changed brief`);
  }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > FIXES_MAX) {
    throw new ChannelError(`create-fixes: fixes must be a list of 1 to ${FIXES_MAX} fixes`);
  }
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const items = raw.map((x, i) => {
    if (!isObj(x) || Object.keys(x).length !== 3 || !("fixes" in x) || !("title" in x) || !("text" in x)) {
      throw new ChannelError(`create-fixes: fix ${i + 1} must be {"fixes", "title", "text"}`);
    }
    const fixes = x.fixes;
    if (fixes !== null && (typeof fixes !== "string" || resolveFixed(subtasks, fixes) === null)) {
      const named = typeof fixes === "string" && /^[A-Za-z0-9.-]{1,40}$/.test(fixes) ? fixes : "something";
      throw new ChannelError(`create-fixes: fix ${i + 1} names ${named}, which is not a sub-task of ${id}`);
    }
    return {
      fixes: fixes as string | null, title: title(x.title, `create-fixes: the title of fix ${i + 1}`),
      text: text(x.text, `create-fixes: the text of fix ${i + 1}`),
    };
  });
  const ids: string[] = [];
  for (const item of items) ids.push((await addFix(tickets, ticket, item)).id);
  // Arrêté en `dev`, il y reste ; en `qa` ou en revue, il repasse `dev`.
  if (ticket.status !== "dev") await tickets.setTicketStatus({ id, status: "dev" });
  d.log(`create-fixes ${id}: ${items.length} sub-tasks, ticket to dev`);
  return { ok: true, subtasks: ids };
}

// Une requête, une réponse ; ne lève jamais.
export async function handleChannel(d: ChannelDeps, line: string, verbs: ChannelVerbs = "pilot"): Promise<ChannelReply> {
  try {
    if (Buffer.byteLength(line, "utf8") > CHANNEL_LINE_MAX) throw new ChannelError(`the request is longer than ${CHANNEL_LINE_MAX} bytes`);
    const { op, req } = parse(line, verbs === "human" ? HUMAN_VERBS : VERBS);
    return await run(d, op, req);
  } catch (e) {
    // Un refus de l'hôte dit quoi faire (une base absente, un dépôt non déclaré) : tel quel.
    if (e instanceof ChannelError || e instanceof ConnectorError || e instanceof RuleError || e instanceof HostError) return { ok: false, error: e.message };
    return { ok: false, error: "internal error" };
  }
}

// Sert le canal jusqu'à l'abandon du signal. Une socket laissée par un crash
// est retirée ; la nouvelle est en 660, au groupe `group` s'il est donné. Une
// requête par connexion : la première ligne, la réponse, la fermeture ; une
// connexion muette 10 s est coupée.
// `verbs: "human"` : le canal réservé, sa socket en 600, sans groupe, créée
// sous un umask qui ne laisse jamais d'instant où elle serait ouverte à d'autres.
export async function serveChannel(
  d: ChannelDeps, opts: { path: string; group: number | null; verbs?: ChannelVerbs }, signal: AbortSignal,
): Promise<void> {
  const verbs = opts.verbs ?? "pilot";
  try {
    if (lstatSync(opts.path).isSocket()) unlinkSync(opts.path);
  } catch {}
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buf = "";
    let size = 0;
    let answered = false;
    const reply = (r: ChannelReply): void => {
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      socket.end(`${JSON.stringify(r)}\n`);
    };
    const timer = setTimeout(() => {
      answered = true;
      socket.destroy();
    }, LINE_TIMEOUT_MS);
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      if (answered) return;
      size += Buffer.byteLength(chunk);
      if (size > CHANNEL_LINE_MAX + 1) return reply({ ok: false, error: `the request is longer than ${CHANNEL_LINE_MAX} bytes` });
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      answered = true;
      clearTimeout(timer);
      void handleChannel(d, buf.slice(0, nl), verbs).then((r) => socket.end(`${JSON.stringify(r)}\n`));
    });
  });
  const previous = verbs === "human" ? process.umask(0o177) : null;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(opts.path, () => resolve());
    });
  } finally {
    if (previous !== null) process.umask(previous);
  }
  if (verbs === "human") {
    chmodSync(opts.path, 0o600);
  } else {
    chmodSync(opts.path, 0o660);
    if (opts.group !== null) chownSync(opts.path, process.getuid?.() ?? -1, opts.group);
  }
  await new Promise<void>((resolve) => {
    const stop = () => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    };
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  try {
    unlinkSync(opts.path);
  } catch {}
}
