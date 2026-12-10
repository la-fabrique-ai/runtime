// Le trajet d'une tâche du Studio (Squad IA V2, lot 5) : les étapes que la squad lui fait
// franchir, ses retours en arrière et ses questions à l'humain, déclarés par
// `POST /api/v1/items/{KEY}/journey`.
//
// À chaque passe, la boucle du Studio lit chaque ticket relié (son statut, ses demandes) et
// en tire les évènements nouveaux, gardés dans l'état de l'orchestrateur avant l'envoi : un
// fichier par ticket, qui retient aussi le dernier statut vu. Un évènement a un `externalId`
// stable : renvoyé après une panne ou un redémarrage, le Studio rend `replayed: true`. Les
// évènements d'un ticket partent dans l'ordre ; une panne ne retient jamais une mission.
// La livraison (`livre`) n'est pas déclarée : le Studio la note quand l'humain passe la
// tâche en Terminé. La pull request de chaque sous-tâche se déclare dès que le ticket la
// connaît, par son adresse seule : le runtime n'en sait pas la taille.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MarkdownBase } from "../tickets/markdown-base.ts";
import type { Request, Subtask, Ticket, TicketStatus } from "../../../../shared/src/ticket/model.ts";
import type { StudioSettings, StudioSource } from "../../../../shared/src/ticket/studio-source.ts";
import type { ImportResult } from "./bridge.ts";
import { studioText } from "./outbox.ts";
import { object, readStudioCredential, StudioError, studioRequest } from "../../../../shared/src/studio-http.ts";

export type JourneyStep = "depile" | "plan" | "code" | "tests" | "relecture_ia" | "relecture_code" | "recette" | "livre";
type Actor = { agent: "pilote" | "dev" | "qa" };
export type JourneyBody = { externalId: string; at: string; actor?: Actor } & (
  | { type: "step"; step: JourneyStep }
  | { type: "back"; from: JourneyStep; to: JourneyStep }
  | { type: "question"; text: string }
  | { type: "answer"; questionId: string }
  | { type: "pr"; number: number; url: string }
);

// L'étape du Studio de chaque statut du runtime, et qui la tient. `pr-review` (les PR en
// relecture sur GitHub) reste en relecture ; `done` et `cancelled` ne se déclarent pas.
const STEPS: Partial<Record<TicketStatus, { step: JourneyStep; actor: Actor }>> = {
  spec: { step: "plan", actor: { agent: "pilote" } },
  dev: { step: "code", actor: { agent: "dev" } },
  qa: { step: "tests", actor: { agent: "qa" } },
  "human-review": { step: "relecture_code", actor: { agent: "pilote" } },
  "pr-review": { step: "relecture_code", actor: { agent: "pilote" } },
};
const TEXT_MAX = 4000;

// Ce que le ticket a déjà déclenché : le dernier statut vu, les demandes et réponses déjà
// tirées, les sous-tâches dont la pull request est déclarée, et ce qui attend l'envoi. L'`externalId` d'une étape nomme sa transition (le statut
// et l'instant du ticket), jamais un compteur : un état perdu ne réutilise aucun identifiant
// pour un autre évènement.
export type JourneyState = {
  status: TicketStatus | null; picked: boolean; questions: string[]; answers: string[]; prs: string[]; pending: JourneyBody[];
};
export const emptyState = (): JourneyState => ({ status: null, picked: false, questions: [], answers: [], prs: [], pending: [] });

// Le numéro d'une pull request GitHub (`/pull/12`) ou d'une merge request GitLab
// (`/merge_requests/12`), d'après son adresse ; null pour une autre adresse.
export function prNumber(url: string): number | null {
  const match = /\/(?:pull|merge_requests)\/([1-9][0-9]{0,8})(?:[/?#]|$)/.exec(url);
  return match ? Number(match[1]) : null;
}

// Les évènements nouveaux d'un ticket, d'après son statut et ses demandes. Pur : l'état
// rendu remplace le précédent. Un ticket vu pour la première fois hors de `todo` est dépilé
// à son premier changement connu ; un retour de `qa` ou de la relecture vers `dev` est un
// retour en arrière.
export function journeyEvents(ticket: Ticket, requests: Request[], state: JourneyState, token: string, subtasks: Subtask[] = []): JourneyState {
  const next: JourneyState = {
    ...state, questions: [...state.questions], answers: [...state.answers], prs: [...state.prs], pending: [...state.pending],
  };
  const shipped = subtasks.filter((s) => s.pr && prNumber(s.pr) !== null);
  const id = (name: string) => `runtime/${ticket.id}/${name}`;
  const at = new Date(Date.parse(ticket.updatedAt) || Date.now()).toISOString();
  const moment = Date.parse(at);
  const facts: { at: string; push: () => void }[] = [];

  // Un ticket déjà fini quand le pont le découvre n'a pas de trajet à refaire.
  if (state.status === null && (ticket.status === "done" || ticket.status === "cancelled")) {
    next.status = ticket.status;
    next.questions = requests.map((q) => q.id);
    next.answers = requests.filter((q) => q.answer !== null).map((q) => q.id);
    next.prs = shipped.map((s) => s.id);
    return next;
  }
  if (ticket.status !== state.status) {
    facts.push({ at, push: () => {
      if (!next.picked && ticket.status !== "todo") {
        next.picked = true;
        next.pending.push({ externalId: id("picked"), at, actor: { agent: "pilote" }, type: "step", step: "depile" });
      }
      const from = state.status && STEPS[state.status]?.step;
      const to = STEPS[ticket.status];
      if (to && from && to.step === "code" && (from === "tests" || from === "relecture_code")) {
        next.pending.push({ externalId: id(`back-${state.status}-${moment}`), at, actor: STEPS[state.status!]!.actor, type: "back", from, to: "code" });
      }
      if (to && to.step !== from) {
        next.pending.push({ externalId: id(`step-${ticket.status}-${moment}`), at, actor: to.actor, type: "step", step: to.step });
      }
      next.status = ticket.status;
    } });
  }
  for (const q of requests) {
    if (!state.questions.includes(q.id)) {
      facts.push({ at: q.at, push: () => {
        next.questions.push(q.id);
        next.pending.push({
          externalId: id(`request-${q.id}`), at: new Date(Date.parse(q.at) || Date.now()).toISOString(),
          actor: { agent: q.subtask ? "dev" : "pilote" }, type: "question", text: studioText(q.text, token).slice(0, TEXT_MAX) || "Demande",
        });
      } });
    }
    if (q.answer !== null && !state.answers.includes(q.id)) {
      const answeredAt = q.answeredAt ?? at;
      facts.push({ at: answeredAt, push: () => {
        next.answers.push(q.id);
        next.pending.push({ externalId: id(`answer-${q.id}`), at: new Date(Date.parse(answeredAt) || Date.now()).toISOString(), type: "answer", questionId: id(`request-${q.id}`) });
      } });
    }
  }
  // Une pull request se déclare une fois par sous-tâche, au moment où le ticket la connaît.
  // Un ticket déjà fini (un état d'avant les pull requests) les retient sans les déclarer.
  const closed = (status: TicketStatus | null) => status === "done" || status === "cancelled";
  for (const s of shipped) {
    if (state.prs.includes(s.id)) continue;
    if (closed(state.status) && closed(ticket.status)) {
      next.prs.push(s.id);
      continue;
    }
    facts.push({ at, push: () => {
      next.prs.push(s.id);
      next.pending.push({ externalId: id(`pr-${s.id}`), at, actor: { agent: "pilote" }, type: "pr", number: prNumber(s.pr!)!, url: s.pr! });
    } });
  }
  // Une demande avant sa réponse, puis le statut, à la même milliseconde (comme la publication).
  for (const fact of facts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) fact.push();
  return next;
}

// ---------------------------------------------------------------- l'état, un fichier par ticket

const NAME = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;

export class JourneyStore {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  // Un fichier illisible repart de zéro : les `externalId` stables évitent les doublons.
  read(ticket: string): JourneyState {
    if (!NAME.test(ticket)) throw new Error(`invalid ticket id: ${ticket}`);
    try {
      const v = object(JSON.parse(readFileSync(join(this.dir, `${ticket}.json`), "utf8")));
      if (!Array.isArray(v.pending) || !Array.isArray(v.questions) || !Array.isArray(v.answers)) throw new Error();
      // Un état d'avant les pull requests n'en a déclaré aucune.
      if (v.prs !== undefined && !Array.isArray(v.prs)) throw new Error();
      return { ...emptyState(), ...v } as JourneyState;
    } catch {
      return emptyState();
    }
  }

  write(ticket: string, state: JourneyState): void {
    if (!NAME.test(ticket)) throw new Error(`invalid ticket id: ${ticket}`);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = join(this.dir, `.${ticket}.json.tmp-${randomUUID()}`);
    writeFileSync(tmp, JSON.stringify(state) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, join(this.dir, `${ticket}.json`));
  }
}

// ---------------------------------------------------------------- l'envoi, dans la boucle du Studio

const POLL_MS = 20_000;
const PER_PASS = 40;
// Ces refus ne changeront pas au prochain envoi : l'évènement est abandonné, journalisé.
// 403 : le jeton ne peut pas modifier cette tâche ; 409 : une personne hors de la squad,
// une réponse sans sa question.
const PERMANENT = [400, 403, 404, 409, 413, 422];

export function createJourneyReport(
  settings: StudioSettings, db: Pick<MarkdownBase, "studioTargets" | "getTicket" | "listRequests" | "listSubtasks">, store: JourneyStore, send = fetch,
  log: (line: string) => void = (line) => console.log(`[orchestrator] studio journey: ${line}`),
): (signal?: AbortSignal) => Promise<ImportResult> {
  let blockedUntil = 0, authFailures = 0;
  let authIssue: string | null = null;
  const waits = new Map<string, { failures: number; at: number; issue: string }>();
  return async (signal) => {
    // Un jeton refusé ou un quota n'arrête que l'envoi : les faits se tirent toujours.
    let stop: ImportResult | null = Date.now() < blockedUntil
      ? { problems: authIssue ? [authIssue] : [], retryAfterMs: Math.min(POLL_MS, blockedUntil - Date.now()) }
      : null;
    let token: string;
    let targets: { ticket: string; source: StudioSource }[];
    try {
      token = readStudioCredential(settings.credential);
      targets = db.studioTargets(settings.origin);
    } catch {
      return { problems: ["Studio journey: cannot read the token file or the Markdown base. Run forge team up."], retryAfterMs: POLL_MS };
    }
    if (!stop) authIssue = null;
    const tickets = new Set(targets.map((t) => t.ticket));
    for (const ticket of waits.keys()) if (!tickets.has(ticket)) waits.delete(ticket);
    let sent = 0;
    for (const { ticket, source } of targets) {
      if (signal?.aborted || sent >= PER_PASS) break;
      // Les faits se tirent à chaque passe, même quand l'envoi attend : rien ne se perd.
      let state: JourneyState;
      try {
        state = journeyEvents(await db.getTicket({ id: ticket }), await db.listRequests({ ticket }), store.read(ticket), token,
          await db.listSubtasks({ ticket }));
      } catch (e) {
        log(`${ticket}: cannot read the ticket: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      try {
        store.write(ticket, state);
      } catch (e) {
        log(`${ticket}: cannot keep the journey state: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (stop || (waits.get(ticket)?.at ?? 0) > Date.now()) continue;
      while (state.pending.length > 0 && !signal?.aborted && sent < PER_PASS) {
        const body = state.pending[0]!;
        sent++;
        try {
          const reply = await studioRequest(new URL(`/api/v1/items/${source.key}/journey`, settings.origin), token, send, signal,
            { method: "POST", data: body }, "Publication");
          if (typeof object(reply.event).id !== "string") throw new StudioError("cannot confirm the journey event. Studio journey will retry.");
          log(`${source.key}: ${body.externalId}: ${reply.replayed === true ? "already recorded" : "recorded"}`);
          authFailures = 0;
          waits.delete(ticket);
        } catch (error) {
          const e = error instanceof StudioError ? error : new StudioError("unexpected error. Studio journey will retry.");
          if (e.status === 401 || e.kind === "scope") {
            blockedUntil = Date.now() + Math.min(3_600_000, POLL_MS * 2 ** Math.min(authFailures++, 8));
            authIssue = `Studio journey: ${e.message}`;
            stop = { problems: [authIssue], retryAfterMs: Math.min(POLL_MS, blockedUntil - Date.now()) };
            break;
          }
          if (e.status === 429) {
            blockedUntil = Date.now() + (e.retryAfterMs || 60_000);
            stop = { problems: [`Studio journey: ${e.message}`], quota: true, retryAfterMs: Math.min(POLL_MS, blockedUntil - Date.now()) };
            break;
          }
          if (!PERMANENT.includes(e.status)) {
            // Les évènements suivants attendent : un ticket garde son ordre.
            const failures = (waits.get(ticket)?.failures ?? 0) + 1;
            waits.set(ticket, { failures, at: Date.now() + Math.min(3_600_000, POLL_MS * 2 ** Math.min(failures - 1, 8)), issue: e.message });
            log(`${source.key}: ${body.externalId}: ${e.message}`);
            break;
          }
          log(`${source.key}: ${body.externalId}: dropped, the Studio refused it (HTTP ${e.status})`);
        }
        state = { ...state, pending: state.pending.slice(1) };
        store.write(ticket, state);
      }
    }
    if (stop) return stop;
    const issues = [...waits.values()];
    const problems = issues.length ? [`Studio journey: ${issues.length} waiting. ${issues.at(-1)!.issue}`] : [];
    return { problems, retryAfterMs: sent >= PER_PASS ? 1_000 : POLL_MS };
  };
}
