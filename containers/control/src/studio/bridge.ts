import { createStudioPublish } from "./publish.ts";
import { exportToStudio, type ExportBackoff } from "./export.ts";
import { createBriefSync } from "./briefs.ts";
import { createAgentRunReport, type AgentRunQueue } from "./agent-runs.ts";
import { createJourneyReport, type JourneyStore } from "./journey.ts";
import { createSquadPauseRead, type SquadPause } from "./squad-pause.ts";
import { organisationGuard } from "./organisation.ts";
import { briefChanged } from "../orchestrator/channel.ts";
import { readFileSync } from "node:fs";
import timers from "node:timers/promises";
import { parseStudioSettings, studioId, studioKey, type StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import { StudioBaseError, type MarkdownBase, type StudioLine, type StudioPlanning } from "../tickets/markdown-base.ts";
import { isGitRef, isRank, isSprint, isTitle, type Ticket } from "../../../../shared/src/ticket/model.ts";
import { parseEnvelope } from "../../../../shared/src/ticket/envelope.ts";
import { StudioTooOld, tooOld } from "./format.ts";
import type { HostApi } from "../orchestrator/host-client.ts";

import { object, readStudioCredential, StudioError, studioRequest, type Obj } from "../../../../shared/src/studio-http.ts";

const POLL_MS = 20_000;
const MAX_PROBLEMS = 64;
const MAX_PAGES = 1_000;

// Les epics du backlog sont lus à chaque tour, page par page, avant ses tâches :
// une tâche s'importe sous n'importe lequel d'entre eux, et un epic créé au
// Studio est suivi au tour suivant. L'epic de la config reste celui où partent
// les tickets locaux : il doit être du nombre.
type Epics = { ids: Set<string>; backlogId: string };
type Scan = {
  epics: Epics | null; found: { ids: Set<string>; backlogId: string | null; configured: boolean };
  cursor: string | null; seen: Set<string>; pages: number;
  page: { items: unknown[]; index: number; next: string | null } | null;
  problems: string[];
};

function eligible(item: Obj, backlog: string, epics: Epics): boolean {
  if (item.type !== "tache" || object(item.backlog).key !== backlog || object(item.backlog).id !== epics.backlogId ||
      !(item.parentId === null || studioId(item.parentId))) throw new StudioError("invalid Studio item identity.");
  if (item.parentId === null || !epics.ids.has(item.parentId)) return false;
  const category = object(item.status).category;
  if (category === "done") return false;
  if (category !== "todo" && category !== "in_progress") throw new StudioError("unreadable Studio status category.");
  return true;
}

// Le sprint (`{ id, name, state } | null`) et le rang d'une tâche, dans sa ligne de
// la liste. Un Studio d'avant ne les donne pas : le ticket garde ce qu'il avait.
function planningOf(item: Obj): StudioPlanning | null {
  if (!("sprint" in item) && !("rank" in item)) return null;
  const sprint = item.sprint === null ? null : object(item.sprint);
  const planning = { sprint: sprint === null ? null : { name: sprint.name, state: sprint.state }, rank: item.rank ?? null };
  if ((planning.sprint !== null && !isSprint(planning.sprint)) || !(planning.rank === null || isRank(planning.rank))) {
    throw new StudioError("invalid sprint or rank.");
  }
  return planning as StudioPlanning;
}

// Les lignes `studio-` de l'en-tête que le Studio rend pour une tâche (`document`,
// dans le détail comme dans chaque ligne de la liste), copiées telles quelles dans
// ticket.md. Une clé `studio-` inconnue passe ; une clé qui n'est pas `studio-` ne
// passe jamais, ni `studio-origin`, que le runtime écrit depuis sa configuration.
// Le JSON fait foi : l'identité de l'en-tête doit être celle du JSON, et le sprint
// et le rang du JSON, quand il les donne, remplacent ceux de l'en-tête.
const STUDIO_KEY = /^studio-[a-z-]+$/;
function studioLines(item: Obj, id: string, key: string, backlog: string): StudioLine[] {
  if (typeof item.document !== "string") throw tooOld("nothing is imported");
  let lines: StudioLine[];
  try {
    lines = parseEnvelope(item.document).fields.filter(([k]) => STUDIO_KEY.test(k) && k !== "studio-origin");
  } catch {
    throw new StudioError("unreadable Studio document.");
  }
  const at = (k: string) => lines.find(([x]) => x === k);
  if (at("studio-id")?.[1] !== id || at("studio-key")?.[1] !== key || at("studio-backlog")?.[1] !== backlog) {
    throw new StudioError("Studio document does not match the task.");
  }
  const planning = planningOf(item);
  if (planning !== null) {
    const set = (k: string, v: string) => {
      const line = at(k);
      if (line === undefined) lines.push([k, v]);
      else line[1] = v;
    };
    set("studio-sprint", planning.sprint?.name ?? "");
    set("studio-sprint-state", planning.sprint?.state ?? "");
    set("studio-rank", planning.rank ?? "");
  }
  // Ce que ticket.md relit à chaque lecture du ticket : un sprint ou un rang illisible n'y entre pas.
  const sprint = at("studio-sprint")?.[1] ?? "", rank = at("studio-rank")?.[1] ?? "";
  if ((sprint !== "" && !isSprint({ name: sprint, state: at("studio-sprint-state")?.[1] ?? "" })) || (rank !== "" && !isRank(rank))) {
    throw new StudioError("invalid sprint or rank.");
  }
  return lines;
}

export type ImportResult = { problems: string[]; retryAfterMs: number; quota?: boolean; afterReport?: () => void };

function report(problems: string[], message: string) {
  if (problems.length < MAX_PROBLEMS) problems.push(message);
  else if (problems.length === MAX_PROBLEMS) problems.push("Studio import: additional tasks also need attention.");
}

export function createStudioImport(settings: StudioSettings, db: MarkdownBase, base: HostApi["base"], send = fetch) {
  const { origin, epic, backlog, repository } = settings;
  const itemUrl = (key: string) => new URL("/api/v1/items/" + key + "?format=document", origin);
  let scan: Scan | null = null;
  const backoff: ExportBackoff = new Map();
  return async (signal?: AbortSignal): Promise<ImportResult> => {
    let recovery: string[] = [];
    try {
      const imports = db.scanStudioImports(origin);
      recovery = imports.problems;
      scan ??= { epics: null, found: { ids: new Set(), backlogId: null, configured: false }, cursor: null, seen: new Set(), pages: 0, page: null, problems: [] };
      let token: string;
      try {
        token = readStudioCredential(settings.credential);
      } catch {
        throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
      }
      const read = (url: URL) => studioRequest(url, token, send, signal);
      // Le quota peut interrompre un détail ou la lecture de la page suivante.
      // Seules les réponses traitées font avancer la position.
      const state = scan;
      const started = Date.now();
      let branch: string | undefined;
      for (let pages = 0; pages < 50 && Date.now() - started < 15_000; ) {
        if (signal?.aborted) break;
        if (!state.page) {
          if (state.pages >= MAX_PAGES) throw new StudioError(`page limit reached (${MAX_PAGES}). Check the backlog and Studio pagination.`);
          const url = new URL("/api/v1/items", origin);
          url.search = new URLSearchParams({ backlog, type: state.epics ? "tache" : "epic", limit: "100", format: "document" }).toString();
          if (state.cursor !== null) url.searchParams.set("cursor", state.cursor);
          const { items, nextCursor } = await read(url);
          if (!Array.isArray(items) || items.length > 100 || !(nextCursor === null ||
              (typeof nextCursor === "string" && nextCursor.length > 0 && nextCursor.length <= 4096))) {
            throw new StudioError("unreadable Studio page or cursor.");
          }
          state.page = { items, next: nextCursor, index: 0 };
          pages++;
          state.pages++;
        }
        const page = state.page;
        if (!state.epics) {
          // Le détail d’un epic peut contenir tout son historique et ses enfants.
          // La liste donne leurs UUID, même quand ce détail est trop grand.
          const found = state.found;
          for (const match of page.items.map(object)) {
            const b = object(match.backlog);
            if (match.type !== "epic" || !studioId(match.id) || b.key !== backlog || !studioId(b.id) ||
                (found.backlogId !== null && found.backlogId !== b.id)) {
              throw new StudioError("invalid epic identity. Check project.tickets.studio.");
            }
            // Chaque ligne d'une liste porte son en-tête ; sans lui, le Studio est trop ancien et rien n'est lu ni envoyé.
            if (typeof match.document !== "string") throw tooOld("nothing is imported");
            found.backlogId = b.id;
            found.ids.add(match.id);
            if (match.key === epic) found.configured = true;
          }
          if (page.next === null) {
            if (!found.configured || found.backlogId === null) {
              throw new StudioError("epic not found in the configured backlog. Check project.tickets.studio.");
            }
            // Les tickets locaux partent avant chaque lecture des tâches : un item
            // tout juste créé y est déjà rattaché à son ticket. Après celle des epics :
            // le Studio vient de montrer qu'il sert le format, donc l'échelle de
            // priorité commune ; rien ne part vers un Studio trop ancien.
            const exported = await exportToStudio(settings, db, token, send, signal, backoff);
            state.problems.push(...exported.problems);
            state.epics = { ids: found.ids, backlogId: found.backlogId };
            state.cursor = null;
            state.page = null;
            state.seen.clear();
            continue;
          }
          page.index = page.items.length;
        }
        if (page.index === page.items.length) {
          const next = page.next;
          if (next === null) {
            scan = null;
            return { problems: [...recovery, ...state.problems], retryAfterMs: POLL_MS };
          }
          if (state.seen.has(next)) throw new StudioError("pagination repeated a cursor. Check the Studio response.");
          state.seen.add(next);
          state.cursor = next;
          state.page = null;
          continue;
        }
        const summary = object(page.items[page.index]);
        const key = studioKey(summary.key, backlog) ? summary.key : null;
        try {
          if (!key || !studioId(summary.id)) throw new StudioError("invalid Studio item identity.");
          // Chaque ligne d'une liste porte son en-tête ; sans lui, le Studio est trop ancien (D8).
          if (typeof summary.document !== "string") throw tooOld("nothing is imported");
          // Les lignes `studio-` (le sprint et le rang, l'état de la tâche dans le
          // Studio) suivent la tâche à chaque passe, qu'elle soit ouverte ou finie :
          // seule une tâche déjà importée a un ticket à tenir, et seul son en-tête
          // est lu. Celui d'une tâche à importer se lit dans son détail ; celui d'une
          // tâche qui ne concerne pas ce runtime n'est pas lu du tout.
          const known = imports.ticketOf(summary.id);
          if (known !== undefined) {
            // L'UUID décide : sous une autre clé (backlog renommé), le ticket suit.
            db.setStudioKey(origin, known, summary.id, key, backlog);
            db.setStudioHeader(origin, known, summary.id, studioLines(summary, summary.id, key, backlog));
          }
          if (eligible(summary, backlog, state.epics!) && known === undefined && !db.resumeStudioTicket(origin, summary.id)) {
            const task = object((await read(itemUrl(key))).item);
            if (task.key !== key || task.id !== summary.id) throw new StudioError("Studio detail does not match the selected task.");
            // L'en-tête du détail est celui que le ticket et son reçu d'import prennent.
            const lines = studioLines(task, summary.id, key, backlog);
            if (!eligible(task, backlog, state.epics!)) {
              page.index++;
              continue;
            }
            const { title, description, priority } = task;
            if (!isTitle(title) || title.length > 200 || !(description === null || typeof description === "string") ||
                typeof priority !== "number" || !Number.isInteger(priority) || priority < 0 || priority > 4) {
              throw new StudioError("invalid title, description or priority.");
            }
            if (!branch) {
              const resolved = await base(repository);
              if (!resolved.present || !isGitRef(resolved.base)) throw new StudioError(`base branch unavailable for ${repository}. Run forge sync.`);
              branch = resolved.base;
            }
            const id = db.importStudioTicket({ origin, id: summary.id, key, backlog }, {
              title, description: description ?? "", // La même échelle des deux côtés (0 aucune, 1 urgente … 4 basse) : aucune conversion.
              priority: priority as Ticket["priority"],
              repositories: [{ name: repository, base: branch }],
            }, lines);
            // Un ticket retrouvé par son reçu (une passe interrompue) suit aussi.
            db.setStudioKey(origin, id, summary.id, key, backlog);
            db.setStudioHeader(origin, id, summary.id, lines);
          }
        } catch (error) {
          if (error instanceof StudioBaseError || error instanceof StudioTooOld || (error instanceof StudioError && [401, 429].includes(error.status))) throw error;
          const reason = error instanceof StudioError ? error.message : "cannot import the task. Check the Markdown base and repository.";
          report(state.problems, `Studio ${key ?? "item"}: ${reason}`);
        }
        page.index++;
      }
      return { problems: [...recovery, ...state.problems], retryAfterMs: 1_000 };
    } catch (error) {
      const issue = error instanceof StudioError ? error : new StudioError(error instanceof StudioBaseError ? error.message : "cannot read the local import receipts. Check the Markdown base.");
      const problems = [...recovery, ...(scan?.problems ?? []), `Studio ${backlog} (${epic}): ${issue.message}`];
      if (issue.status !== 429) scan = null;
      return { problems, retryAfterMs: issue.retryAfterMs || POLL_MS, ...(issue.status === 429 && { quota: true }) };
    }
  };
}

// Le réseau du Studio a sa propre boucle. Une attente de quota ou de réponse
// n’interrompt ni le canal de lecture du contrôle ni les missions en cours.
// `briefs` : de quoi tenir un dossier des spécifications au pas d'un jeu,
// quand la config le demande (spec de la synchro des briefs avec le Studio).
export type StudioBriefsDeps = { store: string; stateFile: string; host: Pick<HostApi, "syncBrief" | "syncBriefFile"> };

// Une passe demandée (forge start, par le verbe `studio-sync` du canal réservé) :
// chaque pont part tout de suite, sans attendre son tour, sauf celui qu'un quota
// retient. La demande est servie par la première passe complète qui commence
// après elle : un import qui reprend une page plus loin n'en est que le début.
export type StudioSyncReply = { done: boolean; problems: string[] };

export class StudioDemand {
  private waiting: ((problems: string[]) => void)[] = [];
  private kick: (() => void) | null = null;

  // L'humain : une passe maintenant, sa fin attendue au plus `ms`.
  request(ms: number): Promise<StudioSyncReply> {
    return new Promise((resolve) => {
      const served = (problems: string[]) => {
        clearTimeout(timer);
        resolve({ done: true, problems });
      };
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w !== served);
        resolve({ done: false, problems: [] });
      }, ms);
      this.waiting.push(served);
      this.kick?.();
    });
  }

  // La boucle : dort `ms`, moins si une passe est demandée ou le service s'arrête.
  async sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (this.waiting.length > 0 || signal.aborted) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        this.kick = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
      this.kick = done;
    });
  }

  // Au début d'une passe : les demandes qu'elle prend en charge.
  take(): ((problems: string[]) => void)[] {
    const w = this.waiting;
    this.waiting = [];
    return w;
  }
}

// Une passe qui reprend dans la seconde (un import au milieu de l'epic) n'est
// pas finie : la demande attend la suivante.
const CONTINUES_MS = 1_000;

export async function pollStudio(file: string, db: MarkdownBase, base: HostApi["base"], signal: AbortSignal,
  publish: (problems: string[]) => void, sendRaw = fetch, briefs?: StudioBriefsDeps, demand = new StudioDemand(),
  agentRuns?: AgentRunQueue, journey?: JourneyStore, pause?: SquadPause): Promise<void> {
  let run: ((signal: AbortSignal, force: boolean) => Promise<ImportResult & { continues: boolean }>) | undefined;
  // Les demandes en cours de service, et si leur première passe est faite.
  let serving: ((problems: string[]) => void)[] = [];
  while (!signal.aborted) {
    try {
      if (!run) {
        try {
          const settings = parseStudioSettings(JSON.parse(readFileSync(file, "utf8")), "Studio");
          // Un jeton d'une autre organisation que celle de la config n'envoie rien (organisation.ts).
          const send = organisationGuard(settings, sendRaw);
          // La pause de la squad d'abord (squad-pause.ts) : l'orchestrateur attend sa lecture.
          const bridges: ((signal?: AbortSignal) => Promise<ImportResult>)[] = [
            ...(pause ? [createSquadPauseRead(settings, pause, send)] : []),
            createStudioPublish(settings, db, send), createStudioImport(settings, db, base, send),
          ];
          if (settings.briefs && briefs) {
            const sync = createBriefSync({
              settings: { ...settings, briefs: settings.briefs }, store: briefs.store, stateFile: briefs.stateFile, host: briefs.host, send,
              noteChange: async (ticket, change, paths) => {
                await briefChanged({ tickets: db, log: line => console.log(`[orchestrator] studio briefs: ${line}`) }, ticket, change, paths);
              },
            });
            bridges.push(sync);
          }
          // Les passages d'agents en attente (agent-runs.ts), déclarés à leur tâche.
          if (agentRuns) bridges.push(createAgentRunReport(settings, db, agentRuns, send));
          // Le trajet de chaque tâche (journey.ts) : ses étapes et ses questions.
          if (journey) bridges.push(createJourneyReport(settings, db, journey, send));
          const due = bridges.map(() => 0), issues: string[][] = bridges.map(() => []);
          // Jusqu'à quand un quota retient chaque pont : une demande ne le force pas.
          const quotaUntil = bridges.map(() => 0);
          let first = 0;
          run = async (signal, force) => {
            let afterReport: ImportResult["afterReport"];
            let continues = false;
            // Après un quota, le pont suivant passe d'abord : chacun son tour.
            for (const i of bridges.map((_, k) => (first + k) % bridges.length)) {
              if (signal.aborted || quotaUntil[i] > Date.now() || (!force && due[i] > Date.now())) continue;
              const pass = await bridges[i](signal);
              issues[i] = pass.problems;
              if (pass.afterReport) afterReport = pass.afterReport;
              due[i] = Date.now() + pass.retryAfterMs;
              if (pass.quota) {
                quotaUntil[i] = due[i];
                first = (i + 1) % bridges.length;
                return { problems: issues.flat(), retryAfterMs: pass.retryAfterMs, afterReport, continues: false };
              }
              if (pass.retryAfterMs <= CONTINUES_MS) continues = true;
            }
            return { problems: issues.flat(), retryAfterMs: Math.max(1, Math.min(...due) - Date.now()), afterReport, continues };
          };
        } catch {
          publish(["Studio import: cannot read its configuration in the control container. Run forge team up."]);
          return;
        }
      }
      const asked = demand.take();
      serving.push(...asked);
      const { problems, retryAfterMs, afterReport, continues } = await run(signal, asked.length > 0);
      publish(problems);
      afterReport?.();
      if (!continues) {
        for (const served of serving) served(problems);
        serving = [];
      }
      await demand.sleep(retryAfterMs, signal);
    } catch {
      if (signal.aborted) return;
      run = undefined;
      const message = "Studio import: unexpected error. Import will retry in 20 seconds.";
      console.error(`[orchestrator] problem: ${message}`);
      // Le canal peut lui-même être à l’origine de l’exception.
      try { publish([message]); } catch {}
      await timers.setTimeout(POLL_MS, undefined, { signal }).catch(() => {});
    }
  }
}
