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
//
// Ce qui se passe dans une étape (Squad IA V5 du Studio, `docs/api-v1.md` du Studio) se tire
// des mêmes faits : le plan (les titres des sous-tâches), une ligne de travail par sous-tâche
// dans « Code » et par commande ou défaut d'une QA dans « Tests », un `fix` par correctif
// fini, la phrase d'état (le passage ouvert, sinon le statut), la réponse elle-même et son
// effet, ce dont parle chaque étape (`summary`), et la
// consommation de chaque passage fermé, que la boucle du tour dépose dans `usage/`. Le
// runtime ne compte pas de tests, ne fait pas de relecture IA, n'écrit ni critères ni plan de
// recette et n'estime pas de fin : `test`, `review`, `criteria`, `testplan` et `estimate` ne
// se déclarent pas.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MarkdownBase } from "../tickets/markdown-base.ts";
import type { Comment, Request, Run, Subtask, SubtaskStatus, Ticket, TicketStatus } from "../../../../shared/src/ticket/model.ts";
import type { SessionUsage } from "../../../../shared/src/container-api/missions.ts";
import { qaPasses } from "../../../../shared/src/ticket/verdicts.ts";
import type { StudioSettings, StudioSource } from "../../../../shared/src/ticket/studio-source.ts";
import type { ImportResult } from "./bridge.ts";
import { studioText } from "./outbox.ts";
import { backlogNotFound } from "./backlog-issue.ts";
import { object, readStudioCredential, StudioError, studioRequest } from "../../../../shared/src/studio-http.ts";

export type JourneyStep = "depile" | "plan" | "code" | "tests" | "relecture_ia" | "relecture_code" | "recette" | "livre";
type Actor = { agent: "pilote" | "dev" | "qa" };
type WorkState = "done" | "running" | "todo";
export type UsageBody = {
  type: "usage"; step: JourneyStep; model: string; inputTokens: number; outputTokens: number;
  cacheReadInputTokens: number; cacheCreationInputTokens: number;
};
export type JourneyBody = { externalId: string; at: string; actor?: Actor } & (
  | { type: "step"; step: JourneyStep; summary?: string }
  | { type: "back"; from: JourneyStep; to: JourneyStep; reason?: string }
  | { type: "question"; text: string }
  | { type: "answer"; questionId: string; text?: string; effect?: string }
  | { type: "pr"; number: number; url: string }
  | { type: "plan"; tasks: string[] }
  | { type: "work"; step: JourneyStep; rowId: string; state: WorkState; text: string; note?: string }
  | { type: "fix"; step: JourneyStep; cause: string }
  | { type: "status"; text: string }
  | UsageBody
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
// Le plafond d'un nombre du Studio : une consommation plus grande se déclare en plusieurs deltas.
const COUNT_MAX = 1_000_000;
const USAGE_PARTS_MAX = 200;
// Un texte d'un ticket pour une ligne du Studio : la première ligne non vide, retenue si elle
// porte un secret, bornée.
const line = (text: string, token: string, max: number): string => {
  const first = studioText(text, token).split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
};
const block = (text: string, token: string, max: number): string => {
  const t = studioText(text, token).trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const cap = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const digest = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);
// L'état d'une ligne de travail, d'après celui de sa sous-tâche.
const WORK: Record<Exclude<SubtaskStatus, "cancelled">, WorkState> = { ready: "todo", "in-dev": "running", done: "done" };
// L'étape où travaille un agent, d'après le genre de son passage.
const RUN_STEP = { dev: "code", rebase: "code", qa: "tests" } as const;

// Ce que le ticket a déjà déclenché : le dernier statut vu, les demandes et réponses déjà
// tirées, les sous-tâches dont la pull request est déclarée, et ce qui attend l'envoi. L'`externalId` d'une étape nomme sa transition (le statut
// et l'instant du ticket), jamais un compteur : un état perdu ne réutilise aucun identifiant
// pour un autre évènement. V5 : l'empreinte du dernier plan, le dernier état de chaque ligne
// de travail, les verdicts de QA et les correctifs déjà tirés, la dernière phrase d'état.
export type JourneyState = {
  status: TicketStatus | null; picked: boolean; questions: string[]; answers: string[]; prs: string[]; pending: JourneyBody[];
  plan: string | null; work: Record<string, WorkState>; qa: number[]; fixes: string[]; statusText: string | null;
};
export const emptyState = (): JourneyState => ({
  status: null, picked: false, questions: [], answers: [], prs: [], pending: [], plan: null, work: {}, qa: [], fixes: [], statusText: null,
});
// Ce que la boucle tire d'un ticket en plus de son statut et de ses demandes (V5).
export type JourneyFacts = { comments?: Comment[]; runs?: Run[] };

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
export function journeyEvents(
  ticket: Ticket, requests: Request[], state: JourneyState, token: string, subtasks: Subtask[] = [], facts: JourneyFacts = {},
): JourneyState {
  const next: JourneyState = {
    ...state, questions: [...state.questions], answers: [...state.answers], prs: [...state.prs], pending: [...state.pending],
    work: { ...state.work }, qa: [...state.qa], fixes: [...state.fixes],
  };
  const shipped = subtasks.filter((s) => s.pr && prNumber(s.pr) !== null);
  const id = (name: string) => `runtime/${ticket.id}/${name}`;
  const iso = (when: string | null | undefined, fallback: string) => new Date(Date.parse(when ?? "") || Date.parse(fallback) || Date.now()).toISOString();
  const at = new Date(Date.parse(ticket.updatedAt) || Date.now()).toISOString();
  const moment = Date.parse(at);
  const runs = facts.runs ?? [];
  const passes = qaPasses(facts.comments ?? []);
  const live = subtasks.filter((s) => s.status !== "cancelled");
  const titleOf = (s: Subtask) => line(s.title ?? s.text, token, 300) || s.id;
  const pending: { at: string; push: () => void }[] = [];
  const closed = (status: TicketStatus | null) => status === "done" || status === "cancelled";

  if (ticket.status !== state.status) {
    pending.push({ at, push: () => {
      if (!next.picked && ticket.status !== "todo") {
        next.picked = true;
        next.pending.push({ externalId: id("picked"), at, actor: { agent: "pilote" }, type: "step", step: "depile" });
      }
      const from = state.status && STEPS[state.status]?.step;
      const to = STEPS[ticket.status];
      if (to && from && to.step === "code" && (from === "tests" || from === "relecture_code")) {
        // Pourquoi, en une phrase : les défauts de la dernière QA, ou la relecture de l'humain.
        const qa = passes.at(-1);
        const reason = from === "tests"
          ? (qa && qa.defects.length > 0 ? `La QA a trouvé ${qa.defects.length === 1 ? "1 défaut" : `${qa.defects.length} défauts`}.` : "La QA a trouvé des défauts.")
          : "Des corrections sont demandées à la relecture.";
        next.pending.push({ externalId: id(`back-${state.status}-${moment}`), at, actor: STEPS[state.status!]!.actor, type: "back", from, to: "code", reason });
      }
      if (to && to.step !== from) {
        // Ce dont parle l'étape, en une ligne, à son entrée : le ticket pour le plan, les
        // sous-tâches qu'il reste à faire pour le code, ce que la QA teste, les pull requests
        // en relecture. Rien quand le runtime ne le sait pas.
        const done = live.filter((s) => s.status === "done").length;
        const prs = live.filter((s) => s.pr).length;
        const about = to.step === "plan" ? line(ticket.title, token, 160)
          : to.step === "code" ? live.filter((s) => s.status !== "done").map(titleOf).join(" · ")
          : to.step === "tests" && done > 0 ? (done === 1 ? "1 sous-tâche à tester" : `${done} sous-tâches à tester`)
          : to.step === "relecture_code" && prs > 0 ? (prs === 1 ? "1 pull request en relecture" : `${prs} pull requests en relecture`)
          : "";
        const summary = cap(about, 160);
        next.pending.push({
          externalId: id(`step-${ticket.status}-${moment}`), at, actor: to.actor, type: "step", step: to.step, ...(summary ? { summary } : {}),
        });
      }
      next.status = ticket.status;
    } });
  }
  for (const q of requests) {
    if (!state.questions.includes(q.id)) {
      pending.push({ at: q.at, push: () => {
        next.questions.push(q.id);
        next.pending.push({
          externalId: id(`request-${q.id}`), at: iso(q.at, at),
          actor: { agent: q.subtask ? "dev" : "pilote" }, type: "question", text: studioText(q.text, token).slice(0, TEXT_MAX) || "Demande",
        });
      } });
    }
    if (q.answer !== null && !state.answers.includes(q.id)) {
      const answeredAt = q.answeredAt ?? at;
      const text = block(q.answer, token, TEXT_MAX);
      // Ce que la réponse change, quand le runtime le sait : la demande d'un développeur rend
      // sa sous-tâche, qui reprend avec la réponse dans sa mission.
      const effect = q.subtask ? `${q.subtask} reprend avec cette réponse.` : null;
      pending.push({ at: answeredAt, push: () => {
        next.answers.push(q.id);
        next.pending.push({
          externalId: id(`answer-${q.id}`), at: iso(answeredAt, at), type: "answer", questionId: id(`request-${q.id}`),
          ...(text ? { text } : {}), ...(effect ? { effect } : {}),
        });
      } });
    }
  }
  // Une pull request se déclare une fois par sous-tâche, au moment où le ticket la connaît.
  for (const s of shipped) {
    if (state.prs.includes(s.id)) continue;
    pending.push({ at, push: () => {
      next.prs.push(s.id);
      next.pending.push({ externalId: id(`pr-${s.id}`), at, actor: { agent: "pilote" }, type: "pr", number: prNumber(s.pr!)!, url: s.pr! });
    } });
  }

  // Le plan : les titres des sous-tâches du découpage, dans l'ordre de la pile. Un plan qui
  // change (une sous-tâche annulée, ajoutée) est un nouveau plan, d'empreinte nouvelle.
  const tasks = live.filter((s) => s.kind === "implementation").map(titleOf).slice(0, 30);
  const plan = tasks.length > 0 ? digest(tasks.join("\n")) : null;
  if (plan !== null && plan !== state.plan) {
    pending.push({ at, push: () => {
      next.plan = plan;
      next.pending.push({ externalId: id(`plan-${plan}`), at, actor: { agent: "pilote" }, type: "plan", tasks });
    } });
  }
  // Une ligne de « Code » par sous-tâche, redéclarée quand son état change : à l'instant du
  // passage qui l'a ouverte ou fermée quand le ticket le connaît.
  for (const s of live) {
    const rowId = `subtask:${s.id}`;
    const work = WORK[s.status as Exclude<SubtaskStatus, "cancelled">];
    if (state.work[rowId] === work) continue;
    const mine = runs.filter((r) => r.subtask === s.id && r.kind !== "qa");
    const when = work === "running" ? mine.filter((r) => r.endedAt === null).at(-1)?.startedAt
      : work === "done" ? mine.filter((r) => r.outcome === "done").at(-1)?.endedAt : undefined;
    const rowAt = iso(when, at);
    const note = s.kind === "fix" ? "correctif" : s.reason === "rebase" ? "rebase" : undefined;
    pending.push({ at: rowAt, push: () => {
      next.work[rowId] = work;
      next.pending.push({
        externalId: id(`work-${s.id}-${work}-${Date.parse(rowAt)}`), at: rowAt, actor: { agent: "dev" },
        type: "work", step: "code", rowId, state: work, text: cap(`${s.id} · ${titleOf(s)}`, 300), ...(note ? { note } : {}),
      });
    } });
  }
  // Chaque QA : ce qu'elle a lancé et les défauts trouvés, des lignes de « Tests », à son verdict.
  for (const pass of passes) {
    if (state.qa.includes(pass.event)) continue;
    const passAt = iso(pass.at, at);
    pending.push({ at: passAt, push: () => {
      next.qa.push(pass.event);
      const row = (key: string, text: string, note?: string) => next.pending.push({
        externalId: id(`qa-${pass.event}-${key}`), at: passAt, actor: { agent: "qa" },
        type: "work", step: "tests", rowId: `qa-${pass.event}-${key}`, state: "done", text: cap(text, 300), ...(note ? { note } : {}),
      });
      pass.ran.slice(0, 20).forEach((r, i) => { const t = line(r, token, 300); if (t) row(`ran-${i + 1}`, t, "lancé par la QA"); });
      pass.defects.slice(0, 20).forEach((d, i) => {
        const t = line(d.text, token, 300);
        if (t) row(`defect-${i + 1}`, d.subtask ? `${d.subtask} · ${t}` : t, "défaut");
      });
      row("verdict", pass.verdict === "ok" ? "QA réussie" : "QA en échec", pass.outcome === "fixes" ? "correctifs créés"
        : pass.outcome === "held for the human" ? "à l'humain de décider" : undefined);
    } });
  }
  // Un correctif fini : ce qu'il corrige (le défaut que la QA a nommé), dans « Code ».
  for (const s of live) {
    if (s.kind !== "fix" || s.status !== "done" || state.fixes.includes(s.id)) continue;
    const fixAt = iso(runs.filter((r) => r.subtask === s.id && r.outcome === "done").at(-1)?.endedAt, at);
    const cause = block(s.text || s.title || s.id, token, 2000) || s.id;
    pending.push({ at: fixAt, push: () => {
      next.fixes.push(s.id);
      next.pending.push({ externalId: id(`fix-${s.id}`), at: fixAt, actor: { agent: "dev" }, type: "fix", step: "code", cause });
    } });
  }
  // La phrase d'état : le passage ouvert le plus récent, sinon ce que le statut fait attendre.
  const open = runs.filter((r) => r.endedAt === null).at(-1);
  const busy = open && subtasks.find((s) => s.id === open.subtask);
  const sentence = open
    ? open.kind === "qa" ? "La QA teste la pile du ticket."
      : open.kind === "rebase" ? `Le Dev rejoue ${open.subtask} sur sa base.`
      : `Le Dev travaille sur ${open.subtask}${busy ? ` · ${titleOf(busy)}` : ""}.`
    : STATUS_TEXT[ticket.status] ?? null;
  const statusText = sentence === null ? null : sentence.length > 300 ? `${sentence.slice(0, 299)}…` : sentence;
  if (statusText !== null && statusText !== state.statusText) {
    // Sans passage ouvert, l'état date du dernier changement connu : le ticket ou la fin
    // d'un passage. Une phrase qui revient a ainsi un nouvel instant, et un nouvel identifiant.
    const lastEnd = Math.max(moment, ...runs.map((r) => Date.parse(r.endedAt ?? "") || 0));
    const statusAt = iso(open?.startedAt ?? new Date(lastEnd).toISOString(), at);
    pending.push({ at: statusAt, push: () => {
      next.statusText = statusText;
      next.pending.push({
        externalId: id(`status-${digest(statusText)}-${Date.parse(statusAt)}`), at: statusAt,
        actor: STEPS[ticket.status]?.actor ?? { agent: "pilote" }, type: "status", text: statusText,
      });
    } });
  }

  // Une demande avant sa réponse, puis le statut, à la même milliseconde (comme la publication).
  for (const fact of pending.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) fact.push();
  // Un ticket déjà fini quand le pont le découvre, ou fini avant que l'état connaisse un fait,
  // n'a pas de trajet à refaire : tout est retenu, rien ne part.
  if ((state.status === null || closed(state.status)) && closed(ticket.status)) next.pending = [...state.pending];
  return next;
}

// La phrase d'état d'un ticket qu'aucun passage n'occupe. Une question ouverte ou la recette :
// le Studio compose la sienne.
const STATUS_TEXT: Partial<Record<TicketStatus, string>> = {
  spec: "Le Pilote prépare la spec et le découpage.",
  dev: "Les sous-tâches attendent un exécuteur libre.",
  qa: "La QA attend un exécuteur libre.",
  "human-review": "Le ticket attend la relecture humaine.",
  "pr-review": "Les pull requests sont en relecture.",
};

// La consommation d'un passage fermé, en deltas d'au plus COUNT_MAX par nombre : un par modèle
// de sa session, attribué à l'étape où l'agent travaillait. Sans coût : les agents tournent
// sous l'abonnement Claude.
export function usageEvents(ticket: string, run: Run, usage: SessionUsage): JourneyBody[] {
  if (run.endedAt === null || !Number.isFinite(Date.parse(run.endedAt))) return [];
  const at = new Date(Date.parse(run.endedAt)).toISOString();
  const out: JourneyBody[] = [];
  usage.models.forEach((m, i) => {
    const fields = [m.inputTokens, m.outputTokens, m.cacheReadInputTokens, m.cacheCreationInputTokens].map((n) => Math.max(0, Math.floor(n)));
    const parts = Math.min(USAGE_PARTS_MAX, Math.max(1, ...fields.map((n) => Math.ceil(n / COUNT_MAX))));
    // Chaque nombre réparti en parts égales (les premières prennent le reste) ; au-delà du
    // plafond des parts, la dernière est bornée.
    const share = (n: number, k: number) => Math.min(COUNT_MAX, Math.floor(n / parts) + (k < n % parts ? 1 : 0));
    for (let k = 0; k < parts; k++) {
      const [inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens] = fields.map((n) => share(n, k)) as [number, number, number, number];
      out.push({
        externalId: `runtime/${ticket}/usage-${run.id}-${usage.sessionId}-${i + 1}-${k + 1}`, at, actor: { agent: run.kind === "qa" ? "qa" : "dev" },
        type: "usage", step: RUN_STEP[run.kind], model: m.model.slice(0, 200) || "inconnu",
        inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens,
      });
    }
  });
  return out;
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
      // Un état d'avant les pull requests n'en a déclaré aucune ; d'avant V5, aucun plan,
      // aucune ligne de travail, aucun verdict, aucun correctif.
      if (v.prs !== undefined && !Array.isArray(v.prs)) throw new Error();
      if ((v.qa !== undefined && !Array.isArray(v.qa)) || (v.fixes !== undefined && !Array.isArray(v.fixes))) throw new Error();
      if (v.work !== undefined && (typeof v.work !== "object" || v.work === null || Array.isArray(v.work))) throw new Error();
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

  // La consommation d'un passage, déposée par la boucle du tour (`usage/<ticket>-run-<id>.json`) :
  // seule la boucle du Studio écrit l'état d'un ticket, elle la reprend à sa passe suivante.
  addUsage(ticket: string, runId: string, events: JourneyBody[]): void {
    if (!NAME.test(ticket) || !/^[1-9][0-9]{0,8}$/.test(runId)) throw new Error(`invalid run: ${ticket} ${runId}`);
    if (events.length === 0) return;
    const dir = join(this.dir, "usage");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = `${ticket}-run-${runId}.json`;
    const tmp = join(dir, `.${name}.tmp-${randomUUID()}`);
    writeFileSync(tmp, JSON.stringify(events) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, join(dir, name));
  }

  // Les consommations déposées pour un ticket, et de quoi les retirer une fois gardées dans son
  // état. Un fichier illisible est retiré : il ne retiendrait jamais les autres.
  takeUsage(ticket: string): { events: JourneyBody[]; done: () => void } {
    const dir = join(this.dir, "usage");
    const prefix = `${ticket}-run-`;
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.startsWith(prefix) && /^[1-9][0-9]{0,8}\.json$/.test(n.slice(prefix.length))).sort();
    } catch {
      return { events: [], done: () => {} };
    }
    const events: JourneyBody[] = [];
    for (const name of names) {
      try {
        const v: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
        if (!Array.isArray(v) || !v.every((e) => typeof object(e).externalId === "string" && object(e).type === "usage")) throw new Error();
        events.push(...(v as JourneyBody[]));
      } catch {
        rmSync(join(dir, name), { force: true });
      }
    }
    return { events, done: () => { for (const name of names) rmSync(join(dir, name), { force: true }); } };
  }
}

// ---------------------------------------------------------------- l'envoi, dans la boucle du Studio

const POLL_MS = 20_000;
const PER_PASS = 40;
// Ces refus ne changeront pas au prochain envoi : l'évènement est abandonné, journalisé.
// 403 : le jeton ne peut pas modifier cette tâche ; 409 : une personne hors de la squad,
// une réponse sans sa question. Pas 404 : après le renommage d'un backlog, l'ancienne clé ne
// répond plus ; l'évènement est gardé (`backlogNotFound`) et part quand la config est corrigée.
const PERMANENT = [400, 403, 409, 413, 422];

export function createJourneyReport(
  settings: StudioSettings, db: Pick<MarkdownBase, "studioTargets" | "getTicket" | "listRequests" | "listSubtasks" | "listComments" | "listRuns">,
  store: JourneyStore, send = fetch,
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
      let usage: ReturnType<JourneyStore["takeUsage"]>;
      try {
        const [found, requests, subtasks, { comments }, runs] = [await db.getTicket({ id: ticket }), await db.listRequests({ ticket }),
          await db.listSubtasks({ ticket }), await db.listComments({ ticket }), await db.listRuns({ ticket })];
        state = journeyEvents(found, requests, store.read(ticket), token, subtasks, { comments, runs });
        // La consommation déposée depuis la passe précédente part après les faits du ticket.
        usage = store.takeUsage(ticket);
        state.pending.push(...usage.events);
      } catch (e) {
        log(`${ticket}: cannot read the ticket: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      try {
        store.write(ticket, state);
        usage.done();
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
            const issue = e.status === 404 ? backlogNotFound(settings, source.key) : e.message;
            waits.set(ticket, { failures, at: Date.now() + Math.min(3_600_000, POLL_MS * 2 ** Math.min(failures - 1, 8)), issue });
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
