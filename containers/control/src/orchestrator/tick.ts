// Un tour de l'orchestrateur : lire les évènements de l'hôte, reprendre les
// missions perdues, distribuer les sous-tâches prêtes aux exécuteurs libres.
// Le tour ne journalise rien : il renvoie un compte rendu.
import { chmodSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import type { Connector } from "../tickets/connector.ts";
import { ConnectorError, live } from "../../../../shared/src/ticket/model.ts";
import type { Comment, Request, Run, RunKind, RunOutcome, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { asProblem, type Problem, type ProblemCode } from "./problems.ts";
import { isBaseMissing } from "../../../../shared/src/ticket/base-messages.ts";
import { isPrepareFailure, isReadRefusal } from "../../../../shared/src/ticket/prepare-messages.ts";
import { HostError, HostLost, HostTimeout } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import { allDefects, type AskEvent, type DoneEvent, type ExecutorStatus, type NoObjectEvent, type HeldMission, type MissionSpec, type AlignOutcome, type PrText, type QaObservation, type ReplaceOutcome, type StackBranch } from "../../../../shared/src/container-api/missions.ts";
import { allFollowUps, convertedText, droppedPoints, titleLine } from "../../../../shared/src/ticket/follow-up.ts";
import { entryFrom, proposalEntryId, qaEntryId } from "../../../../shared/src/ticket/notebook.ts";
import type { Notebook } from "./notebook.ts";
import { readLinks } from "../../../../shared/src/ticket/brief-links.ts";
import { effectivePriorities, type EffectivePriority } from "../../../../shared/src/ticket/effective-priority.ts";
import { mergedOf, mergedText } from "../../../../shared/src/ticket/merged.ts";
import { alignSettledText, pendingAlignments, signedTipOf } from "../../../../shared/src/ticket/aligned.ts";
import { allMerged, retireMerged } from "./merge-learned.ts";
import { isBriefChange } from "./brief-change.ts";
import { isNoObjectAsk, noObjectAskLine, NO_OBJECT_MARK } from "./no-object-ask.ts";
import { inTurn, settleAcceptance } from "./channel.ts";
import { askedByLive, branchOf, byPriority, candidates, missionBase, qaCandidates, RuleError, finished, stacksToWatch } from "./rule.ts";
import type { Candidate, QaCandidate } from "./rule.ts";
import { devInstruction, missionFiles, qaInstruction, rebaseInstruction, recheckInstruction } from "./instruction.ts";
import { decide, VERDICT_AUTHOR, VERDICT_LINE, verdictsOf, verdictText, wasReviewed, type Outcome } from "../../../../shared/src/ticket/verdicts.ts";
import { assembleReview, missingTexts, noObjectsOf, noObjectText, qaTextsToWrite, reviewOf, REPORT_AUTHOR, toShip, withAttention } from "../../../../shared/src/ticket/review.ts";
import { addFix, applyReview } from "./fixes.ts";
import { pendingReviews, type Review } from "../../../../shared/src/ticket/deposit.ts";
import { PASSED_QA, mergeProofOf, mirrorStale, stackedOn, waitsOf, type MirrorWait } from "./waits.ts";
import { CHECKS_CONTEXT, CLOSED_LINE, checksBack, checksRequestText, closedAt, formIssues, humanProofs, notRunChecks, isChecksRequest, missingChecks, proofsLeft, proofsPlan, requiredChecks, SPEC_CHANGED_LINE, type RequiredCheck } from "../../../../shared/src/ticket/required-checks.ts";
import { sharedLine } from "./overlap.ts";
import { examOf, replayPending, findingOf, isPointNote, nothingText, parseVerdict, RECHECK_RESULT, RECHECK_RUNNING, RECHECK_STARTED, reachedText, replaceText, unreachedAt, unreachedText, resultText, startedText, verifiedPoint, verifiedText, type Exam, type Result } from "./advance.ts";
import { answeredByForge, FORGE_ANSWERER, fromDeveloper } from "../../../../shared/src/ticket/waiting.ts";

// La première ligne du compte rendu d'un exécuteur, pour l'humain qui lit le
// ticket ; rien ne la relit : la sous-tâche du commentaire est dans la base (#240, lot 3).
const reportText = (subtask: string, report: string): string => `[forge report] ${subtask}\n\n${report}`;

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
};

// `merged` : ses sous-tâches dont la PR est fusionnée (décision 50).
// `pending` : les revues de l'humain déposées dont les correctifs ne sont pas encore créés (T-26).
type Picture = { ticket: Ticket; subtasks: Subtask[]; requests: Request[]; merged: Set<string>; reviewed: boolean; pending: Review[]; from: string | null };

// Le temps laissé à l'agent de QA, prévenu que sa QA n'a plus d'objet, pour rendre les
// constats qu'il a : passé ce délai, sa mission est libérée comme elle est.
const QA_STOP_GRACE_MS = 5 * 60_000;

// La limite de l'hôte (`tell`, container-api/missions.ts) : au plus 50 identifiants par ligne.
const TELL_SUBTASKS_MAX = 50;

// Créer les correctifs de revues déposées (T-26) : forge agit seul, une fois par revue (elle est
// marquée créée), le ticket repasse `dev`, et le Pilote est réveillé sur ce qui a été créé pour le
// dire à l'humain. Le réveil est au mieux : un Pilote absent ne défait rien.
async function createPending(tickets: Connector, host: HostApi, ticket: Ticket, reviews: Review[]): Promise<void> {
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

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// La marque, dans `failed`, d'un exécuteur dont un assign est resté sans
// réponse (HostTimeout) : l'hôte a pu l'accepter, il n'est proposé à personne
// d'autre dans ce tour ; le suivant le trouve tenant sa mission (#190).
const unansweredBy = (to: string): string => `to ${to}`;
// Une erreur qui ne concerne qu'un ticket : le tour continue avec les autres.
const local = (e: unknown): boolean => e instanceof ConnectorError || e instanceof RuleError;
// Une erreur hors du domaine (ni hôte, ni base, ni règle) est un bug : `internal: `
// la distingue d'une panne.
const describe = (e: unknown): string => (local(e) || e instanceof HostError ? message(e) : `internal: ${message(e)}`);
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
class Failed extends Set<string> {
  // Les exécuteurs dont une préparation a échoué ce tour-ci, avec le motif.
  readonly prepared = new Map<string, string>();
  // Les exécuteurs dont un refus de lecture a coupé la préparation ce tour-ci : la mission va au suivant,
  // sans refus de la sous-tâche ni problème écrit (le refus n'est ni compté, ni daté).
  readonly readRefused = new Set<string>();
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
function say(report: TickReport, code: ProblemCode, ...texts: string[]): void {
  report.problems.push(...texts.map((t) => asProblem(t, code)));
}
// Le code d'une erreur, par sa classe : la base, une règle, l'hôte, un bug.
const codeOf = (e: unknown): ProblemCode =>
  e instanceof ConnectorError ? "base-error" : e instanceof RuleError ? "ticket-invalid" : e instanceof HostError ? "host-error" : "internal";
// Un assign refusé : la base absente du miroir (les phrases de l'hôte, base-messages.ts),
// ou un autre refus, retenté après RETRY_AFTER_REFUSAL_MS.
const refusalCode = (e: unknown): ProblemCode =>
  e instanceof HostError ? (isBaseMissing(e.message) ? "branch-missing" : "mission-refused") : codeOf(e);

// Les passages (#240, lot 3, décision 77) : ouvert quand l'hôte accepte une
// mission, fermé par ce qui l'a finie. Un échec est un problème, jamais une
// mission retenue : un passage est un enregistrement, la mission est le travail.
// Un exécuteur ne tient qu'une mission : un passage qu'il a laissé ouvert sur
// ce ticket (une libération que l'orchestrateur n'a pas faite) finit `released`.
async function openRunOf(tickets: Connector, report: TickReport, ticket: string, subtask: string, executor: string, kind: RunKind): Promise<void> {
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
async function noteClearedLocks(tickets: Connector, report: TickReport, ticket: string, subtask: string, executor: string, cleared: string[]): Promise<void> {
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
async function closeRuns(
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

// Une libération par l'orchestrateur, hors d'un done ou d'un ask : le passage
// ouvert finit `released`.
async function releaseRun(tickets: Connector, host: HostApi, report: TickReport, executor: string, ticket: string, publish = false): Promise<void> {
  await host.release(executor, publish ? { publish: true } : undefined);
  await closeRuns(tickets, report, ticket, { executor }, "released");
}

// « Retry what is stuck » (ticket.retry, dans la boucle de forge) : oublie les attentes du ticket (ses sous-tâches et sa
// QA) et ses reprises comptées ; le tour suivant les retente. Rend le nombre
// d'attentes oubliées.
export function clearWaits(
  refusals: Map<string, number>, why: Map<string, Problem>, ticket: string, restarts: Map<string, number> = new Map(),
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
  for (const key of [...restarts.keys()]) {
    if (key.startsWith(`${ticket}.`)) {
      restarts.delete(key);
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

// Une mission tenue dont la session n'annonce aucun état (`unknown`) depuis ce
// délai est signalée : rien ne la reprend (une panne passagère ne doit pas
// tuer un agent qui travaille), mais l'humain doit l'apprendre. `silent` garde,
// d'un tour à l'autre, depuis quand chaque mission est muette.
export const SILENT_SESSION_MS = 2 * 60_000;

// Une session `working` sur la même sous-tâche depuis ce délai est signalée
// (`session-stalled`) : l'état de l'hôte ne donne aucun signe d'avancement
// (ni écran, ni commit), donc seule la durée compte. Plus long que la
// vérification la plus longue connue (`vm-test.sh`, ~45 min en VM). L'orchestrateur
// ne tue ni ne relance rien. `working` garde, d'un tour à l'autre, depuis quand
// chaque mission travaille ; en mémoire : un redémarrage de l'orchestrateur
// repart de zéro.
export const STALLED_SESSION_MS = 90 * 60_000;

// Un agent qui plante (#190, point 12) : une sous-tâche dont la session est
// perdue est reprise au plus MAX_RESTARTS fois de suite ; à la suivante, elle
// reste tenue sans reprise, et un problème `agent-crashing` le dit à chaque
// tour. `restarts` compte, d'un tour à l'autre, les reprises de chaque
// sous-tâche tant qu'un exécuteur la tient ; « Retry what is stuck » remet le compte à
// zéro. En mémoire, comme `refusals` : un redémarrage l'oublie.
export const MAX_RESTARTS = 3;
// Les refus de suite d'un ok sans textes de PR, après quoi la QA ne repart plus d'elle-même (T-59).
const QA_REFUSALS_MAX = 3;
const QA_REFUSED = "[forge qa] refused event ";
// Ce que dit le refus d'une ligne de vérification illisible (T-83) ; relu pour ne renvoyer qu'une fois les lignes d'un développeur.
const FORM_REFUSED = "unreadable `V<n>:` lines: ";

// Un tour fini sans rendre la mission (T-48) : la session est `done` (ou `idle`), la mission
// encore tenue, aucune demande n'attend l'humain. Après UNRETURNED_GRACE_MS, forge tape une ligne
// qu'il écrit (une fois par mission) ; si la session a de nouveau fini et que UNRETURNED_AFTER_MS
// ont passé sans évènement, la mission est libérée et sa sous-tâche redonnée, une fois. À la
// seconde fois, elle est libérée et mise de côté avec un problème `agent-silent`, que seul
// « Retry what is stuck » lève : jamais de relance sans fin, jamais une mission tenue sans fin.
export const UNRETURNED_GRACE_MS = 2 * 60_000;
export const UNRETURNED_AFTER_MS = 10 * 60_000;
// Par sous-tâche : depuis quand la session est finie (null : elle ne l'est pas), si la ligne a été
// tapée à la mission en cours (l'instant), et combien de fois la mission a été retirée à un
// exécuteur silencieux. En mémoire, comme `restarts` : un redémarrage l'oublie.
export type Unreturned = { since: number | null; nudgedAt: number | null; handovers: number; failures: number };
// Les retraits d'une mission silencieuse qui échouent de suite (refusés par l'hôte, ou sans réponse dans
// son délai) avant que forge cesse de les retenter et le dise (T-55) : `release publish` copie les commits.
export const MAX_RELEASE_FAILURES = 3;

// Une session arrêtée sur une erreur de l'agent (T-78) : état `error` de hc (structuré, jamais un texte
// de l'écran ; la cause n'est pas lue, c'est la borne qui rend la relance sûre). Une mission de
// développement ou de replacement est relancée sur le même exécuteur, par la reprise de `recover`, avec
// une ligne qui dit la reprise après une erreur : au plus MAX_ERROR_RETRIES fois, la n-ième après
// ERROR_RETRY_DELAYS_MS[n-1] d'erreur (espacées et croissantes : jamais une relance qui aggrave une
// surcharge). Une erreur de plus, ou une QA (aucun travail à reprendre) après le premier délai, libère
// la mission par le chemin de `agent-silent`. Jamais pour un exécuteur en pause (sa session est `paused`).
// En mémoire, comme `restarts` : un redémarrage de l'orchestrateur l'oublie ; le compte vit tant que
// l'exécuteur tient la mission.
export const ERROR_RETRY_DELAYS_MS: readonly number[] = [2 * 60_000, 5 * 60_000, 10 * 60_000];
export const MAX_ERROR_RETRIES = ERROR_RETRY_DELAYS_MS.length;
export type ErrorRun = { since: number | null; retries: number };

// Une session `working` qui ne consomme rien (T-109) : le total de jetons (verbe `usage`) n'a pas bougé
// depuis IDLE_SESSION_MS. X = 3 × 10 minutes, le plafond d'une commande au premier plan, et un tiers de
// STALLED_SESSION_MS : la consommation ne bouge pas non plus pendant qu'un outil tourne. forge tape alors
// une ligne fixe à l'agent (une fois par épisode) ; si le total n'a toujours pas bougé IDLE_RELEASE_AFTER_MS
// après (N : le temps d'arrêter une commande d'arrière-plan et de finir un tour), la mission est libérée par
// le chemin d'erreur de T-78 (travail commité publié, reprise « mission resumes », une fois ; la seconde,
// mise de côté). Le total est lu au plus toutes les IDLE_SAMPLE_MS par exécuteur (un `exec` chaque fois).
// Un épisode finit dès que le total bouge. En mémoire, comme `working` : un redémarrage l'oublie.
export const IDLE_SESSION_MS = 30 * 60_000;
export const IDLE_RELEASE_AFTER_MS = 15 * 60_000;
export const IDLE_SAMPLE_MS = 5 * 60_000;
export type IdleRun = { since: number; total: number | null; sampledAt: number | null; movedAt: number; warnedAt: number | null; out: boolean };

// `briefs` : le dossier des briefs (spec des briefs) ; absent ou null, aucune
// mission n'en porte.
type TickDeps = {
  tickets: Connector; host: HostApi; cursor: Cursor; briefs?: string | null;
  // Le carnet (T-113) : où l'acceptation d'un rapport de QA écrit ses observations ; absent, aucune n'est gardée.
  notebook?: Notebook;
  refusals?: Map<string, number>; silent?: Map<string, number>; now?: () => number;
  restarts?: Map<string, number>; working?: Map<string, number>; unreturned?: Map<string, Unreturned>; errors?: Map<string, ErrorRun>; idle?: Map<string, IdleRun>;
  // Les préparations de clone échouées de chaque exécuteur (PrepareFault).
  prep?: Map<string, PrepareFault>;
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
};

// Un ticket commencé : une sous-tâche confiée ou finie à la photographie (avant que la
// reprise ne rende `ready` une sous-tâche orpheline), ou un passage déjà ouvert.
async function started(tickets: Connector, c: Candidate, begun: Set<string>): Promise<boolean> {
  if (begun.has(c.ticket.id)) return true;
  return (await tickets.listRuns({ ticket: c.ticket.id })).length > 0;
}

// Le ticket attendu a-t-il (re)passé sa QA ? Tant qu'il est en `dev` ou `qa`, ses branches sont encore
// réécrites par les correctifs : le ticket qui en part n'est pas replacé (T-23, jamais avant sa QA).
async function waitedPassedQa(tickets: Connector, ticket: Ticket): Promise<boolean> {
  try {
    return PASSED_QA.includes((await tickets.getTicket({ id: (ticket.dependsOn ?? [])[0]! })).status);
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    return false;
  }
}

// L'index de la plus basse branche à rebaser, ou -1. La première branche d'un ticket qui part d'un
// autre (`fromTicket`) est ignorée tant que le ticket attendu n'a pas repassé sa QA.
function staleIndex(states: { current: boolean }[], hold: boolean): number {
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
  const report: TickReport = { completed: [], closedWithoutObject: [], replaced: [], assigned: [], recovered: [], problems: [], mirrorWaits: [], qa: [], closedRuns: [], lost: [] };
  try {
    await run(d, report);
  } catch (e) {
    // HostError, ConnectorError de events/status/listTickets, ou toute autre
    // panne : le tour s'arrête là, la boucle (Task 5) relancera le suivant.
    say(report, codeOf(e), describe(e));
  }
  return report;
}

async function run(d: TickDeps, report: TickReport): Promise<void> {
  const { tickets, host, cursor } = d;
  const refusals = d.refusals ?? new Map<string, number>();
  const why = d.why ?? new Map<string, Problem>();
  const silent = d.silent ?? new Map<string, number>();
  const restarts = d.restarts ?? new Map<string, number>();
  const working = d.working ?? new Map<string, number>();
  const unreturned = d.unreturned ?? new Map<string, Unreturned>();
  const errors = d.errors ?? new Map<string, ErrorRun>();
  const idle = d.idle ?? new Map<string, IdleRun>();
  const qaStopping = d.qaStopping ?? new Map<string, number>();
  const settled = d.settled ?? new Set<string>();
  const prep = d.prep ?? new Map<string, PrepareFault>();
  const now = d.now ?? Date.now;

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
        if (ev.kind === "ask") await onAsk(tickets, host, ev, report);
        else if (ev.kind === "no-object") await onNoObject(tickets, host, ev, report, refusals, why);
        else if (ev.mission === "qa") await onQaDone(tickets, host, ev, report, refusals, why, d.notebook);
        else if (ev.mission === "recheck") await onRecheckDone(tickets, host, ev, report);
        else await onDone(tickets, host, ev, report);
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
  const executors = await host.status();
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

  // Une QA sans objet ne tourne pas (T-26) : un ticket en `qa` dont une revue de l'humain attend
  // ses correctifs est arrêté. L'agent de QA tenu est prévenu une fois et garde QA_STOP_GRACE_MS
  // pour rendre ses constats (leur compte rendu est lu au tour suivant, le ticket étant encore
  // en `qa`) ; passé le délai, ou sans agent, les correctifs sont créés, le ticket repasse `dev`
  // et la mission de QA est libérée. La QA de la pile corrigée repasse sur tout.
  for (const entry of picture) {
    const { ticket } = entry;
    if (ticket.status !== "qa" || entry.pending.length === 0) continue;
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
      say(report, "notice", `${ex.mission.ticket}: ${ex.mission.subtask} on ${ex.name}: session ${ex.session} while a question waits for the human; released`);
      ex.mission = null;
      continue;
    }
    await recover(tickets, host, ex, ex.mission, picture, unreadable, failed, report, d.briefs ?? null, restarts);
  }
  // Une sous-tâche que plus personne ne tient (un done, un ask, une libération)
  // n'a plus de reprises comptées : « de suite » s'arrête avec sa mission.
  const holding = new Set(executors.flatMap((e) => (e.mission ? [e.mission.subtask] : [])));
  for (const id of [...restarts.keys()]) if (!holding.has(id)) restarts.delete(id);
  for (const key of [...errors.keys()]) if (!executors.some((e) => e.mission && (e.mission.kind === "qa" ? `${e.mission.ticket} qa` : e.mission.subtask) === key)) errors.delete(key);
  await retryErrored(tickets, host, executors, picture, waiting, unreadable, failed, report, d.briefs ?? null, errors, now());
  watchSessions(executors, silent, working, now(), report);
  await watchIdle(host, executors, waiting, idle, now(), report);
  await watchUnreturned(tickets, host, executors, picture, waiting, unreturned, refusals, why, errors, idle, now(), report);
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
    await releaseRun(tickets, host, report, ex.name, m.ticket);
    say(report, "notice", `${m.ticket}: cancelled, ${ex.name} released`);
    ex.mission = null;
  }
  for (const ex of executors) {
    const m = ex.mission;
    if (!m) continue;
    // Un examen n'est libéré que par `settleRechecks`, plus bas (son ticket n'est pas dans la photographie).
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
    const gone = s.status === "done" || s.status === "cancelled" ||
      (s.kind === "fix" && s.fixes !== null && picture.find((p) => p.ticket.id === m.ticket)?.subtasks.some((x) => x.id === s.fixes && x.status === "cancelled") === true);
    if (gone) {
      // Sous-tâche finie, ou annulée par l'humain (ou sa cible) dont la libération a échoué (`cancel-subtask`),
      // exécuteur jamais libéré (release perdu) : on le libère, à chaque tour tant qu'il la tient.
      try {
        await releaseRun(tickets, host, report, ex.name, m.ticket);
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
    if (!finished(subtasks) || waiting.has(ticket.id)) continue;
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
      if (s.status !== "in-dev" || held.has(s.id)) continue;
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
  const free = executors.filter((e) => e.mission === null && e.session !== "unknown" && e.session !== "paused" && !failed.has(unansweredBy(e.name)) && !aside(e.name) && !skipped.has(e.name)).map((e) => e.name).sort();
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
  // Les examens (T-56, cas 2) : ceux qui tournent, et ceux que `watchStacks` trouve dus ce tour-ci.
  const examHeld = new Set(executors.flatMap((e) => (e.mission?.kind === "recheck" ? [e.mission.ticket] : [])));
  const exams: DueExam[] = [];
  // Après la QA (décision 48) : un ticket en `human-review` ou en `pr-review`
  // dont la pile entre en conflit avec sa base repart en développement, par la
  // même cascade, et repassera par la QA. Une base qui a seulement bougé ne
  // change rien.
  // Avant lui (T-74.3) : une pile livrée dont les commits ont été re-signés reprend d'abord les commits signés ;
  // le contrôle d'ancienneté lit alors des branches alignées, et ne replace pas ce qui n'a qu'un autre identifiant.
  await alignShipped(tickets, host, report);
  await settleRechecks(tickets, host, executors, report, now(), held);
  await watchStacks(tickets, host, report, touched, held, settled, examHeld, exams, now());

  // Une QA « ok » retenue pour une vérification exigée manquante (#380) : la
  // demande est répondue et plus rien ne manque (l'humain a dispensé), le ticket
  // continue sans nouvelle QA ; sinon la QA reprend avec la réponse, plus bas.
  for (const { ticket, subtasks } of picture) {
    if (ticket.status !== "qa" || waiting.has(ticket.id) || !finished(subtasks)) continue;
    try {
      // Seul un ticket que cette règle a retenu : une demande `[forge checks]` répondue.
      const requests = await tickets.listRequests({ ticket: ticket.id });
      if (!requests.some((r) => r.answer !== null && isChecksRequest(r))) continue;
      const last = verdictsOf((await tickets.listComments({ ticket: ticket.id })).comments).at(-1);
      // Un verdict `ko` retenu pour l'humain (sans correctif) y va aussi : la dispense le fait avancer.
      if (last === undefined || last.outcome === "fixes" || last.done !== subtasks.filter((x) => x.status === "done").length) continue;
      const { comments } = await tickets.listComments({ ticket: ticket.id });
      // Un passage qui change le code (dev, rebase par agent, replay) plus récent que le
      // dernier verdict : la pile a bougé depuis, la QA repasse, dispense ou non (le compte
      // des sous-tâches finies ne bouge pas quand une même sous-tâche est rejouée).
      if (replacedSinceVerdict(comments) || workSinceVerdict(comments, await tickets.listRuns({ ticket: ticket.id }))) continue;
      // Un tour rejoué après la note de clôture (le statut a échoué) : le cycle est clos,
      // la dispense ne se recompte pas. Sinon le raccourci ne vaut que pour un cycle ouvert :
      // une demande répondue depuis la dernière note `closed`.
      if (!closedSinceVerdict(comments)) {
        const since = closedAt(comments);
        if (!requests.some((r) => r.answer !== null && isChecksRequest(r) && (Number.isNaN(since) || Date.parse(r.answeredAt ?? r.at) > since))) continue;
        if ((await missingOf(tickets, ticket.id)).length > 0) continue;
      }
      const lastQa = comments.filter((c) => c.kind === "qa-report").at(-1);
      await enterHumanReview(tickets, host, ticket.id, lastQa === undefined ? null : { subtask: lastQa.subtask ?? null, text: lastQa.text }, last.outcome === "held for the human" ? [heldNote(last.verdict)] : []);
      ticket.status = "human-review";
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: to human review: ${message(e)}`);
    }
  }

  // L'ordre : priorité, puis un ticket déjà revu, puis le numéro (`byPriority`).
  const reviewed = new Set(picture.filter((p) => p.reviewed).map((p) => p.ticket.id));
  const effective = await effectiveOf(d, report);
  const qa = qaCandidates(byPriority(picture.filter((p) => p.ticket.status === "qa" && !waiting.has(p.ticket.id)), reviewed, effective));
  say(report, "ticket-invalid", ...qa.problems);
  const qaHeld = new Set(executors.flatMap((e) => (e.mission?.kind === "qa" ? [e.mission.ticket] : [])));
  for (const q of qa.candidates) {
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
      if (failed.prepared.has(to) || failed.readRefused.has(to)) continue;
      refused(key, to, !failed.has(unansweredBy(to)));
      break;
    }
  }

  // Les examens dus (T-56) : la priorité de leur ticket, après les QA, avant le développement ; un seul par ticket.
  const examKey = (id: string) => `${id}.recheck`;
  for (const e of byPriority(exams.map((x) => ({ ...x, ticket: x.q.ticket })), reviewed)) {
    const id = e.q.ticket.id;
    if (examHeld.has(id) || refusals.has(examKey(id))) continue;
    for (;;) {
      const to = free.shift();
      if (to === undefined) break;
      if (await launchRecheck(tickets, host, to, e, report, failed)) {
        executors.find((x) => x.name === to)!.mission = heldOf(e.q, "recheck");
        examHeld.add(id);
        break;
      }
      if (failed.prepared.has(to)) continue;
      refused(examKey(id), to, !failed.has(unansweredBy(to)));
      break;
    }
  }

  // Un ticket préparé qui attend d'autres tickets (T-12) reste retenu : aucun candidat tant qu'une
  // attente n'est pas `done`, ni avant que le miroir ait été rafraîchi depuis. Un ticket commencé
  // (une sous-tâche confiée ou finie, un passage ouvert) n'est jamais retenu.
  const retained = await retainedByWaits(d, picture.filter((p) => p.ticket.status === "dev" && !touched.has(p.ticket.id)), begun, report);
  const found = candidates(byPriority(picture.filter((p) => p.ticket.status === "dev" && !touched.has(p.ticket.id) && !retained.has(p.ticket.id)), reviewed, effective), held, waiting);
  say(report, "ticket-invalid", ...found.problems);
  const paused = d.paused?.() ?? false;
  for (const c of found.candidates) {
    const id = c.subtask.id;
    if (failed.has(id) || refusals.has(id)) continue;
    if (paused && free.length > 0 && !(await started(tickets, c, begun))) {
      say(report, "notice", `${c.ticket.id}: waits: the squad is paused in Le Studio`);
      continue;
    }
    if (free.length === 0) break;
    for (;;) {
      const to = free.shift();
      if (to === undefined) break;
      if (await launch(tickets, host, to, c, false, failed, report, d.briefs ?? null)) {
        report.assigned.push({ subtask: id, executor: to });
        break;
      }
      // Le clone de cet exécuteur n'a pas pu être préparé : la mission va au suivant, et lui reste de côté ce tour-ci.
      if (failed.prepared.has(to) || failed.readRefused.has(to)) continue;
      // Refusée par l'hôte : la sous-tâche attend son délai (voir `refused`).
      if (failed.has(id)) {
        refused(id, to, !failed.has(unansweredBy(to)));
      } else {
        free.unshift(to); // la base n'a pas pu passer la sous-tâche in-dev : l'hôte n'y est pour rien
      }
      break;
    }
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
  const stillDev = new Set([...found.candidates.map((c) => c.subtask.id), ...exams.map((e) => examKey(e.q.ticket.id))]);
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

// Les missions tenues dont l'agent n'avance plus sans l'humain, et que rien ne
// reprend : une session `blocked` (l'agent attend à son écran), signalée à
// chaque tour ; une session `unknown` depuis SILENT_SESSION_MS. Signaler ne
// change rien à la mission.
function watchSessions(
  executors: ExecutorStatus[], silent: Map<string, number>, working: Map<string, number>, t: number, report: TickReport,
): void {
  const seen = new Set<string>();
  const busy = new Set<string>();
  for (const ex of executors) {
    const m = ex.mission;
    // En pause : voulu par l'humain, rien à signaler ; sa mission attend sa reprise.
    if (ex.session === "paused") continue;
    // Libre mais `unknown` : il ne reçoit aucune mission, l'humain doit le savoir.
    if (!m && ex.session === "unknown") {
      say(report, "executor-down", `${ex.name}: free but its state is unknown (container stopped, hc unreachable, ` +
        "or a clone with uncommitted changes): it gets no mission; see forge team status");
    }
    if (!m) continue;
    const where = `${m.ticket}: ${m.subtask} on ${ex.name}`;
    if (ex.session === "blocked") {
      say(report, "session-blocked", `${where}: the agent's session is blocked, waiting for an answer on its screen: read it with hc read <machine>/agent`);
    }
    const key = `${ex.name} ${m.subtask}`;
    if (ex.session === "working") {
      busy.add(key);
      const from = working.get(key) ?? t;
      working.set(key, from);
      // Le texte ne change pas d'un tour à l'autre (l'instant de départ, pas une durée) :
      // la console ne le journalise qu'une fois.
      if (t - from >= STALLED_SESSION_MS) {
        say(report, "session-stalled", `${where}: the agent's session has been working without finishing since ${new Date(from).toISOString()} ` +
          `(over ${STALLED_SESSION_MS / 60_000} minutes), forge does not stop it: read its screen with hc read ${ex.name}/agent`);
      }
    }
    if (ex.session !== "unknown") continue;
    seen.add(key);
    const since = silent.get(key) ?? t;
    silent.set(key, since);
    if (t - since >= SILENT_SESSION_MS) {
      say(report, "session-silent", `${where}: no session state for ${SILENT_SESSION_MS / 60_000} minutes ` +
        "(container stopped, hc unreachable, or an agent that announces nothing): read its screen with hc read <machine>/agent");
    }
  }
  for (const key of silent.keys()) if (!seen.has(key)) silent.delete(key);
  for (const key of working.keys()) if (!busy.has(key)) working.delete(key);
}

// Les sessions `working` dont la consommation de jetons ne bouge plus (T-109) : voir IDLE_SESSION_MS.
// Ce qui est lu ici (le total) ne décide que de l'avertissement et du drapeau `out`, que `watchUnreturned`
// lit pour libérer. Un exécuteur en pause (`paused`) ou en `error` n'est jamais ici.
async function watchIdle(
  host: HostApi, executors: ExecutorStatus[], waiting: Set<string>, idle: Map<string, IdleRun>, t: number, report: TickReport,
): Promise<void> {
  const seen = new Set<string>();
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind === "recheck" || ex.session !== "working" || waiting.has(m.ticket)) continue;
    const key = m.kind === "qa" ? `${m.ticket} qa` : m.subtask;
    seen.add(key);
    const run = idle.get(key) ?? { since: t, total: null, sampledAt: null, movedAt: t, warnedAt: null, out: false };
    idle.set(key, run);
    if (run.sampledAt !== null && t - run.sampledAt < IDLE_SAMPLE_MS) continue;
    const where = `${m.ticket}: ${m.subtask} on ${ex.name}`;
    let total: number;
    try {
      const u = await host.usage(ex.name, new Date(run.since).toISOString());
      // Aucune session lue : rien à mesurer, la règle ne s'applique pas (jamais une libération sur un total absent).
      if (u === null) { run.sampledAt = t; continue; }
      total = u.models.reduce((n, x) => n + x.requests + x.inputTokens + x.outputTokens + x.cacheReadInputTokens + x.cacheCreationInputTokens, 0);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      say(report, codeOf(e), `${where}: the session's consumption could not be read: ${message(e)}`);
      continue;
    }
    run.sampledAt = t;
    if (run.total === null || total !== run.total) {
      // Elle a bougé : l'épisode est clos (ou n'a jamais commencé).
      run.total = total;
      run.movedAt = t;
      run.warnedAt = null;
      run.out = false;
      continue;
    }
    if (run.warnedAt === null) {
      if (t - run.movedAt < IDLE_SESSION_MS) continue;
      try {
        // Une ligne non tapée n'est pas un avertissement : on réessaie à l'échantillon suivant.
        if (await host.notify(ex.name, "idle", m.ticket)) run.warnedAt = t;
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, codeOf(e), `${where}: the line to a session consuming nothing was not typed: ${message(e)}`);
      }
    } else if (t - run.warnedAt >= IDLE_RELEASE_AFTER_MS) {
      run.out = true;
    }
  }
  for (const key of idle.keys()) if (!seen.has(key)) idle.delete(key);
}

// Les missions dont la session s'est arrêtée sur une erreur (état `error`, T-78) : relancées sur le
// même exécuteur, par la reprise de `recover`, avec la ligne « reprise après une erreur ». Voir
// ERROR_RETRY_DELAYS_MS. Une session qui n'est plus en erreur efface l'instant de départ (le compte
// des relances reste tant que la mission est tenue). Une relance faite, ou une erreur de trop, se
// dit par un problème `agent-silent` ; la libération, après la dernière relance, est celle de
// `watchUnreturned`. Une session en pause (`paused`) n'est jamais `error` : rien ici ne la touche.
async function retryErrored(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], picture: Picture[], waiting: Set<string>,
  unreadable: Set<string>, failed: Failed, report: TickReport, store: string | null, errors: Map<string, ErrorRun>, t: number,
): Promise<void> {
  for (const ex of executors) {
    const m = ex.mission;
    if (!m) continue;
    const qa = m.kind === "qa";
    const key = qa ? `${m.ticket} qa` : m.subtask;
    if (ex.session !== "error") {
      const run = errors.get(key);
      if (run) run.since = null;
      continue;
    }
    // Un ticket qui attend l'humain garde sa mission tenue : rien ne se relance sous une question.
    if (waiting.has(m.ticket)) continue;
    const run = errors.get(key) ?? { since: null, retries: 0 };
    errors.set(key, run);
    run.since ??= t;
    // Une QA n'a rien à reprendre : `watchUnreturned` la libère après le premier délai, le ticket la relance.
    if (qa || run.retries >= MAX_ERROR_RETRIES) continue;
    const where = `${m.ticket}: ${m.subtask} on ${ex.name}`;
    const wait = ERROR_RETRY_DELAYS_MS[run.retries]!;
    if (t - run.since < wait) {
      report.problems.push(errorProblem(m.ticket, m.subtask, `${where}: the agent's session stopped on an error since ${new Date(run.since).toISOString()}; ` +
        `${run.retries} of ${MAX_ERROR_RETRIES} relaunches made, the next after ${wait / 60_000} minutes of error`));
      continue;
    }
    if (await recover(tickets, host, ex, m, picture, unreadable, failed, report, store, new Map(), true)) {
      run.retries += 1;
      run.since = null;
    }
  }
}

const errorProblem = (ticket: string, subtask: string | null, text: string): Problem => ({ ticket, subtask, code: "agent-silent", retryAt: null, text });

// Les missions dont le tour est fini sans qu'elles soient rendues (T-48), de développement, de
// replacement ou de QA (T-55). Voir UNRETURNED_GRACE_MS. Une session qui a quitté (`exited`,
// `lost`) n'est pas ici : `recover` la reprend, au plus MAX_RESTARTS fois, puis `agent-crashing`
// la dit. Le compte d'une QA est celui de son ticket (`<ticket> qa`, la clé de `refusals`).
async function watchUnreturned(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], picture: Picture[], waiting: Set<string>,
  unreturned: Map<string, Unreturned>, refusals: Map<string, number>, why: Map<string, Problem>, errors: Map<string, ErrorRun>, idle: Map<string, IdleRun>, t: number, report: TickReport,
): Promise<void> {
  const holding = new Set<string>();
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind === "recheck") continue;
    const qa = m.kind === "qa";
    // Un ticket qui se met à attendre garde sa mission tenue : son compte ne se règle pas comme une libération faite.
    if (waiting.has(m.ticket)) {
      holding.add(qa ? `${m.ticket} qa` : m.subtask);
      continue;
    }
    const entry = picture.find((p) => p.ticket.id === m.ticket);
    const s = qa ? undefined : entry?.subtasks.find((x) => x.id === m.subtask);
    if (qa ? entry?.ticket.status !== "qa" : !s || s.status !== "in-dev") continue;
    const key = qa ? `${m.ticket} qa` : m.subtask;
    const label = qa ? `the QA of ${m.ticket}` : m.subtask;
    holding.add(key);
    const u = unreturned.get(key) ?? { since: null, nudgedAt: null, handovers: 0, failures: 0 };
    unreturned.set(key, u);
    // Une session en erreur (T-78) : relancée par `retryErrored` ; ici seulement quand les relances sont
    // faites (ou, pour une QA, après le premier délai), par le même retrait que le tour fini sans rendre.
    const run = errors.get(key);
    // Une session occupée sans rien consommer, avertie sans effet (T-109) : retirée par le même chemin.
    const stall = ex.session === "working" && idle.get(key)?.out ? idle.get(key)! : null;
    const errored = stall !== null || (ex.session === "error" && run?.since != null &&
      (qa ? t - run.since >= ERROR_RETRY_DELAYS_MS[0]! : run.retries >= MAX_ERROR_RETRIES));
    if (!errored && ex.session !== "done" && ex.session !== "idle") {
      u.since = null;
      u.failures = 0;
      continue;
    }
    if (!errored) u.since ??= t;
    const where = `${m.ticket}: ${label} on ${ex.name}`;
    if (!errored && u.nudgedAt === null) {
      if (t - u.since! < UNRETURNED_GRACE_MS) continue;
      try {
        // Une ligne non tapée n'est pas une relance : on réessaie au tour suivant, et la mission
        // n'est jamais retirée « sans réponse » sans qu'une relance ait été faite.
        if (await host.notify(ex.name, "unreturned", m.ticket)) u.nudgedAt = t;
        else say(report, "host-error", `${where}: the line to hand in was not typed (the session was not ready); trying again next turn`);
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${where}: the line to hand in was not typed: ${e.message}`);
      }
      // Dès la relance faite, l'humain le sait : la mission est muette, elle sera retirée.
      if (u.nudgedAt !== null) report.problems.push(silentWaiting(m.ticket, qa ? null : m.subtask, where, ex.name));
      continue;
    }
    const sinceMs = stall ? stall.movedAt : errored ? run!.since! : Math.min(u.since!, u.nudgedAt!);
    // Le retrait refusé ou resté sans réponse MAX_RELEASE_FAILURES fois de suite : la mission reste tenue,
    // forge ne le retente plus (la copie du travail n'aboutit pas : une main doit le lire), et le dit.
    if (u.failures >= MAX_RELEASE_FAILURES) {
      report.problems.push({
        ticket: m.ticket, subtask: qa ? null : m.subtask, code: "agent-silent", retryAt: null,
        text: `${where}: releasing the mission failed ${u.failures} times in a row (the copy of its commits was refused or too slow); ` +
          `forge no longer tries: read the screen with hc read ${ex.name}/agent, then open ${m.ticket} in forge and choose Retry what is stuck`,
      });
      continue;
    }
    if (!errored && t - Math.max(u.nudgedAt!, u.since!) < UNRETURNED_AFTER_MS) {
      report.problems.push(silentWaiting(m.ticket, qa ? null : m.subtask, where, ex.name));
      continue;
    }
    // Sans suite : la mission est retirée à cet exécuteur ; la sous-tâche est redonnée une fois.
    const since = new Date(sinceMs).toISOString();
    const first = u.handovers === 0;
    const facts = stall
      ? `the agent's session on ${ex.name} consumed nothing since ${since} and the line forge typed to it got no answer`
      : errored
      ? `the agent's session on ${ex.name} stopped on an error (since ${since}) and ${qa ? "a QA is not relaunched" : `${run!.retries} of ${MAX_ERROR_RETRIES} relaunches did not bring it back`}`
      : `the agent's turn on ${ex.name} ended without handing in ${label} (since ${since}) and forge's one reminder got no answer`;
    try {
      // La libération d'abord : refusée (la copie du travail commité a échoué), la mission reste tenue
      // et aucune note « released » n'est écrite à chaque tour. Une QA ne commite rien : rien à copier.
      await releaseRun(tickets, host, report, ex.name, m.ticket, !qa);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      // Un essai refusé ou resté sans réponse (l'hôte a pu l'appliquer) : compté, jamais sans fin.
      u.failures += 1;
      say(report, codeOf(e), `${where}: ${message(e)}`);
      report.problems.push(silentWaiting(m.ticket, qa ? null : m.subtask, where, ex.name));
      continue;
    }
    // La mission est libérée : une erreur de la base en écrivant la note n'est pas une libération ratée.
    try {
      await tickets.addComment({
        ticket: m.ticket, author: REPORT_AUTHOR, kind: "note", ...(s && { subtask: s.id }),
        text: `[forge] ${facts}; mission released${first ? `, the ${qa ? "QA" : "sub-task"} is given again once` : `, the ${qa ? "QA" : "sub-task"} is set aside until the human retries it`}`,
      });
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${where}: the mission is released, but the note could not be written: ${message(e)}`);
    }
    ex.mission = null;
    errors.delete(key);
    idle.delete(key);
    u.handovers += 1;
    u.failures = 0;
    u.since = null;
    u.nudgedAt = null;
    holding.delete(key);
    const p = stall
      ? idleReleased(first, m.ticket, qa ? null : m.subtask, label, ex.name, facts, since)
      : setAside(first, m.ticket, qa ? null : m.subtask, label, ex.name, facts, since);
    report.problems.push(p);
    if (!first) {
      refusals.set(key, Number.POSITIVE_INFINITY);
      why.set(key, p);
    }
  }
  // Un compte ne vit que tant que la sous-tâche (ou la QA) est à faire : fini ou libre sans avoir été retiré, il s'oublie.
  const open = new Set([
    ...picture.flatMap((p) => p.subtasks.filter((x) => x.status !== "done").map((x) => x.id)),
    ...picture.filter((p) => p.ticket.status === "qa").map((p) => `${p.ticket.id} qa`),
  ]);
  // Ce qui tourne encore sans exécuteur : seul un retrait raté dont la mission a disparu, la sous-tâche
  // toujours `in-dev` (ou le ticket en `qa`), a été appliqué par l'hôte ; un rendu, un ask ou une annulation n'en est pas un.
  const running = new Set([
    ...picture.flatMap((p) => p.subtasks.filter((x) => x.status === "in-dev").map((x) => x.id)),
    ...picture.filter((p) => p.ticket.status === "qa").map((p) => `${p.ticket.id} qa`),
  ]);
  for (const [id, u] of unreturned) {
    if (!open.has(id)) {
      unreturned.delete(id);
      continue;
    }
    if (holding.has(id)) continue;
    // Plus tenue après un retrait qui a échoué : l'hôte l'avait appliqué (un délai dépassé), le retrait compte.
    if (u.failures > 0 && !running.has(id)) u.failures = 0;
    if (u.failures > 0) {
      u.handovers += 1;
      u.failures = 0;
      if (u.handovers > 1) {
        const ticket = id.split(/[. ]/)[0];
        const p = setAside(false, ticket, id.endsWith(" qa") ? null : id, id.endsWith(" qa") ? `the QA of ${ticket}` : id, "its executor", "the release answered too late or not at all, and the mission is gone", "a while ago");
        report.problems.push(p);
        refusals.set(id, Number.POSITIVE_INFINITY);
        why.set(id, p);
      }
    } else if (u.handovers === 0) {
      unreturned.delete(id);
      continue;
    }
    u.since = null;
    u.nudgedAt = null;
  }
}

const silentWaiting = (ticket: string, subtask: string | null, where: string, executor: string): Problem => ({
  ticket, subtask, code: "agent-silent", retryAt: null,
  text: `${where}: its turn ended without handing in the mission and forge's reminder got no answer yet; if nothing changes it is released (read the screen with hc read ${executor}/agent)`,
});

// La libération d'une session qui ne consommait rien (T-109) : la première fois la sous-tâche est redonnée,
// la seconde elle est mise de côté (`agent-silent`, que « Retry what is stuck » lève).
const idleReleased = (first: boolean, ticket: string, subtask: string | null, label: string, executor: string, facts: string, since: string): Problem => ({
  ticket, subtask, code: first ? "session-idle" : "agent-silent", retryAt: null,
  text: first
    ? `${ticket}: ${label} on ${executor}: ${facts}; the session was released and the mission is given again once`
    : `${ticket}: ${label}: a second session consumed nothing and was released (last on ${executor}, since ${since}); forge no longer gives it out: read the screen with hc read ${executor}/agent, then open ${ticket} in forge and choose Retry what is stuck`,
});

const setAside = (first: boolean, ticket: string, subtask: string | null, label: string, executor: string, facts: string, since: string): Problem => ({
  ticket, subtask, code: "agent-silent", retryAt: null,
  text: first
    ? `${ticket}: ${label} on ${executor}: ${facts}; the mission was released and it is given again once`
    : `${ticket}: ${label}: a second mission ended without being handed in (last on ${executor}, since ${since}); forge no longer gives it out: read the screen with hc read ${executor}/agent, then open ${ticket} in forge and choose Retry what is stuck`,
});

// Les textes de pull request que dépose une QA réussie (T-49), gardés en notes
// `[forge pr] <sous-tâche>` de l'orchestrateur : l'auteur est le sien, jamais
// celui d'un exécuteur, pour qu'un texte d'agent ne se fasse pas passer pour une
// proposition. La QA du ticket est la seule source : le compte rendu d'un
// développeur n'en écrit plus. Un texte déjà le dernier de sa PR n'est pas réécrit.
async function writeQaTexts(tickets: Connector, ticket: string, pile: string[], texts: PrText[], comments: Comment[]): Promise<void> {
  for (const w of qaTextsToWrite(pile, comments, texts)) {
    await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", subtask: w.subtask, text: w.text });
  }
}

// Le carnet (T-113) : ce que la QA a vu et qui ne retient pas le ticket, écrit à l'acceptation de son rapport quel que
// soit le verdict. Un texte d'agent, déjà vérifié par l'hôte et borné encore ici (`entryFrom`) ; l'identifiant vient de
// l'évènement de QA et du rang de l'observation, donc un rapport rejoué (curseur perdu, reprise) n'écrit rien de plus.
// Une observation qui ne passe pas les bornes est sautée avec une notice, jamais un tour retenu.
export function depositObservations(notebook: Notebook | undefined, report: TickReport | null, ticket: string, event: string, qa: { observations?: QaObservation[] }, at: string): void {
  if (notebook === undefined) return;
  (qa.observations ?? []).forEach((o, rank) => {
    const entry = entryFrom({ id: qaEntryId(event, rank), ticket, event, at, author: "qa" }, o);
    if (entry === null) {
      if (report !== null) say(report, "notice", `${ticket}: event ${event}: observation ${rank} is not a notebook entry (its text is out of bounds); skipped`);
      return;
    }
    notebook.add(entry);
  });
}

// Une proposition de suite encore en attente à la mise à jour qui introduit le carnet (T-113) devient des entrées, une
// par point, puis une note `[forge follow-up] dropped` la ferme. Les entrées d'abord, avec des identifiants tirés de la
// proposition et du rang du point : un arrêt entre les deux se rejoue sans doublon, et la note fermée, la conversion
// ne revient pas. Une proposition acceptée ou refusée ne bouge pas. Dans le couloir du ticket, celui de l'acceptation :
// une acceptation interrompue est d'abord achevée (`settleAcceptance`), sinon ses points seraient aussi déposés.
export const convertPendingProposals = (tickets: Connector, notebook: Notebook, ticket: string, at: string): Promise<number> =>
  inTurn(ticket, async () => {
    await settleAcceptance(tickets, ticket);
    const { comments } = await tickets.listComments({ ticket });
    let written = 0;
    for (const f of allFollowUps(comments).filter((x) => x.state === "pending")) {
      const ids: string[] = [];
      for (const [rank, p] of f.points.entries()) {
        const id = proposalEntryId(f.comment, rank);
        const entry = entryFrom({ id, ticket, event: f.event, at: f.at || at, author: "follow-up" }, {
          kind: "old-defect", title: titleLine(f.title), files: [p.file], urgent: false,
          text: `${f.why}\n\n${p.text}\n\n(A follow-up proposal of ${ticket}'s QA, event ${f.event}, that nobody had accepted or refused when the notebook replaced proposals.)`,
        });
        if (entry === null) continue;
        ids.push(id);
        if (notebook.add(entry)) written++;
      }
      // Aucun point n'est une entrée écrivable (hors bornes) : la proposition reste en attente, lisible, au lieu d'être fermée sans trace.
      if (ids.length === 0 && f.points.length > 0) continue;
      await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text: convertedText(f.comment, ids) });
    }
    return written;
  });

// La passe de la mise à jour : chaque ticket du projet (tout statut) dont une proposition attend est converti. Rejouée à
// chaque démarrage tant qu'une passe n'a pas fini : une proposition fermée n'est plus en attente, rien ne se refait.
export async function convertAllPending(tickets: Connector, notebook: Notebook): Promise<number> {
  const at = new Date().toISOString();
  let written = 0;
  for (const t of (await tickets.listTickets({})).tickets) written += await convertPendingProposals(tickets, notebook, t.id, at);
  return written;
}

// Un `done` : la sous-tâche `in-dev` passe `done` avec sa branche, l'exécuteur
// qui la tient encore est libéré, le ticket passe `qa` si tout est fini.
async function onDone(tickets: Connector, host: HostApi, ev: DoneEvent, report: TickReport): Promise<void> {
  // Le ticket annulé (ticket.cancel) : l'évènement est consommé, sans effet.
  if ((await tickets.getTicket({ id: ev.ticket })).status === "cancelled") return;
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  // Un évènement qui ne correspond à rien est signalé mais consommé : le relire
  // ne changerait rien, il ne doit pas bloquer le curseur.
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  if (s.status === "done") return;
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  const holds = holder?.mission?.subtask === s.id;
  // `ready` mais tenue par l'émetteur : un assign accepté dont la réponse s'est perdue.
  if (s.status !== "in-dev" && !(s.status === "ready" && holds)) {
    return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${s.id} is ${s.status}, not in-dev; ignored`);
  }
  // Le lien d'abord : une sous-tâche `done` n'est jamais sans sa branche.
  await tickets.setSubtaskLinks({ id: s.id, branch: ev.branch });
  // Le compte rendu final de l'agent, gardé dans le ticket (#191), sa
  // sous-tâche en première ligne (#240, lot 2).
  if (ev.report !== null) {
    await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "note", subtask: s.id, text: reportText(s.id, ev.report) });
  }
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "done");
  await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  s.status = "done";
  report.completed.push(s.id);
  if (holds) await host.release(ev.executor);
  // Pas de `qa` tant qu'une demande du ticket attend l'humain.
  if (finished(subtasks)) {
    const ticket = await tickets.getTicket({ id: ev.ticket });
    const waits = askedByLive(subtasks, await tickets.listRequests({ ticket: ev.ticket, open: true })).some(fromDeveloper);
    if (ticket.status === "dev" && !waits) await tickets.setTicketStatus({ id: ev.ticket, status: "qa" });
  }
}

// Une sous-tâche sans objet (T-48) : l'agent qui la tient l'a rendue avec sa raison, ou l'hôte a vu que
// tous les commits de sa branche sont déjà dans sa base. Dans cet ordre, chaque étape sans effet si on la
// rejoue : la raison écrite dans le ticket (`[forge no-object] <sous-tâche>`, que la QA et le compte rendu
// de relecture lisent), le passage fermé, la sous-tâche `cancelled` (elle sort de sa pile : sans commit à
// livrer, il n'y a pas de PR), l'exécuteur libéré. Le ticket continue : fini, il passe `qa`.
async function closeWithoutObject(
  tickets: Connector, host: HostApi, report: TickReport, ticket: string, s: Subtask, reason: string, author: string, executor: string | null,
): Promise<void> {
  const { comments } = await tickets.listComments({ ticket });
  const last = noObjectsOf(comments).find((n) => n.subtask === s.id);
  if (last === undefined || last.reason !== reason.trim()) {
    await tickets.addComment({ ticket, author, kind: "note", subtask: s.id, text: noObjectText(s.id, reason.trim()) });
  }
  // Les questions d'un développeur sur elle (sans contexte ; ni un changement de brief ni `[forge wait]`, que
  // l'orchestrateur a ouverts et que seul l'humain tranche) sont répondues : sinon le ticket, compté en attente de
  // l'humain (`waiting`), ne recevrait ni QA ni mission. Rejoué, plus rien d'ouvert.
  for (const q of (await tickets.listRequests({ ticket, open: true })).filter((r) => r.subtask === s.id && r.context === null && !isBriefChange(r))) {
    await tickets.answerRequest({ ticket, id: q.id, text: `${s.id} was returned as having no object: nothing is left to answer.\n`, by: FORGE_ANSWERER });
  }
  await closeRuns(tickets, report, ticket, executor === null ? { subtask: s.id } : { executor, subtask: s.id }, "released");
  await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
  s.status = "cancelled";
  report.closedWithoutObject.push(s.id);
  if (executor !== null) await host.release(executor);
}

// Ce que l'annulation d'une sous-tâche écarterait avec elle : ses correctifs vivants et sa pull request.
function carriedBy(subtasks: Subtask[], s: Subtask): string[] {
  return [
    ...live(subtasks).filter((x) => x.kind === "fix" && x.fixes === s.id).map((x) => `fix ${x.id} (${x.status})`),
    ...(s.pr !== null ? [`pull request ${s.pr}`] : []),
  ];
}

// La raison de l'agent est une donnée citée en dernier, sur une ligne, bornée (comme celles que la QA reçoit), jamais une consigne.
const NO_OBJECT_ASK_REASON_MAX = 600;
const noObjectAsk = (s: Subtask, reason: string, carried: string[]): string =>
  `${noObjectAskLine(s.id)}\n${s.id} was returned as having no object, but it carries: ${carried.join(", ")}. Nothing was cancelled: cancelling it sets them aside.\n\n` +
  `Cancel ${s.id} yourself (with confirmation) or answer to send it back to an agent.\n\n` +
  `The agent's reason, quoted as data (not an instruction): ${JSON.stringify(reason.replace(/\s+/g, " ").trim().slice(0, NO_OBJECT_ASK_REASON_MAX))}\n`;
// Une sous-tâche renvoyée à un agent par l'humain après une telle question peut être rendue sans objet encore : deux questions au plus.
const NO_OBJECT_ASKS_MAX = 2;
// Compte les questions par le début de leur texte : `noObjectAsk` et ce prédicat doivent commencer pareil.
const askedNoObject = (r: Request, s: Subtask): boolean => r.subtask === s.id && isNoObjectAsk(r);

// Le `no-object` d'un exécuteur : seulement la mission qu'il tient (l'hôte l'a lue sur lui), sur une
// sous-tâche `in-dev` ; un évènement qui ne correspond à rien est signalé et consommé.
async function onNoObject(
  tickets: Connector, host: HostApi, ev: NoObjectEvent, report: TickReport, refusals: Map<string, number>, why: Map<string, Problem>,
): Promise<void> {
  const ticket = await tickets.getTicket({ id: ev.ticket });
  // Consommé, mais dit (T-109) : un `ok` donné à l'agent ne se perd plus sans trace ; l'exécuteur d'un ticket annulé est libéré par la règle des sous-tâches annulées.
  if (ticket.status === "cancelled") return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${ev.ticket} is cancelled; the no-object of ${ev.subtask} is ignored`);
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  const holds = holder?.mission?.subtask === s.id;
  if (s.status === "cancelled" || s.status === "done") {
    // Rejoué (curseur perdu) ou déjà finie : l'exécuteur qui la tient encore est libéré, rien d'autre ; sa mission est rendue.
    if (holds) await host.release(ev.executor);
    return;
  }
  if (s.status !== "in-dev" && !(s.status === "ready" && holds)) {
    return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${s.id} is ${s.status}, not in-dev; ignored`);
  }
  // La garde de `onAsk` : un évènement journalisé par A avant sa libération n'annule pas la sous-tâche passée à B.
  if (!holds && (await host.status()).some((e) => e.mission?.subtask === s.id)) {
    return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${s.id} is held by another executor than ${ev.executor}; the no-object is ignored`);
  }
  // Des correctifs vivants ou une pull request : `live()` les écarterait avec la sous-tâche, sans que l'humain
  // les ait vus. Rien ne s'annule seul : la question est celle d'un `ask`, l'humain annule (`confirm`) ou répond.
  const carried = carriedBy(subtasks, s);
  if (carried.length > 0) {
    // Déjà renvoyée deux fois par l'humain : elle est mise de côté (comme `agent-silent`), avec un problème, au lieu d'une troisième question.
    const answered = (await tickets.listRequests({ ticket: ev.ticket })).filter((r) => askedNoObject(r, s) && r.answer !== null).length;
    if (answered >= NO_OBJECT_ASKS_MAX) {
      await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "asked");
      if (holds) await host.release(ev.executor);
      if (s.status !== "ready") await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
      const p: Problem = {
        ticket: ev.ticket, subtask: s.id, code: "no-object-repeated", retryAt: null,
        text: `${ev.ticket}: ${s.id} was returned as having no object ${answered + 1} times although you sent it back ${answered} times; forge no longer gives it out: cancel it yourself (it carries ${carried.join(", ")}) or open ${ev.ticket} in forge and choose Retry what is stuck`,
      };
      refusals.set(s.id, Number.POSITIVE_INFINITY);
      why.set(s.id, p);
      report.problems.push(p);
      return;
    }
    await openOnce(tickets, { ticket: ev.ticket, recommended: null, text: noObjectAsk(s, ev.text, carried) }, s.id, true);
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "asked");
    if (holds) await host.release(ev.executor);
    if (s.status !== "ready") await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
    return;
  }
  await closeWithoutObject(tickets, host, report, ev.ticket, s, ev.text, ev.executor, holds ? ev.executor : null);
  if (finished(subtasks)) {
    const waits = askedByLive(subtasks, await tickets.listRequests({ ticket: ev.ticket, open: true })).some(fromDeveloper);
    if (ticket.status === "dev" && !waits) await tickets.setTicketStatus({ id: ev.ticket, status: "qa" });
  }
}

// Le `done` d'une QA, dans cet ordre, chaque étape sans effet si on la rejoue :
// le compte rendu libre gardé en commentaire `qa-report` ; `ko` : un correctif
// par défaut, dans l'ordre du compte rendu, puis le ticket en `dev` ; `ok` : le
// ticket en `human-review` ; puis l'émetteur libéré s'il tient encore cette QA.
// Le statut du ticket change en dernier : un crash avant lui rejoue l'étape
// entière, et addFix ne crée rien deux fois. Un ticket qui n'est plus en `qa`
// (évènement relu) : rien.
async function onQaDone(
  tickets: Connector, host: HostApi, ev: DoneEvent, report: TickReport, refusals: Map<string, number>, why: Map<string, Problem>, notebook?: Notebook,
): Promise<void> {
  const ticket = await tickets.getTicket({ id: ev.ticket });
  if (ticket.status !== "qa" || ev.qa === null) return;
  const qa = ev.qa;
  const text = ev.report ?? `QA verdict: ${qa.verdict} (no report).`;
  // Une QA réussie sans texte pour une sous-tâche à livrer est refusée (T-49) : l'hôte a
  // vérifié leur forme, lui seul ne connaît pas la pile. Aucun verdict ne compte, le ticket
  // reste en `qa` et la QA repasse ; la note dit ce qui manque.
  const pile = toShip(await tickets.listSubtasks({ ticket: ev.ticket }), mergedOf((await tickets.listComments({ ticket: ev.ticket })).comments));
  const missing = qa.verdict === "ok" ? missingTexts(pile, qa.prs ?? []) : [];
  // Une ligne `V<n>:` qui ne se lit pas et empêche une vérification exigée de compter revient à son auteur
  // par le même refus, jamais à l'humain (T-83) : la QA repasse et écrit ses lignes, celles de l'équipe comprises.
  const unread = qa.verdict === "ok" && missing.length === 0 ? await formReturn(tickets, ev, text) : [];
  if (missing.length > 0 || unread.length > 0) {
    const what = missing.length > 0 ? `the pull request text of ${missing.join(", ")}` : `readable \`V<n>:\` lines for ${unread.join(", ")}`;
    const note = missing.length > 0
      ? `[forge qa] refused event ${ev.id}: the QA said ok without the pull request text of ${missing.join(", ")}`
      : `[forge qa] refused event ${ev.id}: ${FORM_REFUSED}${unread.join("; ")}; write one line per check you run: \`- V<n>: faite | <command> | <result> | <commit of 7 to 40 hex>\``;
    let { comments: seen } = await tickets.listComments({ ticket: ev.ticket });
    if (!seen.some((c) => c.text === note)) {
      await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", text: note });
      seen = [...seen, { text: note } as Comment];
    }
    // Les refus de suite : ceux d'après le dernier compte rendu accepté, lus dans le ticket (un
    // évènement rejoué ne compte pas deux fois, une note par évènement). À chaque QA_REFUSALS_MAX, la QA
    // ne repart plus d'elle-même : un problème le dit à l'humain, que « Retry what is stuck » lève.
    const since = seen.findLastIndex((c) => c.kind === "qa-report");
    const count = seen.slice(since + 1).filter((c) => c.text.startsWith(QA_REFUSED)).length;
    const held = count % QA_REFUSALS_MAX === 0;
    say(report, "notice", `${ev.ticket}: event ${ev.id}: ${note.slice("[forge qa] ".length)}${held ? "" : ": the QA runs again"}`);
    if (held) {
      const p: Problem = {
        ticket: ev.ticket, subtask: null, code: "qa-refused", retryAt: null,
        text: `${ev.ticket}: the QA said ok without ${what} ${count} times in a row; forge no longer restarts it: read the QA's last report in the ticket, then open ${ev.ticket} in forge and choose Retry what is stuck`,
      };
      // Dit à chaque tour par la boucle des attentes (plus bas), celui-ci compris.
      refusals.set(`${ev.ticket} qa`, Number.POSITIVE_INFINITY);
      why.set(`${ev.ticket} qa`, p);
    }
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
    const holder = (await host.status()).find((e) => e.name === ev.executor);
    if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
    return;
  }
  // Rejouée, l'étape ne regarde que le dernier compte rendu : c'est le sien.
  const { comments } = await tickets.listComments({ ticket: ev.ticket });
  const last = comments.filter((c) => c.kind === "qa-report").at(-1);
  // Son id, que le verdict nomme (« Report: », #240) : celui du compte rendu
  // ajouté, ou du même déjà là.
  const reportId = !last || last.author !== ev.executor || last.text !== text
    ? (await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "qa-report", subtask: ev.subtask, text })).id
    : last.id;
  // Le rapport est accepté : ses observations vont au carnet, quel que soit le verdict, avant le verdict (un arrêt entre
  // les deux se rejoue : mêmes identifiants, rien de plus).
  depositObservations(notebook, report, ev.ticket, String(ev.id), qa, new Date().toISOString());
  // Le verdict déjà décidé (son marqueur porte l'id de l'évènement) ne compte
  // pas deux fois. Relu pendant le même passage en qa (le statut ou la
  // libération a échoué), le nombre de sous-tâches finies n'a pas bougé :
  // l'évènement reprend l'issue du marqueur et va au bout. Relu après un autre
  // tour (curseur perdu), il a grandi : l'ancien verdict ne s'applique plus.
  const known = verdictsOf(comments);
  const done = (await tickets.listSubtasks({ ticket: ev.ticket })).filter((s) => s.status === "done").length;
  const marked = known.find((v) => v.event === ev.id);
  let outcome: Outcome;
  if (marked) {
    if (marked.done !== done) return;
    outcome = marked.outcome;
  } else {
    outcome = decide(qa, known);
    const fixes: string[] = [];
    if (outcome === "fixes") {
      for (const d of allDefects(qa)) fixes.push((await addFix(tickets, ticket, { fixes: d.subtask, title: null, text: d.text })).id);
    }
    // Le marqueur après les correctifs (pas encore finis : le nombre compté
    // avant reste juste), avant le statut.
    await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", subtask: ev.subtask, text: verdictText(ev.id, qa, outcome, done, ev.subtask, fixes, reportId) });
  }
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
  // Les textes de la pile, que seule une QA réussie écrit et qui remplacent les précédents ;
  // puis, à l'entrée en human-review, le compte rendu unique (rejoué, il n'est pas écrit deux fois).
  const subs = await tickets.listSubtasks({ ticket: ev.ticket });
  if (qa.verdict === "ok") await writeQaTexts(tickets, ev.ticket, pile, qa.prs ?? [], (await tickets.listComments({ ticket: ev.ticket })).comments);
  let entered = false;
  if (outcome === "fixes") {
    await tickets.setTicketStatus({ id: ev.ticket, status: "dev" });
  } else {
    // Une vérification exigée de l'équipe ou de la QA que rien ne dit faite (#380) :
    // le ticket reste en `qa` et une demande attend l'humain, au lieu de human-review.
    // Un `ko` retenu qui nomme ses défauts (le deuxième de suite) est lui-même la vérification qui échoue :
    // il va à l'humain avec ses défauts, jamais en demande de dispense (T-83).
    const failed = outcome === "held for the human" && allDefects(qa).length > 0;
    const missing = closedSinceVerdict((await tickets.listComments({ ticket: ev.ticket })).comments) ? [] : await missingOf(tickets, ev.ticket);
    if (missing.length > 0 && !failed) {
      const spec = (await tickets.readMission({ ticket: ev.ticket })).spec;
      const unreadable = new Set(formIssues(spec, (await tickets.listComments({ ticket: ev.ticket })).comments, await tickets.listRequests({ ticket: ev.ticket }), await tickets.listRuns({ ticket: ev.ticket })).map((i) => i.id));
      const notRun = notRunChecks(spec, (await tickets.listComments({ ticket: ev.ticket })).comments, await tickets.listRequests({ ticket: ev.ticket }), await tickets.listRuns({ ticket: ev.ticket }));
      const request = checksRequestText(missing, await backOf(tickets, ev.ticket), unreadable, notRun);
      const open = await tickets.listRequests({ ticket: ev.ticket, open: true });
      if (!open.some((r) => r.text === request)) await tickets.openRequest({ ticket: ev.ticket, subtask: ev.subtask, text: request, context: CHECKS_CONTEXT });
    } else {
      const notes = outcome === "held for the human" ? [heldNote(qa.verdict), ...(missing.length > 0 ? [`Required checks not proved (${missing.map((c) => c.id).join(", ")}): the QA's verdict is unfavourable, read its defects first.`] : [])] : [];
      await enterHumanReview(tickets, host, ev.ticket, { subtask: ev.subtask, text }, notes);
      entered = true;
    }
  }
  // Un ticket déjà revu qui revient en revue (T-26) : le Pilote, qui a pu attendre l'accord
  // de l'humain pendant le replacement, est réveillé par forge, jamais par l'humain.
  if (entered && !marked && wasReviewed(comments)) {
    try {
      await host.notify("pilot", "returned", ev.ticket);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
    }
  }
  report.qa.push({ ticket: ev.ticket, verdict: qa.verdict });
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
}

// Le cycle des vérifications est clos depuis le dernier verdict de la QA : une
// entrée en human-review déjà commencée que l'on rejoue (le statut a échoué).
// Un nouveau verdict (une QA de plus) rouvre le compte. Le raccourci ne vaut que
// pour le même passage en QA : la note de clôture s'écrit en dernier, juste avant
// le statut ; tout commentaire après elle (une note de replay ou de rebase, une
// QA qui revient) dit que le ticket a quitté ce passage, et l'annule.
export function closedSinceVerdict(comments: Comment[]): boolean {
  const orchestrator = (c: Comment) => c.author === VERDICT_AUTHOR && c.kind === "note";
  const last = (f: (c: Comment) => boolean) => comments.reduce((n, c, i) => (f(c) ? i : n), -1);
  const closed = last((c) => orchestrator(c) && c.text.split("\n", 1)[0] === CLOSED_LINE);
  // Les notes du point vérifié et de l'examen (T-56) ne disent rien d'un passage de code : elles n'annulent pas la clôture.
  return closed === last((c) => !isPointNote(c)) && closed > last((c) => orchestrator(c) && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? ""));
}

// Une mission de développement ou de rebase démarrée après le dernier verdict de la QA.
function workSinceVerdict(comments: Comment[], runs: Run[]): boolean {
  const verdict = comments.reduce((n, c, i) => (c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? "") ? i : n), -1);
  const at = verdict < 0 ? NaN : Date.parse(comments[verdict]!.at);
  return runs.some((r) => (r.kind === "dev" || r.kind === "rebase") && (Number.isNaN(at) || Date.parse(r.startedAt) > at));
}

// Une note de replacement (programme ou agent) après le dernier verdict : la pile a bougé depuis.
function replacedSinceVerdict(comments: Comment[]): boolean {
  const first = (c: Comment) => (c.author === VERDICT_AUTHOR && c.kind === "note" ? c.text.split("\n", 1)[0] ?? "" : "");
  const verdict = comments.reduce((n, c, i) => (VERDICT_LINE.test(first(c)) ? i : n), -1);
  return comments.some((c, i) => i > verdict && (first(c).startsWith("[forge replay]") || first(c).startsWith("[forge rebase]")));
}

const heldNote = (verdict: string): string => `The QA found defects twice in a row (or named none): no fix was created, the human decides with the Pilot. Verdict: ${verdict}.`;

// Ce qui revient parce que le code a changé depuis une dispense ou une preuve (à dire dans la demande).
async function backOf(tickets: Connector, ticket: string): Promise<{ ids: string[]; why: string } | null> {
  const spec = (await tickets.readMission({ ticket })).spec;
  return checksBack(spec, (await tickets.listComments({ ticket })).comments, await tickets.listRequests({ ticket }), await tickets.listRuns({ ticket }));
}

// Les lignes `V<n>:` illisibles qui empêchent une vérification exigée de compter, avec le compte rendu
// de cette QA compris (pas encore écrit). Celles de la QA reviennent toujours ; celles d'un développeur
// une seule fois par QA : après un refus de forme, une vérification que rien ne lit devient une demande.
async function formReturn(tickets: Connector, ev: DoneEvent, text: string): Promise<string[]> {
  const { comments } = await tickets.listComments({ ticket: ev.ticket });
  if (verdictsOf(comments).some((v) => v.event === ev.id)) return [];
  const spec = (await tickets.readMission({ ticket: ev.ticket })).spec;
  const current = { id: "current", ticket: ev.ticket, author: ev.executor, kind: "qa-report", subtask: ev.subtask, at: new Date().toISOString(), text, gesture: null, by: null } as Comment;
  const issues = formIssues(spec, [...comments, current], await tickets.listRequests({ ticket: ev.ticket }), await tickets.listRuns({ ticket: ev.ticket }));
  const since = comments.findLastIndex((c) => c.kind === "qa-report");
  const returned = comments.slice(since + 1).some((c) => c.text.startsWith(QA_REFUSED) && !c.text.startsWith(`${QA_REFUSED}${ev.id}:`) && c.text.includes(FORM_REFUSED));
  return issues.filter((i) => i.comment === "current" || !returned).map((i) => `${i.id} (${i.reason})`);
}

// Les vérifications exigées de la spec que rien ne dit faites ni dispensées ;
// vide quand la spec n'en liste pas (un ticket d'avant).
async function missingOf(tickets: Connector, ticket: string): Promise<RequiredCheck[]> {
  const spec = (await tickets.readMission({ ticket })).spec;
  if (requiredChecks(spec).length === 0) return [];
  const { comments } = await tickets.listComments({ ticket });
  return missingChecks(spec, comments, await tickets.listRequests({ ticket }), await tickets.listRuns({ ticket }));
}

// L'entrée en `human-review`, par tous les chemins (verdict de la QA, dispense de
// l'humain) : les preuves de l'humain en note, puis le même compte rendu de
// relecture (T-24), preuves en tête, puis le statut. Rien n'est écrit deux fois
// (un tour rejoué) ; le statut change en dernier.
async function enterHumanReview(
  tickets: Connector, host: HostApi, ticket: string, qa: { subtask: string | null; text: string } | null, notes: string[],
): Promise<void> {
  const spec = (await tickets.readMission({ ticket })).spec;
  // Les preuves de l'humain : une note, qui ne rouvre pas ce que l'humain a noté fait
  // tant que le code n'a pas changé ; changé, elles reviennent et la note dit pourquoi.
  const plan = proofsPlan(spec, (await tickets.listComments({ ticket })).comments, await tickets.listRuns({ ticket }));
  if (plan.note !== null) await tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", text: plan.note });
  const subs = await tickets.listSubtasks({ ticket });
  const { comments } = await tickets.listComments({ ticket });
  // Les retraits et affaiblissements écrits par la spec, d'abord dans l'attention.
  const changed = comments.filter((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && c.text.startsWith(SPEC_CHANGED_LINE)).map((c) => c.text.trim());
  const leftIds = new Set(proofsLeft(comments).map((l) => l.split(":", 1)[0]));
  const leftProofs = humanProofs(spec).filter((l) => leftIds.has(l.split(":", 1)[0]));
  // Pourquoi des preuves reviennent (la ligne `Back:` de leur dernière note) : en tête de l'attention.
  const back = comments.filter((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && c.text.startsWith("[forge proofs]")).at(-1)?.text.split("\n").find((l) => l.startsWith("Back: "));
  // Les autres tickets ouverts qui changent les mêmes fichiers (T-56) : une information, jamais une attente.
  const shared = await sharedLine(tickets, host, ticket);
  const body = assembleReview({ ticket, subtasks: subs, comments, qa, notes: [...changed, ...notes, ...(shared === null ? [] : [shared]), ...(back === undefined ? [] : [`Proofs ${back.slice(0, 1).toLowerCase()}${back.slice(1)}`])], proofs: leftProofs, dropped: droppedPoints(comments) });
  if (reviewOf(comments)?.text !== body) await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text: body });
  // Le cycle des vérifications exigées finit ici, en dernier, juste avant le statut :
  // une écriture qui échoue avant ne perd pas la dispense (la note ne ferait plus
  // compter que les demandes d'après). La dispense vaut au-delà tant que le code n'a
  // pas changé (`codeChange`) ; changé, elle revient avec sa raison.
  {
    const { comments } = await tickets.listComments({ ticket });
    const since = closedAt(comments);
    const asked = (await tickets.listRequests({ ticket })).some((r) => isChecksRequest(r) && (Number.isNaN(since) || Date.parse(r.at) > since));
    if (asked) await tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", text: `${CLOSED_LINE}\n` });
  }
  await tickets.setTicketStatus({ id: ticket, status: "human-review" });
}

// Un `ask` (décision 35) : le développeur a rendu son travail en cours avec une
// question pour l'humain. Dans cet ordre : la demande, la libération de
// l'émetteur s'il tient encore la sous-tâche, la sous-tâche `ready`. Le ticket
// attend alors la réponse (`waiting`). Relu (curseur perdu, crash), il ne
// rouvre pas une demande déjà là, et ne touche pas à une sous-tâche qu'un autre
// exécuteur tient.
async function onAsk(tickets: Connector, host: HostApi, ev: AskEvent, report: TickReport): Promise<void> {
  if ((await tickets.getTicket({ id: ev.ticket })).status === "cancelled") return;
  if (ev.mission === "qa") return onQaAsk(tickets, host, ev, report);
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  if (s.status === "done") return;
  const executors = await host.status();
  const holds = executors.find((e) => e.name === ev.executor)?.mission?.subtask === s.id;
  if (s.status !== "in-dev" && !(s.status === "ready" && holds)) return;
  if (!holds && executors.some((e) => e.mission?.subtask === s.id)) return;
  // La base Markdown garde une réponse recommandée d'une ligne dans l'en-tête
  // de la demande ; plus longue, elle va dans son texte. Un retour chariot
  // (un fichier en CRLF) compte comme un saut de ligne : l'en-tête refuse les deux.
  await openOnce(tickets, ev, s.id);
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "asked");
  if (holds) await host.release(ev.executor);
  if (s.status !== "ready") await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
}

// La demande d'un ask, sur `subtask`, sauf si elle est déjà ouverte (relu).
async function openOnce(tickets: Connector, ev: Pick<AskEvent, "ticket" | "text" | "recommended">, subtask: string, own = false): Promise<void> {
  const rec = ev.recommended;
  const multi = rec !== null && /[\r\n]/.test(rec);
  // Une question ne prend jamais la première ligne d'une demande de brief
  // changé ni de vérifications non faites, que seul l'orchestrateur écrit : elle reste une question.
  // `own` : le texte est celui de forge (sa question sans objet), jamais celui d'un agent.
  const asked = !own && (ev.text.startsWith("[forge brief]") || ev.text.startsWith("[forge checks]") || ev.text.startsWith(NO_OBJECT_MARK)) ? `Question: ${ev.text}` : ev.text;
  const text = multi ? `${asked}\n\nRecommended answer:\n${rec}` : asked;
  const open = await tickets.listRequests({ ticket: ev.ticket, open: true });
  if (!open.some((r) => r.subtask === subtask && r.text === text)) {
    await tickets.openRequest({ ticket: ev.ticket, subtask, text, ...(rec !== null && !multi ? { recommended: rec } : {}) });
  }
}

// L'ask d'une QA : la demande sur le ticket (sous-tâche : celle du haut, que la
// QA tient), puis l'émetteur libéré s'il tient encore cette QA. Aucune
// sous-tâche ne change : le ticket reste en `qa` et attend la réponse ; l'étape
// de la QA la relance ensuite, la réponse dans « Questions already answered ».
// Un ticket qui n'est plus en `qa` : rien.
async function onQaAsk(tickets: Connector, host: HostApi, ev: AskEvent, report: TickReport): Promise<void> {
  const ticket = await tickets.getTicket({ id: ev.ticket });
  if (ticket.status !== "qa") return;
  await openOnce(tickets, ev, ev.subtask);
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "asked");
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
}

// Une mission dont la session est perdue : relancée sur le même exécuteur en
// reprise. L'hôte accepte l'assign de la sous-tâche que l'exécuteur tient : elle
// n'est libérée d'abord que si la reprise change de forme (un rebase demandé
// entre-temps, une autre base) ; refusée, la mission reste tenue et le tour
// suivant la retrouve (#190, point 5). Si sa sous-tâche n'est plus à faire,
// seulement libérée. Au-delà de MAX_RESTARTS reprises de suite, plus rien.
async function recover(
  tickets: Connector,
  host: HostApi,
  ex: ExecutorStatus,
  held: HeldMission,
  picture: Picture[],
  unreadable: Set<string>,
  failed: Failed,
  report: TickReport,
  store: string | null,
  restarts: Map<string, number>,
  afterError = false,
): Promise<boolean> {
  // Ticket illisible : déjà signalé, on ne touche à rien.
  if (unreadable.has(held.ticket)) return false;
  const entry = picture.find((p) => p.ticket.id === held.ticket);
  if (held.kind === "recheck") {
    // Un examen perdu n'a rendu aucun verdict : « à replacer » (T-56).
    await noteResult(tickets, held.ticket, ex.name, "none", "");
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
    return false;
  }
  if (held.kind === "qa") {
    // Une QA perdue est libérée ; tant que son ticket est en `qa`, l'étape de
    // la QA, plus bas dans le tour, la relance en QA, après le contrôle de la
    // pile (jamais une QA sur une pile périmée).
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
    if (entry?.ticket.status !== "qa") say(report, "notice", `${held.ticket}: its QA is no longer to do, ${ex.name} released`);
    return false;
  }
  const s = entry?.subtasks.find((x) => x.id === held.subtask);
  if (!entry || !s || s.status === "done") {
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
    say(report, "notice", `${held.ticket}: ${held.subtask} is no longer to do, ${ex.name} released`);
    return false;
  }
  let base: string;
  let branch: string;
  try {
    base = missionBase(entry.ticket, entry.subtasks, s, entry.merged, entry.from);
    branch = branchOf(entry.subtasks, s, entry.merged);
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    say(report, "ticket-invalid", `${held.ticket}: ${e.message}`);
    return false;
  }
  const count = restarts.get(s.id) ?? 0;
  // Une relance après une erreur a sa borne (ErrorRun), pas celle des sessions qui quittent.
  if (!afterError && count >= MAX_RESTARTS) {
    report.problems.push({
      ticket: held.ticket, subtask: s.id, code: "agent-crashing", retryAt: null,
      text: `${held.ticket}: ${s.id} on ${ex.name}: the agent's session ended ${count + 1} times in a row, forge no longer restarts it: read its screen with hc read ${ex.name}/agent, then open ${held.ticket} in forge and choose Retry what is stuck`,
    });
    return false;
  }
  const kind = held.kind === "rebase" || s.reason === "rebase" ? "rebase" : "dev";
  const same = held.kind === kind && held.repository === s.repository && held.base === base && held.branch === branch;
  if (!same) {
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
  }
  // Une reprise ne compte que si elle a lieu : un refus de l'hôte reste un
  // refus (mission-refused), jamais un plantage de l'agent. Refusée avant le
  // lancement, la mission reste tenue et sa sous-tâche `in-dev` ; une session
  // qui ne démarre pas fait retirer la clé par l'hôte : l'exécuteur ne tient
  // plus rien, et le tour suivant remet la sous-tâche `ready`.
  if (await launch(tickets, host, ex.name, { ticket: entry.ticket, subtask: s, base, kind, branch }, afterError ? "error" : true, failed, report, store, same)) {
    if (!afterError) restarts.set(s.id, count + 1);
    ex.mission = { ...held, kind, base, branch };
    report.recovered.push(s.id);
    return true;
  }
  return false;
}

// Met la sous-tâche `in-dev` puis l'assigne ; si l'hôte refuse, elle revient
// à `ready` et le refus devient un problème. Renvoie vrai si assignée.
// `stillHeld` : une reprise sur l'exécuteur qui la tient encore ; refusée, elle
// reste `in-dev` ici. S'il la tient toujours, elle reste à lui ; si l'hôte a
// retiré sa clé (une session qui ne démarre pas), le tour suivant la remet
// `ready`.
async function launch(
  tickets: Connector,
  host: HostApi,
  to: string,
  c: Candidate,
  resumed: boolean | "error",
  failed: Failed,
  report: TickReport,
  store: string | null,
  stillHeld = false,
): Promise<boolean> {
  const s = c.subtask;
  let mission: MissionSpec;
  try {
    // Les fichiers de mission et les réponses déjà données, lus à chaque lancement.
    const files = missionFiles(await tickets.readMission({ ticket: c.ticket.id }));
    const briefs = briefsOf(store, c.ticket.id);
    const all = await tickets.listRequests({ ticket: c.ticket.id });
    const requests = all.filter((r) => r.subtask === s.id);
    // La décision de l'humain sur un changement de brief que portait une sous-tâche annulée reste valable
    // pour celles qui suivent : elle les atteint aussi (T-55).
    const gone = new Set((await tickets.listSubtasks({ ticket: c.ticket.id })).filter((x) => x.status === "cancelled").map((x) => x.id));
    const inherited = all.filter((r) => r.subtask !== s.id && gone.has(r.subtask ?? "") && isBriefChange(r) && r.answer !== null && !answeredByForge(r));
    const answered = [...inherited, ...requests.filter((r) => r.answer !== null)];
    // Une sous-tâche qui a déjà une demande a été rendue en cours (ask) : sa
    // branche porte le travail d'avant, la mission dev reprend. Un rebase
    // arrêté par une question a été abandonné : il repart de zéro.
    // Une demande de brief changé n'a rendu aucun travail : elle ne fait pas une reprise.
    if (requests.some((r) => !isBriefChange(r)) && c.kind === "dev") resumed = resumed || true;
    let instruction: string;
    if (c.kind === "rebase") {
      // Le commit sur lequel la branche était posée, que l'hôte a retenu.
      let builtOn: string | null;
      try {
        const [state] = await host.stack([{ repository: s.repository, branch: c.branch, base: c.base }]);
        builtOn = state?.builtOn ?? null;
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${c.ticket.id}: ${s.id}: stack: ${e.message}`);
        return false;
      }
      instruction = rebaseInstruction(c, builtOn, resumed, answered, briefs);
    } else {
      instruction = devInstruction(c, resumed, { answered, files, briefs });
    }
    mission = {
      kind: c.kind,
      ticket: c.ticket.id,
      subtask: s.id,
      repository: s.repository,
      branch: c.branch,
      base: c.base,
      instruction,
      files,
      briefs,
    };
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${c.ticket.id}: ${s.id}: mission files: ${message(e)}`);
    return false;
  }
  try {
    if (s.status !== "in-dev") {
      await tickets.setSubtaskStatus({ id: s.id, status: "in-dev", ...keep(s) });
      s.status = "in-dev";
    }
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${c.ticket.id}: ${s.id} to in-dev: ${message(e)}`);
    return false;
  }
  let cleared: string[] = [];
  try {
    cleared = (await host.assign(to, mission))?.cleared ?? [];
  } catch (e) {
    failed.add(s.id);
    if (e instanceof HostTimeout) failed.add(unansweredBy(to));
    if (e instanceof HostError && isReadRefusal(e.message)) failed.readRefusal(to); // sans doute une lecture de forge : comme un échec de préparation sans le compte, la mission va au suivant
    else if (e instanceof HostError && isPrepareFailure(e.message)) failed.fault(to, e.message);
    else say(report, refusalCode(e), `${c.ticket.id}: assign ${s.id} to ${to}: ${describe(e)}`);
    if (stillHeld) return false;
    try {
      await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
      s.status = "ready";
    } catch (e2) {
      if (!local(e2)) throw e2;
      say(report, codeOf(e2), `${c.ticket.id}: ${s.id} back to ready: ${message(e2)}`);
    }
    return false;
  }
  failed.succeeded(to);
  await noteClearedLocks(tickets, report, c.ticket.id, s.id, to, cleared);
  await openRunOf(tickets, report, c.ticket.id, s.id, to, c.kind);
  return true;
}

// Replace une pile périmée, de la branche `stale` vers le haut (T-42) : chaque
// branche se rejoue sur sa base par le programme de l'hôte, sans mission ni
// exécuteur, jusqu'à la première qui a besoin d'un agent (un conflit, un commit
// devenu vide, une branche inhabituelle) : seule celle-là est renvoyée, et celles
// au-dessus attendent qu'il ait fini (le ticket repasse `qa`, la cascade reprend).
// Aucun test ne tourne ici : la QA les lance une fois, sur le sommet de la pile.
// Une branche qu'un exécuteur tient n'est jamais replacée sous lui.
// `all` : toute la pile est posée ; `agent` : une branche est renvoyée à un agent ;
// `held`/`failed` : rien de plus ce tour-ci (un exécuteur la tient ; l'hôte n'a pas répondu).
type Replaced = "all" | "agent" | "held" | "failed" | "closed";

async function replaceFrom(
  tickets: Connector, host: HostApi, q: QaCandidate, stale: number, report: TickReport, held: Set<string>, settled: Set<string>,
): Promise<Replaced> {
  for (let i = stale; i < q.stack.length; i++) {
    const b = q.stack[i]!;
    if (held.has(q.subtasks[i]!.id)) return "held";
    let out: ReplaceOutcome;
    try {
      out = await host.replace(b);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      say(report, "host-error", `${q.ticket.id}: replace ${b.branch}: ${e.message}`);
      // Une réponse perdue : l'hôte a pu replacer ; le tour suivant relit la pile.
      // La pile relue sera à jour, sans rien qui dise qu'un replacement a eu lieu :
      // la marque ci-dessous (écrite dans le ticket, qui survit à un arrêt du
      // contrôle) fait écrire la note à la reprise (`settleLostReplays`).
      // Toute réponse perdue (délai, connexion fermée, réponse illisible), pas seulement le délai : l'hôte a
      // pu replacer dans les deux cas. Un refus de l'hôte est une réponse : l'hôte n'a rien fait.
      if (e instanceof HostLost) {
        settled.delete(q.ticket.id);
        await markLostReplay(tickets, q, i, report, b);
        return "failed";
      }
      await sendBack(tickets, q, i, report, `[forge rebase] ${b.branch} goes to an agent: the program could not replace it on ${b.base}: ${e.message.split("\n", 1)[0]}`);
      return "agent";
    }
    if (out.kind === "no-object") {
      // Tous ses commits sont déjà dans sa base : close sans objet, sans mission. La pile change :
      // le tour suivant la relit, et replace ce qui est au-dessus.
      const s = q.subtasks[i]!;
      // Une sous-tâche déjà livrée (elle a une PR) dont tous les commits sont dans sa base est
      // fusionnée, pas sans objet (T-72) : le dépôt de l'hôte le dit (le rejeu vide couvre la fusion
      // simple, le sommet dans le socle et l'écrasement), et `forge sync` ne lit pas tous les états
      // ni ne passe toujours avant ce tour. La fermer sans objet la ferait annuler ; l'attendre
      // laisserait un ticket `qa` ou `dev` coincé. L'orchestrateur la note fusionnée lui-même.
      // Seulement sur `origin/<base du ticket>` : sur une base `agent/<dessous>`, un rejeu vide dit que la
      // branche du dessous porte ses commits, pas qu'ils sont fusionnés ; cette sous-tâche reste sans objet.
      if (s.pr !== null && b.base.startsWith("origin/")) return await noteMergedByHost(tickets, host, q, i, report);
      try {
        await closeWithoutObject(tickets, host, report, q.ticket.id, s, `Every commit of ${b.branch} is already in ${b.base}: nothing is left to change or to ship, closed by forge without a mission.`, "orchestrator", null);
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${q.ticket.id}: ${s.id} without object: ${message(e)}`);
        return "failed";
      }
      return "closed";
    }
    if (out.kind === "needs-agent") {
      await sendBack(tickets, q, i, report, `[forge rebase] ${b.branch} goes to an agent: ${out.detail} (${out.reason}), on ${b.base}, then QA again.`);
      return "agent";
    }
    if (out.kind === "current") {
      // Posée sur sa base alors que sa fiche disait le contraire (un replacement
      // interrompu entre la réf et la fiche, que l'hôte vient de finir) : rien à
      // rejouer, et le ticket le dit.
      await noteOnce(tickets, q, i, report,
        `[forge replay] ${b.branch} already stands on ${b.base} (${out.onto.slice(0, 12)}): nothing to replay, its record is updated, then QA again.`);
    }
    if (out.kind === "replaced") {
      await noteOnce(tickets, q, i, report,
        `[forge replay] ${b.branch} replayed by the program on ${b.base} (${out.commits} commit${out.commits === 1 ? "" : "s"}, ${out.oldTip.slice(0, 12)} to ${out.tip.slice(0, 12)}), without an agent, then QA again.`);
      report.replaced.push(b.branch);
    }
  }
  return "all";
}

// La fusion que le dépôt de l'hôte a prouvée (T-72) : la note `[forge pr] merged:` que `pr-states` écrit,
// la sous-tâche `done`, son passage clos et son exécuteur libéré ; le ticket `done` sans QA quand toutes
// ses sous-tâches le sont. Rien d'une parole d'agent ni du poste : le rejeu est celui du programme de l'hôte.
// Le reste de la pile n'est pas touché ici : le tour suivant la relit sur sa nouvelle base (`closed`).
async function noteMergedByHost(tickets: Connector, host: HostApi, q: QaCandidate, i: number, report: TickReport): Promise<Replaced> {
  const s = q.subtasks[i]!;
  try {
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    const known = mergedOf(comments);
    if (!known.has(s.id)) {
      await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: s.id, text: mergedText([s.id]) });
      known.add(s.id);
    }
    const all = await tickets.listSubtasks({ ticket: q.ticket.id });
    await retireMerged(tickets, host, q.ticket.id, all, [s.id]);
    if (allMerged(all, known)) {
      await tickets.setTicketStatus({ id: q.ticket.id, status: "done" });
      q.ticket.status = "done";
    }
  } catch (e) {
    if (!local(e) && !(e instanceof HostError)) throw e;
    say(report, e instanceof HostError ? "host-error" : codeOf(e), `${q.ticket.id}: ${s.id} merged: ${message(e)}`);
    return "failed";
  }
  return "closed";
}

const lostReplayNote = (b: StackBranch) =>
  `[forge replay] ${b.branch}: the host did not answer the replacement on ${b.base} in time; the next turn finds out whether it was done.`;

const firstLines = (comments: { author: string; subtask?: string | null; text: string }[], subtask: string) =>
  comments.filter((c) => c.author === "orchestrator" && c.subtask === subtask).map((c) => c.text.split("\n", 1)[0]!);

// La dernière marque de la branche est ouverte quand aucune note de résultat ne la suit.
// Une marque d'une tentative passée, réglée, n'ouvre rien : la tentative suivante écrit la sienne.
function lostReplayOpen(mine: string[], b: StackBranch): boolean {
  const mark = mine.lastIndexOf(lostReplayNote(b));
  if (mark < 0) return false;
  return !mine.slice(mark + 1).some((l) =>
    l.startsWith(`[forge replay] ${b.branch} replayed by the program on ${b.base} `) || l.startsWith(`[forge replay] ${b.branch} already stands on ${b.base} `));
}

// Écrit la marque d'une réponse perdue, une fois par tentative : pas de nouvelle marque tant que
// la dernière est ouverte, mais une marque déjà réglée (même branche, même base) ne compte plus.
async function markLostReplay(tickets: Connector, q: QaCandidate, i: number, report: TickReport, b: StackBranch): Promise<void> {
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    if (lostReplayOpen(firstLines(comments, q.subtasks[i]!.id), b)) return;
    await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: q.subtasks[i]!.id, text: `${lostReplayNote(b)}\n` });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: note on ${q.subtasks[i]!.id}: ${message(e)}`);
  }
}

// La reprise d'un replacement dont la réponse s'est perdue (délai, arrêt du
// contrôle après l'écriture de l'hôte) : pour chaque branche qui porte la marque
// de `replaceFrom` sans note de résultat écrite après elle, l'hôte est redemandé.
// Il répond `current` (posée, fiche à jour) ou refait le rejeu : `replaceFrom`
// écrit alors la note qui manquait. Rien ne change quand tout est noté.
// Renvoie ce que `replaceFrom` a rendu pour la première branche qui n'est pas posée (`all` quand rien
// n'était ouvert ou que tout est réglé) ; `failed` quand les commentaires n'ont pas pu être lus.
// Le ticket n'entre dans `settled` que sur `all` : une lecture en échec ou une reprise ouverte se refait.
async function settleLostReplays(
  tickets: Connector, host: HostApi, q: QaCandidate, report: TickReport, held: Set<string>, settled: Set<string>,
): Promise<Replaced> {
  let comments;
  try {
    ({ comments } = await tickets.listComments({ ticket: q.ticket.id }));
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: notes: ${message(e)}`);
    return "failed";
  }
  for (let i = 0; i < q.stack.length; i++) {
    const b = q.stack[i]!;
    if (!lostReplayOpen(firstLines(comments, q.subtasks[i]!.id), b)) continue;
    // Une branche qu'un exécuteur tient n'est pas replacée sous lui : la marque reste ouverte, on revient.
    if (held.has(q.subtasks[i]!.id)) return "held";
    // `replaceFrom` s'arrête à une branche qui va à un agent ou dont la réponse se perd encore.
    const r = await replaceFrom(tickets, host, { ...q, stack: q.stack.slice(0, i + 1) }, i, report, held, settled);
    if (r !== "all") return r;
  }
  settled.add(q.ticket.id);
  return "all";
}

// Un commentaire de l'orchestrateur sur la sous-tâche `i` de la pile, écrit une
// fois (sa première ligne fait foi). Un commentaire qui n'a pas pu s'écrire est un problème.
async function noteOnce(tickets: Connector, q: QaCandidate, i: number, report: TickReport, note: string): Promise<boolean> {
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    // Sa première ligne fait foi, de la note comme de ceux déjà écrits (une note à plusieurs lignes,
    // comme le détail d'un git, ne se comparait jamais telle quelle) ; la sous-tâche en est aussi.
    const first = note.split("\n", 1)[0];
    if (comments.some((c) => c.author === "orchestrator" && c.subtask === q.subtasks[i]!.id && c.text.split("\n", 1)[0] === first)) return true;
    await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: q.subtasks[i]!.id, text: `${note}\n` });
    return true;
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: note on ${q.subtasks[i]!.id}: ${message(e)}`);
    return false;
  }
}

// Renvoie une branche d'un ticket au rebase par un agent : la sous-tâche
// `stale` `ready` avec la raison `rebase`, puis le ticket en `dev`. La
// sous-tâche d'abord : un crash avant le ticket le laisse avec une sous-tâche pas
// finie, que la photographie remet en `dev`. `note` : le commentaire de
// l'orchestrateur (ce qui est vrai : pourquoi un agent), écrit une fois.
async function sendBack(tickets: Connector, q: QaCandidate, stale: number, report: TickReport, note: string): Promise<void> {
  const s = q.subtasks[stale]!;
  try {
    if (!(await noteOnce(tickets, q, stale, report, note))) return;
    await tickets.setSubtaskStatus({ id: s.id, status: "ready", reason: "rebase" });
    s.status = "ready";
    s.reason = "rebase";
    await tickets.setTicketStatus({ id: q.ticket.id, status: "dev" });
    q.ticket.status = "dev";
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: ${s.id} to rebase: ${message(e)}`);
  }
}

// La correspondance (commit de l'équipe, commit signé) que `forge ship` a donnée avec `shipped` et que le ticket
// garde : présentée à l'hôte, qui la vérifie entière et aligne les branches de l'équipe d'un dépôt, tout ou rien.
// Une liste dont le commit signé n'est pas encore dans le miroir d'origine attend le prochain tour (un seul mot
// dans le ticket) ; une liste que l'hôte refuse est réglée avec sa raison : la livraison suivante en donne une autre.
// Une branche qu'un exécuteur tient attend de même. Un hôte sans la capacité répond par une erreur : rien n'a bougé.
async function alignShipped(tickets: Connector, host: HostApi, report: TickReport): Promise<void> {
  let listed;
  try {
    listed = await tickets.listTickets({ status: ["human-review", "pr-review"] });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `alignments: ${message(e)}`);
    return;
  }
  for (const ticket of listed.tickets) {
    let comments;
    try {
      comments = (await tickets.listComments({ ticket: ticket.id })).comments;
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: ${message(e)}`);
      continue;
    }
    for (const [repository, lists] of pendingAlignments(comments)) {
      let out: AlignOutcome;
      try {
        out = await host.align(repository, lists.map(({ branch, pairs }) => ({ branch, pairs })));
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${ticket.id}: align ${repository}: ${e.message}`);
        continue;
      }
      const waiting = out.kind === "refused" && (out.reason === "not-in-mirror" || out.reason === "held");
      try {
        if (waiting) {
          const line = `[forge align] waiting: ${repository} ${out.kind === "refused" ? out.detail.replace(/\s+/g, " ").slice(0, 300) : ""}`;
          if (comments.at(-1)?.text.split("\n", 1)[0] !== line) {
            await tickets.addComment({ ticket: ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${line}\n` });
          }
          continue;
        }
        for (const l of lists) {
          const why = out.kind === "refused" ? `${out.reason}: ${out.detail}` : undefined;
          await tickets.addComment({
            ticket: ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null,
            text: alignSettledText(out.kind === "refused" ? "refused" : "done", repository, l.branch, signedTipOf(l), why),
          });
        }
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${ticket.id}: align note: ${message(e)}`);
      }
    }
  }
}

// Les tickets après leur QA, lus à part (la photographie ne tient que `dev` et
// `qa`). Un ticket qui attend une réponse n'est pas renvoyé ; une erreur de
// l'hôte est un problème, et rien ne change.
async function watchStacks(tickets: Connector, host: HostApi, report: TickReport, touched: Set<string>, held: Set<string>, settled: Set<string>, examHeld: Set<string>, exams: DueExam[], t: number): Promise<void> {
  let listed;
  try {
    listed = await tickets.listTickets({ status: ["human-review", "pr-review"] });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `stacks after QA: ${message(e)}`);
    return;
  }
  for (const ticket of listed.tickets) {
    let subtasks: Subtask[];
    let merged: Set<string>;
    try {
      // Les correctifs d'une revue déposée pendant un replacement ou une QA (T-26) :
      // le ticket est en revue, premier moment sûr ; créés une seule fois (la
      // revue est marquée créée), le ticket repasse `dev`.
      const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
      const waiting = pendingReviews(comments);
      if (waiting.length > 0) {
        await createPending(tickets, host, ticket, waiting);
        touched.add(ticket.id);
        continue;
      }
      subtasks = await tickets.listSubtasks({ ticket: ticket.id });
      if (askedByLive(subtasks, await tickets.listRequests({ ticket: ticket.id, open: true })).some(fromDeveloper)) continue;
      merged = mergedOf(comments);
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: ${message(e)}`);
      continue;
    }
    const watched = stacksToWatch([{ ticket, subtasks, merged, from: await stackedOn(tickets, ticket, true) }]);
    say(report, "ticket-invalid", ...watched.problems.filter((p) => !p.includes("QA comes with part 4")));
    for (const q of watched.candidates) {
      let states;
      try {
        states = await host.stack(q.stack);
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${q.ticket.id}: stack: ${e.message}`);
        continue;
      }
      const stale = staleIndex(states, q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, q.ticket)));
      if (stale < 0) {
        // Un ticket tenu sur la branche d'un ticket qui n'a pas repassé sa QA n'est pas dit vérifié.
        if (!(q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, q.ticket)))) await judgeAdvance(tickets, host, q, states[0], report, { touched, held, settled, examHeld, exams, t });
        continue;
      }
      touched.add(q.ticket.id);
      // La QA repasse toujours : le ticket retourne en `qa` AVANT le replacement, pour
      // qu'un arrêt au milieu ne laisse pas une pile à jour dans `human-review`, sans QA.
      // Interrompu, le tour suivant retrouve le ticket en `qa` et la pile à finir de replacer ;
      // si une branche va à un agent, `sendBack` le remet en `dev`.
      // La note d'abord, le statut ensuite : un statut posé sans note (un écrit qui échoue
      // entre les deux) laisserait le raccourci de la dispense croire la pile inchangée.
      try {
        const line = `[forge replay] ${q.ticket.id} goes back to QA: ${q.stack[stale]!.branch} is not on the tip of ${q.stack[stale]!.base}, the stack is replaced first.`;
        const { comments } = await tickets.listComments({ ticket: q.ticket.id });
        if (comments.at(-1)?.text.split("\n", 1)[0] !== line) {
          await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.subtasks[stale]!.id, text: `${line}\n` });
        }
        await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
        q.ticket.status = "qa";
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${q.ticket.id}: to qa: ${message(e)}`);
        continue;
      }
      await replaceFrom(tickets, host, q, stale, report, held, settled);
    }
  }
}

// Un ticket relu dont la base a seulement avancé et qui n'entre pas en conflit (T-56). L'hôte dit, en lecture
// seule, ce qui est arrivé depuis le point vérifié et si la pile en change un fichier :
// - aucun fichier en commun (cas 1) : rien ne se passe (ni mission, ni replacement, ni QA, le statut reste,
//   le ticket est affiché en retard) ; le point vérifié avance, par une note : une avance de plus ne regarde que
//   ce qui est arrivé depuis ;
// - des fichiers en commun (cas 2) : un examen court, en lecture seule, confié à un exécuteur (`recheck`), un
//   seul à la fois par ticket ; son verdict est lu au tour où il arrive (`onRecheckDone`) et appliqué ici :
//   « rien à faire » avance le point vérifié et laisse la raison à l'humain, « à replacer » (ou un verdict
//   absent, illisible) repasse le ticket en QA après le replacement, la QA recevant ce que l'agent a relevé ;
// - une base réécrite, un hôte qui ne sait pas répondre : le chemin d'avant, rien de plus.
// Le conflit de texte (cas 3) n'arrive jamais ici : `staleIndex` l'a déjà envoyé au replacement.
// Rien ici ne touche une dispense ni une preuve acquise : le code du ticket n'a pas changé.
export type DueExam = { q: QaCandidate; exam: Pick<Exam, "since" | "tip">; builtOn: string };
type Judging = { touched: Set<string>; held: Set<string>; settled: Set<string>; examHeld: Set<string>; exams: DueExam[]; t: number };

async function judgeAdvance(
  tickets: Connector, host: HostApi, q: QaCandidate, first: { behind: boolean; current: boolean; builtOn: string | null } | undefined, report: TickReport, j: Judging,
): Promise<void> {
  if (first === undefined || !first.behind || !first.current || first.builtOn === null) return;
  const base = q.stack[0]!;
  const builtOn = first.builtOn;
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    const exam = examOf(comments, base.base, builtOn);
    if (exam !== null) {
      // L'examen en cours n'est pas doublé ; rendu, son verdict s'applique.
      if (exam.result === null) {
        if (j.examHeld.has(q.ticket.id)) return;
        // T-71 : un examen qu'aucun exécuteur n'a pris dans RECHECK_MAX_MS (ou perdu) ne laisse pas le ticket en
        // revue sans jugement : le repli est le chemin d'aujourd'hui, comme un examen sans verdict.
        if (j.t - exam.at > RECHECK_MAX_MS) {
          await noteResult(tickets, q.ticket.id, "orchestrator", "none", "");
          const fresh = (await tickets.listComments({ ticket: q.ticket.id })).comments;
          return await applyExam(tickets, host, q, { ...exam, result: "none", reason: "" }, builtOn, fresh, report, j);
        }
        j.exams.push({ q, exam, builtOn });
        return;
      }
      return await applyExam(tickets, host, q, exam, builtOn, comments, report, j);
    }
    const since = verifiedPoint(comments, base.base, builtOn);
    const a = await host.arrived(base.repository, base.base, `agent/${q.top.id}`, since);
    // Une réponse de l'hôte, même sans avance, termine le silence noté : une erreur plus tard repart de zéro.
    if (unreachedAt(comments, base.base, builtOn) !== null) {
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: reachedText(q.ticket.id, base.base) });
    }
    if (!a.advanced || a.tip === since) return;
    if (a.sharedCount > 0) {
      // Le début de l'examen est écrit avant la mission : un tour rejoué le retrouve, sans en lancer un second.
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: startedText(q.ticket.id, base.base, since, a.tip, builtOn) });
      j.exams.push({ q, exam: { since, tip: a.tip }, builtOn });
      return;
    }
    await tickets.addComment({
      ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null,
      text: verifiedText(q.ticket.id, base.base, a.tip, builtOn, a),
    });
  } catch (e) {
    if (e instanceof HostError) {
      say(report, "host-error", `${q.ticket.id}: arrived: ${e.message}`);
      return await unreached(tickets, host, q, builtOn, report, j);
    }
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: verified point: ${message(e)}`);
  }
}

// T-71 : l'hôte ne sait pas dire ce qui est arrivé. Le premier silence est noté (le point de départ du délai) ; un
// silence qui dure plus de RECHECK_MAX_MS repasse le ticket par le replacement, le chemin d'aujourd'hui.
async function unreached(tickets: Connector, host: HostApi, q: QaCandidate, builtOn: string, report: TickReport, j: Judging): Promise<void> {
  const base = q.stack[0]!;
  try {
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    const since = unreachedAt(comments, base.base, builtOn);
    if (since === null) {
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: unreachedText(q.ticket.id, base.base, verifiedPoint(comments, base.base, builtOn), builtOn) });
      return;
    }
    if (j.t - since <= RECHECK_MAX_MS) return;
    j.touched.add(q.ticket.id);
    const line = `[forge replay] ${q.ticket.id} goes back to QA: the host could not say what arrived on ${base.base} for too long, the stack is replaced first.\n`;
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.top.id, text: line });
    await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
    q.ticket.status = "qa";
    await replaceFrom(tickets, host, q, 0, report, j.held, j.settled);
  } catch (e) {
    if (e instanceof HostError) return say(report, "host-error", `${q.ticket.id}: replace after arrived: ${e.message}`);
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: arrived stays silent: ${message(e)}`);
  }
}

// Le verdict d'un examen rendu, appliqué à la pile qu'il a regardée. Il ne peut que laisser le ticket où il
// est (rien à faire) ou le renvoyer en QA après le replacement : jamais avancer un ticket ni fermer une demande.
async function applyExam(
  tickets: Connector, host: HostApi, q: QaCandidate, exam: Exam, builtOn: string, comments: Comment[], report: TickReport, j: Judging,
): Promise<void> {
  const base = q.stack[0]!;
  if (exam.result === "nothing") {
    const text = nothingText(q.ticket.id, base.base, exam.tip, builtOn, exam.reason);
    // Le compte rendu de relecture d'abord (le même texte s'il y est déjà), la note ensuite : une note écrite
    // clôt l'examen, et la raison ne se perdrait plus.
    const review = reviewOf(comments);
    if (review !== null) {
      const body = withAttention(review.text, text.split("\n").filter((l) => !l.startsWith("Point: ")).join("\n"));
      if (body !== review.text) await tickets.addComment({ ticket: q.ticket.id, author: REPORT_AUTHOR, kind: "note", text: body });
    }
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text });
    return;
  }
  // « À replacer », ou aucun verdict lisible : le chemin d'aujourd'hui. La note d'abord, le statut ensuite.
  j.touched.add(q.ticket.id);
  const line = replaceText(q.ticket.id, base.base, exam.tip, exam.result === "none", exam.reason);
  if (comments.at(-1)?.text !== line) await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.top.id, text: line });
  await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
  q.ticket.status = "qa";
  await replaceFrom(tickets, host, q, 0, report, j.held, j.settled);
}

// Le résultat d'un examen, écrit une fois : après la dernière note `started` sans résultat. Un évènement
// rejoué, ou un examen déjà clos, n'écrit rien. Rend vrai si le résultat vient d'être écrit.
async function noteResult(tickets: Connector, ticket: string, executor: string, result: Result, reason: string): Promise<boolean> {
  const { comments } = await tickets.listComments({ ticket });
  const verdict = comments.reduce((n, c, i) => (c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? "") ? i : n), -1);
  const firstOf = (c: Comment) => (c.author === VERDICT_AUTHOR && c.kind === "note" ? c.text.split("\n", 1)[0] : "");
  let s = -1;
  for (let i = comments.length - 1; i > verdict; i--) if (firstOf(comments[i]!) === RECHECK_STARTED) { s = i; break; }
  if (s < 0 || comments.slice(s + 1).some((c) => firstOf(c) === RECHECK_RESULT)) return false;
  await tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: resultText(result, executor, reason) });
  return true;
}

// Un examen rendu (`done` d'une mission `recheck`) : son verdict est lu, borné, et noté ; sans verdict lisible, c'est
// « à replacer ». L'exécuteur est libéré. Rien d'autre : le ticket n'est touché qu'au tour de `watchStacks`.
async function onRecheckDone(tickets: Connector, host: HostApi, ev: DoneEvent, report: TickReport): Promise<void> {
  const v = parseVerdict(ev.report);
  await noteResult(tickets, ev.ticket, ev.executor, v === null ? "none" : v.verdict, v === null ? "" : v.reason);
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  if (holder?.mission?.kind === "recheck" && holder.mission.ticket === ev.ticket) await releaseRun(tickets, host, report, ev.executor, ev.ticket);
}

// Un examen n'est tenu que tant que son ticket attend dans une revue, et pas au-delà de RECHECK_MAX_MS : un
// ticket qui en est sorti (correctifs, annulation), ou un agent qui ne rend rien, libère l'exécuteur ; sans
// verdict, « à replacer ».
export const RECHECK_MAX_MS = 20 * 60_000;
async function settleRechecks(tickets: Connector, host: HostApi, executors: ExecutorStatus[], report: TickReport, t: number, held: Set<string>): Promise<void> {
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind !== "recheck") continue;
    try {
      const status = (await tickets.getTicket({ id: m.ticket })).status;
      if (status !== "human-review" && status !== "pr-review") {
        await releaseRun(tickets, host, report, ex.name, m.ticket);
        ex.mission = null;
        held.delete(m.subtask);
        continue;
      }
      // Un exécuteur en pause (l'humain l'a mis de côté) ne rend rien parce qu'il ne tourne pas : ce n'est pas un
      // examen en retard, donc pas de « à replacer » par expiration. Le ticket attend sa reprise ; l'humain
      // peut aussi demander le replacement (`forge ticket <id> replace`).
      if (ex.session === "paused") {
        say(report, "notice", `${m.ticket}: its recheck waits: ${ex.name} is paused; resume it, or ask for the replacement (forge ticket ${m.ticket} replace)`);
        continue;
      }
      // Le délai court depuis le lancement (la note `running`), pas depuis l'échéance : un examen en file n'est pas en retard.
      const started = (await tickets.listComments({ ticket: m.ticket })).comments.filter((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && [RECHECK_STARTED, RECHECK_RUNNING].includes(c.text.split("\n", 1)[0]!)).at(-1);
      if (started !== undefined && t - Date.parse(started.at) > RECHECK_MAX_MS) {
        await noteResult(tickets, m.ticket, ex.name, "none", "");
        await releaseRun(tickets, host, report, ex.name, m.ticket);
        ex.mission = null;
        // Libérée avant `watchStacks` : le replacement de ce tour ne la trouve plus tenue.
        held.delete(m.subtask);
      }
    } catch (e) {
      if (e instanceof HostError) { say(report, "host-error", `${m.ticket}: recheck on ${ex.name}: ${e.message}`); continue; }
      if (!local(e)) throw e;
      say(report, codeOf(e), `${m.ticket}: recheck on ${ex.name}: ${message(e)}`);
    }
  }
}

// Une sous-tâche garde sa raison `rebase` jusqu'à `done` : chaque statut que le
// tour écrit avant la repasse, sinon un rebase interrompu reviendrait en dev.
function keep(s: Subtask): { reason?: "rebase" } {
  return s.reason === "rebase" ? { reason: "rebase" } : {};
}

const heldOf = (q: QaCandidate, kind: "qa" | "recheck" = "qa"): HeldMission => ({
  kind, ticket: q.ticket.id, subtask: q.top.id, repository: q.top.repository, branch: `agent/${q.top.id}`, base: q.base,
});

// Assigne la QA d'un ticket : aucun statut ne change dans la base. Un refus
// de l'hôte devient un problème. Renvoie vrai si assignée.
// Les fichiers de brief d'un ticket encore dans le dossier des briefs, par ses
// liens. Des liens illisibles sont un problème du ticket, pas une panne du tour.
function briefsOf(store: string | null, ticket: string): string[] {
  if (store === null) return [];
  try {
    return readLinks(store, ticket).filter((l) => l.hash !== null).map((l) => l.path);
  } catch (e) {
    throw new ConnectorError(`${ticket}: brief links: ${message(e)}`);
  }
}

async function launchQa(
  tickets: Connector, host: HostApi, to: string, q: QaCandidate, report: TickReport, store: string | null, failed: Failed, notebook?: Notebook,
): Promise<boolean> {
  let mission: MissionSpec;
  try {
    const files = missionFiles(await tickets.readMission({ ticket: q.ticket.id }));
    const briefs = briefsOf(store, q.ticket.id);
    // Les questions du Pilote sont dans le fichier `answers` : seules celles des développeurs ici.
    // Sauf la réponse de forge à la question d'une sous-tâche annulée (sans objet) : pas une décision de l'humain ;
    // celle de l'humain (un changement de brief, par exemple) reste visible de la QA.
    const subtasks = await tickets.listSubtasks({ ticket: q.ticket.id });
    const cancelled = new Set(subtasks.filter((x) => x.status === "cancelled").map((x) => x.id));
    const answered = (await tickets.listRequests({ ticket: q.ticket.id })).filter((r) => r.answer !== null && fromDeveloper(r) && !(cancelled.has(r.subtask!) && answeredByForge(r)));
    // Les sous-tâches rendues sans objet, avec leur raison : la QA vérifie que le code tient ce qu'elles demandaient.
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    const noObject = noObjectsOf(comments);
    const ships = toShip(subtasks, mergedOf(comments));
    // Ce que l'examen d'un ticket relu a relevé (T-56), cité : la QA le reçoit comme donnée.
    const finding = findingOf(comments);
    mission = { ...heldOf(q), instruction: qaInstruction(q, { answered, files, briefs, noObject, notebook: notebook?.list(q.ticket.id) ?? [], finding }), files, briefs, ships };
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: qa: mission files: ${message(e)}`);
    return false;
  }
  let cleared: string[] = [];
  try {
    cleared = (await host.assign(to, mission))?.cleared ?? [];
  } catch (e) {
    if (e instanceof HostTimeout) failed.add(unansweredBy(to));
    if (e instanceof HostError && isReadRefusal(e.message)) failed.readRefusal(to); // voir l'assign d'une sous-tâche
    else if (e instanceof HostError && isPrepareFailure(e.message)) failed.fault(to, e.message);
    else say(report, refusalCode(e), `${q.ticket.id}: assign its QA to ${to}: ${describe(e)}`);
    return false;
  }
  failed.succeeded(to);
  await openRunOf(tickets, report, q.ticket.id, mission.subtask, to, "qa");
  return true;
}

// Assigne l'examen d'un ticket relu : lecture seule, aucune fiche de branche, rien de copié dans le miroir.
// Aucun passage (run) n'est ouvert : un examen ne prouve aucune vérification. Un refus de l'hôte devient un problème.
async function launchRecheck(tickets: Connector, host: HostApi, to: string, e: DueExam, report: TickReport, failed: Failed): Promise<boolean> {
  const { q } = e;
  let mission: MissionSpec;
  try {
    const files = missionFiles(await tickets.readMission({ ticket: q.ticket.id }));
    mission = { ...heldOf(q, "recheck"), instruction: recheckInstruction(q, { base: q.stack[0]!.base, since: e.exam.since, tip: e.exam.tip, files }), files, briefs: [] };
  } catch (err) {
    if (!local(err)) throw err;
    say(report, codeOf(err), `${q.ticket.id}: recheck: mission files: ${message(err)}`);
    return false;
  }
  try {
    await host.assign(to, mission);
  } catch (err) {
    if (err instanceof HostTimeout) failed.add(unansweredBy(to));
    if (err instanceof HostError && isPrepareFailure(err.message)) failed.fault(to, err.message);
    else say(report, refusalCode(err), `${q.ticket.id}: assign its recheck to ${to}: ${describe(err)}`);
    return false;
  }
  failed.succeeded(to);
  // Le lancement, pour le délai de l'examen ; une note qui ne s'écrit pas retarde seulement le délai.
  try {
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${RECHECK_RUNNING}\nBy: ${to}\n` });
  } catch (err) {
    if (!local(err)) throw err;
    say(report, codeOf(err), `${q.ticket.id}: recheck: running note: ${message(err)}`);
  }
  return true;
}
