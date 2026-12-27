// Un tour de l'orchestrateur : lire les évènements de l'hôte, reprendre les
// missions perdues, distribuer les sous-tâches prêtes aux exécuteurs libres.
// Le tour ne journalise rien : il renvoie un compte rendu.
import { chmodSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import type { Connector } from "../tickets/connector.ts";
import { pilotPass } from "./pilot-line.ts";
import { ConnectorError, live } from "../../../../shared/src/ticket/model.ts";
import type { Request, Run, RunKind, RunOutcome, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { asProblem, type Problem, type ProblemCode } from "./problems.ts";
import { isBaseMissing } from "../../../../shared/src/ticket/base-messages.ts";
import { HostError } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import type { Notebook } from "./notebook.ts";
import { onConsolidated } from "./consolidation-return.ts";
import { startConsolidation, startOf, watchConsolidation, type ConsolidationControl } from "./consolidation-start.ts";
import { pendingOf } from "./consolidation.ts";
import { effectivePriorities, type EffectivePriority } from "../../../../shared/src/ticket/effective-priority.ts";
import { passedTickets, type Passed } from "../../../../shared/src/ticket/pass.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import { askedByLive, candidates, qaCandidates, queueOrder, RANK, RuleError, finished, passedOrder, type Candidate, type Rank } from "./rule.ts";
import { verdictsOf, wasReviewed } from "../../../../shared/src/ticket/verdicts.ts";
import { applyReview, reseatMergedFixes } from "./fixes.ts";
import { pendingReviews, type Review } from "../../../../shared/src/ticket/deposit.ts";
import { PASSED_QA, mergeProofOf, mirrorStale, stackedOn, waitsOf, type MirrorWait } from "./waits.ts";
import { replayPending } from "./advance.ts";
import { liftSettledBriefChange } from "./brief-lift.ts";
import { ciGate, ciHeldExecutors, type CiBusy } from "./ci-check.ts";
import { CI_STATE_CAPABILITY } from "../../../../shared/src/container-api/ci-state.ts";
import { fromDeveloper, isLegacyChecksRequest } from "../../../../shared/src/ticket/waiting.ts";
import {
  heldOf,
  launchQa,
  releaseRechecks,
  watchStacks,
} from "./exams.ts";
import {
  launch,
  recover,
} from "./launch.ts";
import {
  enterHumanReview,
  heldNote,
  onAsk,
  onDone,
  onNoObject,
  onStopped,
  onQaDone,
  replacedSinceVerdict,
  workSinceVerdict,
} from "./returns.ts";
import {
  ERROR_RETRY_DELAYS_MS,
  type ErrorRun,
  type IdleRun,
  retryErrored,
  STALLED_SESSION_MS,
  type Unreturned,
  UNRETURNED_GRACE_MS,
  watchIdle,
  watchSessions,
  watchUnreturned,
} from "./sessions.ts";
import {
  stopStalled,
} from "./stalled.ts";
import {
  holdLostTwice,
} from "./loss-rule.ts";
import {
  ExecutorHealth,
  settleExecutors,
  watchExit,
  type ExecutorLoss,
} from "./executor-lost.ts";
import { leaveNoConflictReplacements } from "./replacement-exit.ts";
import {
  alignShipped,
  closeMergedTickets,
  replaceFrom,
  sendReread,
  settleLostReplays,
} from "./stacks.ts";
export {
  convertAllPending,
  convertPendingProposals,
  depositObservations,
} from "./returns.ts";
export {
  ERROR_RETRY_DELAYS_MS,
  IDLE_RELEASE_AFTER_MS,
  IDLE_SAMPLE_MS,
  IDLE_SESSION_MS,
  MAX_ERROR_RETRIES,
  MAX_RELEASE_FAILURES,
  SILENT_SESSION_MS,
  STALLED_SESSION_MS,
  UNRETURNED_AFTER_MS,
  UNRETURNED_GRACE_MS,
} from "./sessions.ts";
export type {
  ErrorRun,
  IdleRun,
  Unreturned,
} from "./sessions.ts";

// La première ligne du compte rendu d'un exécuteur, pour l'humain qui lit le
// ticket ; rien ne la relit : la sous-tâche du commentaire est dans la base (#240, lot 3).
export const reportText = (subtask: string, report: string): string => `[forge report] ${subtask}\n\n${report}`;

// Le curseur : `after`, le dernier évènement traité sans trou avant lui ; `seen`,
// les ids traités au-delà d'un évènement en échec. Chaque évènement n'a d'effet
// qu'une fois, par son id : relu derrière un évènement bloqué, il est sauté.
export type CursorState = { after: number; seen: number[] };
export type Cursor = { read(): CursorState; write(s: CursorState): void };

export type TickReport = {
  completed: string[];
  // Les sous-tâches closes sans objet ce tour-ci (T-48), par leur agent ou par l'hôte.
  closedWithoutObject: string[];
  // Les branches replacées par le programme de l'hôte ce tour-ci, sans mission (T-42).
  replaced: string[];
  assigned: { subtask: string; executor: string }[];
  recovered: string[];
  problems: Problem[];
  // Les tickets retenus par leur miroir (T-28.2), et pourquoi : une attente que l'état du ticket dit ; elle est aussi un problème quand l'hôte ne la lève pas seul.
  mirrorWaits: { ticket: string; text: string }[];
  // Les QA de ce tour : lancées (`started`) ou rendues (`ok`, `ko`).
  qa: { ticket: string; verdict: "ok" | "ko" | "started" }[];
  // Les passages fermés ce tour, pour le Studio (agent-runs.ts) ; `lost` : sa session
  // était perdue (exited, lost) quand l'orchestrateur l'a libérée.
  closedRuns: { run: Run; lost: boolean }[];
  // Les exécuteurs dont la session tenue est perdue, vus à la photographie du tour.
  lost: string[];
  // Les pertes que ce tour a observées sur un exécuteur (executor-lost.ts) : une session arrêtée sur une erreur ou perdue, un contrôle
  // de sortie refusé par l'hôte ; réglées avant la règle des sous-tâches.
  executorLosses: ExecutorLoss[];
};

// `merged` : ses sous-tâches dont la PR est fusionnée (décision 50).
// `pending` : les revues de l'humain déposées dont les correctifs ne sont pas encore créés (T-26).
export type Picture = { ticket: Ticket; subtasks: Subtask[]; requests: Request[]; merged: Set<string>; reviewed: boolean; pending: Review[]; from: string | null };

// Le temps laissé à l'agent de QA, prévenu que sa QA n'a plus d'objet, pour rendre les
// constats qu'il a : passé ce délai, sa mission est libérée comme elle est.
const QA_STOP_GRACE_MS = 5 * 60_000;

// La limite de l'hôte (`tell`, container-api/missions.ts) : au plus 50 identifiants par ligne.
const TELL_SUBTASKS_MAX = 50;

// Créer les correctifs de revues déposées (T-26) : forge agit seul, une fois par revue (elle est
// marquée créée), le ticket repasse `dev`, et le Pilote est réveillé sur ce qui a été créé pour le
// dire à l'humain. Le réveil est au mieux : un Pilote absent ne défait rien.
export async function createPending(tickets: Connector, host: HostApi, ticket: Ticket, reviews: Review[]): Promise<void> {
  const ids: string[] = [];
  let now = ticket;
  // Une revue refusée (hors bornes, T-45) est marquée et n'arrête pas les autres : leurs
  // correctifs sont créés et le Pilote réveillé, puis le refus est rendu à la fin.
  let refused: RuleError | null = null;
  for (const review of reviews) {
    try {
      ids.push(...(await applyReview(tickets, now, review)));
      now = { ...now, status: "dev" };
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      refused ??= e;
    }
  }
  // Le Pilote est prévenu d'une revue refusée (T-45), une fois : la note de refus est posée
  // à ce tour, jamais retraitée : le réveil est au mieux (un hôte qui refuse n'est pas retenté ; la
  // revue reste visible de l'humain, et l'erreur est rendue).
  let tellFailed: HostError | null = null;
  if (refused !== null) {
    try {
      await host.notify("pilot", "fixes-refused", ticket.id);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      tellFailed = e;
    }
  }
  if (ids.length === 0) {
    if (refused !== null) throw refused;
    return;
  }
  // L'hôte refuse plus de TELL_SUBTASKS_MAX identifiants par ligne : par lots, tous. Un lot refusé
  // n'empêche pas les suivants ; la première erreur de l'hôte est rendue à la fin, jamais avalée
  // (les correctifs sont créés et leurs revues marquées : seul le réveil est à dire manqué).
  const unique = [...new Set(ids)];
  let failed: HostError | null = null;
  for (let i = 0; i < unique.length; i += TELL_SUBTASKS_MAX) {
    try {
      await host.notify("pilot", "fixes-created", ticket.id, unique.slice(i, i + TELL_SUBTASKS_MAX));
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      failed ??= e;
    }
  }
  if (failed !== null) throw failed;
  if (refused !== null) throw refused;
  if (tellFailed !== null) throw tellFailed;
}

// Le curseur dans un fichier : `<after>`, puis les ids de `seen` séparés par
// des virgules (`12 14,15`). Un fichier absent ou illisible vaut 0 : tout est
// relu, et seul l'état des tickets protège alors d'un double effet.
export function fileCursor(path: string): Cursor {
  const ZERO: CursorState = { after: 0, seen: [] };
  return {
    read() {
      try {
        const m = /^([0-9]+)(?: ([0-9]+(?:,[0-9]+)*))?$/.exec(readFileSync(path, "utf8").trim());
        if (!m) return ZERO;
        const nums = [m[1], ...(m[2]?.split(",") ?? [])].map(Number);
        if (!nums.every(Number.isSafeInteger)) return ZERO;
        return { after: nums[0], seen: nums.slice(1).filter((n) => n > nums[0]) };
      } catch {
        return ZERO;
      }
    },
    write(c) {
      // Temporaire du même dossier puis rename : jamais de curseur à moitié écrit.
      // Lisible par tous (0644), quel que soit l'umask du service : sur l'hôte,
      // l'utilisateur forge le lit pour le consulter et le sauvegarder ; dans le
      // container, aiuser n'atteint pas le dossier (la maison 0700 de forge-orch).
      const tmp = join(dirname(path), `.${basename(path)}.tmp-${randomUUID()}`);
      writeFileSync(tmp, `${c.after}${c.seen.length > 0 ? ` ${c.seen.join(",")}` : ""}\n`, { flag: "wx" });
      chmodSync(tmp, 0o644);
      try {
        renameSync(tmp, path);
      } catch (e) {
        // Le rename a échoué : on ne laisse pas le temporaire derrière soi.
        try {
          unlinkSync(tmp);
        } catch {}
        throw e;
      }
    },
  };
}

export const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// La marque, dans `failed`, d'un exécuteur dont un assign est resté sans
// réponse (HostTimeout) : l'hôte a pu l'accepter, il n'est proposé à personne
// d'autre dans ce tour ; le suivant le trouve tenant sa mission (#190).
export const unansweredBy = (to: string): string => `to ${to}`;
// Une erreur qui ne concerne qu'un ticket : le tour continue avec les autres.
export const local = (e: unknown): boolean => e instanceof ConnectorError || e instanceof RuleError;
// Une erreur hors du domaine (ni hôte, ni base, ni règle) est un bug : `internal: `
// la distingue d'une panne.
export const describe = (e: unknown): string => (local(e) || e instanceof HostError ? message(e) : `internal: ${message(e)}`);
// Seules ces sessions déclenchent une reprise (spec §6.4). `none` (aucun
// terminal) et `unknown` (container arrêté, exec en échec) ne la déclenchent pas.
const LOST: readonly string[] = ["exited", "lost"];

// Une préparation de clone qui échoue pour PREPARE_FAILURES_ASIDE missions de
// suite met l'exécuteur de côté PREPARE_ASIDE_MS : la panne est la sienne (un
// verrou que l'hôte n'a pas pu lever, un git qui tourne, un disque plein), pas
// celle des tickets. Passé ce délai il reçoit une mission d'essai : un échec de
// plus le remet de côté, une réussite le libère. `prep` garde, d'un tour à
// l'autre, ce compte (en mémoire, comme `refusals` : un redémarrage l'oublie).
export const PREPARE_FAILURES_ASIDE = 3;
export const PREPARE_ASIDE_MS = 15 * 60_000;
// `reads` : les refus « sans doute une lecture de forge » de suite sur cet exécuteur ; ils ne comptent
// pas dans `count` et ne mettent rien de côté, mais passé READ_REFUSALS_REPORTED une ligne le dit.
export const READ_REFUSALS_REPORTED = 3;
// Passé ce compte, l'exécuteur est sauté READ_REFUSAL_SKIP_TURNS tours (`skip` : ceux qui restent), puis essayé une
// fois : un git jeune relancé sans fin ne prend plus 2 à 3 s de coups d'œil de l'hôte sous le verrou à chaque tour.
export const READ_REFUSAL_SKIP_TURNS = 5;
export type PrepareFault = { count: number; last: string; until: number | null; reads?: number; skip?: number };

const skipLine = (name: string, reads: number, turns: number): string =>
  `${name}: ${reads} preparations in a row were cut by a young git that may be a read by forge; it is skipped for ${turns} more turns, then tried once more ` +
  `(it gets no mission meanwhile): if it lasts, look at what runs in ${name} (incus exec ${name} -- ps -u 1001 -o etimes,args)`;

// Les sous-tâches dont l'assign a échoué ce tour-ci (leur id, et la marque d'un
// exécuteur resté sans réponse), et ce que les préparations de clone ont dit.
export class Failed extends Set<string> {
  // Les exécuteurs dont une préparation a échoué ce tour-ci, avec le motif.
  readonly prepared = new Map<string, string>();
  // Les exécuteurs dont un refus de lecture a coupé la préparation ce tour-ci : la mission va au suivant,
  // sans refus de la sous-tâche ni problème écrit (le refus n'est ni compté, ni daté).
  readonly readRefused = new Set<string>();
  // Les exécuteurs dont le contrôle de sortie a échoué ce tour-ci (T-183) : la mission va au suivant, sans refus de la sous-tâche ; la perte
  // est celle de l'exécuteur (executor-lost.ts).
  readonly exited = new Set<string>();
  // Les exécuteurs que l'hôte a refusés parce qu'ils ne sont pas prêts, à refaire ou en reconstruction (T-184) : la mission va au suivant, sans refus de
  // la sous-tâche, sans délai et sans problème : ce n'est la faute de personne, et ce refus ne se compte nulle part.
  readonly notReady = new Set<string>();
  private readonly prep: Map<string, PrepareFault>;
  private readonly clock: () => number;
  constructor(prep: Map<string, PrepareFault>, clock: () => number) {
    super();
    this.prep = prep;
    this.clock = clock;
  }
  fault(to: string, reason: string): void {
    const f = this.prep.get(to) ?? { count: 0, last: "", until: null };
    f.count += 1;
    f.reads = 0;
    f.skip = 0;
    f.last = reason;
    if (f.count >= PREPARE_FAILURES_ASIDE) f.until = this.clock() + PREPARE_ASIDE_MS;
    this.prep.set(to, f);
    this.prepared.set(to, reason);
  }
  readRefusal(to: string): void {
    const f = this.prep.get(to) ?? { count: 0, last: "", until: null };
    f.reads = (f.reads ?? 0) + 1;
    if (f.reads >= READ_REFUSALS_REPORTED) f.skip = READ_REFUSAL_SKIP_TURNS;
    this.prep.set(to, f);
    this.readRefused.add(to);
  }
  succeeded(to: string): void {
    this.prep.delete(to);
  }
}

// Une sous-tâche que l'hôte a refusé d'assigner n'est retentée qu'après ce
// délai : refusée à chaque tour (dépôt inconnu de l'hôte, base absente), elle
// prendrait sinon l'exécuteur à chaque tour et ferait l'aller-retour
// in-dev/ready dans la base. `refusals` garde, d'un tour à l'autre, l'instant
// avant lequel chacune n'est pas retentée ; en mémoire, un redémarrage l'oublie.
export type { Problem } from "./problems.ts";
export const RETRY_AFTER_REFUSAL_MS = 5 * 60_000;

// Les lignes d'un tour, rangées en problèmes (problems.ts), chacune avec le
// code de ce que l'humain doit faire (#240, lot 3).
export function say(report: TickReport, code: ProblemCode, ...texts: string[]): void {
  report.problems.push(...texts.map((t) => asProblem(t, code)));
}
// Le code d'une erreur, par sa classe : la base, une règle, l'hôte, un bug.
export const codeOf = (e: unknown): ProblemCode =>
  e instanceof ConnectorError ? "base-error" : e instanceof RuleError ? "ticket-invalid" : e instanceof HostError ? "host-error" : "internal";
// Un assign refusé : la base absente du miroir (les phrases de l'hôte, base-messages.ts),
// ou un autre refus, retenté après RETRY_AFTER_REFUSAL_MS.
export const refusalCode = (e: unknown): ProblemCode =>
  e instanceof HostError ? (isBaseMissing(e.message) ? "branch-missing" : "mission-refused") : codeOf(e);

// Les passages (#240, lot 3, décision 77) : ouvert quand l'hôte accepte une
// mission, fermé par ce qui l'a finie. Un échec est un problème, jamais une
// mission retenue : un passage est un enregistrement, la mission est le travail.
// Un exécuteur ne tient qu'une mission : un passage qu'il a laissé ouvert sur
// ce ticket (une libération que l'orchestrateur n'a pas faite) finit `released`.
export async function openRunOf(tickets: Connector, report: TickReport, ticket: string, subtask: string, executor: string, kind: RunKind): Promise<void> {
  // Un exécuteur tient une mission, une sous-tâche n'en a qu'une : ce qui reste
  // ouvert de l'un ou de l'autre (une libération par l'humain) finit released.
  await closeRuns(tickets, report, ticket, { executor, orSubtask: subtask }, "released");
  try {
    await tickets.openRun({ ticket, subtask, executor, kind });
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    say(report, "base-error", `${ticket}: ${subtask}: run not recorded: ${e.message}`);
  }
}

// Les verrous git orphelins que l'hôte a levés avant de préparer le clone : une note dans le ticket
// (l'hôte les a aussi au journal). Une base qui refuse la note ne retient pas la mission.
export async function noteClearedLocks(tickets: Connector, report: TickReport, ticket: string, subtask: string, executor: string, cleared: string[]): Promise<void> {
  if (cleared.length === 0) return;
  try {
    await tickets.addComment({
      ticket, author: "orchestrator", kind: "note", subtask,
      text: `[forge host] ${executor}: removed ${cleared.length === 1 ? "an orphan git lock" : `${cleared.length} orphan git locks`} before preparing its clone (no git was running): ${cleared.join(", ")}\n`,
    });
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    say(report, "base-error", `${ticket}: ${subtask}: lock note not recorded: ${e.message}`);
  }
}

// Ferme les passages ouverts du ticket qui vont avec `match` (cet exécuteur,
// cette sous-tâche) : un évènement relu n'en trouve aucun. `orSubtask` : ceux de
// l'exécuteur, et en plus tous ceux de cette sous-tâche.
export async function closeRuns(
  tickets: Connector, report: TickReport, ticket: string, match: { executor?: string; subtask?: string; orSubtask?: string }, outcome: RunOutcome,
): Promise<void> {
  const matches = (r: { executor: string; subtask: string }) =>
    (match.executor === undefined || r.executor === match.executor) && (match.subtask === undefined || r.subtask === match.subtask);
  try {
    for (const r of await tickets.listRuns({ ticket })) {
      if (r.endedAt !== null) continue;
      if (!matches(r) && !(match.orSubtask !== undefined && r.subtask === match.orSubtask)) continue;
      const closed = await tickets.closeRun({ ticket, id: r.id, outcome });
      report.closedRuns.push({ run: closed, lost: outcome === "released" && report.lost.includes(r.executor) });
    }
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    say(report, "base-error", `${ticket}: a run not closed: ${e.message}`);
  }
}

// Une sous-tâche annulée, ou un correctif dont la cible est annulée : l'humain a décidé, aucun chemin de reprise ne la relance (T-135).
export function cancelledOrTargetCancelled(s: { status: string; kind: string; fixes: string | null }, subtasks: readonly { id: string; status: string }[]): boolean {
  return s.status === "cancelled" || (s.kind === "fix" && s.fixes !== null && subtasks.some((x) => x.id === s.fixes && x.status === "cancelled"));
}

// Une libération par l'orchestrateur, hors d'un done ou d'un ask : le passage
// ouvert finit `released`.
export async function releaseRun(tickets: Connector, host: HostApi, report: TickReport, executor: string, ticket: string, publish = false): Promise<void> {
  await host.release(executor, publish ? { publish: true } : undefined);
  await closeRuns(tickets, report, ticket, { executor }, "released");
}

// L'arrêt d'une mission dont le ticket ou la sous-tâche est annulé (T-132) : l'hôte laisse 60 s à l'agent, copie
// ses commits (le commit « travail en cours » compris) dans le miroir d'équipe, libère l'exécuteur, puis journalise
// `stopped` : `onStopped` garde le compte rendu d'étape et ferme le passage. Redemandé à chaque tour tant que
// l'exécuteur tient la mission : l'hôte n'en fait qu'un. Un hôte d'avant le verbe a retiré la mission d'un coup :
// le passage se ferme ici, comme avant.
export async function stopRun(tickets: Connector, host: HostApi, report: TickReport, executor: string, ticket: string, reason: "cancelled" | "paused" = "cancelled"): Promise<boolean> {
  const { released } = await host.stop(executor, reason);
  if (released) await closeRuns(tickets, report, ticket, { executor }, "released");
  return released;
}

// « Retry what is stuck » (ticket.retry, dans la boucle de forge) : oublie les attentes du ticket (ses sous-tâches et sa
// QA) ; le tour suivant les retente. Le compte des pannes, gardé sur le ticket, se remet à zéro à part (`resetLost`). Rend le nombre
// d'attentes oubliées.
export function clearWaits(
  refusals: Map<string, number>, why: Map<string, Problem>, ticket: string,
  unreturned: Map<string, Unreturned> = new Map(), errors: Map<string, ErrorRun> = new Map(),
): number {
  let n = 0;
  for (const key of [...errors.keys()]) {
    if (key === `${ticket} qa` || key.startsWith(`${ticket}.`)) {
      errors.delete(key);
      n += 1;
    }
  }
  for (const key of [...unreturned.keys()]) {
    if (key === `${ticket} qa` || key.startsWith(`${ticket}.`)) {
      unreturned.delete(key);
      n += 1;
    }
  }
  for (const key of [...refusals.keys()]) {
    if (key === `${ticket} qa` || key.startsWith(`${ticket}.`)) {
      refusals.delete(key);
      why.delete(key);
      n += 1;
    }
  }
  return n;
}
// Un exécuteur qui refuse autant de sous-tâches dans un tour en sort : le
// refus vient sans doute de lui, il ne doit pas consommer toute la file.
const REFUSALS_PER_EXECUTOR = 2;



// `briefs` : le dossier des briefs (spec des briefs) ; absent ou null, aucune
// mission n'en porte.
type TickDeps = {
  tickets: Connector; host: HostApi; cursor: Cursor; briefs?: string | null;
  // Le carnet (T-113) : où l'acceptation d'un rapport de QA écrit ses observations ; absent, aucune n'est gardée.
  notebook?: Notebook;
  refusals?: Map<string, number>; silent?: Map<string, number>; now?: () => number;
  working?: Map<string, number>; unreturned?: Map<string, Unreturned>; errors?: Map<string, ErrorRun>; idle?: Map<string, IdleRun>;
  // Les préparations de clone échouées de chaque exécuteur (PrepareFault).
  prep?: Map<string, PrepareFault>;
  // T-183 : le compte des pertes de chaque exécuteur et son écartement (en mémoire : un redémarrage repart de zéro, l'écartement vient plus tard).
  health?: ExecutorHealth;
  // Le problème de chaque attente de `refusals`, redit à chaque tour tant qu'elle dure.
  why?: Map<string, Problem>;
  // La squad mise en pause dans le Studio (Squad IA V2) : aucun nouveau ticket ne démarre ;
  // un ticket déjà commencé continue (correctifs, rebases, QA). Absent : jamais en pause.
  paused?: () => boolean;
  // Les tickets vus commencés, d'un tour à l'autre (en mémoire, comme `refusals`).
  begun?: Set<string>;
  // Pour chaque ticket qui attend d'autres tickets, l'instant où ce tour-ci les a vus tous
  // `done` (en mémoire : un redémarrage l'oublie, et le miroir doit alors être rafraîchi de nouveau).
  satisfied?: Map<string, number>;
  // Les tickets dont l'agent de QA a été prévenu que sa QA s'arrête (T-26), avec l'instant du
  // message (en mémoire : un redémarrage le redit, une fois).
  qaStopping?: Map<string, number>;
  // Les tickets dont les marques de réponse perdue (`replaceFrom`) ont été lues et réglées depuis le
  // démarrage du contrôle : `settleLostReplays` ne relit leurs commentaires qu'après une réponse perdue
  // de ce processus (la marque retire le ticket) ; un redémarrage relit chaque ticket une fois.
  settled?: Set<string>;
  // L'instant du dernier contrôle « tout est fusionné » de chaque ticket (T-126, en mémoire).
  mergeChecked?: Map<string, number>;
  // T-127.3 : les exécuteurs que la vérification de CI tient (en mémoire) : ils ne reçoivent rien d'autre.
  ciBusy?: CiBusy;
  // T-128.3 : la demande « Consolider maintenant », les échecs de suite et ce que la dernière consolidation a reçu.
  consolidation?: ConsolidationControl;
};

// Un ticket commencé : une sous-tâche confiée ou finie à la photographie (avant que la
// reprise ne rende `ready` une sous-tâche orpheline), ou un passage déjà ouvert.
async function started(tickets: Connector, c: Candidate, begun: Set<string>): Promise<boolean> {
  if (begun.has(c.ticket.id)) return true;
  return (await tickets.listRuns({ ticket: c.ticket.id })).length > 0;
}

// Le ticket attendu a-t-il (re)passé sa QA ? Tant qu'il est en `dev` ou `qa`, ses branches sont encore
// réécrites par les correctifs : le ticket qui en part n'est pas replacé (T-23, jamais avant sa QA).
export async function waitedPassedQa(tickets: Connector, ticket: Ticket): Promise<boolean> {
  try {
    return PASSED_QA.includes((await tickets.getTicket({ id: (ticket.dependsOn ?? [])[0]! })).status);
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    return false;
  }
}

// L'index de la plus basse branche à rebaser, ou -1. La première branche d'un ticket qui part d'un
// autre (`fromTicket`) est ignorée tant que le ticket attendu n'a pas repassé sa QA.
export function staleIndex(states: { current: boolean }[], hold: boolean): number {
  return states.findIndex((x, i) => !x.current && !(hold && i === 0));
}

// Un ticket attendu annulé (T-23) : le ticket qui l'attend, dans toute phase (dev, qa, human-review,
// pr-review), s'arrête et la question va à l'humain : repartir de la branche par défaut (le ticket
// est replacé dessus, sans les commits du ticket annulé), attendre un autre ticket, ou annuler.
// Une demande de la première sous-tâche, écrite une fois par ticket attendu, répondue ou non :
// rien n'est jeté sans sa réponse. Les trois choix sont des gestes de l'humain (`depends-remove`,
// `depends-add`, `cancel`) que le canal accepte aussi pour un ticket commencé.
const CANCELLED_WAIT = "[forge wait] cancelled ";
async function askAboutCancelled(tickets: Connector, ticket: Ticket, cancelled: string[], report: TickReport): Promise<boolean> {
  let opened = false;
  try {
    const subtasks = live(await tickets.listSubtasks({ ticket: ticket.id }));
    const first = subtasks.sort((a, b) => a.position - b.position)[0];
    if (first === undefined) return false;
    // Seules comptent les demandes que l'orchestrateur a écrites sur une sous-tâche (elles portent un contexte,
    // celle d'un développeur n'en a pas ; une question du Pilote n'a pas de sous-tâche) : ni un exécuteur qui
    // copierait la première ligne, ni le Pilote, ne fait taire la question.
    const asked = (await tickets.listRequests({ ticket: ticket.id })).filter((r) => fromDeveloper(r) && r.context !== null).map((r) => r.text.split("\n", 1)[0]);
    for (const id of cancelled) {
      if (asked.includes(`${CANCELLED_WAIT}${id}`)) continue;
      await tickets.openRequest({
        ticket: ticket.id, subtask: first.id, recommended: "Start from the default branch: remove the wait on the cancelled ticket",
        context: `${id} is cancelled`,
        text: `${CANCELLED_WAIT}${id}\n${id} is cancelled and ${ticket.id} waits for it` +
          `${(ticket.dependsOn ?? []).length === 1 ? ", starting from its branch" : ""}. Decide: start from the default branch ` +
          `(depends-remove ${id}: ${ticket.id} is rebased onto it, without the commits of ${id}), wait for another ticket ` +
          `(depends-add that ticket, then depends-remove ${id}), or cancel ${ticket.id} too. Nothing is thrown away before your answer.\n`,
      });
      opened = true;
    }
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${ticket.id}: question about ${cancelled.join(", ")}, cancelled: ${message(e)}`);
  }
  return opened;
}

// La question de l'annulation, dans toute phase (T-23) : un ticket de `dev`, `qa`, `human-review` ou
// `pr-review` qui attend un ticket annulé s'arrête sur une demande ouverte (la photographie la compte
// dans `waiting` : ni mission, ni QA ; `watchStacks` ne le renvoie pas au rebase). Une demande déjà
// écrite, répondue ou non, n'est pas réécrite.
const ASKED_PHASES = ["dev", "qa", "human-review", "pr-review"];
async function askAboutCancelledBases(d: TickDeps, picture: Picture[], report: TickReport): Promise<void> {
  let all: Ticket[];
  try {
    all = (await d.tickets.listTickets({})).tickets;
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `tickets waited for: ${message(e)}`);
    return;
  }
  const byId = new Map(all.map((t) => [t.id, t]));
  for (const ticket of all) {
    if (!ASKED_PHASES.includes(ticket.status)) continue;
    const gone = (ticket.dependsOn ?? []).filter((id) => byId.get(id)?.status === "cancelled");
    if (gone.length === 0 || !(await askAboutCancelled(d.tickets, ticket, gone, report))) continue;
    const p = picture.find((x) => x.ticket.id === ticket.id);
    if (p === undefined) continue;
    try {
      p.requests = await d.tickets.listRequests({ ticket: ticket.id });
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: ${message(e)}`);
    }
  }
}

// La priorité effective de chaque ticket non terminé (T-79), recalculée à ce tour sur toute la base :
// rien n'en est écrit. Une base illisible, ou une boucle d'attentes, se dit et ne bloque pas le tour
// (sans elle, la distribution suit les priorités propres).
async function effectiveOf(d: TickDeps, report: TickReport): Promise<Map<string, EffectivePriority>> {
  try {
    const all = await d.tickets.listTickets({});
    const r = effectivePriorities(all.tickets);
    for (const loop of r.loops) say(report, "ticket-invalid", `${loop[0]}: waits in a loop (${[...loop, loop[0]].join(" → ")}): remove one of the waits`);
    return r.byId;
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `effective priority: ${message(e)}`);
    return new Map();
  }
}

// Les tickets qui passent maintenant (T-134), d'après la marque `pass` de chaque ticket non terminé (sans elle, aucun).
async function passedOf(d: TickDeps, report: TickReport): Promise<Map<string, Passed>> {
  try {
    return passedTickets((await d.tickets.listTickets({})).tickets);
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `pass-now marks: ${message(e)}`);
    return new Map();
  }
}

// Les tickets de `dev` que leurs attentes retiennent ce tour-ci. Un ticket attendu annulé arrête
// le ticket avec un problème qui le nomme ; une base illisible ou un miroir pas encore rafraîchi
// retient le ticket et le dit.
async function retainedByWaits(
  d: TickDeps, dev: { ticket: Ticket; subtasks: Subtask[]; from: string | null }[], begun: Set<string>, report: TickReport,
): Promise<Set<string>> {
  const out = new Set<string>();
  const satisfied = d.satisfied ?? new Map<string, number>();
  const waiters = dev.filter((p) => (p.ticket.dependsOn ?? []).length > 0);
  for (const id of [...satisfied.keys()]) if (!waiters.some((p) => p.ticket.id === id && !begun.has(id))) satisfied.delete(id);
  if (waiters.length === 0) return out;
  let byId: Map<string, Ticket>;
  try {
    byId = new Map((await d.tickets.listTickets({})).tickets.map((t) => [t.id, t]));
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `tickets waited for: ${message(e)}`);
    return new Set(waiters.filter((p) => !begun.has(p.ticket.id)).map((p) => p.ticket.id));
  }
  const at = (d.now ?? Date.now)();
  for (const { ticket, from } of waiters) {
    // Un ticket commencé (une sous-tâche confiée ou finie, un passage ouvert) n'est jamais retenu
    // par une attente ; le ticket annulé dont il part l'arrête par la question de l'humain.
    let started = begun.has(ticket.id);
    try {
      started = started || (await d.tickets.listRuns({ ticket: ticket.id })).length > 0;
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: ${message(e)}`);
      out.add(ticket.id);
      continue;
    }
    // (Un ticket attendu annulé : la question a déjà été posée par `askAboutCancelledBases`.)
    if (started) continue;
    // Il part de la branche du ticket attendu (T-23) : ni la fusion ni le miroir ne le retiennent.
    if (from !== null) {
      satisfied.delete(ticket.id);
      continue;
    }
    const w = waitsOf(ticket, byId);
    if (w.kind !== "free") {
      satisfied.delete(ticket.id);
      out.add(ticket.id);
      if (w.kind === "cancelled") {
        say(report, "ticket-invalid", `${ticket.id}: waits for ${w.on.join(", ")}, cancelled: remove the wait or cancel ${ticket.id}`);
      }
      continue;
    }
    if (!satisfied.has(ticket.id)) satisfied.set(ticket.id, at);
    let why: MirrorWait | null;
    try {
      why = await mirrorStale(ticket, d.host, satisfied.get(ticket.id)!, await mergeProofOf(d.tickets, ticket), at);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      why = { why: `host: ${e.message}`, selfLifting: null };
    }
    if (why !== null) {
      out.add(ticket.id);
      // Une retenue que l'hôte lève seul, dans le délai qu'il annonce, est une attente (le ticket est retenu,
      // l'état du ticket le dit) : pas un problème (T-28.2).
      // Toute retenue par le miroir se lit sur le ticket (retenu, et pourquoi) ; seule celle que l'hôte ne lève pas seul est un problème.
      report.mirrorWaits.push({ ticket: ticket.id, text: why.why });
      if (why.selfLifting === null) say(report, "notice", `${ticket.id}: not launched yet, the tickets it waits for are merged but ${why.why}`);
    }
  }
  return out;
}

export async function tick(d: TickDeps): Promise<TickReport> {
  const report: TickReport = { completed: [], closedWithoutObject: [], replaced: [], assigned: [], recovered: [], problems: [], mirrorWaits: [], qa: [], closedRuns: [], lost: [], executorLosses: [] };
  // T-183 : l'état du compte des pertes vit d'un tour à l'autre ; les pertes que la distribution a vues après le règlement sont comptées ici.
  d = { ...d, health: d.health ?? new ExecutorHealth() };
  try {
    await run(d, report);
  } catch (e) {
    // HostError, ConnectorError de events/status/listTickets, ou toute autre
    // panne : le tour s'arrête là, la boucle (Task 5) relancera le suivant.
    say(report, codeOf(e), describe(e));
  }
  d.health!.take(report);
  // Les lignes au Pilote (T-161.2) : après le tour, à part de lui (un tour en échec ne retient pas la file) ; la règle est celle du
  // geste de l'humain, qui l'appelle aussi tout de suite. Une panne de l'hôte ou de la base est reprise au tour suivant.
  const at = (d.now ?? Date.now)();
  if (d.host.askPilot !== undefined && at - (lastPilotPass.get(d.host) ?? Number.NEGATIVE_INFINITY) >= PILOT_PASS_EVERY_MS) {
    lastPilotPass.set(d.host, at);
    try {
      await pilotPass(d.tickets, d.host);
    } catch (e) {
      if (!local(e) && !(e instanceof HostError)) say(report, codeOf(e), describe(e));
      else say(report, "notice", `the Pilot's queue: ${message(e)}`);
    }
  }
  return report;
}
// Le tour de l'orchestrateur ne relit pas toute la base à chaque passage : une demande au Pilote se regarde au plus toutes les 10 s.
const PILOT_PASS_EVERY_MS = 10_000;
const lastPilotPass = new WeakMap<object, number>();

async function run(d: TickDeps, report: TickReport): Promise<void> {
  const { tickets, cursor } = d;
  const now = d.now ?? Date.now;
  // T-183 : un contrôle de sortie que l'hôte refuse à l'assign, sous tous les genres de mission, est une perte de l'exécuteur.
  const host = watchExit(d.host, report, now);
  const health = d.health ?? new ExecutorHealth();
  const refusals = d.refusals ?? new Map<string, number>();
  const why = d.why ?? new Map<string, Problem>();
  const silent = d.silent ?? new Map<string, number>();
  const working = d.working ?? new Map<string, number>();
  const unreturned = d.unreturned ?? new Map<string, Unreturned>();
  const errors = d.errors ?? new Map<string, ErrorRun>();
  const idle = d.idle ?? new Map<string, IdleRun>();
  const qaStopping = d.qaStopping ?? new Map<string, number>();
  const settled = d.settled ?? new Set<string>();
  const prep = d.prep ?? new Map<string, PrepareFault>();
  const ciBusy: CiBusy = d.ciBusy ?? new Map();

  // 0. Les miroirs des dépôts qui ont une clé de déploiement (décision 51) :
  // l'hôte décide s'il est temps ; un échec est un problème, le tour continue.
  try {
    const r = await host.refresh();
    for (const f of r.failed) say(report, "repository-refresh", `${f.repository}: refresh: ${f.error}`);
  } catch (e) {
    if (!(e instanceof HostError)) throw e;
    say(report, "host-error", `refresh: ${e.message}`);
  }

  // 1. Évènements.
  let state = cursor.read();
  let reply = await host.events(state.after);
  if (reply.last < state.after) {
    // Le journal de l'hôte est reparti de zéro : ses ids aussi. Le curseur
    // repart à 0, sans ids vus, et on lit le nouveau journal dans le même tour.
    state = { after: 0, seen: [] };
    cursor.write(state);
    reply = await host.events(0);
  }
  const events = reply.events;
  // Le curseur n'avance que jusqu'au premier évènement en échec : celui-ci
  // sera relu au tour suivant. Les suivants sont traités quand même (un
  // ticket illisible ne bloque pas les autres) et leurs ids retenus dans
  // `seen` : relus, ils sont sautés.
  let advance = true;
  const seen = new Set(state.seen);
  // Les tickets dont un évènement a échoué ce tour : leur statut ne bouge pas
  // avant qu'il soit relu (une QA `ko` à moitié traitée garde le ticket en `qa`).
  const pending = new Set<string>();
  // Les sous-tâches dont un évènement a échoué ce tour : l'évènement relu les finit (l'exécuteur déjà libéré ne les remet pas à `ready`).
  const retried = new Set<string>();
  // Les ids que la base connaît, lus une fois par tour au premier évènement en
  // échec : tickets lisibles et problèmes ; null si la liste a échoué aussi.
  let known: Set<string> | null | undefined;
  const absent = async (ticket: string): Promise<boolean> => {
    if (known === undefined) {
      try {
        const all = await tickets.listTickets({});
        known = new Set([...all.tickets.map((t) => t.id), ...all.problems.map((p) => p.id)]);
      } catch (e) {
        if (!local(e)) throw e;
        known = null;
      }
    }
    return known !== null && !known.has(ticket);
  };
  for (const ev of events) {
    let ok = true;
    if (!seen.has(ev.id)) {
      try {
        if (ev.kind === "stopped") await onStopped(tickets, ev, report);
        else if (ev.mission === "consolidate") await onConsolidated(host, ev, report, d.notebook, d.consolidation);
        else if (ev.kind === "ask") await onAsk(tickets, host, ev, report);
        else if (ev.kind === "no-object") await onNoObject(tickets, host, ev, report, refusals, why);
        else if (ev.mission === "qa") await onQaDone(tickets, host, ev, report, refusals, why, d.notebook);
        else await onDone(tickets, host, ev, report, refusals, why);
        // T-183 : une mission qui finit normalement (rendue, sans objet, rendue avec une question) remet le compte de son exécuteur à zéro ;
        // l'arrêt demandé (`stopped`) n'y change rien.
        if (ev.kind !== "stopped") health.finished(ev.executor, now());
      } catch (e) {
        if (!local(e)) throw e;
        // Une ConnectorError ne distingue pas « introuvable » d'une panne
        // passagère : un ticket ni lisible ni en problème dans la base n'existe
        // pas, son évènement est signalé et consommé ; sinon il reste en échec.
        if (await absent(ev.ticket)) {
          say(report, "notice", `${ev.ticket}: event ${ev.id} (${ev.subtask}): ticket not found in the base, event dropped`);
        } else {
          say(report, codeOf(e), `${ev.ticket}: event ${ev.id} (${ev.subtask}): ${message(e)}`);
          pending.add(ev.ticket);
          retried.add(ev.subtask);
          ok = false;
        }
      }
    }
    if (!ok) advance = false;
    if (advance) {
      state = { after: ev.id, seen: [...seen].filter((id) => id > ev.id) };
      seen.delete(ev.id);
    } else if (ok) {
      seen.add(ev.id);
      state = { after: state.after, seen: [...seen].sort((a, b) => a - b) };
    } else continue;
    cursor.write(state);
  }

  // 2. Photographie.
  const begun = d.begun ?? new Set<string>();
  // Une consolidation du carnet (T-128) n'a pas de ticket : aucune règle de ce tour (reprise, libération, ticket annulé) ne la
  // concerne, et son exécuteur n'est pas libre : il n'est pas dans la liste.
  const raw = await host.status();
  const executors = raw.filter((e) => e.mission?.kind !== "consolidate");
  const consolidations = raw.filter((e) => e.mission?.kind === "consolidate");
  // Sa session perdue ou muette est un échec compté, pas une prise qui dure (T-128.3).
  if (d.consolidation !== undefined) await watchConsolidation({ host, held: consolidations, control: d.consolidation, report, now: now(), graceMs: UNRETURNED_GRACE_MS, errorMs: ERROR_RETRY_DELAYS_MS[0]!, stalledMs: STALLED_SESSION_MS });
  report.lost = executors.flatMap((ex) => (ex.mission && LOST.includes(ex.session) ? [ex.name] : []));
  const listed = await tickets.listTickets({ status: ["dev", "qa"] });
  for (const p of listed.problems) say(report, "base-error", `${p.id}: ${p.message}`);
  const picture: Picture[] = [];
  // Un ticket illisible n'est touché par aucune règle (sa QA tenue n'est pas libérée).
  const unreadable = new Set<string>(listed.problems.map((p) => p.id));
  for (const ticket of listed.tickets) {
    try {
      const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
      const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
      const from = await stackedOn(tickets, ticket, begun.has(ticket.id) || subtasks.some((x) => x.status === "in-dev" || x.status === "done"));
      picture.push({
        ticket, subtasks, requests: await tickets.listRequests({ ticket: ticket.id }),
        merged: mergedOf(comments), reviewed: wasReviewed(comments), pending: pendingReviews(comments), from,
      });
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
      say(report, "base-error", `${ticket.id}: ${e.message}`);
      unreadable.add(ticket.id);
    }
  }

  // Les tickets commencés, vus avant la reprise (la pause de la squad, plus bas).
  for (const p of picture) if (p.subtasks.some((s) => s.status === "in-dev" || s.status === "done")) begun.add(p.ticket.id);

  // Un ticket en `qa` dont une sous-tâche n'est pas finie revient en `dev` (un
  // crash entre les deux écritures du marquage d'un rebase, plus bas).
  for (const { ticket, subtasks } of picture) {
    if (ticket.status !== "qa" || finished(subtasks) || pending.has(ticket.id)) continue;
    try {
      await tickets.setTicketStatus({ id: ticket.id, status: "dev" });
      ticket.status = "dev";
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: back to dev: ${message(e)}`);
    }
  }

  // Un ticket dont une demande attend l'humain ne reçoit aucune mission, et sa
  // mission perdue n'est pas relancée : la sous-tâche attend la réponse.
  await askAboutCancelledBases(d, picture, report);
  const waiting = new Set(picture.filter((p) => askedByLive(p.subtasks, p.requests).some((r) => r.answer === null && fromDeveloper(r))).map((p) => p.ticket.id));
  // Un ticket en pause (T-145) est écarté de la même façon, par la même liste : ni mission, ni QA, ni passage en QA, ni relance,
  // et sa mission perdue n'est pas relancée. Ce que son tour a de commun avec une question est qu'aucun agent n'y travaille.
  const parkedIds = new Set(picture.filter((p) => p.ticket.parked !== undefined).map((p) => p.ticket.id));
  for (const id of parkedIds) waiting.add(id);
  // Un changement ouvert (T-146) retient les transitions du ticket sans arrêter aucune mission : `onHold` est l'unique liste de ce
  // que le tour ne fait pas avancer (une question, la pause, un changement) : ni nouvelle sous-tâche, ni passage en QA, ni QA, ni
  // passage en revue. Elle n'est lue qu'aux endroits qui distribuent ou qui font avancer ; ce qui surveille une mission en cours
  // (session perdue, silencieuse, inactive, non rendue) reste sur `waiting`, que le changement ne touche pas : les missions en
  // cours finissent normalement, et l'exécuteur qu'une mission rend part sur un autre ticket (aucun n'est gardé en réserve).
  // T-188 : un changement du brief sans objet (spec et plan approuvés par un geste après lui, aucune sous-tâche commencée) se lève ici.
  for (const p of picture) {
    try {
      if (await liftSettledBriefChange(tickets, p.ticket, p.subtasks)) delete p.ticket.changing;
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${p.ticket.id}: brief change: ${message(e)}`);
    }
  }
  const changedIds = new Set(picture.filter((p) => p.ticket.changing !== undefined).map((p) => p.ticket.id));
  const onHold = new Set([...waiting, ...changedIds]);

  // Une QA sans objet ne tourne pas (T-26) : un ticket en `qa` dont une revue de l'humain attend
  // ses correctifs est arrêté. L'agent de QA tenu est prévenu une fois et garde QA_STOP_GRACE_MS
  // pour rendre ses constats (leur compte rendu est lu au tour suivant, le ticket étant encore
  // en `qa`) ; passé le délai, ou sans agent, les correctifs sont créés, le ticket repasse `dev`
  // et la mission de QA est libérée. La QA de la pile corrigée repasse sur tout.
  for (const entry of picture) {
    const { ticket } = entry;
    if (ticket.status !== "qa" || entry.pending.length === 0 || parkedIds.has(ticket.id) || changedIds.has(ticket.id)) continue;
    try {
      const holder = executors.find((e) => e.mission?.kind === "qa" && e.mission.ticket === ticket.id);
      if (holder !== undefined && holder.session !== "done") {
        const since = qaStopping.get(ticket.id);
        if (since === undefined) {
          qaStopping.set(ticket.id, now());
          try {
            await host.notify(holder.name, "qa-stopped", ticket.id);
          } catch (e) {
            if (!(e instanceof HostError)) throw e;
          }
          continue;
        }
        if (now() - since < QA_STOP_GRACE_MS) continue;
      }
      qaStopping.delete(ticket.id);
      await createPending(tickets, host, ticket, entry.pending);
      ticket.status = "dev";
      entry.pending = [];
      entry.subtasks = await tickets.listSubtasks({ ticket: ticket.id });
      if (holder !== undefined) {
        await releaseRun(tickets, host, report, holder.name, ticket.id);
        holder.mission = null;
      }
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: review fixes: ${message(e)}`);
    }
  }
  for (const id of [...qaStopping.keys()]) {
    if (!picture.some((p) => p.ticket.id === id && p.ticket.status === "qa" && p.pending.length > 0)) qaStopping.delete(id);
  }

  // 3. Reprise. Tout se recalcule depuis la photographie à chaque tour : un
  // évènement traité à moitié (crash, hôte muet) est rattrapé ici.
  // Les sous-tâches dont l'assign a échoué ce tour-ci ne sont pas retentées.
  const failed = new Failed(prep, now);
  for (const ex of executors) {
    if (!ex.mission || !LOST.includes(ex.session)) continue;
    if (waiting.has(ex.mission.ticket)) {
      // Libérée seulement : la branche « in-dev tenue par personne » plus bas
      // remet sa sous-tâche `ready`, pour quand l'humain aura répondu.
      await releaseRun(tickets, host, report, ex.name, ex.mission.ticket);
      say(report, "notice", `${ex.mission.ticket}: ${ex.mission.subtask} on ${ex.name}: session ${ex.session} while ${parkedIds.has(ex.mission.ticket) ? "the ticket is paused" : "a question waits for the human"}; released`);
      ex.mission = null;
      continue;
    }
    await recover(tickets, host, ex, ex.mission, picture, unreadable, failed, report, d.briefs ?? null);
  }
  for (const key of [...errors.keys()]) if (!executors.some((e) => e.mission && (e.mission.kind === "qa" ? `${e.mission.ticket} qa` : e.mission.subtask) === key)) errors.delete(key);
  await retryErrored(tickets, host, executors, picture, waiting, unreadable, failed, report, d.briefs ?? null, errors, now());
  watchSessions(executors, silent, working, now(), report);
  await stopStalled(tickets, host, executors, picture, waiting, working, now(), report);
  await watchIdle(host, executors, waiting, idle, now(), report);
  await watchUnreturned(tickets, host, executors, picture, waiting, unreturned, errors, idle, now(), report);
  // T-183 : les pertes que ce tour a vues sont réglées par exécuteur d'abord : celles d'un exécuteur écarté sont mises de côté sur leurs
  // tickets, et ne comptent pas contre leurs sous-tâches quand la règle ci-dessous les lit.
  await settleExecutors(tickets, host, health, executors, report, now());
  // Une mission perdue deux fois (le compte est celui du ticket) est mise de côté avant la distribution : « à vous ».
  await holdLostTwice(tickets, picture, refusals, why, report);
  // Un exécuteur qui tient une mission d'un ticket annulé est libéré. La
  // photographie ne liste que les tickets `dev` et `qa` : le statut d'un ticket
  // tenu qui n'y est pas se demande.
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || unreadable.has(m.ticket) || picture.some((p) => p.ticket.id === m.ticket)) continue;
    try {
      if ((await tickets.getTicket({ id: m.ticket })).status !== "cancelled") continue;
    } catch (e) {
      if (!local(e)) throw e;
      continue;
    }
    try {
      await stopRun(tickets, host, report, ex.name, m.ticket);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      say(report, "host-error", `${m.ticket}: cancelled, ${ex.name} not stopped: ${message(e)}`);
      continue;
    }
    say(report, "notice", `${m.ticket}: cancelled, ${ex.name} is stopped`);
    ex.mission = null;
  }
  // Un ticket en pause (T-145) ne tient plus de mission : celles que le geste a arrêtées sont rendues par l'hôte (`stopped`) ; une
  // mission que le geste n'a pas vue (arrêt refusé, assignée entre-temps) est arrêtée ici, par la même opération, à chaque
  // tour tant que l'exécuteur la tient (l'hôte n'en fait qu'un). Un compte rendu rendu pendant le délai est gardé. L'exécuteur
  // garde sa mission le temps du délai : il n'est pas libre, et la boucle qui suit n'y touche pas.
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || !parkedIds.has(m.ticket)) continue;
    try {
      if (await stopRun(tickets, host, report, ex.name, m.ticket, "paused")) ex.mission = null;
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      say(report, "host-error", `${m.ticket}: paused, ${ex.name} not stopped: ${message(e)}`);
    }
  }
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || parkedIds.has(m.ticket)) continue;
    // Une mission `recheck` d'avant T-154 n'est libérée que par `releaseRechecks`, plus bas (son ticket n'est pas dans la photographie).
    if (m.kind === "recheck") continue;
    if (m.kind === "qa") {
      // Une QA tient la sous-tâche du haut, finie : elle n'est libérée que
      // quand son ticket n'est plus en `qa`.
      if (unreadable.has(m.ticket)) continue;
      if (picture.find((p) => p.ticket.id === m.ticket)?.ticket.status !== "qa") {
        await releaseRun(tickets, host, report, ex.name, m.ticket);
        ex.mission = null;
      }
      continue;
    }
    const s = picture.find((p) => p.ticket.id === m.ticket)?.subtasks.find((x) => x.id === m.subtask);
    if (!s) continue;
    // Un correctif sort avec sa cible annulée (`live`) : son exécuteur n'a plus rien à y faire.
    const gone = s.status === "done" || cancelledOrTargetCancelled(s, picture.find((p) => p.ticket.id === m.ticket)?.subtasks ?? []);
    if (gone) {
      // Sous-tâche finie, ou annulée par l'humain (ou sa cible) dont la libération a échoué (`cancel-subtask`),
      // exécuteur jamais libéré (release perdu) : on le libère, à chaque tour tant qu'il la tient.
      try {
        // Finie : libérée. Annulée : arrêtée sans rien perdre (T-132).
        if (s.status === "done") await releaseRun(tickets, host, report, ex.name, m.ticket);
        else await stopRun(tickets, host, report, ex.name, m.ticket);
        ex.mission = null;
      } catch (e) {
        if (!local(e) && !(e instanceof HostError)) throw e;
        say(report, e instanceof HostError ? "host-error" : codeOf(e), `${m.ticket}: ${s.id} is ${s.status}, ${ex.name} not released: ${message(e)}`);
      }
    } else if (s.status === "ready") {
      // Tenue mais `ready` : l'hôte a accepté un assign dont la réponse s'est perdue.
      try {
        await tickets.setSubtaskStatus({ id: s.id, status: "in-dev", ...keep(s) });
        s.status = "in-dev";
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${m.ticket}: ${s.id} to in-dev: ${message(e)}`);
        continue;
      }
      // Son passage, que l'assign sans réponse n'a pas ouvert.
      await openRunOf(tickets, report, m.ticket, s.id, ex.name, m.kind === "rebase" ? "rebase" : "dev");
    }
  }
  // Un ticket dont toutes les sous-tâches (au moins une) sont `done` passe `qa`.
  for (const entry of picture) {
    const { ticket, subtasks } = entry;
    if (ticket.status !== "dev") continue;
    if (!finished(subtasks) || onHold.has(ticket.id)) continue;
    try {
      // Des correctifs déposés pendant le développement ou le replacement sont créés avant la QA
      // (T-26) : elle ne tourne qu'une fois, sur la pile corrigée.
      if (entry.pending.length > 0) {
        await createPending(tickets, host, ticket, entry.pending);
        entry.pending = [];
        entry.subtasks = await tickets.listSubtasks({ ticket: ticket.id });
        continue;
      }
      await tickets.setTicketStatus({ id: ticket.id, status: "qa" });
      ticket.status = "qa";
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: to qa: ${message(e)}`);
    }
  }
  const held = new Set(executors.flatMap((e) => (e.mission ? [e.mission.subtask] : [])));
  for (const { ticket, subtasks } of picture) {
    for (const s of subtasks) {
      if (s.status !== "in-dev" || held.has(s.id) || retried.has(s.id)) continue;
      try {
        await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
        s.status = "ready";
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${ticket.id}: ${s.id} back to ready: ${message(e)}`);
        continue;
      }
      // Libérée sans l'orchestrateur (forge team release) : son passage finit `released`.
      await closeRuns(tickets, report, ticket.id, { subtask: s.id }, "released");
    }
  }

  // 4. Distribution : la QA d'abord (§2.5 : finir avant de commencer).
  // Un exécuteur `unknown` (container arrêté, hôte sans réponse) n'est pas libre,
  // ni un exécuteur en pause (`paused`) : l'humain lui a repris sa mémoire.
  const t = now();
  // Un exécuteur mis de côté ne reçoit rien ; son délai passé, un seul échec de plus l'y remet.
  for (const f of prep.values()) {
    if (f.until !== null && f.until <= t) {
      f.until = null;
      f.count = PREPARE_FAILURES_ASIDE - 1;
    }
  }
  const aside = (name: string): boolean => (prep.get(name)?.until ?? 0) > t;
  // Un exécuteur qui a eu trop de refus de lecture de suite est sauté ce tour-ci (il en reste `skip`), hors de la distribution.
  const skipped = new Set<string>();
  for (const [name, f] of prep) {
    if ((f.skip ?? 0) > 0) {
      // Un exécuteur qui tient une mission n'est pas sauté : la suite est rompue, le compte s'efface plus bas.
      if (executors.find((e) => e.name === name)?.mission) {
        f.skip = 0;
        continue;
      }
      skipped.add(name);
      f.skip = (f.skip ?? 0) - 1;
    }
  }
  // T-189 : un hôte qui annonce CI_STATE_CAPABILITY dit lui-même quel exécuteur fait un passage de CI (`ci`), quelle que soit la mémoire du
  // orchestrateur (redémarré, ou passage lancé avant) : un exécuteur n'est pas gardé plus longtemps que ce que l'hôte dit, et la table ne sert pas.
  // Sans la capacité, elle reste le repli (au plus CI_BUSY_MS).
  const hostSaysCi = (host.capabilities?.() ?? []).includes(CI_STATE_CAPABILITY);
  const ciHeld = hostSaysCi ? new Set<string>() : ciHeldExecutors(ciBusy, t);
  const free = executors.filter((e) => e.mission === null && !ciHeld.has(e.name) && e.ci === undefined && e.session !== "unknown" && e.session !== "paused" && e.redo === undefined && !failed.has(unansweredBy(e.name)) && !aside(e.name) && !skipped.has(e.name) && !health.held(e.name)).map((e) => e.name).sort();
  // La consolidation du carnet (T-128.3), à la demande de l'humain : le premier exécuteur libre, devant tous les rangs.
  const consolidate = (): Promise<boolean> =>
    startConsolidation({ tickets, host, notebook: d.notebook!, control: d.consolidation!, store: d.briefs ?? null, free, failed, report, now: t, retryMs: RETRY_AFTER_REFUSAL_MS });
  const pendingIds = (): string[] => (d.notebook === undefined ? [] : pendingOf(d.notebook.list(), d.notebook.subjects(), d.notebook.asides()).map((e) => e.id));
  if (d.notebook !== undefined && d.consolidation !== undefined) {
    const state = d.consolidation.read();
    if (state.requested !== null && pendingIds().length === 0) d.consolidation.update((s) => { s.requested = null; });
    else if (state.requested !== null && state.running) say(report, "notice", "notebook consolidation: requested, it waits for the one that runs");
    else if (startOf({ pending: pendingIds(), state, othersWaiting: false, now: t }) === "request") {
      if (free.length === 0) say(report, "notice", "notebook consolidation: requested, it waits for a free executor");
      else await consolidate();
    }
  }
  for (const [id, until] of refusals) {
    if (until <= t) {
      refusals.delete(id);
      why.delete(id);
    }
  }
  const refusedBy = new Map<string, number>();
  // Un refus de l'hôte : la mission attend son délai, l'exécuteur reste libre
  // pour le tour, en fin de file, sauf s'il a déjà refusé ailleurs dans ce tour.
  const refusedNow = new Set<string>();
  const refused = (key: string, to: string, offerAgain = true): void => {
    refusedNow.add(key);
    refusals.set(key, t + RETRY_AFTER_REFUSAL_MS);
    // Le problème que le refus vient d'écrire : celui du ticket, le dernier du tour.
    const ticket = key.endsWith(" qa") ? key.slice(0, -" qa".length) : key.slice(0, key.lastIndexOf("."));
    const p = report.problems.findLast((x) => x.ticket === ticket);
    if (p) {
      p.subtask = key.endsWith(" qa") ? null : key;
      p.retryAt = new Date(t + RETRY_AFTER_REFUSAL_MS).toISOString();
      why.set(key, p);
    }
    const n = (refusedBy.get(to) ?? 0) + 1;
    refusedBy.set(to, n);
    if (offerAgain && n < REFUSALS_PER_EXECUTOR) free.push(to);
  };
  const touched = new Set<string>();
  // Après la QA (décision 48) : un ticket en `human-review` ou en `pr-review`
  // dont la pile entre en conflit avec sa base repart en développement, par la
  // même cascade, et repassera par la QA. Une base qui a seulement bougé ne
  // change rien.
  // Avant lui (T-74.3) : une pile livrée dont les commits ont été re-signés reprend d'abord les commits signés ;
  // le contrôle d'ancienneté lit alors des branches alignées, et ne replace pas ce qui n'a qu'un autre identifiant.
  await alignShipped(tickets, host, report);
  await releaseRechecks(tickets, host, executors, report, held);
  // T-190 : un ticket que l'ancienne règle avait mis en replacement sans conflit de texte retrouve son état d'avant.
  for (const id of await leaveNoConflictReplacements(tickets, host, executors, report, held)) touched.add(id);
  await watchStacks(tickets, host, report, touched, held, settled, now());
  await closeMergedTickets(tickets, host, report, d.mergeChecked ?? new Map<string, number>(), now());

  // Un ticket que retenait une demande `[forge checks]` (#380, retirée par T-115) : la demande ne
  // retient plus rien (`fromDeveloper`), et le ticket dont la dernière QA est `ok` (ou un `ko` retenu
  // pour l'humain) et dont le code n'a pas bougé depuis passe en `human-review`, sans réponse à donner.
  for (const { ticket, subtasks } of picture) {
    if (ticket.status !== "qa" || onHold.has(ticket.id) || !finished(subtasks)) continue;
    try {
      if (!(await tickets.listRequests({ ticket: ticket.id })).some(isLegacyChecksRequest)) continue;
      const { comments } = await tickets.listComments({ ticket: ticket.id });
      const last = verdictsOf(comments).at(-1);
      if (last === undefined || last.outcome === "fixes" || last.done !== subtasks.filter((x) => x.status === "done").length) continue;
      // Un passage qui change le code (dev, rebase par agent, replay) plus récent que le
      // dernier verdict : la pile a bougé depuis, la QA repasse (le compte des sous-tâches
      // finies ne bouge pas quand une même sous-tâche est rejouée).
      if (replacedSinceVerdict(comments) || workSinceVerdict(comments, await tickets.listRuns({ ticket: ticket.id }))) continue;
      const lastQa = comments.filter((c) => c.kind === "qa-report").at(-1);
      await enterHumanReview(tickets, host, ticket.id, lastQa === undefined ? null : { subtask: lastQa.subtask ?? null, text: lastQa.text }, last.outcome === "held for the human" ? [heldNote(last.verdict)] : []);
      ticket.status = "human-review";
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: to human review: ${message(e)}`);
    }
  }

  // L'ordre (T-134.1) : une seule fonction, `queueOrder` (rang, priorité effective, moins de sous-tâches
  // restantes pour un ticket commencé, ticket le plus ancien) ; chaque liste de candidats s'y range.
  const effective = await effectiveOf(d, report);
  const remaining = new Map(picture.map((p) => [p.ticket.id, live(p.subtasks).filter((x) => x.status !== "done").length]));
  // Les tickets que « faire passer maintenant » met devant tous les rangs (T-134) : marqués, ou attendus par un marqué.
  const passed = await passedOf(d, report);
  const order = { effective, remaining, passed };
  const qa = qaCandidates(picture.filter((p) => p.ticket.status === "qa" && !onHold.has(p.ticket.id) && !touched.has(p.ticket.id)));
  qa.candidates = queueOrder(qa.candidates, () => RANK.qa, order);
  say(report, "ticket-invalid", ...qa.problems);
  // Un ticket préparé qui attend d'autres tickets (T-12) reste retenu : aucun candidat tant qu'une
  // attente n'est pas `done`, ni avant que le miroir ait été rafraîchi depuis. Un ticket commencé
  // (une sous-tâche confiée ou finie, un passage ouvert) n'est jamais retenu.
  const retained = await retainedByWaits(d, picture.filter((p) => p.ticket.status === "dev" && !touched.has(p.ticket.id)), begun, report);
  // T-176 : un correctif `ready` dont la cible est fusionnée repart seul, posé au sommet de la pile (fixes.ts), avant que la règle le refuse.
  for (const entry of picture) {
    if (entry.ticket.status !== "dev" || touched.has(entry.ticket.id) || retained.has(entry.ticket.id) || onHold.has(entry.ticket.id)) continue;
    if (!entry.subtasks.some((s) => s.kind === "fix" && s.status === "ready" && s.fixes !== null && entry.merged.has(s.fixes))) continue;
    try {
      for (const r of await reseatMergedFixes(tickets, entry.ticket)) say(report, "notice", `${entry.ticket.id}: ${r.from} fixed a merged sub-task: replaced by ${r.to}`);
      entry.subtasks = await tickets.listSubtasks({ ticket: entry.ticket.id });
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${entry.ticket.id}: fix of a merged sub-task: ${message(e)}`);
    }
  }
  const found = candidates(picture.filter((p) => p.ticket.status === "dev" && !touched.has(p.ticket.id) && !retained.has(p.ticket.id)), held, onHold);
  say(report, "ticket-invalid", ...found.problems);
  // Le rang de chaque candidat : un replacement confié à un agent, un ticket commencé, un développement neuf.
  const rankOfCandidate = new Map<Candidate, Rank>();
  for (const c of found.candidates) {
    rankOfCandidate.set(c, c.kind === "rebase" ? RANK.rebase : (await started(tickets, c, begun)) ? RANK.begun : RANK.fresh);
  }
  found.candidates = queueOrder(found.candidates, (c) => rankOfCandidate.get(c)!, order);
  const paused = d.paused?.() ?? false;
  const assignedNow = new Set<string>();
  const dispatchDev = async (list: Candidate[]): Promise<void> => {
    for (const c of list) {
      const id = c.subtask.id;
      if (touched.has(c.ticket.id) || assignedNow.has(id)) continue;
      if (failed.has(id) || refusals.has(id)) continue;
      if (paused && free.length > 0 && !(await started(tickets, c, begun))) {
        say(report, "notice", `${c.ticket.id}: waits: the squad is paused in Le Studio`);
        continue;
      }
      if (free.length === 0) return;
      for (;;) {
        // Une mission que cet exécuteur vient de perdre va de préférence à un autre (T-183).
        const avoid = health.lastLost(id);
        const at = free.findIndex((n) => n !== avoid);
        const [to] = free.splice(at < 0 ? 0 : at, 1);
        if (to === undefined) break;
        if (await launch(tickets, host, to, c, false, failed, report, d.briefs ?? null)) {
          report.assigned.push({ subtask: id, executor: to });
          health.forget(id);
          assignedNow.add(id);
          break;
        }
        // Le clone de cet exécuteur n'a pas pu être préparé : la mission va au suivant, et lui reste de côté ce tour-ci.
        if (failed.prepared.has(to) || failed.readRefused.has(to) || failed.exited.has(to) || failed.notReady.has(to)) continue;
        // Refusée par l'hôte : la sous-tâche attend son délai (voir `refused`).
        if (failed.has(id)) {
          refused(id, to, !failed.has(unansweredBy(to)));
        } else {
          free.unshift(to); // la base n'a pas pu passer la sous-tâche in-dev : l'hôte n'y est pour rien
        }
        break;
      }
    }
  };

  // Le travail d'un ticket que `keep` retient, dans l'ordre des rangs. Un ticket marqué « faire passer maintenant » (T-134)
  // est servi avant tous les autres, le premier marqué d'abord, chacun avec ses replacements, sa QA, ses examens et ses
  // sous-tâches dans leur ordre ; ce qui reste est servi par rang.
  const qaHeldNow = () => new Set(executors.flatMap((e) => (e.mission?.kind === "qa" ? [e.mission.ticket] : [])));
  const dispatchFor = async (keep: (ticket: string) => boolean): Promise<void> => {
    // Rang 1 : les replacements confiés à un agent, avant tout le reste.
    await dispatchDev(found.candidates.filter((c) => keep(c.ticket.id) && rankOfCandidate.get(c) === RANK.rebase));

    const qaHeld = qaHeldNow();
    for (const q of qa.candidates.filter((x) => keep(x.ticket.id))) {
      const key = `${q.ticket.id} qa`;
      if (qaHeld.has(q.ticket.id) || refusals.has(key)) continue;
      // La cascade : la plus basse branche qui n'est plus posée sur la pointe de
      // ce qu'il y a en dessous est rebasée d'abord ; aucune QA sur une pile périmée.
      let states;
      try {
        states = await host.stack(q.stack);
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${q.ticket.id}: stack: ${e.message}`);
        continue;
      }
      const holdFirst = q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, q.ticket));
      let stale = staleIndex(states, holdFirst);
      // Renvoyé en QA par une note de retour (geste de l'humain, examen « à replacer », arrêt entre le statut et le
      // replacement) : la première branche en retard est replacée même si l'hôte la dit `current` (elle se rejoue
      // sans conflit), sinon la QA repartirait sur les mêmes commits.
      if (stale < 0 && !holdFirst && states[0]?.behind === true && replayPending((await tickets.listComments({ ticket: q.ticket.id })).comments)) stale = 0;
      // Un replacement dont la réponse s'est perdue est repris avant tout : s'il va à un agent, ne tient
      // pas ou attend, la QA ne part pas sur cette pile ce tour-ci.
      if (stale < 0 && !settled.has(q.ticket.id)) {
        const resumed = await settleLostReplays(tickets, host, q, report, held, settled);
        if (resumed !== "all") continue;
      }
      if (stale >= 0) {
        touched.add(q.ticket.id);
        // Le programme replace ce qui se rejoue sans conflit ; un agent seulement
        // sur la branche qui en a un. Tout replacé : la QA part dans ce tour.
        if ((await replaceFrom(tickets, host, q, stale, report, held, settled)) !== "all") continue;
      }
      // T-154 : une base qui a touché des fichiers de la pile a renvoyé le ticket en QA ; la pile est replacée, un agent la relit d'abord.
      if (await sendReread(tickets, q, report)) {
        touched.add(q.ticket.id);
        continue;
      }
      // La commande de CI du dépôt, sans agent, sur la base puis sur chaque branche (T-127.3) : la QA ne part que si elle est tenue.
      const gate = await ciGate({ tickets, host, q, states, free, busy: ciBusy, report, now: t });
      if (gate !== "go") {
        if (gate === "stopped") touched.add(q.ticket.id);
        continue;
      }
      // Une préparation de clone qui échoue envoie la mission à l'exécuteur libre suivant.
      for (;;) {
        const to = free.shift();
        if (to === undefined) break;
        const ex = executors.find((e) => e.name === to)!;
        if (await launchQa(tickets, host, to, q, report, d.briefs ?? null, failed, d.notebook)) {
          ex.mission = heldOf(q);
          report.qa.push({ ticket: q.ticket.id, verdict: "started" });
          break;
        }
        if (failed.prepared.has(to) || failed.readRefused.has(to) || failed.notReady.has(to)) continue;
        refused(key, to, !failed.has(unansweredBy(to)));
        break;
      }
    }

    // Rangs 3 et 4 : les tickets commencés, puis les développements neufs.
    await dispatchDev(found.candidates.filter((c) => keep(c.ticket.id)));
  };
  for (const id of passedOrder(passed)) await dispatchFor((x) => x === id);
  await dispatchFor((x) => !passed.has(x));

  // La consolidation du carnet, seule (T-128.3) : le dernier rang. Rien d'autre n'attend un exécuteur : aucune QA, aucun examen,
  // aucun développement candidat qui ne soit parti ce tour-ci.
  if (d.notebook !== undefined && d.consolidation !== undefined && free.length > 0) {
    const startedQa = new Set(report.qa.filter((r) => r.verdict === "started").map((r) => r.ticket));
    const launched = new Set(report.assigned.map((a) => a.subtask));
    const waiting =
      qa.candidates.some((q) => !qaHeldNow().has(q.ticket.id) && !startedQa.has(q.ticket.id)) ||
      found.candidates.some((c) => !launched.has(c.subtask.id));
    if (startOf({ pending: pendingIds(), state: d.consolidation.read(), othersWaiting: waiting, now: t }) === "auto") await consolidate();
  }

  // Un exécuteur dont le clone ne se prépare pas : une ligne, la sienne, pas une par ticket.
  for (const [name, f] of [...prep]) {
    if (!executors.some((e) => e.name === name)) {
      prep.delete(name);
      continue;
    }
    if (aside(name)) {
      say(report, "executor-failing",
        `${name}: set aside, preparing its clone failed for ${f.count} missions in a row (${f.last}); it gets no mission until ` +
        `${new Date(f.until!).toISOString()}, then one more try: fix its clone (the reason above says what to do)`);
    } else if (failed.prepared.has(name)) {
      say(report, "executor-failing", `${name}: preparing its clone failed (${failed.prepared.get(name)}); the mission goes to another executor`);
    } else if (skipped.has(name)) {
      say(report, "executor-failing", skipLine(name, f.reads ?? 0, (f.skip ?? 0) + 1));
    } else if (!failed.readRefused.has(name)) {
      // Pas de refus de lecture sur cet exécuteur ce tour-ci (pas essayé, ou il tient une mission, ou il a répondu) :
      // la suite est rompue, le compte s'efface, et la ligne ne reste pas avec un texte devenu faux.
      f.reads = 0;
      if (f.count === 0) prep.delete(name);
    } else if ((f.reads ?? 0) >= READ_REFUSALS_REPORTED) {
      // Une suite de git jeunes : jamais comptée, mais l'exécuteur est sauté, et la ligne le dit.
      say(report, "executor-failing", skipLine(name, f.reads ?? 0, f.skip ?? 0));
    }
  }

  // Une mission qui attend encore son délai dit pourquoi, à chaque tour, tant
  // qu'elle est encore à faire : sa sous-tâche (ou la QA de son ticket) est
  // encore candidate. Assignée à la main, annulée, ou son ticket ailleurs :
  // son attente est oubliée.
  const stillQa = new Set(qa.candidates.map((q) => `${q.ticket.id} qa`));
  const stillDev = new Set(found.candidates.map((c) => c.subtask.id));
  // Encore à faire, même si une question retient son ticket : la sous-tâche ni finie ni annulée, la QA d'un ticket en `qa`.
  const stillOpen = (id: string): boolean =>
    picture.some((p) => (id === `${p.ticket.id} qa` ? p.ticket.status === "qa" : p.subtasks.some((x) => x.id === id && (x.status === "ready" || x.status === "in-dev"))));
  for (const id of [...refusals.keys()]) {
    if (refusedNow.has(id)) continue;
    // Une mise de côté jusqu'au geste de l'humain (infinie) ne s'oublie que par « Retry what is stuck ».
    if (stillQa.has(id) || stillDev.has(id) || (refusals.get(id) === Number.POSITIVE_INFINITY && stillOpen(id))) {
      const p = why.get(id);
      if (p) report.problems.push(p);
    } else {
      refusals.delete(id);
      why.delete(id);
    }
  }
}






// Une sous-tâche garde sa raison `rebase` jusqu'à `done` : chaque statut que le
// tour écrit avant la repasse, sinon un rebase interrompu reviendrait en dev.
export function keep(s: Subtask): { reason?: "rebase" } {
  return s.reason === "rebase" ? { reason: "rebase" } : {};
}

