// L'étape et l'état d'un ticket (T-131) : où il en est, et qui doit agir. Un seul calcul, que la liste du
// canal et le ticket entier de l'hôte appellent avec ce que le ticket porte déjà ; rien n'est enregistré.
// Il réutilise `awaitsAndSince` et `replacementOf` sans les refaire ; `retained` (`isRetained`, miroir compris) et `held` (`heldForHuman`) sont calculés par l'appelant.
import { isReady } from "./preparation.ts";
import { isExecutorName, isIsoDate, isTicketId, type Comment, type Preparation, type Request, type Revision } from "./model.ts";
import { isResearchQuestion } from "./research-questions.ts";
import { awaitsAndSince } from "./waiting.ts";
import type { WaitLine } from "./depends.ts";
import { replacementOf, type ReplaceSubtask } from "./replacement.ts";

// Les étapes, dans l'ordre du parcours. `ready` (prêt) : la spec et le plan sont approuvés, rien n'est encore lancé (T-133).
export const STAGES = ["request", "need", "spec", "plan", "ready", "development", "qa", "review", "pull-request", "done", "cancelled"] as const;
export type Stage = (typeof STAGES)[number];

// Les états, dans l'ordre où l'un l'emporte sur l'autre quand plusieurs s'appliquent. La pause d'un ticket n'est pas un
// état à part (T-145) : c'est la raison `paused` de « à vous ». Aucune lecture n'a jamais rendu la valeur « en pause » que
// cette liste portait avant : la retirer ne change rien de ce qu'un poste a lu.
export const STATES = ["you", "replacement", "waiting", "running"] as const;
export type State = (typeof STATES)[number];

// Les raisons : une liste fermée, jamais un texte d'agent. Celles qui portent un identifiant le disent.
export const REASONS = [
  "question", "spec-request", "spec-approval", "split-approval", "launch", "answer", "review", "merge", "held", "refused-review", "problem", "paused", "change", "pilot-silent", "pilot-stuck", // you
  "by-program", "by-agent", // replacement
  "ticket", "mirror", "executor-free", "executor-paused", // waiting
] as const;
export type Reason = (typeof REASONS)[number];
// `id` : un ticket (`ticket`) ou un exécuteur (`executor-paused`), rien d'autre.
export type StateReason = { code: Reason; id?: string };

// Les deux raisons de ce que l'humain retient : « en pause » (`paused`, la pause du ticket, T-145) et « à lancer »
// (`launch`). Les autres raisons de « à vous » sont ce que la forge demande (une question, une validation, la revue) :
// une lecture range les deux groupes par le code de la raison, sans champ de plus. Rien à ne pas compter dans l'attente.
export const HELD_BY_HUMAN: ReadonlySet<string> = new Set<Reason>(["paused", "launch"]);
export const heldByHuman = (reason: { code: string } | null | undefined): boolean => reason != null && HELD_BY_HUMAN.has(reason.code);

// Les codes de problème que seul un geste de l'humain lève (docs/reading.md, « The codes of a problem ») :
// eux seuls font « à vous ». Les autres se lèvent seuls (`executor-failing`, `mission-refused`, `session-idle`,
// `session-silent`, `host-error`) ou ne disent rien à faire (`notice`, `other`). `executor-down` y est : un
// exécuteur libre dont l'état est inconnu, que `forge team up` lève ; ce n'est pas « attend un exécuteur libre ».
export const HUMAN_PROBLEMS: ReadonlySet<string> = new Set([
  "branch-missing", "repository-refresh", "executor-down", "session-blocked", "agent-silent", "agent-crashing",
  "mission-lost-twice",
  "no-object-repeated", "ticket-invalid", "base-error", "studio-import", "qa-refused", "internal",
]);

export type StageInput = {
  status: string;
  prep: Preparation | null;
  // Les versions du ticket : sans elles, « prêt » ne se lit pas et le plan en relecture reste « plan ».
  revisions?: Revision[];
};

export function stageOfTicket({ status, prep, revisions }: StageInput): Stage | null {
  if ((status === "todo" || status === "spec") && prep !== null && prep.phase !== "launched") {
    if (prep.phase === "interview") return "need";
    if (prep.phase === "spec-writing" || prep.phase === "spec-review") return "spec";
    if (isReady(prep, revisions ?? [])) return "ready";
    return "plan";
  }
  switch (status) {
    case "todo": return "request";
    // Un ticket `spec` sans préparation (préparé en parlant au Pilote) : limite connue, levée par un brief suivant.
    case "spec": return "spec";
    case "dev": return "development";
    case "qa": return "qa";
    case "human-review": return "review";
    case "pr-review": return "pull-request";
    case "done": return "done";
    case "cancelled": return "cancelled";
    default: return null; // un statut que cette version ne connaît pas : aucune étape
  }
}

export type StateInput = StageInput & {
  held: boolean;
  requests: Request[]; revisions: Revision[]; comments: Comment[];
  // La pause du ticket (`parked` de la lecture, T-145) : facultative, absente ou null quand il n'est pas en pause.
  parked?: { at: string } | null;
  // Le changement ouvert (`changing` de la lecture, T-146) : facultatif, absent ou null quand il n'y en a pas.
  changing?: { at: string } | null;
  // Le Pilote n'a pas répondu à ses demandes (`silent`) ou sa session est restée bloquée ou illisible (`stuck`) : la note du
  // ticket (T-161.2, `pilotAsks`) ; facultatif, absent ou null quand il n'y en a pas.
  pilotGaveUp?: { code: "silent" | "stuck"; at: string } | null;
  refusedFixes: number;
  problems: { code: string }[];
  // Ce qu'il attend : les lignes de `waitLines`, et `retained` tel que la lecture le dit (miroir compris).
  dependsOn: WaitLine[]; retained: boolean;
  subtasks: ReplaceSubtask[];
  // Les missions qui attendent derrière la pause d'un exécuteur (`paused` de la lecture).
  paused: { executor: string }[];
  // Ce que fait la forge : les sous-tâches prêtes qu'aucune mission ne tient.
  ready: number; working: number;
};

export type StageState = { stage: Stage | null; state: State | null; reason: StateReason | null; since: string | null };

// Les ordres d'état : « à vous » d'abord, puis le replacement, l'attente, le travail de l'équipe.
export function stageAndState(t: StateInput): StageState {
  const stage = stageOfTicket(t);
  const noState = { stage, state: null, reason: null, since: null };
  if (stage === null || stage === "done" || stage === "cancelled") return noState;
  // Un ticket en pause (T-145) est « à vous », en pause, à toute étape de la demande à la livraison : cette raison passe
  // avant toute autre (une question ouverte aussi : y répondre ne le fait pas repartir). Depuis quand : l'heure de la pause.
  if (t.parked != null) return { stage, state: "you", reason: { code: "paused" }, since: isIsoDate(t.parked.at) ? t.parked.at : null };
  // Un changement ouvert (T-146) : « à vous », la raison `change`, à toute étape après le départ ; l'étape ne bouge pas. La pause, qui
  // arrête les missions, l'emporte (plus haut) ; une question ouverte ne passe pas avant : tant que l'humain n'a pas décidé, il n'y a rien d'autre à lui demander.
  if (t.changing != null) return { stage, state: "you", reason: { code: "change" }, since: isIsoDate(t.changing.at) ? t.changing.at : null };
  // Un ticket de la demande, sans préparation : personne ne l'a encore ouvert, rien ne se passe.
  if (stage === "request") return noState;

  const a = awaitsAndSince(t.status, t.held, t.prep, t.requests, t.revisions, t.comments);
  const you = (code: Reason, since: string | null = null): StageState => ({ stage, state: "you", reason: { code }, since });
  // Une question qu'une recherche a rendue avec `done` (T-144) est une question, pas la demande d'un développeur en cours.
  if (!t.held && a.awaits === "answer" && t.requests.some((r) => r.answer === null && r.subtask !== null && isResearchQuestion(r))) return you("question", a.waitingSince);
  if (a.awaits !== null) return you(t.held ? "held" : a.awaits, a.waitingSince);
  // Le Pilote n'a pas déposé : ce n'est pas un geste de l'humain, rien n'est approuvé ni lancé ; il relance le Pilote ou refait son geste.
  if (t.pilotGaveUp != null) return you(t.pilotGaveUp.code === "stuck" ? "pilot-stuck" : "pilot-silent", isIsoDate(t.pilotGaveUp.at) ? t.pilotGaveUp.at : null);
  if (t.refusedFixes > 0) return you("refused-review");
  if (t.problems.some((p) => HUMAN_PROBLEMS.has(p.code))) return you("problem");

  const replacement = replacementOf(t.status, t.subtasks).replacement;
  // Un replacement par le programme est fait dans le tour de l'hôte, sans rien qu'une lecture puisse voir :
  // seul celui d'un agent dure. `by-program` reste dans le vocabulaire.
  if (replacement.state === "waiting-executor" || replacement.state === "running") return { stage, state: "replacement", reason: { code: "by-agent" }, since: null };

  const waiting = (code: Reason, id?: string): StageState => ({ stage, state: "waiting", reason: id === undefined ? { code } : { code, id }, since: null });
  if (t.retained) {
    const on = t.dependsOn.find((w) => !w.satisfied);
    return on !== undefined ? waiting("ticket", on.id) : waiting("mirror");
  }
  return withPauses(t.ready > 0 && t.working === 0 ? waiting("executor-free") : { stage, state: "running", reason: null, since: null }, t.paused);
}

// La pause d'un exécuteur passe devant « attend un exécuteur libre » et devant le travail en cours, derrière tout le reste.
// La liste du canal ne la connaît pas (l'hôte la lit sur les exécuteurs) : l'hôte la pose avec cette fonction, la même.
export function withPauses(r: StageState, paused: readonly { executor: string }[]): StageState {
  const open = r.state === "running" || (r.state === "waiting" && r.reason?.code === "executor-free");
  return open && paused.length > 0 ? { ...r, state: "waiting", reason: { code: "executor-paused", id: paused[0]!.executor }, since: null } : r;
}

// Les champs que les deux lectures rendent, par un seul geste : `stage` est absent d'un statut que cette version ne connaît pas.
export function stageFields(r: StageState): { stage?: Stage; state: State | null; stateReason: StateReason | null; stateSince: string | null } {
  return { ...(r.stage === null ? {} : { stage: r.stage }), state: r.state, stateReason: r.reason, stateSince: r.since };
}

// La forme d'une raison, que le poste vérifie avant de la montrer : un code de la liste, et un identifiant
// seulement pour `ticket` (un ticket) et `executor-paused` (un exécuteur). Rien d'autre n'y passe.
export function reasonOk(v: unknown): v is StateReason {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  const keys = Object.keys(r);
  if (!REASONS.includes(r.code as Reason) || keys.some((k) => k !== "code" && k !== "id")) return false;
  if (r.code === "ticket") return isTicketId(r.id);
  if (r.code === "executor-paused") return isExecutorName(r.id);
  return r.id === undefined;
}
