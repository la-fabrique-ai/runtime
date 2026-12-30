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
// `merge-ticket`), et les commentaires des pairs qu'il importe de GitHub
// (`peer-comments`, plan 3e), et les gestes d'un écran sur un ticket qu'il
// prépare (#240, lot 4), qu'aucun client du canal du Pilote ne peut envoyer. Sa socket est
// en 600 à l'utilisateur de l'orchestrateur : seul l'hôte, qui lance le client
// sous cet utilisateur, l'atteint. Aucun verbe ne pose un statut par son nom.
import { chmodSync, chownSync, lstatSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import type { Socket } from "node:net";
import type { Connector } from "../tickets/connector.ts";
import { PILOT_DRAFTS_CAPABILITY, isDraftId } from "../../../../shared/src/container-api/drafts.ts";
import { HostError, type HostApi } from "./host-client.ts";
import { stageAndState, stageFields } from "../../../../shared/src/ticket/stage-state.ts";
import { readTicketSensitivity, type ReadSensitivity } from "../../../../shared/src/container-api/qa-tour.ts";
import { tourOf, tourStateOf } from "../../../../shared/src/ticket/tour.ts";
import { checkDependsOn, isRetained, waitLines } from "../../../../shared/src/ticket/depends.ts";
import { ConnectorError, ConnectorNotFound, isBranchBase, isExecutorName, isGesture, isGitRef, isLabel, isQuestionType, isRepoName, isSeq, isSubtaskId, isTicketId, live, OPTION_NAMES, QUESTION_TYPES, type Subtask, TICKET_STATUSES, TICKET_TITLE_MAX } from "../../../../shared/src/ticket/model.ts";
import type {
  Comment, OptionName, Preparation, PreparationPhase, Request, Revision, RevisionFile, SplitItem, Ticket, TicketOptions, TicketStatus,
} from "../../../../shared/src/ticket/model.ts";
import {
  answersText,
  changeLine,
  FORGE_NOTE_AUTHOR,
  hasForgeNote,
  HUMAN_AUTHOR,
  humanWrites,
  isHumanText,
  isReady,
  lastRevision,
  pilotState,
  QUESTION_ASKED_MARK,
  questionsOf,
  SPEC_WITHOUT_QUESTION_MARK,
  SPEC_WITHOUT_QUESTION_NOTICE,
  splitText,
} from "../../../../shared/src/ticket/preparation.ts";
import { REVIEW_DEPOSITS_MAX, reviewDepositLine, reviewDepositsSince } from "../../../../shared/src/ticket/review-deposits.ts";
import { addFix, applyReview, noteUnmarked, replayMarks, resolveFixed } from "./fixes.ts";
import {
  pilotOwes,
  pilotWithRank,
} from "../../../../shared/src/ticket/preparation.ts";
import { pilotPass, queueLines, resetAllAsks, resetAsks } from "./pilot-line.ts";
import { pilotQueue, rankOf } from "../../../../shared/src/ticket/pilot-queue.ts";
import { gaveUpOf } from "../../../../shared/src/ticket/pilot-asks.ts";
import { fixesWait, receivedText, refusedText, discardedText, refusedReviews, discardedReviews, discardedLine, FIXES_MAX, reviewBoundsError, reviewsOf, pendingFixCount, pendingReviews, REVIEW_AUTHOR } from "../../../../shared/src/ticket/deposit.ts";
import { verifiedPoint } from "./advance.ts";
import { gestureText, type Reread } from "./reread.ts";
import { REPORT_AUTHOR, reviewOf, withAttention } from "../../../../shared/src/ticket/review.ts";
import { lastRound, lastRoundLines } from "../../../../shared/src/ticket/last-round.ts";
import { heldCause, heldForHuman, heldReason, lastVerdict, qaPasses, reviewSeen, VERDICT_AUTHOR } from "../../../../shared/src/ticket/verdicts.ts";
import { RELAUNCH_CLOSE, RELAUNCH_MAX, RELAUNCH_OPEN, relaunchesOf, relaunchNote } from "../../../../shared/src/ticket/relaunch.ts";
import { fixesOf } from "./fix-groups.ts";
import { writeAcceptedPrTexts } from "./accept-texts.ts";
import { acceptableEarly, awaitsDossier, heldNotAccepted, acceptanceNote, acceptancesOf, stoppedNote, acceptedObservations, acceptedPrText, acceptedReviewNote, defectsOfVerdict, securityFirst } from "../../../../shared/src/ticket/accept.ts";
import { notAppliedText, type NotAppliedReason } from "../../../../shared/src/ticket/brief-options-note.ts";
import { chainOfBriefs, optionEntriesOf, optionsOfBriefs, tickedOfBriefs } from "../../../../shared/src/ticket/brief-options.ts";
import { AUTO_APPROVER, approvalOf, approvalOption, optionsList } from "../../../../shared/src/ticket/approval.ts";
import { awaitsAndSince, awaitsOf, FORGE_ANSWERER, fromDeveloper, lastStep, shipText, waitingSince } from "../../../../shared/src/ticket/waiting.ts";
import { activeSubtask, askedByLive, finished, RANK, RuleError, stacksToWatch } from "./rule.ts";
import { DELIVERED, PASSED_QA, candidateBranch, resumedFrom, stackedOn, waitsOf } from "./waits.ts";
import { missionRank, planPass, type PassWork } from "./pass-plan.ts";
import { passedTickets } from "../../../../shared/src/ticket/pass.ts";
import { effectivePriorities } from "../../../../shared/src/ticket/effective-priority.ts";
import type { ExecutorStatus } from "../../../../shared/src/container-api/missions.ts";
import { cancelledReasonOf, cancelledText, keptCommitsText, KEPT_COMMITS_MARK } from "../../../../shared/src/ticket/review.ts";
import { stackOf } from "../../../../shared/src/ticket/model.ts";
import { applyPlan, checkDiscard, discardWarning, requireSubtaskText } from "./plan-apply.ts";
import { changesStack, fatesOf, FatesError, replayPlan, type FatePlan } from "./plan-fates.ts";
import { allMerged, branchInBase, releaseQa, retireMerged, type PrRead } from "./merge-learned.ts";
import { resumeCancelled, resumedView, ResumeError } from "./resume.ts";
import { briefChangeOf, briefChangeText, isBriefChange } from "./brief-change.ts";
import { COMMITS_MAX, commitsOf, leftoverOf, leftoverText, type Leftover, mergedOf, mergedText, provenOf } from "../../../../shared/src/ticket/merged.ts";
import { CLOSE_REASONS, CLOSE_STATES, closedText, closedOf, isClosedNoted, prsToClose, type CloseReason, type CloseState } from "../../../../shared/src/ticket/pr-closing.ts";
import { ALIGN_LISTS_MAX, alignListText, alignListsOf, parseAlignList, type AlignList } from "../../../../shared/src/ticket/aligned.ts";
import { isAddedNote } from "../../../../shared/src/ticket/follow-up.ts";
import { entryFrom } from "../../../../shared/src/ticket/notebook.ts";
import { NOTEBOOK_KINDS, OBSERVATION_FILES_MAX, OBSERVATION_FILE_MAX, OBSERVATION_TEXT_MAX, OBSERVATION_TITLE_MAX, type NotebookKind } from "../../../../shared/src/container-api/missions.ts";
import type { Notebook } from "./notebook.ts";
import type { ColumnsReply } from "../studio/brief-columns.ts";
import type { ConsolidationControl } from "./consolidation-start.ts";
import { CONSOLIDATE_FAILURES_MAX } from "./consolidation-start.ts";
import { pendingOf } from "./consolidation.ts";
import { COMMIT, previewedText } from "../../../../shared/src/ticket/previewed.ts";
import { emptyRepo, noBranch } from "../../../../shared/src/ticket/base-messages.ts";
import { problemText, type Problem } from "./problems.ts";
import {
  BRIEF_PATH_BYTES, hashBrief, isBriefPath, isSetName, readLinks, setTotals, splitStorePath, type BriefLink,
} from "../../../../shared/src/ticket/brief-links.ts";

// `briefs` : le dossier des briefs (spec des briefs, §6.1) ; absent ou null,
// les verbes des briefs répondent `no brief store`.
// `host` : l'API de l'hôte (qui tient quoi, la pile) ; absente ou null, les verbes qui la lisent
// répondent `the host does not answer`.
// `retry` : oublie les attentes d'un ticket (ticket.retry), rend leur nombre ;
// seul le canal réservé le sert.
// `studioSync` : une passe du pont du Studio tout de suite, attendue un temps
// borné (forge start) ; absente, aucun pont n'est configuré.
export type ChannelDeps = {
  tickets: Connector; problems: () => Problem[]; mirrorWaits?: () => Map<string, string>; log: (line: string) => void; briefs?: string | null; host?: HostApi | null;
  retry?: (ticket: string) => number | Promise<number>;
  // Le carnet (T-113) : le canal de l'humain le lit ; les deux y déposent (le Pilote, une entrée de la revue de l'humain).
  notebook?: Notebook;
  // T-128.3 : la demande « Consolider maintenant », les échecs de suite (le canal de l'humain seulement).
  consolidation?: ConsolidationControl;
  studioSync?: () => Promise<{ done: boolean; problems: string[] }>;
  // Écrire les valeurs de colonne d'un brief rangé dans une base du Studio (brief-columns.ts) ; absente, aucun pont n'est configuré.
  briefColumns?: (set: unknown, path: unknown, values: unknown, expect?: unknown) => Promise<ColumnsReply>;
};
// Un refus dit son code (#240, lot 4 ; le protocole d'un écran) : `phase`, hors de
// sa phase ; `stale`, sur une version ou une révision qui n'est plus la dernière
// (`current`) ; `not-found`, ce que la base n'a pas ; `refused`, ce que le canal
// vérifie avant d'écrire ; `connector`, un échec de la base ou de son adaptateur,
// qui peut venir après l'écriture. Seule `internal error` n'en a pas.
export type RefusalCode = "phase" | "stale" | "not-found" | "refused" | "connector";
export type ChannelReply = { ok: true; [k: string]: unknown } | { ok: false; error: string; code?: RefusalCode; current?: number };

// Des plafonds contre un client emballé : une ligne, un fichier de mission (la
// limite de la base Markdown), tout autre texte.
export const CHANNEL_LINE_MAX = 2_097_152;
export const CHANNEL_FILE_MAX = 1_048_576;
export const CHANNEL_TEXT_MAX = 65_536;
const LINE_TIMEOUT_MS = 10_000;

class ChannelError extends Error {
  readonly code: RefusalCode | undefined;
  readonly current: number | undefined;
  constructor(message: string, code?: RefusalCode, current?: number) {
    super(message);
    this.code = code;
    this.current = current;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Les deux jeux de verbes : celui du Pilote, celui de l'humain (canal réservé).
export type ChannelVerbs = "pilot" | "human";
type VerbSet = Record<string, { need: string[]; may?: string[] }>;

// Les gestes de l'humain, depuis sa machine par l'hôte.
const HUMAN_VERBS: VerbSet = {
  // `alignments` (T-74.3, facultatif) : la correspondance (commit de l'équipe, commit signé) de chaque branche livrée, gardée dans le ticket.
  shipped: { need: ["id", "prs"], may: ["alignments"] },
  "peer-comments": { need: ["id", "comments"] },
  "brief-changed": { need: ["id", "change", "paths"] },
  // Les valeurs de colonne d'un brief rangé dans une base du Studio : réservé à l'humain, ni le Pilote ni un exécuteur n'ont ce verbe.
  "brief-columns": { need: ["set", "path", "values"], may: ["expect"] },
  // La décision de l'humain sur un brief changé (T-146) : continuer, demander une nouvelle version de la spec ou du plan, ou annuler.
  "decide-brief": { need: ["id", "decision"], may: ["by", "file", "revision", "text", "gesture"] },
  cancel: { need: ["id"] },
  // Ajouter ou retirer un ticket attendu (T-12), tant que `id` n'est pas lancé.
  "depends-add": { need: ["id", "on"], may: ["by"] },
  "depends-remove": { need: ["id", "on"], may: ["by"] },
  answer: { need: ["id", "request", "text"] },
  // `commits` (T-28) : le commit de fusion de chaque sous-tâche fusionnée, que lit l'orchestrateur pour savoir que le miroir a la fusion.
  "pr-states": { need: ["id", "merged"], may: ["commits", "prs"] },
  // T-221 : le résultat du poste sur les pull requests sans objet qu'il devait fermer (`closed`: [{subtask, state, reason}]) ; accepte un ticket terminé ou annulé.
  "pr-closed": { need: ["id", "closed"] },
  // Le commit que l'humain a vu en aperçu, que forge ship compare (spec de l'aperçu, §6.3).
  previewed: { need: ["id", "commit", "repository"] },
  retry: { need: ["id"] },
  // T-72 : « ce ticket est fusionné », dans tout état ; sans `confirm` une lecture qui dit ce que le geste défait.
  "merge-ticket": { need: ["id"], may: ["confirm", "by", "word"] },
  // T-134 : l'option « enchaîner » d'un ticket (`chain` : vrai la pose, faux la retire), en deux temps comme `merge-ticket` ;
  // sans `confirm` une lecture qui dit ce que le geste change. Réservé à l'humain : ni le Pilote ni un exécuteur n'ont ce verbe.
  "chain-ticket": { need: ["id", "chain"], may: ["confirm", "by"] },
  // T-134 : « faire passer maintenant » (`pass` : vrai pose la marque, faux la retire), en deux temps ; sans `confirm` une lecture
  // qui dit quelle mission le geste interromprait, de quel ticket, ou qu'il attendra. Réservé à l'humain, avec son auteur :
  // ni le Pilote ni un exécuteur n'ont ce verbe (le verbe `priority` du Pilote n'interrompt rien).
  "pass-ticket": { need: ["id", "pass"], may: ["confirm", "by"] },
  // T-145 : mettre un ticket en pause et le reprendre. Réservés à l'humain, avec leur auteur : ni le Pilote ni un exécuteur
  // n'ont ces verbes (le jeu `VERBS` du Pilote ne les porte pas, l'API de l'hôte pour un exécuteur non plus).
  "pause-ticket": { need: ["id"], may: ["by"] },
  "resume-ticket": { need: ["id"], may: ["by"] },
  // T-146 : l'humain retire sa demande de changement d'un ticket parti (les transitions reprennent). Réservé à l'humain, avec son auteur.
  "withdraw-change": { need: ["id"], may: ["by"] },
  // T-146 : l'humain reprend un ticket annulé (`id`) : un nouveau ticket relié, parti des branches de l'ancien, spec et plan à approuver.
  "resume-cancelled": { need: ["id", "gesture"], may: ["by"] },
  // T-155 : « relancer avec une consigne », sur un ticket « à vous » après trois refus de la QA. Réservé à l'humain, avec son
  // auteur : ni le Pilote, ni un exécuteur, ni la QA, ni une option n'ont ce verbe (le jeu `VERBS` ne le porte pas).
  "relaunch-ticket": { need: ["id", "text"], may: ["by"] },
  // T-155 : « accepter malgré le refus », sur un ticket « à vous » dont la QA a refusé. Réservé à l'humain, avec son auteur : ni le
  // Pilote, ni un exécuteur, ni la QA, ni une option n'ont ce verbe. Sans `confirm`, une lecture (le verdict et les défauts) ;
  // avec, `verdict` (l'évènement accepté, qui doit être le dernier) est exigé.
  "accept-refusal": { need: ["id"], may: ["verdict", "confirm", "by"] },
  // T-48 : l'humain annule une sous-tâche, en cours ou non, avec sa raison ; `confirm` quand d'autres sont posées dessus.
  "cancel-subtask": { need: ["id", "subtask", "reason"], may: ["confirm", "by"] },
  // T-56 : l'humain demande le replacement d'un ticket relu en retard (replacement, puis QA).
  replace: { need: ["id"], may: ["by"] },
  // Une passe du Studio maintenant (forge start) : aucun ticket visé.
  "studio-sync": { need: [] },
  // T-161.2 : un passage tout de suite de la règle des lignes au Pilote (le geste de l'humain ne tape plus lui-même), et la relance
  // du Pilote (`forge pilot --fresh`) : le compte des lignes sans dépôt repart de zéro. Aucun ticket visé, aucun texte.
  "pilot-pass": { need: [] },
  "pilot-relaunched": { need: [] },
  // Les gestes d'un écran sur un ticket qu'il prépare (spec du lot 4, §6). `by` :
  // le nom que l'écran donne, gardé où l'enregistrement a sa place (décision 91).
  prepare: { need: ["id"], may: ["by"] },
  note: { need: ["id", "text", "gesture"], may: ["by"] },
  tell: { need: ["id", "text", "gesture"], may: ["by"] },
  // T-145 : le commentaire de l'humain, à toute étape (il remplace `note` et `tell`, qui restent reçus pour un poste ancien).
  // Un seul genre : `detail`, que le Pilote lit (`inbox`) ; ni le Pilote ni un exécuteur n'ont ce verbe.
  "comment-ticket": { need: ["id", "text", "gesture"], may: ["by"] },
  "spec-request": { need: ["id"], may: ["by"] },
  "request-change": { need: ["id", "file", "revision", "text", "gesture"], may: ["by"] },
  // `discard`, `confirm` (T-146) : après le départ, les sous-tâches à refaire qui repartent de leur base, et le oui qu'elles demandent.
  approve: { need: ["id", "file", "revision"], may: ["by", "discard", "confirm"] },
  // Lancer (T-133) : le geste qui crée la pile et fait partir le ticket. Approuver le plan ne crée rien.
  launch: { need: ["id"], may: ["by"] },
  // Cocher ou décocher une option du ticket (T-133) : seul l'humain, jamais le Pilote ni un exécuteur.
  option: { need: ["id", "option", "on"], may: ["by"] },
  // Le carnet (T-113) : l'humain le lit, seul ; le Pilote n'a aucun verbe de lecture (voir `notebook-add` plus bas).
  notebook: { need: [], may: ["offset", "limit"] },
  // T-128.3 : « Consolider maintenant » : la consolidation du carnet prend le premier exécuteur libre (au moins une observation en attente).
  consolidate: { need: [] },
  // Créer un ticket depuis un écran (décisions 96 et 97) : aucun id, le geste le reconnaît.
  new: { need: ["title", "text", "gesture", "repository"], may: ["base", "by"] },
};
// `cancel` et `retry` prennent le nom d'un écran sans le garder (décision 98).
HUMAN_VERBS.cancel = { need: ["id"], may: ["by"] };
HUMAN_VERBS.retry = { need: ["id"], may: ["by"] };
// Changer la priorité d'un ticket (spec T-15) : même verbe pour l'humain et le Pilote.
HUMAN_VERBS.priority = { need: ["id", "priority"], may: ["by"] };
// `answer` répond aussi à une question du Pilote : par un texte ou sa proposition
// (`accept`), sur la révision que l'écran a vue.
HUMAN_VERBS.answer = { need: ["id", "request"], may: ["text", "accept", "revision", "by"] };

// Les champs de chaque verbe : obligatoires, puis facultatifs.
const VERBS: VerbSet = {
  tickets: { need: [], may: ["status"] },
  ticket: { need: ["id"] },
  mission: { need: ["id"] },
  problems: { need: [] },
  open: { need: ["id"] },
  comment: { need: ["id", "text"] },
  "create-fixes": { need: ["id", "fixes"] },
  // Écarter une revue refusée (T-45) : elle disparaît des lectures de l'humain ; T-63 : `reason` dit pourquoi,
  // et l'humain lit ce qui a été retiré dans le ticket et dans le compte rendu de relecture.
  "discard-fixes": { need: ["id", "review", "reason"] },
  "create-ticket": { need: ["from", "title", "text"], may: ["priority", "on"] },
  // Une entrée au carnet pour un point non bloquant de la revue de l'humain (T-113) : le Pilote écrit, ne lit jamais.
  "notebook-add": { need: ["id", "kind", "title", "text"], may: ["files"] },
  priority: { need: ["id", "priority"] },
  "create-tickets": { need: ["tickets"] },
  // Les tickets que `id` attend (T-12) : la liste complète, qui remplace l'ancienne.
  "set-depends-on": { need: ["id", "on"] },
  "link-briefs": { need: ["id", "briefs"] },
  "write-brief": { need: ["set", "path", "text"] },
  // Le brouillon d'un NOUVEAU brief (T-262) : le Pilote l'écrit (`id` : celui que l'hôte a rendu ; sans `id`, un brouillon neuf), dit qu'il
  // attend une réponse, ou qu'il a fini. Aucun verbe ne dépose un brief, ne supprime un brouillon ni ne crée un ticket : ce sont les gestes
  // de l'humain, par le protocole du poste, jamais ceux du Pilote.
  "write-draft": { need: ["title", "text"], may: ["id"] },
  "ask-draft": { need: ["id"] },
  "finish-draft": { need: ["id"] },
  // Sur un ticket préparé sur un écran (spec du lot 4, §5).
  inbox: { need: ["id"] },
  ask: { need: ["id", "questions"] },
  "end-interview": { need: ["id"] },
  "propose-spec": { need: ["id", "text", "note"] },
  ack: { need: ["id"] },
  "propose-split": { need: ["id", "subtasks", "note"] },
};
// Les bornes d'un jeu (spec des briefs, §6.1), que l'écriture du Pilote respecte aussi.
const SET_FILES_MAX = 5000;
const SET_BYTES_MAX = 209_715_200;
// Le plafond d'une requête de l'API de l'hôte (host/src/container-api/limits.ts, REQUEST_MAX) :
// ce dossier n'importe pas l'API.
const HOST_REQUEST_MAX = 2_097_152;
const TICKETS_MAX = 50;
const BRIEFS_MAX = 50;
const STACK_MAX = 50;
const TITLE_MAX = TICKET_TITLE_MAX;

const NO_PRIORITY = "the ticket manager's adapter does not take priority changes: change the priority in the ticket manager itself";

// La priorité d'un ticket : un entier de 0 (aucune) à 4 (1, la plus urgente) ; absente, 0.
type Priority = 0 | 1 | 2 | 3 | 4;
function priorityOf(v: unknown, at: string): Priority {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 4) throw new ChannelError(`${at}: priority must be an integer from 0 (none) to 4 (1 the most urgent)`, "refused");
  return v as Priority;
}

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

function linkPaths(store: string | null | undefined, id: string): string[] {
  if (store === undefined || store === null) return [];
  try {
    return readLinks(store, id).map((b) => b.path);
  } catch (e) {
    if (e instanceof ConnectorError) return [];
    throw e;
  }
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
type NewTicket = { title: string; text: string; repository: string; base: string | null; priority: Priority; links: BriefLink[]; on: string[] };

function newTickets(dir: string, v: unknown): NewTicket[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > TICKETS_MAX) {
    throw new ChannelError(`create-tickets: tickets must be a list of 1 to ${TICKETS_MAX} tickets`);
  }
  return v.map((x, i) => {
    const at = `create-tickets: ticket ${i + 1}`;
    const keys = ["title", "text", "repository", "base", "briefs", "priority", "on"];
    if (!isObj(x) || Object.keys(x).some((k) => !keys.includes(k))) throw new ChannelError(`${at} must be {title, text, repository, base?, briefs, priority?, on?}`);
    if (typeof x.title !== "string" || x.title.trim() === "" || /[\r\n]/.test(x.title) || Buffer.byteLength(x.title, "utf8") > TITLE_MAX) {
      throw new ChannelError(`${at}: title must be one line of at most ${TITLE_MAX} bytes`);
    }
    if (!isRepoName(x.repository)) throw new ChannelError(`${at}: repository must be a repository name`);
    const base = x.base ?? null;
    // Une pile d'un autre ticket (stack:) vient avec la partie 4.
    if (base !== null && (!isBranchBase(base) || base.startsWith("stack:"))) throw new ChannelError(`${at}: base must be a branch name`);
    const priority = x.priority === undefined ? 0 : priorityOf(x.priority, at);
    return { title: x.title, text: text(x.text, `${at}: text`), repository: x.repository, base, priority, links: briefLinks(dir, x.briefs, at, 1), on: dependsList(x.on, at) };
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

// Les verbes du brouillon (T-262) : l'hôte seul l'écrit, sous `.forge/drafts/<identifiant>/`. Le Pilote ne donne jamais un chemin ni un
// nom de fichier : l'identifiant que l'hôte a rendu, validé par sa forme, ou rien pour un brouillon neuf. Le texte est un texte d'agent :
// ses bornes et le contrôle des secrets sont ceux de l'hôte, qui refuse sans masquer. Le journal garde l'identifiant, jamais le texte.
function draftHost(d: ChannelDeps, verb: string): HostApi & Required<Pick<HostApi, "writeDraft" | "markDraft">> {
  const host = hostOf(d);
  if (host.writeDraft === undefined || host.markDraft === undefined || !(host.capabilities?.() ?? []).includes(PILOT_DRAFTS_CAPABILITY)) {
    throw new ChannelError(`${verb}: the host does not know drafts (an older host): update the host, then write the brief again; nothing was written`);
  }
  return host as HostApi & Required<Pick<HostApi, "writeDraft" | "markDraft">>;
}

async function viaHost<T>(verb: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new ChannelError(`${verb}: the host refused: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function writeDraft(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const host = draftHost(d, "write-draft");
  const id = req.id === undefined ? null : req.id;
  if (id !== null && !isDraftId(id)) throw new ChannelError("write-draft: id must be the identifier the host gave for the draft (leave it out for a new draft)");
  const title = line(req.title, "write-draft: title");
  const body = text(req.text, "write-draft: text", CHANNEL_FILE_MAX);
  const request = Buffer.byteLength(JSON.stringify({ op: "draft-write", id, title, text: body }), "utf8");
  if (request > HOST_REQUEST_MAX) {
    throw new ChannelError(`write-draft: the draft is too large to send to the host (${request} bytes once encoded, at most ${HOST_REQUEST_MAX}): ` +
      "fewer quotes, backslashes or control characters, or a shorter text");
  }
  const r = await viaHost("write-draft", () => host.writeDraft(id, title, body));
  d.log(`write-draft ${r.id}: ${Buffer.byteLength(body, "utf8")} bytes, revision ${r.revision}`);
  return { ok: true, id: r.id, revision: r.revision, state: r.state };
}

async function markDraft(d: ChannelDeps, req: Obj, verb: "ask-draft" | "finish-draft"): Promise<ChannelReply> {
  const host = draftHost(d, verb);
  if (!isDraftId(req.id)) throw new ChannelError(`${verb}: id must be the identifier the host gave for the draft`);
  const state = verb === "ask-draft" ? "asking" : "ready";
  const r = await viaHost(verb, () => host.markDraft(req.id as string, state));
  d.log(`${verb} ${r.id}: ${r.state}`);
  return { ok: true, id: r.id, revision: r.revision, state: r.state };
}

// Les tickets d'une importation (spec des briefs, §6.3). Rejouée après une
// interruption, elle ne crée que ce qui manque : un ticket du même titre et des
// mêmes liens est repris ; un ticket `todo` du même titre, du même texte et du
// même dépôt, sans fichier de liens (créé, ses liens pas encore écrits), reçoit
// ses liens ; jamais un ticket créé par un écran (`gesture`, décision 96).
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
  for (const it of items) if (it.on.length > 0) await checkNewDepends(d, it.on, "create-tickets");
  const all = (await d.tickets.listTickets({})).tickets;
  const ids: string[] = [];
  let created = 0;
  const fresh: { id: string; links: BriefLink[] }[] = [];
  for (const [i, it] of items.entries()) {
    const sameTitle = all.filter((t) => t.title === it.title && !ids.includes(t.id));
    const linked = sameTitle.find((t) => samePaths(readLinks(dir, t.id), it.links));
    const orphan = linked ?? sameTitle.find((t) => t.gesture === null && readLinks(dir, t.id).length === 0 && t.status === "todo" &&
      t.description === it.text && t.repositories.length === 1 && t.repositories[0]!.name === it.repository);
    if (orphan !== undefined) {
      if (linked === undefined) await writeLinksBy(host, orphan.id, it.links);
      if (it.on.length > 0) await writeDependsOn(d, orphan.id, it.on, "create-tickets");
      ids.push(orphan.id);
      continue;
    }
    const t = await d.tickets.createTicket({
      title: it.title, description: it.text, priority: it.priority, repositories: [{ name: it.repository, base: bases[i]! }],
    });
    await writeLinksBy(host, t.id, it.links);
    if (it.on.length > 0) await writeDependsOn(d, t.id, it.on, "create-tickets");
    fresh.push({ id: t.id, links: it.links });
    all.push(t);
    ids.push(t.id);
    created += 1;
  }
  // Les options des briefs passent aux tickets de cet appel, ensemble, puis sont retirées (T-139).
  await applyBriefOptions(d, fresh);
  // Puis chaque ticket de l'appel s'ouvre, dans l'ordre de la liste (T-217) : après ses liens, ses attentes et ses options.
  for (const id of ids) await openFromBrief(d, id);
  d.log(`create-tickets: ${created} created, ${ids.length - created} already there`);
  return { ok: true, tickets: ids };
}

// Un ticket né d'un brief s'ouvre à sa création (T-217) : le brief est la demande. Préparation en `interview` (ouverte par
// l'orchestrateur, jamais `forge-auto`), puis statut `spec` ; rejoué, il ne change rien, et il reprend une coupure entre les deux.
// Seuls les tickets de l'appel (ils viennent d'avoir leurs liens) passent ici ; un ticket plus avancé n'est pas touché.
async function openFromBrief(d: ChannelDeps, id: string): Promise<void> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  if (t.status !== "todo" && t.status !== "spec") return;
  if (await tickets.getPreparation({ ticket: id }) === null) {
    await tickets.setPreparation({ ticket: id, phase: "interview", openedBy: "orchestrator" });
  }
  if (t.status === "todo") await tickets.setTicketStatus({ id, status: "spec" });
  d.log(`create-tickets ${id}: preparation opened, interview`);
}

// Les options que l'envoi des briefs a posées (T-133, `forge briefs push`) passent aux tickets créés depuis eux par cet appel,
// avec leur auteur et leur heure : c'est l'humain qui les a cochées à l'envoi, le Pilote ne fait que créer. Elles valent une
// fois (T-139) : tous les tickets de l'appel les reçoivent, puis l'hôte (seul à écrire le dossier des briefs) retire les
// entrées ; un ticket créé plus tard depuis le même brief n'en reçoit rien. Retirées d'abord : si l'hôte ne le fait pas,
// aucune option n'est passée (le ticket se prépare par les gestes, le journal le dit). Un adaptateur qui ne garde pas les
// options les perd, et le journal le dit.
async function applyBriefOptions(d: ChannelDeps, tickets: { id: string; links: BriefLink[] }[]): Promise<void> {
  if (tickets.length === 0) return;
  try {
    // Tout se lit avant de retirer.
    const found = tickets.map(({ id, links }) => {
      const said = (m: string) => d.log(`create-tickets ${id}: ${m}`);
      const paths = links.map((l) => l.path);
      return {
        id, said, chain: chainOfBriefs(store(d), paths, said), options: optionsOfBriefs(store(d), paths, said), entries: optionEntriesOf(store(d), paths),
        ticked: tickedOfBriefs(store(d), paths),
      };
    });
    // Une option cochée que le texte du brief ne porte plus (réécrit depuis le clic) n'est jamais posée : la note le dit (T-251.2).
    const rewritten = async ({ id, options, ticked }: (typeof found)[number]) =>
      noteNotApplied(d, id, ticked.filter((o) => options[o] === undefined), "rewritten");
    const entries = found.flatMap((f) => f.entries).filter((e, i, all) => all.findIndex((x) => x.set === e.set && x.name === e.name) === i);
    let blocked: NotAppliedReason | null = null;
    if (entries.length > 0) {
      try {
        const spent = await hostOf(d).spendOptions(entries);
        // Moins que demandé : un appel en même temps a déjà passé ces options, qui ne valent qu'une fois.
        if (spent < entries.length) throw new Error("spent by another call");
      } catch (e) {
        blocked = (e as Error).message === "spent by another call" ? "spent" : "not-retired";
        d.log(`create-tickets: the options of ${entries.map((x) => `${x.set}/${x.name}`).join(", ")} could not be retired (${(e as Error).message}): none is applied`);
      }
    }
    if (blocked !== null) {
      for (const f of found) {
        await rewritten(f);
        await noteNotApplied(d, f.id, Object.keys(f.options) as OptionName[], blocked);
      }
      return;
    }
    for (const f of found) {
      const { id, said, chain, options } = f;
      await rewritten(f);
      // « Enchaîner » (T-136) : même source, même règle (chaque brief cité l'a) ; un adaptateur qui ne la garde pas la perd, dit.
      if (chain !== undefined) {
        if (d.tickets.setTicketChain === undefined) said("the ticket base does not keep the chain option: the chain option of its briefs is not applied");
        else {
          await d.tickets.setTicketChain({ id, chain });
          said("chain option of its briefs applied");
        }
      }
      if (Object.keys(options).length === 0) continue;
      const r: Ticket | undefined = d.tickets.setTicketOptions === undefined ? undefined : await d.tickets.setTicketOptions({ id, options });
      said(r === undefined ? `the ticket base does not keep options: ${Object.keys(options).join(", ")} of its briefs are not applied`
        : `options of its briefs: ${Object.keys(options).join(", ")}`);
      if (r === undefined) await noteNotApplied(d, id, Object.keys(options) as OptionName[], "not-kept");
    }
  } catch (e) {
    d.log(`create-tickets: the options of the briefs were not applied: ${(e as Error).message}`);
  }
}

// La note du ticket pour des options cochées qui n'ont pas été posées (T-251.2) : quelles options et pourquoi, la raison d'une liste
// fermée (`NotAppliedReason`), jamais un texte de l'hôte, d'un agent ou d'un brief. Sans option, aucune note. Une note qui ne s'écrit
// pas est dite au journal de l'orchestrateur et ne retient rien.
async function noteNotApplied(d: ChannelDeps, ticket: string, options: OptionName[], reason: NotAppliedReason): Promise<void> {
  if (options.length === 0) return;
  try {
    await d.tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: notAppliedText(options, reason) });
  } catch (e) {
    d.log(`create-tickets ${ticket}: the note of the options not applied (${options.join(", ")}: ${reason}) was not written: ${(e as Error).message}`);
  }
}

// Les tickets attendus (T-12) : une liste d'ids de tickets, sans doublon, 20 au plus.
const DEPENDS_MAX = 20;
function dependsList(v: unknown, what: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > DEPENDS_MAX || !v.every(isTicketId) || new Set(v).size !== v.length) {
    throw new ChannelError(`${what}: on must be a list of at most ${DEPENDS_MAX} different ticket ids`);
  }
  return v as string[];
}

// Pose la liste des tickets que `id` attend, après tous les refus : un ticket déjà
// lancé, un adaptateur qui ne tient pas la donnée, puis ceux de checkDependsOn
// (inconnu, lui-même, boucle, annulé), pour tout adaptateur : le canal les vérifie
// avant d'écrire.
// Un ticket commencé (T-23) dont un ticket attendu est annulé change son attente, dans toute phase
// (dev, qa, human-review, pr-review) : c'est la réponse de l'humain à la question de l'annulation
// (repartir de la branche par défaut, ou attendre un autre ticket). Il n'ajoute qu'un ticket qui a
// passé sa QA (la branche d'où il sera replacé existe), et, une fois l'annulé retiré, il est replacé
// (`replaceOnNewBase`) : un ticket commencé qui change d'attente sans cela reste refusé.
async function writeDependsOn(d: ChannelDeps, id: string, next: string[], what: string, human = false): Promise<Ticket> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  const same = (t.dependsOn ?? []).length === next.length && next.every((x) => (t.dependsOn ?? []).includes(x));
  if (same) return t;
  // Un ticket préparé et retenu (`dev`, rien de confié ni ouvert) n'est pas encore lancé : son attente se change.
  const unlaunched = t.status === "todo" || t.status === "spec" || (t.status === "dev" && (await notBegun(tickets, id)));
  let recovers = false;
  if (!unlaunched) {
    const all = (await tickets.listTickets({})).tickets;
    const byId = new Map(all.map((x) => [x.id, x]));
    // Seul l'humain répond à la question : le Pilote (`set-depends-on`) ne change jamais l'attente d'un ticket commencé.
    const base = human && ["dev", "qa", "human-review", "pr-review"].includes(t.status) &&
      (t.dependsOn ?? []).some((x) => byId.get(x)?.status === "cancelled");
    if (!base) throw new ChannelError(`${id} is ${t.status}: what a ticket waits for changes only before it is launched`, "refused");
    const added = next.filter((x) => !(t.dependsOn ?? []).includes(x));
    const early = added.find((x) => !PASSED_QA.includes(byId.get(x)?.status ?? ""));
    if (early !== undefined) {
      throw new ChannelError(`${id} is started: it can wait only for a ticket that passed its QA, and ${early} did not`, "refused");
    }
    // Le ticket de remplacement part du sommet de sa pile : il doit être du même dépôt que celui-ci.
    const mine = t.repositories.map((r) => r.name);
    const other = added.find((x) => {
      const theirs = byId.get(x)?.repositories.map((r) => r.name) ?? [];
      return theirs.length !== mine.length || !theirs.every((n) => mine.includes(n));
    });
    if (other !== undefined) {
      throw new ChannelError(`${id} is started: it can wait only for a ticket of its own repository (${mine.join(", ")}), and ${other} is not`, "refused");
    }
    recovers = !next.some((x) => byId.get(x)?.status === "cancelled");
  }
  if (tickets.setTicketDependsOn === undefined) {
    throw new ChannelError(`${what}: the ticket base does not keep what a ticket waits for (its adapter does not know setTicketDependsOn): ${id} cannot wait for ${next.join(", ")}`, "refused");
  }
  // Un refus de la règle est un refus du canal, pas un échec de la base.
  try {
    checkDependsOn(id, next, (await tickets.listTickets({})).tickets);
  } catch (e) {
    throw new ChannelError(e instanceof Error ? e.message : String(e), "refused");
  }
  const r = await tickets.setTicketDependsOn({ id, dependsOn: next });
  // Un adaptateur qui ne connaît pas l'opération la refuse (execAdapter rend alors undefined).
  if (r === undefined) {
    throw new ChannelError(`${what}: the ticket base does not keep what a ticket waits for (its adapter does not know setTicketDependsOn): ${id} cannot wait for ${next.join(", ")}`, "refused");
  }
  // T-134 : l'option « enchaîner » a été donnée pour les tickets attendus d'alors ; le Pilote qui change l'attente
  // d'un ticket la retire (le ticket attend alors la livraison, le comportement par défaut), l'humain la repose.
  if (!human && t.chain !== undefined && tickets.setTicketChain !== undefined) {
    await tickets.setTicketChain({ id, chain: null });
    d.log(`set-depends-on ${id}: the chain option is removed with the change of what it waits for`);
  }
  if (human && !unlaunched) await answerCancelledQuestions(d, r, t.dependsOn ?? []);
  if (recovers) await replaceOnNewBase(d, r);
  return r;
}

// Le geste de l'humain est la réponse à la question de l'annulation (`[forge wait] cancelled <id>`,
// tick.ts) pour chaque ticket annulé qu'il retire de l'attente : sa demande est répondue, sinon elle
// resterait ouverte et le ticket, compté en attente de l'humain, ne recevrait aucune mission.
async function answerCancelledQuestions(d: ChannelDeps, ticket: Ticket, had: string[]): Promise<void> {
  const left = ticket.dependsOn ?? [];
  const removed = had.filter((x) => !left.includes(x));
  if (removed.length === 0) return;
  for (const q of await d.tickets.listRequests({ ticket: ticket.id, open: true })) {
    const head = q.text.split("\n", 1)[0] ?? "";
    const id = removed.find((x) => head === `[forge wait] cancelled ${x}`);
    if (id === undefined || q.subtask === null) continue;
    await d.tickets.answerRequest({ ticket: ticket.id, id: q.id, text: `${id} is no longer waited for: ${left.length === 0 ? "start from the default branch" : `waits for ${left.join(", ")}`}.\n`, by: FORGE_ANSWERER });
  }
}

// T-71 : vrai quand l'hôte dit la pile du ticket à jour sur sa base. Un hôte qui ne répond pas, une pile qu'on ne
// lit pas : faux (le geste ne dit rien qu'il ne sache).
async function notBehind(d: ChannelDeps, ticket: Ticket): Promise<boolean> {
  if (!d.host) return false;
  try {
    const subtasks = await d.tickets.listSubtasks({ ticket: ticket.id });
    const comments = (await d.tickets.listComments({ ticket: ticket.id })).comments;
    const from = await stackedOn(d.tickets, ticket, true);
    const q = stacksToWatch([{ ticket, subtasks, merged: mergedOf(comments), from }]).candidates[0];
    if (q === undefined) return false;
    const states = await d.host.stack(q.stack);
    return states.length > 0 && states.every((x) => x.current) && states[0]!.behind === false;
  } catch (e) {
    if (e instanceof HostError || e instanceof ConnectorError || e instanceof RuleError) return false;
    throw e;
  }
}

// T-190 : ce qui est arrivé sur la base d'un ticket relu depuis le point vérifié de sa pile (le dernier `[forge verified]`, sinon le commit
// sur lequel la pile est posée), lu par l'hôte ; null quand la base n'a rien gagné, ou que l'hôte ne sait pas le dire.
async function baseArrived(d: ChannelDeps, ticket: Ticket): Promise<Reread | null> {
  if (!d.host) return null;
  try {
    const subtasks = await d.tickets.listSubtasks({ ticket: ticket.id });
    const comments = (await d.tickets.listComments({ ticket: ticket.id })).comments;
    const q = stacksToWatch([{ ticket, subtasks, merged: mergedOf(comments), from: await stackedOn(d.tickets, ticket, true) }]).candidates[0];
    if (q === undefined) return null;
    const first = (await d.host.stack(q.stack))[0];
    if (first === undefined || first.builtOn === null) return null;
    const base = q.stack[0]!;
    const since = verifiedPoint(comments, base.base, first.builtOn);
    const a = await d.host.arrived(base.repository, base.base, `agent/${q.top.id}`, since);
    return a.advanced && a.tip !== since ? { since, tip: a.tip, base: base.base } : null;
  } catch (e) {
    if (e instanceof HostError || e instanceof ConnectorError || e instanceof RuleError) return null;
    throw e;
  }
}

// Un ticket commencé dont le ticket de base annulé vient d'être remplacé (T-23) : sa première
// sous-tâche, posée sur les commits du ticket annulé, repart en rebase (`git rebase --onto <nouvelle
// base> <ancienne>` : l'hôte retient l'ancienne), et le ticket repasse en `dev`, puis par la QA. La
// sous-tâche d'abord : un crash avant le ticket le laisse avec une sous-tâche pas finie, que la
// photographie remet en `dev`. Rien n'est replacé quand elle n'a aucun travail (jamais confiée), ni
// quand un exécuteur la tient (`in-dev`) : il n'est pas arraché à sa mission.
async function replaceOnNewBase(d: ChannelDeps, ticket: Ticket): Promise<void> {
  const { tickets } = d;
  if (ticket.repositories.length !== 1) return;
  const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
  const merged = mergedOf((await tickets.listComments({ ticket: ticket.id })).comments);
  const first = stackOf(subtasks, ticket.repositories[0]!.name, merged)[0];
  if (first === undefined) return;
  const worked = first.status === "done" || first.status === "in-dev" ||
    (first.status === "ready" && (await tickets.listRuns({ ticket: ticket.id })).some((r) => r.subtask === first.id));
  if (!worked) return;
  if (first.status === "in-dev") {
    // Un exécuteur la tient : elle garde les commits du ticket annulé, que `forge ship` listerait comme
    // ceux du ticket. Le dire (une fois) : l'humain la replace d'une correction une fois la mission finie.
    const note = `[forge replace] ${first.id} is under way and still carries the commits of the cancelled ticket`;
    const { comments } = await tickets.listComments({ ticket: ticket.id });
    if (!comments.some((c) => c.author === "orchestrator" && c.text.split("\n", 1)[0] === note)) {
      await tickets.addComment({
        ticket: ticket.id, author: "orchestrator", kind: "note", subtask: first.id,
        text: `${note}\nIt was not rebased onto its new base because an executor holds it: until it is rebased, the ticket carries those commits and forge ship lists them as its own.\n`,
      });
    }
    d.log(`replace ${ticket.id}: ${first.id} is in-dev, not rebased`);
    return;
  }
  // La note d'abord, comme `sendBack` (tick.ts) : le garde contre un retour en human-review sans QA
  // lit cette note (`replacedSinceVerdict`), pas le passage, que `openRunOf` laisse manquer quand
  // il ne peut pas s'écrire. Une note qui ne s'écrit pas laisse la sous-tâche où elle est.
  await tickets.addComment({
    ticket: ticket.id, author: "orchestrator", kind: "note", subtask: first.id,
    text: `[forge rebase] ${first.id} goes to an agent: its base changed (an awaited ticket was cancelled), then QA again.\n`,
  });
  await tickets.setSubtaskStatus({ id: first.id, status: "ready", reason: "rebase" });
  if (ticket.status !== "dev") await tickets.setTicketStatus({ id: ticket.id, status: "dev" });
  d.log(`replace ${ticket.id}: ${first.id} to rebase onto its new base`);
}

// Aucune sous-tâche confiée ou finie, aucun passage : le ticket n'a pas encore reçu d'exécuteur.
async function notBegun(tickets: Connector, id: string): Promise<boolean> {
  const subtasks = await tickets.listSubtasks({ ticket: id });
  return subtasks.every((s) => s.status === "ready") && (await tickets.listRuns({ ticket: id })).length === 0;
}

// Avant de créer un ticket qui attend `on` : les mêmes refus, sans ticket encore.
async function checkNewDepends(d: ChannelDeps, on: string[], what: string): Promise<void> {
  if (d.tickets.setTicketDependsOn === undefined) {
    throw new ChannelError(`${what}: the ticket base does not keep what a ticket waits for (its adapter does not know setTicketDependsOn)`, "refused");
  }
  try {
    checkDependsOn("NEW-1", on, (await d.tickets.listTickets({})).tickets);
  } catch (e) {
    throw new ChannelError(e instanceof Error ? e.message : String(e), "refused");
  }
}

// `depends-add` et `depends-remove` : un ticket attendu de plus ou de moins.
async function changeDepends(d: ChannelDeps, id: string, on: unknown, add: boolean): Promise<ChannelReply> {
  const what = add ? "depends-add" : "depends-remove";
  if (!isTicketId(on)) throw new ChannelError(`${what}: on must be a ticket id`);
  const t = await d.tickets.getTicket({ id });
  const had = t.dependsOn ?? [];
  // `already` : l'attente y était déjà (ou n'y était plus) ; rien n'est écrit alors.
  const already = add ? had.includes(on) : !had.includes(on);
  const next = add ? (already ? had : [...had, on]) : had.filter((x) => x !== on);
  if (!already) {
    await writeDependsOn(d, id, next, what, true);
    d.log(`${what} ${id}: ${on}`);
  }
  // La réponse d'un geste (décision 98), avec la liste qui en résulte.
  return gestureReply(d.tickets, id, { already, dependsOn: next });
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

// La branche candidate d'un ticket qui n'attend qu'un ticket (T-23), ou null ; un ticket attendu illisible n'en donne pas.
// Le lien d'un ticket repris : l'ancien et la branche d'où il part (null : la base de son dépôt) ; null d'un ticket qui n'en reprend pas.
async function resumeLine(tickets: Connector, t: Ticket): Promise<{ ticket: string; branch: string | null } | null> {
  return t.resumes === undefined ? null : { ticket: t.resumes, branch: await resumedFrom(tickets, t) };
}

async function candidateOf(tickets: Connector, ticket: Ticket): Promise<string | null> {
  const on = ticket.dependsOn ?? [];
  if (on.length !== 1) return null;
  const waited = await tickets.getTicket({ id: on[0]! }).catch((e: unknown) => { if (e instanceof ConnectorError) return null; throw e; });
  return waited === null ? null : candidateBranch(ticket, { ticket: waited, subtasks: await tickets.listSubtasks({ ticket: waited.id }) });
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
          return (await tickets.listRequests({ ticket: t.id, open: true })).filter(fromDeveloper);
        } catch (e) {
          if (!(e instanceof ConnectorError)) throw e;
          problems.push(e.message.startsWith(`${t.id}:`) ? e.message : `${t.id}: ${e.message}`);
          return [];
        }
      }));
      const waiting = open.map((x) => x.length);
      // La préparation d'un ticket préparé sur un écran (lot 4, §7) : ses
      // questions et ses versions, pour `awaits`, `preparing` et `pilot`.
      const prepOf = await Promise.all(r.tickets.map(async (t) => {
        try {
          const prep = await tickets.getPreparation({ ticket: t.id });
          if (prep === null) return null;
          const [requests, revisions] = await Promise.all([tickets.listRequests({ ticket: t.id }), tickets.listRevisions({ ticket: t.id })]);
          return { prep, requests, revisions };
        } catch (e) {
          if (!(e instanceof ConnectorError)) throw e;
          problems.push(e.message.startsWith(`${t.id}:`) ? e.message : `${t.id}: ${e.message}`);
          return null;
        }
      }));
      // `held` : en human-review après deux QA en échec (la borne de la boucle) ;
      // `lastQa` : le dernier verdict ; `prs` et les comptes de sous-tâches, pour
      // qu'une lecture depuis la machine de l'humain se fasse en un appel (plan d).
      // Les sous-tâches de chaque ticket, lues une fois : `more`, puis `working`.
      const subsOf = new Map<string, Awaited<ReturnType<typeof tickets.listSubtasks>>>();
      const commentsOf = new Map<string, Comment[]>();
      const runsOf = new Map<string, number>();
      const more = await Promise.all(r.tickets.map(async (t, i) => {
        const none = {
          pendingFixes: 0, pendingWait: null as string | null, refusedFixes: 0, held: false, heldReason: null as ReturnType<typeof heldReason>, heldCause: null as ReturnType<typeof heldCause>, awaiting: null as "dossier" | null, lastQa: null as "ok" | "ko" | null, prs: [] as string[], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 },
          stack: null as { repository: string; branch: string; base: string } | null, rebasing: false,
        };
        try {
          const comments = (await tickets.listComments({ ticket: t.id })).comments;
          commentsOf.set(t.id, comments);
          const subs = await tickets.listSubtasks({ ticket: t.id });
          subsOf.set(t.id, subs);
          // Les demandes d'une sous-tâche annulée n'attendent plus l'humain (T-48.12).
          open[i] = askedByLive(subs, open[i]!);
          waiting[i] = open[i]!.length;
          runsOf.set(t.id, (await tickets.listRuns({ ticket: t.id })).length);
          const count = (s: string) => subs.filter((x) => x.status === s).length;
          // `stack` : le bas de la pile (sans les sous-tâches fusionnées) et la base
          // du dépôt, que l'hôte compare à son miroir d'origine ; `rebasing` : une
          // sous-tâche à rebaser n'est pas finie (conflits, tâche 5).
          const repo = t.repositories[0];
          const bottom = repo === undefined ? undefined : stackOf(subs, repo.name, mergedOf(comments))[0];
          const rebasing = subs.some((x) => x.reason === "rebase" && x.status !== "done" && x.status !== "cancelled");
          const wait = fixesWait(t.status, { rebasing, waiting: waiting[i]! });
          const toClose = prsToClose(t.status, subs, comments);
          return {
            pendingFixes: pendingFixCount(comments, wait), pendingWait: pendingReviews(comments).length > 0 ? wait : null, refusedFixes: wait === "closed" ? 0 : refusedReviews(comments).length, held: heldNotAccepted(t, comments), heldReason: heldNotAccepted(t, comments) ? heldReason(t, comments) : null, heldCause: heldCause(t, comments), awaiting: awaitsDossier(t, comments) ? "dossier" as const : null, lastQa: lastVerdict(comments)?.verdict ?? null,
            prs: [...new Set(subs.map((x) => x.pr).filter((u): u is string => u !== null))],
            // T-221 : combien de pull requests sans objet le poste doit fermer ; absent quand il n'y en a aucune.
            ...(toClose.length > 0 ? { prsToCloseCount: toClose.length } : {}),
            subtasks: { ready: count("ready"), inDev: count("in-dev"), done: count("done"), cancelled: count("cancelled") },
            stack: repo === undefined || bottom === undefined ? null : { repository: repo.name, branch: `agent/${bottom.id}`, base: repo.base },
            // T-221.4 : le dépôt du ticket, avec ou sans pile (un ticket fini n'en a plus) ; optionnel, un contrôle d'avant ne le dit pas.
            ...(repo === undefined ? {} : { repositoryName: repo.name }),
            rebasing,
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
      // T-223 : la même lecture dit les pauses faites, rangées par ticket ; un hôte qui ne répond pas ou sans la capacité : aucune pause.
      let pauses = new Map<string, PauseLine[]>();
      try {
        const rows = d.host ? await d.host.status() : [];
        held = rows.flatMap((e) => e.mission ? [{ executor: e.name, ...e.mission }] : []);
        pauses = pauseLinesOf(rows);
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
      const byId = new Map(r.tickets.map((t) => [t.id, t]));
      // Un ticket attendu hors de la sélection (un autre statut) se lit à part : son état dit s'il est satisfait.
      const unseen = [...new Set(r.tickets.flatMap((t) => t.dependsOn ?? []))].filter((x) => !byId.has(x));
      if (unseen.length > 0) for (const t of (await tickets.listTickets({})).tickets) byId.set(t.id, t);
      // La branche d'où part chaque ticket qui n'attend qu'un ticket (T-23), lue une fois par ticket.
      const fromOf = new Map<string, string | null>();
      const placedOf = new Map<string, boolean>();
      const resumesOf = new Map<string, { ticket: string; branch: string | null } | null>();
      await Promise.all(r.tickets.map(async (t) => { if (t.resumes !== undefined) resumesOf.set(t.id, await resumeLine(tickets, t)); }));
      await Promise.all(r.tickets.map(async (t, i) => {
        if ((t.dependsOn ?? []).length !== 1) return;
        const begun = more[i]!.subtasks.inDev > 0 || more[i]!.subtasks.done > 0 || (runsOf.get(t.id) ?? 0) > 0;
        fromOf.set(t.id, await candidateOf(tickets, t));
        placedOf.set(t.id, (await stackedOn(tickets, t, begun)) !== null);
      }));
      // T-28.8 : la même garde que `ticket` : `dev` et non commencé ; le dernier tour peut dater d'avant le lancement.
      const beganOf = (t: { id: string }, i: number): boolean => more[i]!.subtasks.inDev > 0 || more[i]!.subtasks.done > 0 || (runsOf.get(t.id) ?? 0) > 0;
      const mirrorWaitOf = (t: { id: string; status: string }, i: number): string | null =>
        t.status === "dev" && !beganOf(t, i) ? (d.mirrorWaits?.().get(t.id) ?? null) : null;
      const own = (id: string) => now.filter((p) => p.ticket === id).map((p) => ({ code: p.code, text: p.text, retryAt: p.retryAt }));
      // La file du Pilote (T-161.1) : calculée de ces mêmes tickets, rien n'en est gardé ; chacun y lit son rang.
      const ranks = rankOf(pilotQueue(r.tickets.map((t, i) => ({
        id: t.id, status: t.status, priority: t.priority, parked: t.parked, changing: t.changing ?? null,
        prep: prepOf[i]?.prep ?? null, requests: prepOf[i]?.requests ?? [], comments: commentsOf.get(t.id) ?? [], revisions: prepOf[i]?.revisions ?? [],
      }))));
      return {
        ok: true,
        // `repositories` : ses dépôts, que forge project lit avant d'en retirer un.
        // `updatedAt` et `waitingSince` (#240, lot 3) : dits par la base, jamais par un développeur.
        tickets: r.tickets.map((t, i) => {
          const comments = commentsOf.get(t.id) ?? [];
          const p = prepOf[i]!;
          let awaits = awaitsOf(t.status, waiting[i]!, more[i]!.held);
          let since = waitingSince(awaits, open[i]!, comments);
          // Les demandes d'une sous-tâche annulée n'attendent plus (T-55) : la lecture du ticket préparé les écarte aussi.
          if (p !== null) ({ awaits, waitingSince: since } = awaitsAndSince(t.status, more[i]!.held, p.prep, askedByLive(subsOf.get(t.id) ?? [], p.requests), p.revisions, comments));
          const dependsOn = waitLines(t, byId);
          // Un ticket retenu par l'humain (en pause, à lancer) ne compte pas dans le temps où un ticket l'attend (T-145).
          if (t.parked !== undefined || t.changing !== undefined || awaits === "launch") since = null;
          // Un ticket posé sur la pile de celui qu'il attend (T-23) n'est plus retenu : `startsFrom` dit d'où il part.
          const retained = !placedOf.get(t.id) && (isRetained(t, dependsOn, beganOf(t, i)) || mirrorWaitOf(t, i) !== null);
          const subs = subsOf.get(t.id) ?? [];
          // L'étape et l'état (T-131) : le calcul de `shared/`, que le ticket entier de l'hôte appelle aussi ; la pause d'un exécuteur (T-223) vient de la réponse d'état de l'hôte, lue ci-dessus.
          const paused = pauses.get(t.id) ?? [];
          const stageState = stageAndState({
            status: t.status, prep: p?.prep ?? null, held: more[i]!.held, parked: t.parked ?? null, changing: t.changing ?? null, pilotGaveUp: gaveUpOf(p?.prep ?? null, comments), requests: p === null ? open[i]! : askedByLive(subs, p.requests), revisions: p?.revisions ?? [],
            comments, refusedFixes: more[i]!.refusedFixes, problems: own(t.id), dependsOn, retained, subtasks: subs, paused,
            ready: more[i]!.subtasks.ready, working: working[i]!.length,
          });
          return {
            id: t.id, title: t.title, status: t.status, priority: t.priority, waiting: waiting[i], ...more[i], ...stageFields(stageState),
            ...(paused.length > 0 ? { paused } : {}),
            // T-156 : la sensibilité du ticket, la plus haute de ses étapes de visite ; absente sans visite (un ticket d'avant).
            ...sensitivityOf(comments),
            repositories: t.repositories.map((x) => x.name), problems: own(t.id),
            awaits, working: working[i], updatedAt: t.updatedAt, waitingSince: since,
            // Le nom donné par l'écran qui l'a créé (décision 96) ; son geste ne se lit pas.
            createdBy: t.createdBy,
            // Les chemins des briefs dont il vient (`<jeu>/<fichier>`), comme `ticket` les rend, sans leurs empreintes.
            // Un fichier de liens abîmé ne coûte que ses briefs à ce ticket : la liste des autres reste lisible (`ticket` le dit).
            briefs: linkPaths(d.briefs, t.id),
            // Son sprint et son rang dans le backlog, tels que son gestionnaire les dit (le pont du Studio) ; null sinon.
            sprint: t.sprint ?? null, rank: t.rank ?? null,
            // Les tickets qu'il attend et s'ils sont satisfaits (T-12) ; `retained` : prêt mais retenu par eux, sans exécuteur.
            dependsOn, retained,
            // T-28.2 : retenu par son miroir, que l'hôte rafraîchit seul (une attente) ; null sinon.
            mirrorWait: mirrorWaitOf(t, i),
            startsFrom: fromOf.get(t.id) ? { ticket: t.dependsOn![0]!, branch: fromOf.get(t.id)! } : null,
            // « Enchaîner » (T-134) : qui a posé l'option et quand ; null sans l'option, et d'un adaptateur qui ne la garde pas.
            chain: t.chain ?? null,
            // « Faire passer maintenant » (T-134) : qui a posé la marque, quand, et la mission interrompue pour lui ; null sans marque.
            pass: t.pass ?? null,
            // La pause du ticket (T-145) : qui l'a posée et quand ; null sans pause, et d'un adaptateur qui ne la garde pas.
            parked: t.parked ?? null,
            // Le changement ouvert (T-146) : qui l'a demandé, quand, le fichier et sa version ; null sans changement, et d'un adaptateur qui ne le garde pas.
            changing: t.changing ?? null,
            // Le lien d'un ticket repris (T-146) : l'ancien ticket annulé et la branche d'où il part ; `resumedBy` : les tickets qui reprennent celui-ci.
            resumes: resumesOf.get(t.id) ?? null, resumedBy: r.tickets.filter((x) => x.resumes === t.id).map((x) => x.id),
            // `preparing` : sa phase jusqu'au lancement ; `pilot` : qui doit l'étape suivante (décision 92).
            preparing: p !== null && p.prep.phase !== "launched" ? p.prep.phase : null,
            pilot: p === null ? null : pilotWithRank(pilotState(p.prep, questionsOf(p.requests), comments, { changing: t.changing ?? null, revisions: p.revisions }), ranks.get(t.id) ?? null),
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
      // `requests` : celles des développeurs (décision 95) ; `preparation` : celle d'un
      // ticket préparé sur un écran, que forge pilot lit (décision 84), ou null.
      const preparation = await tickets.getPreparation({ ticket: id });
      // Les questions du Pilote et les versions, que la lecture de l'hôte rend dans `preparation`.
      const revisions = await tickets.listRevisions({ ticket: id });
      const briefs = d.briefs === undefined || d.briefs === null ? [] : readLinks(d.briefs, id);
      const stuck = d.problems().filter((p) => p.ticket === id).map((p) => ({ code: p.code, text: p.text, retryAt: p.retryAt }));
      // Ce qu'il attend (T-12) : l'état de chaque ticket attendu, et s'il est retenu par eux.
      const waits = waitLines(ticket, new Map((ticket.dependsOn ?? []).length === 0 ? [] : (await tickets.listTickets({})).tickets.map((t) => [t.id, t])));
      const begun = subtasks.some((s) => s.status === "in-dev" || s.status === "done") || runs.length > 0;
      // `startsFrom` (T-23) : la branche du ticket attendu, candidate (le sommet de sa pile entière), tant que
      // ce ticket existe : la pile fusionnée, le ticket replacé ou le ticket attendu réécrit n'y changent rien.
      // Le contrôle ne décide pas de la limite : `forge ship`, `fetch` et `review` la décident (T-23.2).
      const from = await candidateOf(tickets, ticket);
      // Retenu : ce que le tick décide (`stackedOn`) ; un ticket posé sur la pile attendue n'est plus retenu.
      const mirrorWait = ticket.status === "dev" && !begun ? (d.mirrorWaits?.().get(id) ?? null) : null;
      const retained = (await stackedOn(tickets, ticket, begun)) === null && (isRetained(ticket, waits, begun) || mirrorWait !== null);
      // T-173 : ce que reproche le dernier tour d'un ticket retenu (texte d'agent nettoyé et borné), ou null ; lignes prêtes pour forge-team.
      const round = lastRound(ticket, comments.comments, subtasks);
      // T-223 : les pauses faites des exécuteurs qui tiennent une mission de ce ticket, d'une seule lecture d'état de l'hôte ; sans réponse : aucune.
      const paused = await pausesOfTicket(d, id);
      return { ok: true, lastRound: round, ...(paused.length > 0 ? { paused } : {}), lastRoundLines: round === null ? [] : lastRoundLines(round), ticket, subtasks, requests: askedByLive(subtasks, requests).filter(fromDeveloper), comments: comments.comments, runs, briefs, problems: stuck, preparation,
        questions: questionsOf(requests), revisions, dependsOn: waits, retained, mirrorWait,
        resumes: await resumeLine(tickets, ticket), resumedBy: (await tickets.listTickets({})).tickets.filter((x) => x.resumes === id).map((x) => x.id),
        // Sa place dans la file du Pilote (T-161.1), ou null quand il n'attend pas de dépôt de lui.
        queueRank: (await pilotRanks(tickets)).get(id) ?? null,
        startsFrom: from === null ? null : { ticket: ticket.dependsOn![0]!, branch: from } };
    }
    case "mission":
      return { ok: true, mission: await tickets.readMission({ ticket: ticketId(req.id) }) };
    case "open": {
      // Tout ticket a une préparation (T-133) : le premier `open` la crée, d'où que vienne le ticket. Rejoué, il ne change rien.
      const id = ticketId(req.id);
      const t = await tickets.getTicket({ id });
      if (t.status !== "todo" && t.status !== "spec") throw new ChannelError(`${id} is ${t.status}: only a todo ticket is opened`);
      if (await tickets.getPreparation({ ticket: id }) === null) {
        await tickets.setPreparation({ ticket: id, phase: "interview" });
        d.log(`open ${id}: preparation opened, interview`);
      }
      if (t.status === "todo") {
        await tickets.setTicketStatus({ id, status: "spec" });
        d.log(`open ${id}: todo to spec`);
      }
      return { ok: true };
    }
    case "create-fixes":
      return createFixes(d, ticketId(req.id), req.fixes);
    case "discard-fixes": {
      const id = ticketId(req.id);
      if (typeof req.review !== "string" || !/^[^\s:]{1,64}$/.test(req.review)) throw new ChannelError("discard-fixes: review must be a review id");
      const standing = refusedReviews((await tickets.listComments({ ticket: id })).comments).find((r) => r.id === req.review);
      if (standing === undefined) throw new ChannelError(`discard-fixes: ${id} has no refused review ${req.review} to discard`, "refused");
      const why = line(req.reason, "discard-fixes: reason");
      await tickets.addComment({ ticket: id, author: REVIEW_AUTHOR, kind: "note", text: discardedText(standing.id, why) });
      // Un compte rendu déjà rangé (human-review, pr-review) est réécrit avec ce qui a été retiré, comme pour une spec affaiblie.
      if (["human-review", "pr-review"].includes((await tickets.getTicket({ id })).status)) {
        const comments = (await tickets.listComments({ ticket: id })).comments;
        const stored = reviewOf(comments);
        const gone = discardedReviews(comments).find((r) => r.id === standing.id);
        if (stored !== null && gone !== undefined) {
          const next = withAttention(stored.text, discardedLine(gone));
          if (next !== stored.text) await tickets.addComment({ ticket: id, author: REPORT_AUTHOR, kind: "note", text: next });
        }
      }
      d.log(`discard-fixes ${id}: review ${standing.id}`);
      return { ok: true };
    }
    case "create-ticket": {
      const from = await tickets.getTicket({ id: ticketId(req.from) });
      const title = req.title;
      if (typeof title !== "string" || title.trim() === "" || /[\r\n]/.test(title) || Buffer.byteLength(title, "utf8") > TITLE_MAX) {
        throw new ChannelError(`create-ticket: title must be one line of at most ${TITLE_MAX} bytes`);
      }
      const on = dependsList(req.on, "create-ticket");
      // Les attentes se vérifient avant la création : un refus ne laisse pas de ticket.
      if (on.length > 0) await checkNewDepends(d, on, "create-ticket");
      // Un point non bloquant d'une revue : un ticket neuf, `todo`, que rien ne
      // fait démarrer seul ; son texte est copié tel quel.
      const t = await tickets.createTicket({
        title, description: text(req.text, "create-ticket: text"), priority: req.priority === undefined ? 0 : priorityOf(req.priority, "create-ticket"),
        repositories: from.repositories,
      });
      if (on.length > 0) await writeDependsOn(d, t.id, on, "create-ticket");
      d.log(`create-ticket ${t.id} from ${from.id}`);
      return { ok: true, id: t.id };
    }
    case "create-tickets": {
      const dir = store(d);
      hostOf(d);
      return createTickets(d, newTickets(dir, req.tickets));
    }
    case "set-depends-on": {
      const id = ticketId(req.id);
      const next = dependsList(req.on, "set-depends-on");
      await writeDependsOn(d, id, next, "set-depends-on");
      d.log(`set-depends-on ${id}: ${next.join(",") || "none"}`);
      return { ok: true };
    }
    case "depends-add":
    case "depends-remove":
      return changeDepends(d, ticketId(req.id), req.on, op === "depends-add");
    case "write-brief":
      return writeBrief(d, req);
    case "write-draft":
      return writeDraft(d, req);
    case "ask-draft":
    case "finish-draft":
      return markDraft(d, req, op);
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
    case "notebook":
      return readNotebook(d, req);
    case "consolidate":
      return consolidateNow(d);
    case "notebook-add":
      return addToNotebook(d, ticketId(req.id), req);
    case "comment": {
      const id = ticketId(req.id);
      await tickets.addComment({ ticket: id, author: "pilot", kind: "note", text: text(req.text, "comment: text") });
      d.log(`comment ${id}`);
      return { ok: true };
    }
    case "shipped":
      return shipped(d, ticketId(req.id), req.prs, req.alignments);
    case "previewed": {
      const id = ticketId(req.id);
      if (typeof req.commit !== "string" || !COMMIT.test(req.commit)) throw new ChannelError("previewed: commit must be a full commit id");
      if (!isRepoName(req.repository)) throw new ChannelError("previewed: repository must be a repository name");
      await tickets.getTicket({ id });
      await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", text: previewedText(id, req.commit, req.repository) });
      d.log(`previewed ${id}: ${req.commit.slice(0, 12)}`);
      return { ok: true };
    }
    case "peer-comments":
      return peerComments(d, ticketId(req.id), req.comments);
    case "brief-changed":
      return briefChanged(d, ticketId(req.id), req.change, req.paths);
    case "pr-closed":
      return prClosed(d, ticketId(req.id), req.closed);
    case "pr-states":
      return prStates(d, ticketId(req.id), req.merged, req.commits, req.prs);
    case "answer": {
      // La réponse de l'humain depuis sa machine (request.answer). Une demande
      // absente ou déjà répondue est refusée ici, avec son code.
      const id = ticketId(req.id);
      if (!isSeq(req.request)) throw new ChannelError("answer: request must be a request number");
      const by = label(req.by, "answer");
      if (by === FORGE_ANSWERER) throw new ChannelError(`answer: ${FORGE_ANSWERER} is the name forge answers under`);
      const asked = (await tickets.listRequests({ ticket: id })).find((r) => r.id === req.request);
      if (asked !== undefined && asked.subtask === null) return answerQuestion(d, id, asked, req, by);
      // Le canal tranche, pas la phrase de la base : un client lit le code.
      if (asked === undefined) throw new ChannelError(`${id} has no request ${req.request}`, "not-found");
      if (asked.answer !== null) throw new ChannelError(`${id}'s request ${req.request} is already answered`, "refused");
      if (req.revision !== undefined || req.accept !== undefined) {
        throw new ChannelError("answer: a revision and accept go with a question of the Pilot only: a developer's request is answered once, by a text");
      }
      if (!("text" in req)) throw new ChannelError("answer: text is required");
      await tickets.answerRequest({ ticket: id, id: req.request, text: text(req.text, "answer: text"), ...given(by) });
      d.log(`answer ${id}: request ${req.request}`);
      // La réponse d'un geste (request.answer la rend), comme pour une question du Pilote.
      return gestureReply(tickets, id, { already: false });
    }
    case "prepare":
      return prepareGesture(d, ticketId(req.id), label(req.by, "prepare"));
    case "note":
    case "tell":
    case "comment-ticket":
      return textGesture(d, op, ticketId(req.id), req);
    case "spec-request":
      return specRequest(d, ticketId(req.id), label(req.by, "spec-request"));
    case "request-change":
      return requestChange(d, ticketId(req.id), req);
    case "resume-cancelled":
      return resumeGesture(d, ticketId(req.id), gestureId(req.gesture, "resume-cancelled"), label(req.by, "resume-cancelled"));
    case "withdraw-change":
      return withdrawChange(d, ticketId(req.id), label(req.by, "withdraw-change"));
    case "decide-brief":
      return decideBrief(d, ticketId(req.id), req);
    case "approve":
      return approve(d, ticketId(req.id), req);
    case "launch": {
      // Lancer un ticket en pause lève la pause (T-145) : un geste qui demande au ticket d'avancer vaut reprise.
      // Les gestes d'un ticket passent l'un après l'autre (`inTurn`) : lancer et mettre en pause en même temps, le dernier arrivé l'emporte.
      const id = ticketId(req.id);
      const reply = await launch(d, id, label(req.by, "launch"));
      return reply.ok ? { ...reply, resumed: await liftPause(d, id) } : reply;
    }
    case "option":
      return optionGesture(d, ticketId(req.id), req);
    case "inbox":
      return inbox(d, ticketId(req.id));
    case "ask":
      return askQuestions(d, ticketId(req.id), req.questions);
    case "end-interview": {
      const id = ticketId(req.id);
      await prepared(tickets, id, "end-interview", ["interview"]);
      const open = questionsOf(await tickets.listRequests({ ticket: id, open: true }));
      if (open.length > 0) {
        throw new ChannelError(`${id}: ${open.length === 1 ? "question" : "questions"} ${open.map((q) => q.id).join(", ")} still ${open.length === 1 ? "waits" : "wait"} for the human's answer: the interview ends once every question is answered`);
      }
      await tickets.setPreparation({ ticket: id, interviewEnded: true, pilotWrote: true });
      d.log(`end-interview ${id}`);
      return { ok: true };
    }
    case "propose-spec": {
      const id = ticketId(req.id);
      const body = text(req.text, "propose-spec: text", CHANNEL_FILE_MAX);
      const note = line(req.note, "propose-spec: note");
      const { prep, changing } = await preparedToDeposit(tickets, id, "propose-spec", ["spec-writing", "interview", "spec-review"], ["spec"]);
      // T-162 : en relecture, une nouvelle version, bornée, que rien n'approuve seul.
      const inReview = !changing && prep.phase === "spec-review";
      if (inReview) await mayDepositInReview(tickets, id, "propose-spec", "spec");
      // T-152, puis T-165 : en entretien, seulement clos et sans question ouverte (le garde tient ici, au dépôt : `ask` peut
      // republier une question après la clôture). Le fichier `answers` est écrit ici par le canal, des réponses enregistrées
      // à cet instant (une réponse changée avant le dépôt y est), jamais d'un texte du Pilote.
      const inInterview = !changing && prep.phase === "interview";
      const asked = inInterview ? await mayDepositInInterview(tickets, id, prep) : { questions: [], withoutQuestion: false };
      if (inInterview && asked.questions.length > 0) await tickets.writeMission({ ticket: id, file: "answers", text: answersText(asked.questions) });
      const withoutQuestion = inInterview && asked.withoutQuestion;
      const v = await tickets.addRevision({ ticket: id, file: "spec", text: body, note });
      // Un changement ouvert (T-146) : la version est déposée, la préparation ne bouge pas et rien ne s'approuve seul.
      if (changing) {
        d.log(`propose-spec ${id}: revision ${v.revision} for the open change, ${Buffer.byteLength(body, "utf8")} bytes`);
        return { ok: true, revision: v.revision };
      }
      if (withoutQuestion) {
        await tickets.addComment({ ticket: id, author: FORGE_NOTE_AUTHOR, kind: "note", text: `${SPEC_WITHOUT_QUESTION_MARK}\nThe ${SPEC_WITHOUT_QUESTION_NOTICE} (spec ${v.revision}).` });
      }
      if (inReview) return depositedInReview(d, id, v);
      await tickets.setPreparation({ ticket: id, phase: "spec-review", pilotWrote: true });
      d.log(`propose-spec ${id}: revision ${v.revision}, ${Buffer.byteLength(body, "utf8")} bytes`);
      return { ok: true, revision: v.revision, ...(await autoApprove(d, id, v)) };
    }
    case "ack": {
      const id = ticketId(req.id);
      await preparedToDeposit(tickets, id, "ack", BEFORE_LAUNCH, ["spec", "split"]);
      await tickets.setPreparation({ ticket: id, pilotWrote: true });
      d.log(`ack ${id}`);
      return { ok: true };
    }
    case "propose-split":
      return proposeSplit(d, ticketId(req.id), req.subtasks, req.note);
    case "cancel": {
      const id = ticketId(req.id);
      label(req.by, "cancel");
      return cancelTicket(d, id);
    }
    case "cancel-subtask":
      return cancelSubtask(d, req);
    case "priority": {
      // Le geste de l'humain (ticket.priority) ou du Pilote : de tout statut sauf
      // `done` et `cancelled`. Une mission en cours n'est jamais retirée : la
      // priorité compte à la prochaine distribution.
      const id = ticketId(req.id);
      label(req.by, "priority");
      const priority = priorityOf(req.priority, "priority");
      const t = await tickets.getTicket({ id });
      if (t.status === "done" || t.status === "cancelled") throw new ChannelError(`${id} is ${t.status}`, "phase");
      if (tickets.setTicketPriority === undefined) throw new ChannelError(NO_PRIORITY, "refused");
      const phase = await phaseOf(tickets, id);
      if (t.priority !== priority) {
        // Un adaptateur qui répond `unknown op` rend `undefined` (client de adapter-protocol).
        const after: Ticket | undefined = await tickets.setTicketPriority({ id, priority });
        if (after === undefined) throw new ChannelError(NO_PRIORITY, "refused");
      }
      d.log(`priority ${id}: ${t.priority} -> ${priority}`);
      return { ok: true, already: t.priority === priority, phase, wake: false };
    }
    case "new":
      return newTicket(d, req);
    case "merge-ticket":
      return mergeTicket(d, req);
    case "chain-ticket":
      return chainTicket(d, req);
    case "pass-ticket":
      return passTicket(d, req);
    case "pause-ticket":
    case "resume-ticket":
      return pauseGesture(d, op === "pause-ticket", ticketId(req.id), label(req.by, op));
    case "relaunch-ticket":
      return relaunchGesture(d, ticketId(req.id), req, label(req.by, op));
    case "accept-refusal":
      return acceptRefusal(d, ticketId(req.id), req, label(req.by, op));
    case "retry": {
      const id = ticketId(req.id);
      if (!d.retry) throw new ChannelError("retry: the orchestrator keeps no waits here");
      label(req.by, "retry");
      const cleared = await d.retry(id);
      d.log(`retry ${id}: ${cleared} wait${cleared === 1 ? "" : "s"} forgotten`);
      // `already` : rien n'attendait (décision 98).
      // Un id inconnu reste « rien n'attendait », comme avant : sa phase est null.
      const phase = await phaseOf(tickets, id).catch((e: unknown) => { if (e instanceof ConnectorError) return null; throw e; });
      return { ok: true, cleared, already: cleared === 0, phase, wake: false };
    }
    case "replace": {
      // T-56, le geste de l'humain (ticket.replace) : un ticket relu qu'un examen ou le point vérifié laisse en
      // retard remet son replacement et sa QA sur le chemin d'avant. La note d'abord (celle du replacement, que le passage
      // en revue d'un ticket retenu et le point vérifié lisent), le statut ensuite : le tour suivant replace la pile avant la QA.
      // Réservé à l'humain : le Pilote n'a pas ce verbe.
      const id = ticketId(req.id);
      label(req.by, "replace");
      const t = await tickets.getTicket({ id });
      if (t.status !== "human-review" && t.status !== "pr-review" && t.status !== "qa") {
        throw new ChannelError(`${id} is ${t.status}: only a ticket in review is replaced on request`, "phase");
      }
      const phase = await phaseOf(tickets, id);
      if (t.status === "qa") return { ok: true, already: true, phase, wake: false };
      // T-71 : un ticket à jour (sa base n'a rien gagné depuis le point de sa pile) n'a rien à replacer : le geste
      // reste ce qu'il était (il relance la QA), mais l'humain le sait, par un avertissement de la réponse.
      const warnings: { code: string; message: string }[] = (await notBehind(d, t)) ? [{ code: "not-behind", message: `${id} is not behind its base: nothing is replaced, only its QA and review run again` }] : [];
      // T-190 : ce qui est arrivé sur la base, lu par l'hôte (lecture seule), est ce que l'agent relira contre ce que fait la pile : la note
      // porte la ligne `Reread:` que la mission lit. Sans lecture (base à jour, hôte muet), la pile est replacée et la QA repart seule.
      const reread = warnings.length > 0 ? null : await baseArrived(d, t);
      if (warnings.length === 0 && reread === null) warnings.push({ code: "not-read", message: `${id}: nothing new to read on its base (or the host could not say): the stack is replaced and the QA runs, no agent reads the base` });
      await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: gestureText(id, reread) });
      await tickets.setTicketStatus({ id, status: "qa" });
      d.log(`replace ${id}: back to QA on the human's request${warnings.length > 0 ? ` (${warnings[0]!.code})` : ""}`);
      return { ok: true, already: false, phase, wake: false, ...(warnings.length > 0 ? { warnings } : {}) };
    }
    case "pilot-pass": {
      // Le même passage que celui du tour ; sans hôte, rien n'est tapé (la ligne attend le tour suivant).
      if (d.host === undefined || d.host === null) return { ok: true, ticket: null, told: false };
      const r = await pilotPass(tickets, d.host);
      d.log(`pilot-pass: ${r.ticket ?? "empty queue"}${r.asked?.told ? ", line typed" : ""}${r.gaveUp ? `, ${r.gaveUp.ticket} given back (${r.gaveUp.code})` : ""}`);
      return { ok: true, ticket: r.ticket, told: r.asked?.told === true, started: r.asked?.started === true, state: r.asked?.state ?? null };
    }
    case "pilot-relaunched": {
      const reset = await resetAllAsks(tickets);
      d.log(`pilot-relaunched: ${reset.length} ticket${reset.length === 1 ? "" : "s"} start again from zero`);
      return { ok: true, reset };
    }
    case "brief-columns": {
      if (!d.briefColumns) throw new ChannelError("no brief set is kept in step with the Studio", "refused");
      const r = await d.briefColumns(req.set, req.path, req.values, req.expect);
      // Ni valeur ni texte du Studio dans le journal.
      d.log(`brief-columns: ${r.ok ? `${r.columns.length} written` : r.code}`);
      return r;
    }
    case "studio-sync": {
      if (!d.studioSync) return { ok: true, configured: false, done: true, problems: [] };
      const r = await d.studioSync();
      d.log(`studio-sync: ${r.done ? `done, ${r.problems.length} problem${r.problems.length === 1 ? "" : "s"}` : "still running"}`);
      return { ok: true, configured: true, done: r.done, problems: r.problems };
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

// `cancel-subtask` (T-48), le geste de l'humain (ticket.cancel-subtask) : une sous-tâche d'un ticket en
// développement, en cours ou non, close avec sa raison. Seul ce canal réservé le porte : le Pilote n'a aucun verbe qui
// annule une sous-tâche (T-146.4). Les sous-tâches posées dessus (celles qui la
// suivent dans la pile du dépôt, ses correctifs) ne sont jamais annulées sans `confirm` : l'écran qui l'envoie
// les a montrées. Tout est vérifié avant d'écrire ; dans cet ordre, chaque étape sans effet si on la rejoue :
// la raison écrite, les passages fermés, la sous-tâche `cancelled`, l'exécuteur qui la tient libéré, le ticket
// qui passe en QA quand il ne reste plus rien à faire.
async function cancelSubtask(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const id = ticketId(req.id);
  label(req.by, "cancel-subtask");
  if (typeof req.subtask !== "string" || !isSubtaskId(req.subtask)) throw new ChannelError("cancel-subtask: subtask must be a sub-task id");
  const reason = text(req.reason, "cancel-subtask: reason").trim();
  if (reason === "") throw new ChannelError("cancel-subtask: the reason is empty");
  if (req.confirm !== undefined && req.confirm !== true) throw new ChannelError("cancel-subtask: confirm is true or absent");
  const ticket = await tickets.getTicket({ id });
  if (ticket.status !== "dev") throw new ChannelError(`${id} is ${ticket.status}: a sub-task is cancelled while the ticket is in dev`, "phase");
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const s = subtasks.find((x) => x.id === req.subtask);
  if (!s) throw new ChannelError(`cancel-subtask: ${req.subtask} is not a sub-task of ${id}`, "not-found");
  if (s.status === "done") throw new ChannelError(`cancel-subtask: ${s.id} is done`, "phase");
  const comments = (await tickets.listComments({ ticket: id })).comments;
  const merged = mergedOf(comments);
  // Une sous-tâche fusionnée ne s'annule pas (T-72) : elle se marque fusionnée, par le geste « ce ticket est fusionné ».
  // Notée fusionnée, ou dans le socle selon le dépôt de l'hôte ; un hôte qui ne répond pas ne bloque pas l'annulation
  // (« je ne sais pas » n'est pas « fusionnée »), ce que le geste d'avant faisait déjà.
  if (s.kind === "implementation" && s.status !== "cancelled" && d.host) {
    let inBase: string | null = merged.has(s.id) ? "its pull request is noted merged" : null;
    if (inBase === null) {
      try {
        const r = await branchInBase(d.host, ticket, s, comments);
        if (r.merged) inBase = `its branch is already in ${r.base}`;
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
      }
    }
    if (inBase !== null) throw new ChannelError(`cancel-subtask: ${s.id} is merged (${inBase}): a merged sub-task is not cancelled; say the ticket is merged instead (forge ticket ${id} merged)`, "refused");
  }
  const dependents = [
    ...(s.kind === "implementation" ? stackOf(subtasks, s.repository, merged).filter((x) => x.position > s.position) : []),
    ...live(subtasks).filter((x) => x.kind === "fix" && x.fixes === s.id),
  ];
  if (s.status !== "cancelled" && dependents.length > 0 && req.confirm !== true) {
    throw new ChannelError(`cancel-subtask: ${dependents.map((x) => x.id).join(", ")} ${dependents.length === 1 ? "is" : "are"} stacked on ${s.id}; ` +
      "send confirm once you have seen them: they go on without it", "refused");
  }
  // Une sous-tâche livrée a une pull request : l'annuler la sort de la pile sans la fermer (T-55).
  if (s.status !== "cancelled" && s.pr !== null && req.confirm !== true) {
    throw new ChannelError(`cancel-subtask: ${s.id} has a pull request (${s.pr}); send confirm once you have seen it: it leaves the stack`, "refused");
  }
  // Le dernier travail vivant du ticket : sans lui, rien ne le ferait avancer. Ce geste-là est `ticket.cancel`.
  // Ses correctifs sortent avec elle (`live`) : on compte ce qui reste une fois elle annulée.
  if (s.status !== "cancelled" && live(subtasks.map((x) => (x.id === s.id ? { ...x, status: "cancelled" as const } : x))).length === 0) {
    throw new ChannelError(`cancel-subtask: ${s.id} is the last live sub-task of ${id}: cancel the ticket instead`, "refused");
  }
  if (d.host === undefined || d.host === null) throw new ChannelError("the host does not answer", "refused");
  let holder: string | undefined;
  try {
    const mine = new Set([s.id, ...subtasks.filter((x) => x.kind === "fix" && x.fixes === s.id).map((x) => x.id)]);
    holder = (await d.host.status()).find((e) => mine.has(e.mission?.subtask ?? ""))?.name;
  } catch (e) {
    throw new ChannelError(`the host does not answer: ${e instanceof Error ? e.message : String(e)}`, "refused");
  }
  const already = s.status === "cancelled";
  const fixesOf = new Set([s.id, ...subtasks.filter((x) => x.kind === "fix" && x.fixes === s.id).map((x) => x.id)]);
  if (!already) {
    if (cancelledReasonOf(comments, s.id) !== reason) {
      await tickets.addComment({ ticket: id, author: HUMAN_AUTHOR, kind: "note", subtask: s.id, text: cancelledText(s.id, reason) });
    }
    // Un correctif commencé (celui qu'on annule, ou ceux qui sortent avec leur cible) a déjà pu laisser des commits
    // sur la branche corrigée : le ticket le dit (note de l'orchestrateur, hors de la raison de l'humain), une fois.
    // Un correctif rendu par `ask`, ou libéré pour silence (remis `ready`), a copié ses commits dans le miroir d'équipe : il compte aussi (T-55).
    let asked = new Set<string>();
    try {
      asked = new Set((await tickets.listRuns({ ticket: id })).filter((r) => r.outcome === "asked" || r.outcome === "released").map((r) => r.subtask));
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
    }
    const started = subtasks.filter((x) => x.kind === "fix" && fixesOf.has(x.id) && (x.status === "in-dev" || (x.status === "ready" && asked.has(x.id)))).map((x) => x.id);
    if (started.length > 0 && !comments.some((c) => c.text.startsWith(`${KEPT_COMMITS_MARK} ${s.id}\n`))) {
      await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: s.id, text: `${KEPT_COMMITS_MARK} ${s.id}\n\n${keptCommitsText(started)}` });
    }
    try {
      for (const r of await tickets.listRuns({ ticket: id })) if (r.endedAt === null && fixesOf.has(r.subtask ?? "")) await tickets.closeRun({ ticket: id, id: r.id, outcome: "released" });
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
    }
    await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
    s.status = "cancelled";
  }
  if (holder !== undefined) {
    try {
      // L'arrêt de la mission (T-132) : 60 s pour commiter, puis ses commits sont dans le miroir d'équipe.
      await d.host.stop(holder, "cancelled");
    } catch (e) {
      throw new ChannelError(`${s.id} is cancelled, but its executor was not stopped: ${e instanceof Error ? e.message : String(e)}; send it again`, "refused");
    }
  }
  // Il ne reste rien à faire : le ticket va en QA, comme quand la dernière sous-tâche finit.
  if (finished(subtasks)) {
    const waits = askedByLive(subtasks, await tickets.listRequests({ ticket: id, open: true })).some(fromDeveloper);
    if (!waits) await tickets.setTicketStatus({ id, status: "qa" });
  }
  d.log(`cancel-subtask ${id}: ${s.id}${already ? " (already)" : ""}`);
  return { ok: true, already, released: holder ?? null, dependents: dependents.map((x) => x.id), phase: await phaseOf(tickets, id), wake: false };
}

// `merge-ticket` (T-72), le geste de l'humain « ce ticket est fusionné », dans tout état où du code vit (dev, qa,
// human-review, pr-review). Il ne se fie ni à un agent ni au poste : chaque branche d'implémentation vivante doit
// être prouvée dans le socle de son dépôt par l'épreuve unique de l'hôte (`branchInBase`, T-220), sauf celle dont une note de
// fusion vaut déjà preuve (écrite après l'épreuve, ou sur la parole de l'humain) : une note écrite sur la seule parole du poste
// est reprouvée. Trois réponses par branche : fusionnée ; « non » (la base ne contient pas ce changement), qui refuse en
// nommant la branche, la base et ce qui manque, sans rien écrire ; « pas prouvé » (miroir pas à jour, conflit…), que la lecture
// montre avec sa raison (`unproven`) : l'humain peut fermer le ticket sur sa parole, par `confirm`, et la note dit qu'il l'a
// fait sans preuve. Sans `confirm` il ne fait que lire : il rend ce qu'il défait (les missions retirées, les exécuteurs libérés,
// la QA qui ne partira pas) pour que l'écran le montre et demande ; avec `confirm` il refait la vérification (le dépôt a pu
// bouger), puis écrit dans l'ordre de `pr-states` : les notes de fusion, les missions retirées et exécuteurs libérés, la QA
// libérée, le ticket `done`. Rien ne se ferme de soi-même sur un « pas prouvé » : seul ce geste. Chaque étape est sans effet rejouée.
async function mergeTicket(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const id = ticketId(req.id);
  label(req.by, "merge-ticket");
  if (req.confirm !== undefined && req.confirm !== true) throw new ChannelError("merge-ticket: confirm is true or absent");
  if (req.word !== undefined && req.word !== true) throw new ChannelError("merge-ticket: word is true or absent");
  const t = await tickets.getTicket({ id });
  if (t.status === "done") return { ok: true, already: true, confirmed: true, undoes: [], phase: await phaseOf(tickets, id), wake: false };
  if (!PR_STATES_STATUSES.includes(t.status)) throw new ChannelError(`${id} is ${t.status}: a ticket is merged from dev, qa, human-review or pr-review`, "phase");
  if (!d.host) throw new ChannelError("the host does not answer", "refused");
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const comments = (await tickets.listComments({ ticket: id })).comments;
  const proven = provenOf(comments);
  const impl = subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled");
  if (impl.length === 0) throw new ChannelError(`merge-ticket: ${id} has no sub-task to merge`, "refused");
  const fresh: string[] = [];
  const missing: string[] = [];
  const unproven: { subtask: string; branch: string; base: string; reason: string; detail: string }[] = [];
  const unprovenWhy: string[] = [];
  const leftoverNotes: string[] = [];
  // Le travail non livré est dit à l'humain avant qu'il confirme (T-239) : celui que la lecture de la pull request a noté (`leftoverOf`),
  // pour une sous-tâche déjà prouvée comme pour une autre.
  const recorded = leftoverOf(comments);
  const leftoverLine = (sid: string, l: Leftover): string => `${sid}: ${l.count} commit(s) of the team are not in its merged pull request (${l.ids.join(" ")}) and stay on the team branch`;
  for (const s of impl) {
    if (proven.has(s.id)) {
      const l = recorded.get(s.id);
      if (l !== undefined && l.count > 0) leftoverNotes.push(leftoverLine(s.id, l));
      continue;
    }
    const r = await branchInBase(d.host, t, s, comments);
    if (r.leftover !== undefined) leftoverNotes.push(leftoverLine(s.id, r.leftover));
    if (r.state === "merged") fresh.push(s.id);
    else if (r.state === "unproven") {
      unproven.push({ subtask: s.id, branch: r.branch, base: r.base, reason: r.reason ?? "unknown", detail: r.detail ?? "" });
      unprovenWhy.push(r.why);
    } else missing.push(r.why);
  }
  if (missing.length > 0) {
    throw new ChannelError(`merge-ticket: ${missing.join("; ")}${unprovenWhy.length > 0 ? `; ${unprovenWhy.join("; ")}` : ""}: ${id} is not merged, nothing was changed`, "refused");
  }
  // Ce que le geste défait : les missions qui tiennent ce code (la sous-tâche, ses correctifs) et la QA.
  const mine = new Set(subtasks.filter((s) => s.kind === "implementation" ? impl.some((x) => x.id === s.id) : impl.some((x) => x.id === s.fixes)).map((s) => s.id));
  let held: { name: string; what: string }[];
  try {
    held = (await d.host.status()).flatMap((e) => e.mission !== null && e.mission.ticket === id && (e.mission.kind === "qa" || mine.has(e.mission.subtask))
      ? [{ name: e.name, what: e.mission.kind === "qa" ? "the QA" : `${e.mission.kind} of ${e.mission.subtask}` }] : []);
  } catch (e) {
    throw new ChannelError(`the host does not answer: ${e instanceof Error ? e.message : String(e)}`, "refused");
  }
  const undoes = [...held.map((h) => `${h.name} is released (${h.what})`), `${id} goes ${t.status} -> done, with no QA`, ...leftoverNotes];
  const phase = await phaseOf(tickets, id);
  if (req.confirm !== true) {
    return { ok: true, already: false, confirmed: false, merged: impl.map((s) => s.id), undoes, ...(unproven.length > 0 ? { unproven } : {}), phase, wake: false };
  }
  // Fermer sur « pas prouvé » est la parole de l'humain, dite : `word` accompagne `confirm` seulement quand il a vu la raison (la
  // lecture ci-dessus). Un `confirm` seul, préparé d'avance par un menu, ne la donne pas : il refuse en disant pourquoi.
  if (unproven.length > 0 && req.word !== true) {
    throw new ChannelError(`merge-ticket: ${unprovenWhy.join("; ")}: the host cannot prove it, so nothing was changed; close the ticket on your word only after reading why (forge ticket ${id} merged)`, "refused");
  }
  // Après l'épreuve : `host`. Sur la parole de l'humain, sans épreuve : `human`, et la note dit lesquelles et pourquoi.
  if (fresh.length > 0) {
    await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: fresh.length === 1 ? fresh[0]! : null, text: mergedText(fresh, new Map(), "host") });
  }
  if (unproven.length > 0) {
    const ids = unproven.map((u) => u.subtask);
    const said = unproven.map((u) => `closed by the human without proof: ${u.branch} in ${u.base} (${u.reason}: ${u.detail.replace(/\s+/g, " ").slice(0, 300)})`);
    await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: ids.length === 1 ? ids[0]! : null, text: mergedText(ids, new Map(), "human", said) });
  }
  try {
    await retireMerged(tickets, d.host, id, subtasks, impl.map((s) => s.id));
    if (t.status === "qa") await releaseQa(d.host, id);
  } catch (e) {
    throw new ChannelError(`merge-ticket ${id}: the merge is noted, but ${e instanceof Error ? e.message : String(e)}; send it again`, "refused");
  }
  await tickets.setTicketStatus({ id, status: "done" });
  d.log(`merge-ticket ${id}: ${impl.length} sub-task${impl.length === 1 ? "" : "s"} merged, done${unproven.length > 0 ? ` (${unproven.length} on the human's word, without proof)` : ""}`);
  return { ok: true, already: false, confirmed: true, merged: impl.map((s) => s.id), undoes, phase: await phaseOf(tickets, id), wake: false };
}

// `chain-ticket` (T-134), le geste de l'humain qui pose ou retire l'option « enchaîner » sur un ticket, et sur ce
// ticket seulement. Par défaut un ticket qui part du travail d'un autre attend que la revue de celui-ci soit validée
// (livré) ; avec l'option il part dès sa QA, et une revue qui change le ticket du bas fait alors replacer celui-ci.
// Deux temps, comme `merge-ticket` : sans `confirm`, une lecture qui dit l'effet (`effect`) et le prix (`price`),
// sans rien écrire ; avec, il écrit la marque (qui, quand). Un ticket déjà commencé sur la branche d'un autre y reste,
// option ou non : le geste le dit (`effect: "none"`).
//  - `effect` : "starts-now" (il part tout de suite de la pile attendue), "starts-at-qa" (il partira dès la QA du ticket
//    attendu), "waits" (il attendra la livraison du ticket attendu), "none" (rien ne change maintenant) ;
//  - `price` : "replaced-on-review" quand la pose l'expose à un replacement si la revue change le ticket attendu.
async function chainTicket(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const id = ticketId(req.id);
  const by = label(req.by, "chain-ticket") ?? HUMAN_AUTHOR;
  if (typeof req.chain !== "boolean") throw new ChannelError("chain-ticket: chain is true (set the option) or false (remove it)");
  if (req.confirm !== undefined && req.confirm !== true) throw new ChannelError("chain-ticket: confirm is true or absent");
  const t = await tickets.getTicket({ id });
  if (t.status === "done" || t.status === "cancelled") throw new ChannelError(`${id} is ${t.status}`, "phase");
  if (tickets.setTicketChain === undefined) {
    throw new ChannelError("chain-ticket: the ticket base does not keep the chain option (its adapter does not know setTicketChain): the ticket waits for the review of the ticket it starts from", "refused");
  }
  const chain = req.chain;
  const already = (t.chain !== undefined) === chain;
  // L'effet d'après ce que le ticket attend : un seul ticket, du même dépôt, avec une pile à lui (comme `startsFrom`).
  const on = t.dependsOn ?? [];
  let effect: "starts-now" | "starts-at-qa" | "waits" | "none" = "none";
  let waits: string | null = null;
  if (on.length === 1 && !(await begunOf(tickets, id))) {
    waits = on[0]!;
    const waited = await tickets.getTicket({ id: waits });
    const same = t.repositories.length === 1 && waited.repositories.length === 1 && t.repositories[0]!.name === waited.repositories[0]!.name;
    if (same && waited.status !== "cancelled") {
      const passed = PASSED_QA.includes(waited.status);
      const delivered = DELIVERED.includes(waited.status);
      if (chain) effect = delivered ? "none" : passed ? "starts-now" : "starts-at-qa";
      else effect = passed && !delivered ? "waits" : "none";
    }
  }
  const price = chain && !already && waits !== null ? "replaced-on-review" : null;
  const phase = await phaseOf(tickets, id);
  if (req.confirm !== true) return { ok: true, already, confirmed: false, chain, waits, effect: already ? "none" : effect, price, phase, wake: false };
  if (!already) {
    // Un adaptateur qui répond `unknown op` rend `undefined` (client de adapter-protocol).
    const after: Ticket | undefined = await tickets.setTicketChain({ id, chain: chain ? { by, at: new Date().toISOString() } : null });
    if (after === undefined) throw new ChannelError("chain-ticket: the ticket base does not keep the chain option (its adapter does not know setTicketChain)", "refused");
    d.log(`chain-ticket ${id}: ${chain ? `set by ${by}` : "removed"}`);
  }
  return { ok: true, already, confirmed: true, chain, waits, effect: already ? "none" : effect, price, phase, wake: false };
}

// `pass-ticket` (T-134), le geste de l'humain « faire passer maintenant » : pose sur le ticket une marque, avec son auteur et
// son heure, qui le met devant tous les rangs de la file jusqu'à sa fin (terminé, annulé) ou jusqu'à ce que `pass: false` la
// retire. Deux temps, comme `merge-ticket` : sans `confirm`, une lecture qui dit `effect` (et la mission qu'elle interromprait,
// `interrupts`), sans rien écrire ; avec, il pose la marque puis fait ce qu'il a dit.
//  - `effect` : "free-executor" (un exécuteur est libre : le ticket le prend), "interrupts" (la mission la moins bien placée
//    parmi les tickets non marqués est arrêtée par l'opération d'arrêt de T-132, raison `priority`, ses commits gardés ; sa
//    sous-tâche redevient prête et reprend à son rang), "waits" (tous les exécuteurs portent des tickets marqués, ou
//    aucun n'est joignable : rien n'est interrompu, le ticket est premier de la file), "running" (une mission le tient déjà),
//    "nothing" (rien à distribuer : la marque est posée, elle ne lance pas un ticket non lancé, ne répond à rien et ne lève
//    aucune attente) ;
//  - `interrupts` : `{ticket, subtask, mission}` de la mission arrêtée, ou null.
// La mission interrompue est gardée dans la marque : la lecture du ticket dit pour qui elle l'a été.
async function passTicket(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const id = ticketId(req.id);
  const by = label(req.by, "pass-ticket") ?? HUMAN_AUTHOR;
  if (typeof req.pass !== "boolean") throw new ChannelError("pass-ticket: pass is true (mark the ticket) or false (remove the mark)");
  if (req.confirm !== undefined && req.confirm !== true) throw new ChannelError("pass-ticket: confirm is true or absent");
  const t = await tickets.getTicket({ id });
  if (t.status === "done" || t.status === "cancelled") throw new ChannelError(`${id} is ${t.status}`, "phase");
  if (tickets.setTicketPass === undefined) {
    throw new ChannelError("pass-ticket: the ticket base does not keep the pass-now mark (its adapter does not know setTicketPass): the queue keeps its order by rank", "refused");
  }
  const pass = req.pass;
  const phase = await phaseOf(tickets, id);
  if (!pass) {
    const already = t.pass === undefined;
    if (req.confirm === true && !already) {
      if (await tickets.setTicketPass({ id, pass: null }) === undefined) throw new ChannelError("pass-ticket: the ticket base does not keep the pass-now mark (its adapter does not know setTicketPass)", "refused");
      d.log(`pass-ticket ${id}: mark removed`);
    }
    return { ok: true, already, confirmed: req.confirm === true, pass, effect: "none", interrupts: null, phase, wake: false };
  }
  const stamp = t.pass ?? { by, at: new Date().toISOString() };
  const plan = await passPlanOf(d, t, stamp);
  // Déjà marqué : seul un geste qui interrompt encore (une mission libérée entre-temps) a quelque chose à faire.
  const already = t.pass !== undefined;
  // « Faire passer maintenant » demande au ticket d'avancer : sur un ticket en pause (T-145), il vaut reprise (`resumes`).
  const resumes = t.parked !== undefined;
  const said = { ok: true as const, already, pass, resumes, effect: plan.effect, interrupts: plan.interrupts === null ? null : { ticket: plan.interrupts.ticket, subtask: plan.interrupts.subtask, mission: plan.interrupts.mission }, phase, wake: false };
  if (req.confirm !== true) return { ...said, confirmed: false };
  if (resumes) await liftPause(d, id);
  if (!already) {
    if (await tickets.setTicketPass({ id, pass: stamp }) === undefined) throw new ChannelError("pass-ticket: the ticket base does not keep the pass-now mark (its adapter does not know setTicketPass)", "refused");
    d.log(`pass-ticket ${id}: marked by ${by}`);
  }
  if (plan.interrupts !== null && d.host) {
    const { executor, ...mission } = plan.interrupts;
    try {
      await d.host.stop(executor, "priority");
    } catch (e) {
      throw new ChannelError(`${id} is marked, but ${mission.ticket}'s mission on ${executor} was not stopped: ${e instanceof Error ? e.message : String(e)}; send it again`, "refused");
    }
    await tickets.setTicketPass({ id, pass: { ...stamp, interrupted: mission } });
    d.log(`pass-ticket ${id}: stopped ${mission.mission} of ${mission.ticket} on ${executor}`);
  }
  return { ...said, confirmed: true };
}

// La forme `PauseLine` de shared/src/workstation-api/results.ts (le contrôle n'importe pas ce dossier).
type PauseLine = { executor: string; subtask: string; by: "human" | "preview"; since: string };

// T-223 : les pauses faites que l'hôte dit, rangées par ticket : un exécuteur en pause qui tient encore une mission (la condition de `pauseLines` de
// l'hôte). Le fait est de forme fermée ; un nom d'exécuteur invalide n'est pas en pause pour le contrôle. Le contrôle n'a aucun verbe de pause.
function pauseLinesOf(rows: readonly ExecutorStatus[]): Map<string, PauseLine[]> {
  const by = new Map<string, PauseLine[]>();
  for (const e of rows) {
    if (e.pause === undefined || e.mission === null || !isExecutorName(e.name)) continue;
    by.set(e.mission.ticket, [...(by.get(e.mission.ticket) ?? []), { executor: e.name, subtask: e.mission.subtask, by: e.pause.by, since: e.pause.since }]);
  }
  return by;
}

async function pausesOfTicket(d: ChannelDeps, id: string): Promise<PauseLine[]> {
  if (!d.host) return [];
  try {
    return pauseLinesOf(await d.host.status()).get(id) ?? [];
  } catch {
    return [];
  }
}

// `pause-ticket` et `resume-ticket` (T-145), les gestes de l'humain : poser sur un ticket qui n'est ni terminé ni annulé la
// marque de pause (qui, quand), ou la retirer. Rejoué, le geste ne change ni l'auteur ni l'heure (`already`). Un
// adaptateur qui ne garde pas la marque le refuse, jamais en silence.
// À la pause, les missions en cours du ticket sont arrêtées par l'opération d'arrêt de T-132 (raison `paused` : 60 s pour
// commiter, le commit de travail en cours, le compte rendu d'étape ; leurs sous-tâches redeviennent prêtes à l'évènement
// `stopped`, leurs exécuteurs sont libérés). La marque est posée avant, jamais après : rien ne repart pendant le délai.
// Rejoué, le geste redemande l'arrêt des missions que le ticket tient encore (un arrêt refusé se renvoie).
// Reprendre ne démarre rien : la marque tombe, le tour suivant distribue à son rang.
async function pauseGesture(d: ChannelDeps, pause: boolean, id: string, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  const verb = pause ? "pause-ticket" : "resume-ticket";
  const t = await tickets.getTicket({ id });
  if (pause && (t.status === "done" || t.status === "cancelled")) throw new ChannelError(`${id} is ${t.status}: it is not paused`, "phase");
  const phase = await phaseOf(tickets, id);
  const already = (t.parked !== undefined) === pause;
  let parked = t.parked ?? null;
  if (!already) {
    if (tickets.setTicketParked === undefined) {
      throw new ChannelError(`${verb}: the ticket base does not keep the pause of a ticket (its adapter does not know setTicketParked): nothing is paused`, "refused");
    }
    // Un adaptateur qui répond `unknown op` rend `undefined` (client de adapter-protocol).
    const after: Ticket | undefined = await tickets.setTicketParked({ id, parked: pause ? { by: by ?? HUMAN_AUTHOR, at: new Date().toISOString() } : null });
    if (after === undefined) throw new ChannelError(`${verb}: the ticket base does not keep the pause of a ticket (its adapter does not know setTicketParked): nothing is paused`, "refused");
    parked = after.parked ?? null;
    d.log(`${verb} ${id}: ${pause ? `paused by ${after.parked?.by ?? "human"}` : "resumed"}`);
  }
  const stopped = pause ? await stopMissionsOf(d, id) : [];
  return { ok: true, already, parked, stopped, phase, wake: false };
}

// `relaunch-ticket` (T-155), le geste de l'humain seul sur un ticket « à vous » après trois refus de la QA : il écrit ce qu'il veut
// voir essayer. Les correctifs des défauts restants (ceux du dernier verdict) partent avec sa consigne, citée dans leur texte comme
// sa parole entre deux marques (elle ne change ni la spec ni le plan), par le chemin des correctifs d'une QA (un par sous-tâche) ;
// le compte des refus repart de zéro (le verdict « retenu » l'a remis à zéro, trois essais de plus) ; la consigne, son auteur et
// sa date restent sur le ticket par une note de l'orchestrateur que personne n'efface. Rejoué après un arrêt au milieu : la note
// d'un même verdict n'est pas écrite deux fois, et addFix ne crée rien deux fois.
async function relaunchGesture(d: ChannelDeps, id: string, req: Obj, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  const body = text(req.text, "relaunch-ticket: text");
  if (body.trim() === "") throw new ChannelError("relaunch-ticket: the instruction is empty: write what you want to see tried");
  if (Buffer.byteLength(body, "utf8") > RELAUNCH_MAX) throw new ChannelError(`relaunch-ticket: the instruction is longer than ${RELAUNCH_MAX} bytes`);
  if (body.includes(RELAUNCH_OPEN) || body.includes(RELAUNCH_CLOSE)) throw new ChannelError("relaunch-ticket: the instruction holds a mark of the quotation");
  const t = await tickets.getTicket({ id });
  const { comments } = await tickets.listComments({ ticket: id });
  if (!heldForHuman(t, comments) || heldCause(t, comments) !== "three-refusals") {
    throw new ChannelError(`${id} is not held after three refusals of the QA: there is nothing to relaunch`, "phase");
  }
  // Un secret dans la consigne : le même contrôle que le carnet, fait par l'hôte qui tient la liste des secrets.
  await hostOf(d).checkNotebookEntry({ title: "Instruction", text: body, files: [] });
  const verdict = lastVerdict(comments)!;
  const pass = qaPasses(comments).filter((p) => p.event === verdict.event).at(-1);
  const who = by ?? HUMAN_AUTHOR;
  if (!relaunchesOf(comments).some((r) => r.event === verdict.event)) {
    await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: relaunchNote(verdict.event, who, body) });
  }
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const ids: string[] = [];
  for (const f of fixesOf(t, subtasks, pass?.defects ?? [], body)) ids.push((await addFix(tickets, t, f)).id);
  await tickets.setTicketStatus({ id, status: "dev" });
  d.log(`relaunch-ticket ${id}: ${ids.length} fixes from the verdict ${verdict.event}, ticket to dev`);
  return gestureReply(tickets, id, { already: false, fixes: ids });
}

// `accept-refusal` (T-155), le geste de l'humain seul « accepter malgré le refus de la QA ». Deux temps : sans `confirm`, une lecture
// (l'évènement du dernier verdict et ses défauts, rien d'écrit) ; avec, et l'évènement lu, il refuse si ce n'est plus le dernier
// verdict. Deux états l'offrent : un ticket « à vous » après trois refus (le dossier est déjà là), et un ticket après un premier ou
// un second refus, dont les correctifs sont en cours ou finis (accepter plus tôt, `acceptEarly`). Sur un oui : la trace sur le ticket
// (note de l'orchestrateur), les défauts au carnet (groupés par sous-tâche, identifiants déterministes), le texte de la pull request
// de chaque sous-tâche touchée complété par le programme, la ligne du compte rendu de relecture. Rejoué après un arrêt au milieu,
// chaque étape se reprend sans rien écrire deux fois.
async function acceptRefusal(d: ChannelDeps, id: string, req: Obj, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  if (req.confirm !== undefined && req.confirm !== true) throw new ChannelError("accept-refusal: confirm is true or absent");
  const t = await tickets.getTicket({ id });
  const comments = (await tickets.listComments({ ticket: id })).comments;
  const last = lastVerdict(comments);
  const early = acceptableEarly(t, comments);
  if (!early && (!heldForHuman(t, comments) || last === null)) {
    throw new ChannelError(`${id} is not held for you after a refusal of the QA, and has no fix under way after one: there is nothing to accept`, "phase");
  }
  const verdict = last!;
  const defects = defectsOfVerdict(comments, verdict.event) ?? [];
  const prior = acceptancesOf(comments).findLast((a) => a.event === verdict.event);
  const subtasks = early ? await tickets.listSubtasks({ ticket: id }) : [];
  // Les correctifs du dernier verdict que l'acceptation arrête : ceux qui ne sont pas finis.
  const fixIds = new Set(qaPasses(comments).findLast((p) => p.event === verdict.event)?.fixes ?? []);
  const stopping = subtasks.filter((x) => x.kind === "fix" && fixIds.has(x.id) && x.status !== "done" && x.status !== "cancelled");
  // Un correctif déjà annulé par un essai interrompu garde peut-être son exécuteur : l'arrêt se redemande pour lui aussi.
  const stopFor = subtasks.filter((x) => x.kind === "fix" && fixIds.has(x.id) && x.status !== "done");
  if (req.confirm !== true) {
    return {
      ok: true, confirmed: false, already: prior !== undefined, event: verdict.event,
      defects: securityFirst(defects).map((x) => ({ subtask: x.subtask, reason: x.reason ?? null, security: x.security === true, text: (x.text.split("\n", 1)[0] ?? "").slice(0, 300) })),
      ...(early ? { early: true, stopping: stopping.map((x) => x.id) } : {}), phase: null, wake: false,
    };
  }
  if (typeof req.verdict !== "number" || !Number.isInteger(req.verdict)) throw new ChannelError("accept-refusal: verdict is the number of the verdict you read");
  if (req.verdict !== verdict.event) {
    throw new ChannelError(`accept-refusal: verdict ${req.verdict} is not the last verdict of ${id} (it is ${verdict.event}): read it again before you accept`, "stale");
  }
  if (d.notebook === undefined) throw new ChannelError("accept-refusal: the notebook is not kept here, so the defects could not be kept", "refused");
  let holders: string[] = [];
  if (early) {
    if (d.host === undefined || d.host === null) throw new ChannelError("the host does not answer", "refused");
    // Tout est vérifié avant d'écrire : rien d'autre que ces correctifs ne doit rester à faire, sinon le ticket n'irait jamais en QA.
    const left = live(subtasks).filter((x) => x.status !== "done" && !stopping.some((f) => f.id === x.id));
    if (left.length > 0) throw new ChannelError(`${left.map((x) => x.id).join(", ")} ${left.length === 1 ? "is" : "are"} still to do and ${left.length === 1 ? "is" : "are"} not a fix of the last refusal: the ticket would not reach its QA; settle ${left.length === 1 ? "it" : "them"} first`, "refused");
    let held: ExecutorStatus[];
    try {
      held = await d.host.status();
    } catch (e) {
      throw new ChannelError(`the host does not answer: ${e instanceof Error ? e.message : String(e)}`, "refused");
    }
    // Une QA qui tourne rendra son verdict : accepter celui d'avant n'aurait plus de sens.
    if (held.some((e) => e.mission?.kind === "qa" && e.mission.ticket === id)) {
      throw new ChannelError(`${id}'s QA is running: wait for its verdict, then accept it`, "refused");
    }
    holders = held.flatMap((e) => (e.mission?.ticket === id && e.mission.kind !== "consolidate" && stopFor.some((f) => f.id === e.mission!.subtask) ? [e.name] : []));
  }
  const who = by ?? HUMAN_AUTHOR;
  if (prior === undefined) await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: acceptanceNote(verdict.event, who, defects) });
  const at = new Date().toISOString();
  for (const e of acceptedObservations(id, verdict.event, who, defects)) {
    const entry = entryFrom({ id: e.id, ticket: id, event: String(verdict.event), at, author: "qa" }, e.observation);
    if (entry !== null) d.notebook.add(entry);
  }
  if (early) {
    await stopFixes(d, id, verdict.event, stopping, holders, comments);
    // Le dossier n'existe pas : la mission courte le produit ; le texte de chaque pull request sera complété à sa fin.
    await tickets.setTicketStatus({ id, status: "qa" });
    d.log(`accept-refusal ${id}: verdict ${verdict.event} accepted early by ${who}, ${stopping.length} fix${stopping.length === 1 ? "" : "es"} stopped, the ticket waits for the dossier`);
    return {
      ok: true, confirmed: true, already: prior !== undefined, early: true, event: verdict.event, by: prior?.by ?? who, at: prior?.at ?? at,
      accepted: defects.length, stopped: stopping.map((x) => x.id), awaiting: "dossier", phase: await phaseOf(tickets, id), wake: false,
    };
  }
  // Le texte de la pull request de chaque sous-tâche qui porte un défaut accepté (un défaut transverse : le haut de la pile).
  await writeAcceptedPrTexts(tickets, id, defects);
  const after = (await tickets.listComments({ ticket: id })).comments;
  const stored = reviewOf(after);
  const accepted = acceptancesOf(after).findLast((a) => a.event === verdict.event)!;
  if (stored !== null) {
    const next = withAttention(stored.text, acceptedReviewNote(accepted));
    if (next !== stored.text) await tickets.addComment({ ticket: id, author: REPORT_AUTHOR, kind: "note", text: next });
  }
  d.log(`accept-refusal ${id}: verdict ${verdict.event} accepted by ${who}, ${defects.length} defect${defects.length === 1 ? "" : "s"}`);
  return { ok: true, confirmed: true, already: prior !== undefined, event: verdict.event, by: accepted.by, at: accepted.at, accepted: defects.length, phase: null, wake: false };
}

// Accepter plus tôt (T-155) : les correctifs du verdict accepté qui ne sont pas finis sont arrêtés (l'opération d'arrêt de T-132 :
// 60 s pour commiter, l'hôte commite lui-même ce qui reste, `chore: work in progress`) et leurs sous-tâches rangées `cancelled`, ni
// supprimées ni reprises ; les passages ouverts sont fermés. Les correctifs commencés sont notés (`[forge accept] stopped`) : la mission
// courte nomme leur branche, dont le commit d'attente fait partie du sommet accepté. Chaque étape est sans effet si on la rejoue ;
// la sous-tâche est annulée avant l'arrêt, pour que l'évènement `stopped` ne la remette pas à `ready`.
async function stopFixes(d: ChannelDeps, id: string, event: number, stopping: Subtask[], holders: string[], comments: Comment[]): Promise<void> {
  const { tickets } = d;
  let asked = new Set<string>();
  try {
    asked = new Set((await tickets.listRuns({ ticket: id })).filter((r) => r.outcome === "asked" || r.outcome === "released").map((r) => r.subtask).filter((x): x is string => x !== null));
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
  }
  const started = stopping.filter((x) => x.status === "in-dev" || (x.status === "ready" && asked.has(x.id)));
  if (started.length > 0 && !comments.some((c) => c.author === VERDICT_AUTHOR && c.text.startsWith(`[forge accept] stopped event ${event}`))) {
    await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: stoppedNote(event, started.map((x) => ({ fix: x.id, branch: `agent/${x.fixes ?? x.id}` }))) });
  }
  for (const s of stopping) {
    if (cancelledReasonOf(comments, s.id) === null) {
      await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: s.id, text: cancelledText(s.id, `The human accepted the QA's refusal (verdict ${event}) before the third one: this fix is not made. Its commits stay on the branch it fixes.`) });
    }
    try {
      for (const r of await tickets.listRuns({ ticket: id })) if (r.endedAt === null && r.subtask === s.id) await tickets.closeRun({ ticket: id, id: r.id, outcome: "released" });
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
    }
    await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
  }
  for (const name of holders) {
    try {
      await d.host!.stop(name, "cancelled");
    } catch (e) {
      throw new ChannelError(`${id}: its fixes are cancelled, but ${name} was not stopped: ${e instanceof Error ? e.message : String(e)}; send the gesture again`, "refused");
    }
  }
}

// Les missions que le ticket tient, arrêtées (raison `paused`) : `{executor, subtask, mission}` de chacune. L'hôte laisse 60 s
// à l'agent et n'en fait qu'un arrêt par exécuteur, redemandé ou non. Sans hôte (un contrôle sans exécuteurs), rien à arrêter.
// Un arrêt qui échoue ne défait pas la marque : le geste est refusé, et renvoyé il finit ce qui reste.
async function stopMissionsOf(d: ChannelDeps, id: string): Promise<{ executor: string; subtask: string; mission: string }[]> {
  if (!d.host) return [];
  let held: ExecutorStatus[];
  try {
    held = await d.host.status();
  } catch (e) {
    throw new ChannelError(`${id} is paused, but the host does not answer, so its missions were not stopped: ${e instanceof Error ? e.message : String(e)}; send the gesture again`, "refused");
  }
  const stopped: { executor: string; subtask: string; mission: string }[] = [];
  for (const e of held) {
    const m = e.mission;
    if (m === null || m.ticket !== id || m.kind === "consolidate") continue;
    try {
      await d.host.stop(e.name, "paused");
    } catch (err) {
      throw new ChannelError(`${id} is paused, but ${m.subtask}'s mission on ${e.name} was not stopped: ${err instanceof Error ? err.message : String(err)}; send the gesture again`, "refused");
    }
    stopped.push({ executor: e.name, subtask: m.subtask, mission: m.kind });
    d.log(`pause-ticket ${id}: stopped ${m.kind} ${m.subtask} on ${e.name}`);
  }
  return stopped;
}

// Lever la pause d'un ticket par un geste qui lui demande d'avancer (`launch`, `pass-ticket`) : vrai quand la marque tombe.
// Les gestes d'un ticket se jouent l'un après l'autre : une pause arrivée après ce geste vient après lui et l'emporte.
async function liftPause(d: ChannelDeps, id: string): Promise<boolean> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  if (t.parked === undefined) return false;
  if (tickets.setTicketParked === undefined || await tickets.setTicketParked({ id, parked: null }) === undefined) {
    throw new ChannelError(`${id} is paused and the ticket base does not keep the pause of a ticket: it was not resumed`, "refused");
  }
  d.log(`${id}: the pause is lifted by a gesture that asks the ticket to go on`);
  return true;
}

// Ce que le geste ferait de `t` marqué par `stamp` : ce qu'il a à distribuer, les exécuteurs, et l'ordre de la file.
async function passPlanOf(d: ChannelDeps, t: Ticket, stamp: NonNullable<Ticket["pass"]>) {
  const { tickets } = d;
  const work = await passWork(d, t);
  if (work !== "qa" && work !== "dev") return planPass(work, [], new Set(), () => RANK.fresh, () => t);
  let executors: ExecutorStatus[];
  try {
    executors = d.host ? await d.host.status() : [];
  } catch (e) {
    throw new ChannelError(`pass-ticket: the host does not answer (${e instanceof Error ? e.message : String(e)})`, "refused");
  }
  const all = (await tickets.listTickets({})).tickets;
  const passed = passedTickets(all.map((x) => (x.id === t.id ? { ...x, pass: stamp } : x)));
  const byId = new Map(all.map((x) => [x.id, x]));
  const ranks = new Map<string, ReturnType<typeof missionRank>>();
  const remaining = new Map<string, number>();
  for (const e of executors) {
    const m = e.mission;
    if (m === null) continue;
    const subtasks = await tickets.listSubtasks({ ticket: m.ticket });
    remaining.set(m.ticket, live(subtasks).filter((x) => x.status !== "done").length);
    const runs = await tickets.listRuns({ ticket: m.ticket });
    const mine = subtasks.find((x) => x.id === m.subtask);
    // Un développement d'un ticket commencé : un correctif, une sous-tâche reprise, ou un ticket qui a déjà du travail fait.
    const begun = mine?.kind === "fix" || runs.some((r) => r.subtask !== m.subtask) || runs.filter((r) => r.subtask === m.subtask).length > 1
      || subtasks.some((x) => x.id !== m.subtask && x.status === "done");
    ranks.set(e.name, missionRank(m, begun));
  }
  return planPass(
    work, executors, new Set(passed.keys()), (e) => ranks.get(e.name)!,
    (id) => byId.get(id) ?? t, { effective: effectivePriorities(all).byId, remaining, passed },
  );
}

// Ce que le ticket a à distribuer maintenant : une QA, une sous-tâche prête, rien (retenu par une question, une attente, un
// statut qui n'a rien à lancer), ou une mission le tient déjà.
async function passWork(d: ChannelDeps, t: Ticket): Promise<PassWork> {
  const { tickets } = d;
  if (t.status !== "dev" && t.status !== "qa") return null;
  let held: ExecutorStatus[] = [];
  try {
    held = d.host ? await d.host.status() : [];
  } catch {
    held = [];
  }
  if (held.some((e) => e.mission?.ticket === t.id)) return "running";
  const subtasks = await tickets.listSubtasks({ ticket: t.id });
  if (askedByLive(subtasks, await tickets.listRequests({ ticket: t.id, open: true })).some((r) => r.answer === null && fromDeveloper(r))) return null;
  if (t.status === "qa") return finished(subtasks) ? "qa" : null;
  const s = activeSubtask(subtasks);
  if (s === null || s.status !== "ready") return null;
  // Une attente qui retient encore le ticket (la marque ne la lève pas) : pas de travail à distribuer.
  if ((t.dependsOn ?? []).length > 0 && await notBegun(tickets, t.id)) {
    const byId = new Map((await tickets.listTickets({})).tickets.map((x) => [x.id, x]));
    if (waitsOf(t, byId).kind !== "free" && (await stackedOn(tickets, t, false)) === null) return null;
    if (d.mirrorWaits?.().get(t.id) !== undefined) return null;
  }
  return "dev";
}

// Un ticket commencé : une sous-tâche confiée ou finie, ou un passage ouvert (la règle de `notBegun`).
const begunOf = async (tickets: Connector, id: string): Promise<boolean> => !(await notBegun(tickets, id));

// T-239 : ce que le poste a lu par pull request, `{ <sous-tâche>: { number, repository, base, merge, tip, sameRepo } }`. Refusé en entier : une clé
// inconnue, un numéro ou un dépôt qui ne sont pas ceux du lien `pr` que forge a enregistré pour cette sous-tâche (`shipped`), un identifiant
// de commit qui n'est pas 40 ou 64 chiffres hexadécimaux, une pull request d'un fork, une sous-tâche qui n'est pas une implémentation
// vivante du ticket. Rien d'autre n'est lu ; l'hôte refait les deux contrôles dans son miroir (branchInBase).
const PR_LINK = /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/pull\/([1-9][0-9]{0,8})$/;
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function parsePrReads(raw: unknown, id: string, subtasks: Subtask[]): Map<string, PrRead> {
  const out = new Map<string, PrRead>();
  if (raw === undefined) return out;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw) || Object.keys(raw).length > STACK_MAX) {
    throw new ChannelError(`pr-states: prs must be an object of at most ${STACK_MAX} sub-task ids to what was read on their pull request`);
  }
  for (const [sid, v] of Object.entries(raw as Record<string, unknown>)) {
    const s = subtasks.find((x) => x.id === sid);
    if (!s || s.kind !== "implementation" || s.status === "cancelled" || s.pr === null) {
      throw new ChannelError(`pr-states: ${/^[A-Za-z0-9.-]{1,40}$/.test(sid) ? sid : "something"} is not a live implementation sub-task of ${id} with a pull request`);
    }
    const r = v as Record<string, unknown>;
    const keys = ["number", "repository", "base", "merge", "tip", "sameRepo"];
    if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(r).length !== keys.length || !keys.every((k) => k in r)) {
      throw new ChannelError(`pr-states: prs.${sid} must be exactly { ${keys.join(", ")} }`);
    }
    const link = PR_LINK.exec(s.pr);
    if (link === null || r.number !== Number(link[2]) || r.repository !== link[1]) {
      throw new ChannelError(`pr-states: prs.${sid} is not the pull request that forge recorded for ${sid}`);
    }
    if (r.sameRepo !== true) throw new ChannelError(`pr-states: prs.${sid} comes from a fork: it does not count`);
    if (typeof r.base !== "string" || !isGitRef(r.base)) throw new ChannelError(`pr-states: prs.${sid}.base must be a branch name`);
    if (typeof r.merge !== "string" || !COMMIT_ID.test(r.merge) || typeof r.tip !== "string" || !COMMIT_ID.test(r.tip)) {
      throw new ChannelError(`pr-states: prs.${sid}: a commit id is 40 or 64 hexadecimal digits`);
    }
    out.set(sid, { base: r.base, merge: r.merge, tip: r.tip });
  }
  return out;
}

// `pr-states` (décision 50), le geste de l'hôte que lance `forge sync` : les
// sous-tâches du ticket dont la PR est fusionnée. Chacune est une sous-tâche
// d'implémentation du ticket qui a une PR ; tout est vérifié avant d'écrire.
// Les ids pas encore notés le sont dans un commentaire de l'orchestrateur ;
// quand toutes les sous-tâches d'implémentation vivantes sont fusionnées, le
// ticket est `done`.
const PR_STATES_STATUSES = ["pr-review", "human-review", "qa", "dev"];
async function prStates(d: ChannelDeps, id: string, rawIn: unknown, rawCommitsIn: unknown, rawPrs?: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  let raw: unknown = rawIn;
  let rawCommits: unknown = rawCommitsIn;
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
  // Hors `pr-review`, la parole du poste ne suffit plus (T-72) : ce passage défait une mission, libère un exécuteur et
  // peut finir le ticket sans QA. Chaque branche doit être dans le socle selon le dépôt de l'hôte ; celle qu'il ne
  // trouve pas (le miroir pas encore rafraîchi, une panne) est laissée de côté, le passage suivant la reprend.
  // T-220 : la même épreuve unique que partout, avec ses trois valeurs ; « non » comme « pas prouvé » laissent le ticket tel quel et
  // sont dits avec leur raison (`why`, un id vers une phrase : quelle branche, contre quelle base, ce qui manque).
  const unproven: string[] = [];
  const why: Record<string, string> = {};
  const { comments } = await tickets.listComments({ ticket: id });
  // T-239 : ce que le poste a lu de chaque pull request (`prs`), refusé en entier s'il n'est pas celui du lien que forge a enregistré.
  const reads = parsePrReads(rawPrs, id, subtasks);
  const byPr = new Set<string>();
  const leftovers = new Map<string, Leftover>();
  const proveHere = async (sid: string): Promise<boolean> => {
    const s = subtasks.find((x) => x.id === sid)!;
    try {
      if (!d.host) throw new HostError("the host does not answer");
      const r = await branchInBase(d.host, t, s, comments, reads.get(sid));
      if (r.merged) {
        if (r.byPr === true) byPr.add(sid);
        if (r.leftover !== undefined) leftovers.set(sid, r.leftover);
        return true;
      }
      why[sid] = r.why;
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      why[sid] = `agent/${sid} could not be proven: ${e.message.split("\n", 1)[0]}`;
    }
    if (!unproven.includes(sid)) unproven.push(sid);
    return false;
  };
  const provenNow = new Set<string>();
  // Une pull request lue (`prs`) est toujours vérifiée par l'hôte, même en `pr-review` : c'est elle qui décide, pas la parole du poste.
  for (const sid of reads.keys()) if (!(raw as string[]).includes(sid)) raw = [...(raw as string[]), sid];
  if (t.status !== "pr-review" || reads.size > 0) {
    const proven: string[] = [];
    for (const sid of new Set(raw as string[])) {
      if (t.status === "pr-review" && !reads.has(sid)) { proven.push(sid); continue; }
      if (await proveHere(sid)) {
        proven.push(sid);
        provenNow.add(sid);
      }
    }
    raw = proven;
    if (rawCommits !== undefined && typeof rawCommits === "object" && rawCommits !== null && !Array.isArray(rawCommits)) {
      rawCommits = Object.fromEntries(Object.entries(rawCommits).filter(([k]) => proven.includes(k)));
    }
  }
  // Les commits de fusion (T-28), facultatifs : un objet { sous-tâche fusionnée: [oid] }, vérifié avant d'écrire.
  const commits = new Map<string, string[]>();
  if (rawCommits !== undefined) {
    if (typeof rawCommits !== "object" || rawCommits === null || Array.isArray(rawCommits)) throw new ChannelError("pr-states: commits must be an object of sub-task ids to merge commits");
    for (const [sid, oids] of Object.entries(rawCommits as Record<string, unknown>)) {
      if (!(raw as string[]).includes(sid)) throw new ChannelError("pr-states: commits are only taken for merged sub-tasks");
      if (!Array.isArray(oids) || oids.length > COMMITS_MAX || !oids.every((o) => typeof o === "string" && /^[0-9a-f]{40}$/.test(o))) {
        throw new ChannelError("pr-states: a merge commit is 40 hexadecimal digits, at most " + COMMITS_MAX + " per sub-task");
      }
      if (oids.length > 0) commits.set(sid, [...new Set(oids as string[])]);
    }
  }
  const known = mergedOf(comments);
  const provenBefore = provenOf(comments);
  const fresh = [...new Set(raw as string[])].filter((x) => !known.has(x));
  // Seuls les commits que le ticket ne garde pas encore sont écrits ; un ticket déjà noté fusionné les reçoit aussi.
  const have = commitsOf(comments);
  const newCommits = new Map<string, string[]>();
  for (const [sid, oids] of commits) {
    const missing = oids.filter((o) => !(have.get(sid) ?? []).includes(o)).slice(0, Math.max(0, COMMITS_MAX - (have.get(sid) ?? []).length));
    if (missing.length > 0) newCommits.set(sid, missing);
  }
  // Sur une seule sous-tâche, il en parle ; sur plusieurs, il parle du ticket (#240, lot 3).
  // La marque de la note dit comment elle est écrite : `host` après l'épreuve, `poster` sur la seule parole du poste (en `pr-review`),
  // que l'hôte reprouve avant « terminé » ; une note qui ne porte que des commits de fusion ne marque rien.
  if (fresh.length > 0) {
    const byProof = fresh.filter((x) => provenNow.has(x) && !byPr.has(x));
    const byRead = fresh.filter((x) => byPr.has(x));
    const byPoster = fresh.filter((x) => !provenNow.has(x));
    for (const [ids, mark] of [[byRead, "pr"], [byProof, "host"], [byPoster, "poster"]] as const) {
      if (ids.length === 0) continue;
      const mine = new Map([...newCommits].filter(([k]) => ids.includes(k)));
      await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: ids.length === 1 ? ids[0]! : null, text: mergedText([...ids], mine, mark) });
      for (const k of mine.keys()) newCommits.delete(k);
    }
  }
  if (newCommits.size > 0) await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: newCommits.size === 1 ? [...newCommits.keys()][0]! : null, text: mergedText([...newCommits.keys()], newCommits) });
  // Une note d'avant (sur la seule parole du poste) que la pull request lue vient de prouver : la note qui vaut preuve s'ajoute.
  for (const x of byPr) {
    if (fresh.includes(x) || provenBefore.has(x)) continue;
    await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: x, text: mergedText([x], new Map(), "pr") });
  }
  // Le travail non livré est dit une fois (la note la plus récente fait foi) ; le ticket ne se ferme pas ci-dessous.
  const haveLeft = leftoverOf(comments);
  for (const [sid, l] of leftovers) {
    const was = haveLeft.get(sid);
    if (l.count === 0 || (was !== undefined && was.count === l.count && was.ids.join(" ") === l.ids.join(" "))) continue;
    await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: sid, text: leftoverText(sid, l) });
    haveLeft.set(sid, l);
  }
  for (const x of fresh) known.add(x);
  for (const x of provenNow) provenBefore.add(x);
  d.log(`pr-states ${id}: ${fresh.length} merged`);
  // Une fusion apprise en retard remet le ticket d'aplomb (T-72) : la sous-tâche est `done`, sa mission de
  // replacement retirée et son exécuteur libéré. Pour chaque id envoyé, connu ou non : un envoi répété finit
  // ce qu'une panne de l'hôte a laissé à moitié.
  const sent = [...new Set(raw as string[])];
  let released: string[] = [];
  try {
    released = await retireMerged(tickets, d.host, id, subtasks, sent);
  } catch (e) {
    throw new ChannelError(`pr-states ${id}: the merge is noted, but a mission on it was not retired: ${e instanceof Error ? e.message : String(e)}; send it again`, "refused");
  }
  // Un ticket ne passe à « terminé » que si chaque branche est prouvée : une note sur la seule parole du poste (celle-ci, ou une
  // d'avant, sans marque) est reprouvée ici par l'hôte ; la parole du poste seule ne ferme jamais un ticket.
  // Du travail non livré (T-239) : la sous-tâche est fusionnée, le ticket n'est pas fermé en silence.
  const stays = subtasks.some((x) => x.kind === "implementation" && x.status !== "cancelled" && (haveLeft.get(x.id)?.count ?? 0) > 0);
  let done = allMerged(subtasks, known) && !stays;
  if (done) {
    for (const s of subtasks.filter((x) => x.kind === "implementation" && x.status !== "cancelled")) {
      if (provenBefore.has(s.id)) continue;
      if (await proveHere(s.id)) {
        await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: s.id, text: mergedText([s.id], new Map(), "host") });
        provenBefore.add(s.id);
      } else done = false;
    }
  }
  if (done) {
    // Sans QA : une QA en cours sur un code entièrement fusionné n'a plus d'objet, son exécuteur est libéré.
    try {
      if (t.status === "qa") released.push(...await releaseQa(d.host, id));
    } catch (e) {
      throw new ChannelError(`pr-states ${id}: every pull request is merged, but the QA was not released: ${e instanceof Error ? e.message : String(e)}; send it again`, "refused");
    }
    await tickets.setTicketStatus({ id, status: "done" });
    d.log(`pr-states ${id}: every pull request merged, done`);
  }
  if (released.length > 0) d.log(`pr-states ${id}: released ${released.join(", ")}`);
  // `unproven` (optionnel, un poste d'avant l'ignore) : les ids envoyés que l'hôte n'a pas prouvés dans sa base, pour que
  // `forge sync` les nomme au lieu de dire « fusionné » d'un ticket qui reste ouvert.
  // `leftover` (optionnel, un poste d'avant l'ignore) : le travail non livré dit sur le ticket, par sous-tâche.
  const left = Object.fromEntries([...haveLeft].filter(([k, l]) => l.count > 0 && subtasks.some((x) => x.id === k)));
  return { ok: true, done, ...(unproven.length > 0 ? { unproven, why } : {}), ...(Object.keys(left).length > 0 ? { leftover: left } : {}) };
}

// `pr-closed` (T-221), le geste de l'hôte que lance le poste après avoir fermé des pull requests sans objet. Le contrôle refait le
// calcul de ce qui est à fermer (shared/src/ticket/pr-closing.ts) et n'écrit que pour une sous-tâche qu'il y trouve, avec l'adresse
// qu'il tient lui-même : jamais celle du poste. Une fermeture déjà notée est rejouée sans rien écrire ; un ticket terminé ou annulé
// est accepté. Un échec du poste n'est pas rendu : rien n'est noté, le champ redemande au passage suivant.
const PR_CLOSED_MAX = 64;
async function prClosed(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length > PR_CLOSED_MAX) throw new ChannelError(`pr-closed: closed must be a list of at most ${PR_CLOSED_MAX} results`);
  const t = await tickets.getTicket({ id });
  const subtasks = await tickets.listSubtasks({ ticket: id });
  const { comments } = await tickets.listComments({ ticket: id });
  const want = prsToClose(t.status, subtasks, comments);
  const closed = closedOf(comments);
  const writes: { subtask: string; url: string; reason: CloseReason; state: CloseState }[] = [];
  let already = 0;
  for (const x of raw) {
    if (!isObj(x) || typeof x.subtask !== "string" || !(CLOSE_STATES as readonly unknown[]).includes(x.state) || !(CLOSE_REASONS as readonly unknown[]).includes(x.reason)) {
      throw new ChannelError("pr-closed: each result is {subtask, state, reason} with a state of closed, already-closed or merged and a reason of subtask-cancelled or ticket-cancelled");
    }
    const s = subtasks.find((y) => y.id === x.subtask);
    // Déjà notée (rejeu) : rien à écrire, rien à refuser.
    if (s !== undefined && s.pr !== null && isClosedNoted(closed, s.id, s.pr)) {
      already += 1;
      continue;
    }
    const w = want.find((y) => y.subtask === x.subtask);
    if (w === undefined) throw new ChannelError(`pr-closed: ${/^[A-Za-z0-9.-]{1,40}$/.test(x.subtask) ? x.subtask : "something"} is not a pull request that ${id} asks to close`, "refused");
    if (w.reason !== x.reason) throw new ChannelError(`pr-closed: ${w.subtask} is to close for ${w.reason}, not ${x.reason}`, "refused");
    if (!writes.some((y) => y.subtask === w.subtask)) writes.push({ subtask: w.subtask, url: w.url, reason: w.reason, state: x.state as CloseState });
  }
  for (const w of writes) await tickets.addComment({ ticket: id, author: "orchestrator", kind: "note", subtask: w.subtask, text: closedText(w.subtask, w.url, w.reason, w.state) });
  if (writes.length > 0) d.log(`pr-closed ${id}: ${writes.length} noted`);
  return { ok: true, noted: writes.length, already };
}

// `brief-changed` (spec des briefs, §6.3), le geste de l'hôte à un dépôt (`forge briefs push`). Depuis T-146 il n'arrête rien : un
// ticket qui n'est ni `done` ni `cancelled` reçoit un changement ouvert (la marque `changing`, fichier `brief`, le numéro du changement
// des briefs) et une note de l'orchestrateur que lit le Pilote pour dire ce que le changement touche. Un ticket parti a ses
// transitions retenues, ses missions en cours finissent ; un ticket pas encore parti reste à son étape et rien d'automatique ne joue
// (ni approbation par option, ni lancement). Le ticket est « à vous » jusqu'à la décision de l'humain (`decide-brief`). Un changement
// déjà ouvert (une demande de spec ou de plan, ou un brief plus ancien) n'est pas remplacé : la note seule s'ajoute. Un adaptateur qui
// ne garde pas la marque ne retient rien : la note seule (`noted`). Un ticket `done` ou `cancelled` : rien (`ignored`). Renvoyé avec le
// même numéro, rien de neuf : la même issue. Le texte du brief n'entre dans aucune mission : seule une version approuvée y entre.
export async function briefChanged(d: Pick<ChannelDeps, "tickets" | "log">, id: string, change: unknown, paths: unknown): Promise<ChannelReply> {
  if (typeof change !== "number" || !Number.isSafeInteger(change) || change < 1) throw new ChannelError("brief-changed: change must be a change number");
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > BRIEFS_MAX || !paths.every((p) => splitStorePath(p) !== null)) {
    throw new ChannelError(`brief-changed: paths must be a list of 1 to ${BRIEFS_MAX} brief paths`);
  }
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  if (t.status === "done" || t.status === "cancelled") return { ok: true, outcome: "ignored" };
  // Une demande de brief changé ouverte avant ce ticket (T-146) : elle arrête encore sa sous-tâche, comme avant.
  const requests = await tickets.listRequests({ ticket: id });
  if (requests.some((r) => isBriefChange(r) && briefChangeOf(r.text) === change)) return { ok: true, outcome: "stopped" };
  const { comments } = await tickets.listComments({ ticket: id });
  const noted = comments.some((c) => c.author === VERDICT_AUTHOR && briefChangeOf(c.text) === change);
  // T-188, règle 3 : tant qu'aucune version de la spec n'existe, il n'y a rien à comparer ni à décider : rien n'est retenu, le Pilote
  // lira la version à jour et la note le lui dit. Une marque déjà posée (d'avant) est levée par le tour, pas ici.
  const hasSpec = (await tickets.listRevisions({ ticket: id })).some((r) => r.file === "spec");
  // La marque d'abord : un arrêt entre les deux se finit au renvoi (la note manque, la marque est là). Un adaptateur qui ne connaît pas
  // l'opération rend `undefined` : rien n'est retenu, le changement est noté.
  let held = t.changing !== undefined;
  if (hasSpec && !noted) {
    if (t.changing?.file === "brief" && change > t.changing.revision) {
      // T-188 : un brief renvoyé alors qu'un changement du brief est ouvert rafraîchit son heure : la règle 4 (tick) compare au dernier
      // renvoi, jamais au premier, sinon une version écrite entre les deux passerait pour postérieure.
      await tickets.setTicketChanging?.({ id, changing: { by: VERDICT_AUTHOR, at: new Date().toISOString(), file: "brief", revision: change } });
    } else if (!held) {
      held = await tickets.setTicketChanging?.({ id, changing: { by: VERDICT_AUTHOR, at: new Date().toISOString(), file: "brief", revision: change } }) !== undefined;
    }
  }
  if (!noted) {
    await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", text: briefChangeText(change, paths as string[], !hasSpec) });
    d.log(`brief-changed ${id}: change ${change}, ${held ? "held" : "noted"}`);
  }
  return { ok: true, outcome: held ? "held" : "noted" };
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
async function shipped(d: ChannelDeps, id: string, raw: unknown, rawAlignments?: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new ChannelError("shipped: prs must be a list of 1 to 100 {subtask, url}");
  }
  const t = await tickets.getTicket({ id });
  // Rien n'est livré tant qu'un changement est ouvert (T-146) : ce que la revue a vu va peut-être changer.
  if (t.changing !== undefined) throw new ChannelError(`${id} has a change open (${t.changing.file}, version ${t.changing.revision}): nothing is shipped until the human has decided it`, "refused");
  const subtasks = await tickets.listSubtasks({ ticket: id });
  if (t.status !== "human-review" && t.status !== "pr-review") {
    // Un ticket à moitié livré que le replacement a renvoyé en `dev` ou en `qa` reste livrable (T-72) tant que ce que la
    // revue a vu n'a pas bougé : le canal le relit lui-même dans le ticket, jamais sur la parole du poste.
    const seen = reviewSeen(t, subtasks, (await tickets.listComments({ ticket: id })).comments, await tickets.listRuns({ ticket: id }));
    if (!seen.unchanged) {
      throw new ChannelError(`${id} is ${t.status}: only a reviewed ticket is shipped${seen.changed.length > 0 ? ` (changed since the review: ${seen.changed.join("; ")})` : ""}`);
    }
  }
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
  // Les listes de la correspondance : validées avant la première écriture, comme les liens.
  const lists = rawAlignments === undefined ? [] : alignmentsOf(rawAlignments, id, subtasks, (await tickets.getTicket({ id })).repositories.map((r) => r.name));
  for (const p of prs) {
    const s = subtasks.find((x) => x.id === p.subtask)!;
    if (s.pr !== p.url) await tickets.setSubtaskLinks({ id: p.subtask, pr: p.url });
  }
  if (lists.length > 0) {
    // Une liste identique à la dernière donnée pour la branche n'est pas répétée (la livraison renvoyée).
    const seen = alignListsOf((await tickets.listComments({ ticket: id })).comments);
    for (const l of lists) {
      const last = seen.find((x) => x.repository === l.repository && x.branch === l.branch);
      if (last && last.pairs.length === l.pairs.length && last.pairs.every((p, i) => p[0] === l.pairs[i]![0] && p[1] === l.pairs[i]![1])) continue;
      await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: alignListText(l) });
    }
    d.log(`shipped ${id}: ${lists.length} alignment list${lists.length === 1 ? "" : "s"}`);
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

// Les listes de correspondance d'un `shipped` : chacune d'une sous-tâche faite du ticket, dans un dépôt qu'il déclare.
function alignmentsOf(raw: unknown, id: string, subtasks: Subtask[], repositories: string[]): AlignList[] {
  if (!Array.isArray(raw) || raw.length > ALIGN_LISTS_MAX) throw new ChannelError(`shipped: alignments must be a list of at most ${ALIGN_LISTS_MAX}`);
  return raw.map((item, i) => {
    const l = parseAlignList(item);
    if (typeof l === "string") throw new ChannelError(`shipped: alignment ${i + 1}: ${l}`);
    const s = subtasks.find((x) => `agent/${x.id}` === l.branch);
    if (!s || s.kind !== "implementation" || s.status !== "done" || s.repository !== l.repository || !repositories.includes(l.repository)) {
      throw new ChannelError(`shipped: alignment ${i + 1} names ${l.branch} of ${l.repository}, which is not a done implementation sub-task of ${id} in that repository`);
    }
    return l;
  });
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

// Les correctifs d'une revue (T-26) : toute la liste est vérifiée, puis écrite
// dans le ticket (`[forge fixes] received`) : la revue n'est jamais perdue.
// Sur un ticket en `human-review` ou `pr-review` (ou arrêté par un brief changé),
// elle est créée tout de suite : un addFix par élément, dans l'ordre (un correctif
// d'une QA et d'une revue sont la même sous-tâche, jamais créée deux fois), puis
// le ticket en `dev`. Sur un ticket en `dev` ou en `qa` (un replacement, une QA en
// cours), elle attend : le tour de l'orchestrateur la crée au premier moment sûr.
// La même liste déposée deux fois avant sa création est une seule revue ; une revue
// déjà créée et redonnée est une revue neuve (de nouveaux correctifs, comme avant T-26).
async function createFixes(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  const ticket = await tickets.getTicket({ id });
  const stopped = await stoppedByBrief(tickets, ticket);
  const now = ticket.status === "human-review" || ticket.status === "pr-review" || stopped;
  if (!now && ticket.status !== "dev" && ticket.status !== "qa") {
    throw new ChannelError(`${id} is ${ticket.status}: fixes are deposited only for a ticket under way (dev, qa or in review)`);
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
  // Écrite dans le ticket avant tout le reste ; la même liste déposée et pas encore créée est reprise.
  const body = JSON.stringify(items);
  // Une seule borne de taille, celle du dépôt partagé avec applyReview : la liste, les titres, les textes
  // et le commentaire écrit (son en-tête compris).
  const tooBig = reviewBoundsError(items);
  if (tooBig !== null) throw new ChannelError(`create-fixes: ${tooBig}`);
  // Une marque de refus manquée d'un dépôt précédent se rejoue avant d'en lire l'état.
  await replayMarks(tickets, id);
  const known = reviewsOf((await tickets.listComments({ ticket: id })).comments);
  let review = known.find((r) => r.created === null && !r.refused && JSON.stringify(r.fixes) === body);
  if (review === undefined) {
    const written = receivedText(items);
    const c = await tickets.addComment({ ticket: id, author: REVIEW_AUTHOR, kind: "note", text: written });
    // Un adaptateur qui ne garde pas le commentaire tel quel perd la revue : on le dit
    // au lieu de répondre `pending` (docs/connector.md).
    const back = reviewsOf((await tickets.listComments({ ticket: id })).comments).find((r) => r.id === c.id);
    if (back === undefined || JSON.stringify(back.fixes) !== body) {
      // La note altérée reste dans le ticket : elle est marquée refusée, le tour ne la crée pas. Si la
      // marque échoue, l'échec remonte (la note reste en attente, rien n'est créé par ce canal).
      // Deux pannes de suite (la base n'a pas gardé la note, puis refuse la marque) : la note reste
      // en attente ; elle est retenue pour que la reprise rejoue la marque (T-63), et l'échec est dit.
      const why = "the ticket base did not keep the review comment as written";
      try {
        await tickets.addComment({ ticket: id, author: REVIEW_AUTHOR, kind: "note", text: refusedText(c.id, why) });
      } catch (e) {
        noteUnmarked(id, c.id, why);
        throw new ChannelError(`create-fixes: the ticket base did not keep the review comment as written, and the refusal mark of ${c.id} could not be written (${e instanceof Error ? e.message : String(e)}): it is retried at the next create-fixes or turn; nothing was created`);
      }
      throw new ChannelError(`create-fixes: the ticket base did not keep the review comment as written, so the review is not deposited; nothing was created`);
    }
    review = { id: c.id, fixes: items, created: null };
  }
  if (!now) {
    d.log(`create-fixes ${id}: ${items.length} fixes deposited, ticket ${ticket.status}: created at the first safe moment`);
    return { ok: true, subtasks: [], pending: true };
  }
  const closed: { subtask: string; names: string; noObject: boolean }[] = [];
  const ids = await applyReview(tickets, ticket, review, closed);
  d.log(`create-fixes ${id}: ${items.length} sub-tasks, ticket to dev`);
  return { ok: true, subtasks: ids, pending: false, ...(closed.length > 0 ? { onClosed: closed } : {}) };
}

// ---------------------------------------------------------------- la préparation sur un écran (#240, lot 4)

// Les bornes que la spec ne nomme pas : une ligne (un contexte, une note, un
// point couvert), les questions d'un `ask`, les points couverts d'une sous-tâche.
const LINE_MAX = 1000;
const QUESTIONS_MAX = 20;
const COVERS_MAX = 50;
const BEFORE_LAUNCH: PreparationPhase[] = ["interview", "spec-writing", "spec-review", "splitting", "split-review"];

// Une ligne non vide, sans caractère de contrôle, LINE_MAX octets au plus.
function line(v: unknown, what: string): string {
  if (typeof v !== "string" || v.trim() === "" || CONTROL.test(v) || Buffer.byteLength(v, "utf8") > LINE_MAX) {
    throw new ChannelError(`${what} must be one line of 1 to ${LINE_MAX} bytes`);
  }
  return v;
}

// Le nom qu'un écran donne (décision 91) : gardé, jamais vérifié au-delà de sa forme.
function label(v: unknown, verb: string): string | null {
  if (v === undefined || v === null) return null;
  if (!isLabel(v)) throw new ChannelError(`${verb}: by must be one line of at most 64 bytes, without control characters`);
  // Le nom d'une approbation automatique (T-133) : un geste n'est jamais enregistré sous ce nom.
  if (v === AUTO_APPROVER) throw new ChannelError(`${verb}: ${AUTO_APPROVER} is the name forge approves under when an option asks it`);
  return v;
}

// Un nom absent n'est pas envoyé au gestionnaire : le protocole le dit facultatif,
// et un adaptateur n'a jamais reçu `by: null`.
const given = (by: string | null): { by?: string } => (by === null ? {} : { by });

function gestureId(v: unknown, verb: string): string {
  if (!isGesture(v)) throw new ChannelError(`${verb}: gesture must be 1 to 64 characters of A-Z, a-z, 0-9, ., _ and -`);
  return v;
}

function revisionFile(v: unknown, verb: string): RevisionFile {
  if (v !== "spec" && v !== "split") throw new ChannelError(`${verb}: file must be spec or split`);
  return v;
}

function revisionNumber(v: unknown, verb: string, min: number): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) throw new ChannelError(`${verb}: revision must be an integer from ${min}`);
  return v;
}

const phaseList = (phases: PreparationPhase[]): string =>
  phases.length === BEFORE_LAUNCH.length ? "any phase before launched" : phases.length === 1 ? phases[0]! : `${phases.slice(0, -1).join(", ")} or ${phases.at(-1)}`;

// Un ticket préparé sur un écran, dans une des phases du verbe. Avant son
// lancement, son statut est `spec` : un ticket annulé entre-temps refuse tout.
async function prepared(tickets: Connector, id: string, verb: string, phases: PreparationPhase[] | "any"): Promise<{ ticket: Ticket; prep: Preparation }> {
  const ticket = await tickets.getTicket({ id });
  const prep = await tickets.getPreparation({ ticket: id });
  if (prep === null) {
    throw new ChannelError(`${id} has no preparation: ${verb} goes only with an opened ticket (forge-team open, or Prepare the ticket in forge)`, "phase");
  }
  if (prep.phase !== "launched" && ticket.status !== "spec") {
    throw new ChannelError(`${id} is ${ticket.status}, its preparation stopped in ${prep.phase}: ${verb} is refused`, "phase");
  }
  if (phases !== "any" && !phases.includes(prep.phase)) {
    throw new ChannelError(`${id} is in ${prep.phase}: ${verb} goes only in ${phaseList(phases)}`, "phase");
  }
  return { ticket, prep };
}

// Le Pilote dépose sur un ticket préparé, ou, depuis T-146, sur un ticket parti dont un changement est ouvert sur l'un des fichiers
// `files` : la version est ajoutée, la préparation reste `launched`, et rien ne l'approuve (l'approbation d'une version après le
// départ est un geste de l'humain). `changing` dit que c'est ce second cas.
async function preparedToDeposit(
  tickets: Connector, id: string, verb: string, phases: PreparationPhase[], files: RevisionFile[],
): Promise<{ ticket: Ticket; prep: Preparation; changing: boolean }> {
  const ticket = await tickets.getTicket({ id });
  const prep = await tickets.getPreparation({ ticket: id });
  if (prep?.phase === "launched" && ticket.changing !== undefined && (files as string[]).includes(ticket.changing.file)) {
    return { ticket, prep, changing: true };
  }
  return { ...(await prepared(tickets, id, verb, phases)), changing: false };
}

// La file du Pilote de tous les tickets (T-161.1) : le rang de chacun de ceux qui attendent un dépôt de lui. Un ticket fini
// ou annulé, ou sans préparation ouverte ni changement ouvert, n'est pas lu.
async function pilotRanks(tickets: Connector): Promise<Map<string, number>> {
  return rankOf(pilotQueue((await queueLines(tickets)).lines));
}

// T-162 : le Pilote dépose une nouvelle version pendant la relecture. La phase ne bouge pas, rien ne l'approuve ni ne la lance
// (l'option automatique n'est pas appelée : les options cochées restent cochées), aucune trace d'un geste de l'humain n'est
// écrite. Au plus REVIEW_DEPOSITS_MAX dépôts par fichier depuis la dernière trace que seul le canal de l'humain écrit
// (`reviewDepositsSince`) ; la marque de chaque dépôt est une note de forge, que le Pilote n'a aucun verbe pour écrire.
async function mayDepositInReview(tickets: Connector, id: string, verb: string, file: RevisionFile): Promise<void> {
  const [requests, revisions, { comments }] = await Promise.all([tickets.listRequests({ ticket: id }), tickets.listRevisions({ ticket: id }), tickets.listComments({ ticket: id })]);
  if (reviewDepositsSince(file, questionsOf(requests), revisions, comments) >= REVIEW_DEPOSITS_MAX) {
    throw new ChannelError(
      `${verb}: ${REVIEW_DEPOSITS_MAX} versions of the ${file} were already deposited during the review without a gesture of the human: ` +
      `do not deposit another, ask the human to give a gesture on the screen (approve the last version, or ask for a change), then continue`,
      "refused",
    );
  }
}

async function depositedInReview(d: ChannelDeps, id: string, v: Revision): Promise<ChannelReply> {
  const { tickets } = d;
  await tickets.addComment({ ticket: id, author: FORGE_NOTE_AUTHOR, kind: "note", text: `${reviewDepositLine(v.file, v.revision)}\nThe Pilot deposited this version during the review.` });
  await tickets.setPreparation({ ticket: id, pilotWrote: true });
  d.log(`propose-${v.file === "spec" ? "spec" : "split"} ${id}: revision ${v.revision} deposited in review, the phase stays, nothing approves it`);
  return { ok: true, revision: v.revision };
}

// La réponse d'un geste : rejoué ou non, la phase, et si le Pilote doit
// l'étape suivante (décision 92), ce qui fait écrire la ligne qui le réveille
// (décision 90, la commande de l'hôte).
async function gestureReply(tickets: Connector, id: string, extra: Record<string, unknown>): Promise<ChannelReply> {
  const prep = await tickets.getPreparation({ ticket: id });
  let wake = false;
  if (prep !== null) {
    const [requests, listed] = await Promise.all([tickets.listRequests({ ticket: id }), tickets.listComments({ ticket: id })]);
    let comments = listed.comments;
    // L'humain agit de nouveau : le compte des lignes sans dépôt et la renonciation repartent de zéro (T-161.2).
    if (await resetAsks(tickets, id, comments, prep.pilotWroteAt)) comments = (await tickets.listComments({ ticket: id })).comments;
    wake = pilotOwes(prep, questionsOf(requests), comments) !== null;
  }
  // `extra.wake` : un geste qui doit le Pilote même quand la préparation ne le dit pas (un changement après le départ, T-146).
  return { ok: true, ...extra, phase: prep?.phase ?? null, wake: extra.wake === true || wake };
}

// La phase de la préparation d'un ticket, ou null.
const phaseOf = async (tickets: Connector, id: string): Promise<PreparationPhase | null> => (await tickets.getPreparation({ ticket: id }))?.phase ?? null;

// `new` (décisions 96 et 97) : un ticket qui porte déjà ce geste, de tout
// statut, est rendu sans rien créer ; sinon la base vérifiée par l'hôte comme
// pour une importation, puis le ticket créé `todo`, priorité 0. Personne n'est
// réveillé : un ticket `todo` attend sa préparation sur un écran (ticket.prepare) ou forge pilot.
async function newTicket(d: ChannelDeps, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const title = req.title;
  if (typeof title !== "string" || title.trim() === "" || /[\r\n]/.test(title) || Buffer.byteLength(title, "utf8") > TITLE_MAX) {
    throw new ChannelError(`new: title must be one line of at most ${TITLE_MAX} bytes`);
  }
  const body = text(req.text, "new: text");
  const gesture = gestureId(req.gesture, "new");
  const by = label(req.by, "new");
  if (!isRepoName(req.repository)) throw new ChannelError("new: repository must be a repository name");
  const base = req.base ?? null;
  // Une pile d'un autre ticket (stack:) n'est pas une base qu'un écran donne.
  if (base !== null && (!isBranchBase(base) || base.startsWith("stack:"))) throw new ChannelError("new: base must be a branch name");
  const reply = (ticket: string, already: boolean): ChannelReply => ({ ok: true, ticket, already, phase: null, wake: false });
  const mine = (await tickets.listTickets({})).tickets.find((t) => t.gesture === gesture);
  if (mine !== undefined) return reply(mine.id, true);
  const checked = await checkedBase(hostOf(d), req.repository, base);
  const t = await tickets.createTicket({
    title, description: body, priority: 0, repositories: [{ name: req.repository, base: checked }], gesture, ...given(by),
  });
  d.log(`new ${t.id}: ${req.repository} on ${checked}`);
  return reply(t.id, false);
}

// `notebook` (canal de l'humain seulement) : les entrées, urgentes d'abord puis les plus récentes, bornées en nombre
// (toutes les urgentes sont rendues, même au-delà de la borne ; `notReturned` dit combien d'autres ne le sont pas) ;
// chaque entrée a été bornée à l'écriture et l'est encore à la lecture (`parseEntry`). Rien ne sort par un autre verbe.
export const NOTEBOOK_READ_MAX = 100;
// Les sujets et ce qui est mis de côté rendus : bornés ; le reste est compté (`subjectsNotReturned`, `setAsideNotReturned`).
export const NOTEBOOK_SUBJECTS_MAX = 200;
export const NOTEBOOK_ASIDE_MAX = 500;
const IMPORTANCE_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
function pageInput(v: unknown, name: string, min: number, max: number, dflt: number): number {
  if (v === undefined) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new ChannelError(`notebook: ${name} must be an integer from ${min} to ${max}`);
  return v;
}
function readNotebook(d: ChannelDeps, req: Obj): ChannelReply {
  if (d.notebook === undefined) throw new ChannelError("the notebook is not kept here", "refused");
  const all = d.notebook.list();
  // `list` met les urgentes en tête : la borne ne les coupe jamais.
  // T-212.1 : la page demandée (`offset`, `limit` ; sans eux la première), plus toutes les urgentes et le texte de toutes les
  // observations en attente ; l'ordre est celui de `list`, donc stable d'une page à l'autre.
  const offset = pageInput(req.offset, "offset", 0, 100_000, 0);
  const limit = pageInput(req.limit, "limit", 1, NOTEBOOK_READ_MAX, NOTEBOOK_READ_MAX);
  const pendingIds = new Set(pendingOf(all, d.notebook.subjects(), d.notebook.asides()).map((e) => e.id));
  const entries = all.filter((e, i) => e.urgent || pendingIds.has(e.id) || (i >= offset && i < offset + limit));
  // Le deuxième étage (T-128) : les sujets (urgents d'abord, puis l'importance, le nombre de fois vu, le plus récent), les
  // observations en attente (leur nombre, et les identifiants : leur texte est dans `entries`), ce qui est mis de côté avec sa raison.
  const subjects = d.notebook.subjects().sort((a, b) =>
    Number(b.urgent) - Number(a.urgent) || (IMPORTANCE_RANK[a.importance] ?? 3) - (IMPORTANCE_RANK[b.importance] ?? 3) ||
    b.observations.length - a.observations.length || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const asides = d.notebook.asides().sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const pending = [...pendingIds];
  const state = d.consolidation?.read();
  return {
    ok: true, entries, truncated: entries.length < all.length, notReturned: all.length - entries.length,
    subjects: subjects.slice(0, NOTEBOOK_SUBJECTS_MAX), subjectsNotReturned: Math.max(0, subjects.length - NOTEBOOK_SUBJECTS_MAX),
    pending, setAside: asides.slice(0, NOTEBOOK_ASIDE_MAX), setAsideNotReturned: Math.max(0, asides.length - NOTEBOOK_ASIDE_MAX),
    // `stopped` : deux échecs de suite, elle ne repart plus seule ; `requested` sans `running` : elle attend un exécuteur libre.
    consolidation: {
      requested: state?.requested != null, running: state?.running === true, failures: state?.failures ?? 0,
      stopped: (state?.failures ?? 0) >= CONSOLIDATE_FAILURES_MAX,
      // Un code fermé (T-137) quand la dernière tentative n'a pas pu partir ; null sinon, et tant qu'aucune observation n'attend.
      blocked: pending.length > 0 ? (state?.blocked ?? null) : null,
    },
  };
}

// `consolidate` (canal de l'humain seulement) : « Consolider maintenant ». Rien ne part ici : la demande est gardée, et le tour
// suivant donne la mission au premier exécuteur libre, devant tous les rangs. Au moins une observation en attente.
function consolidateNow(d: ChannelDeps): ChannelReply {
  if (d.notebook === undefined || d.consolidation === undefined) throw new ChannelError("the notebook is not kept here", "refused");
  const pending = pendingOf(d.notebook.list(), d.notebook.subjects(), d.notebook.asides()).length;
  if (pending === 0) throw new ChannelError("consolidate: no observation is waiting", "refused");
  const before = d.consolidation.read();
  if (before.requested === null) d.consolidation.update((s) => { s.requested = new Date().toISOString(); });
  d.log(`consolidate: requested, ${pending} pending`);
  return { ok: true, pending, running: before.running, already: before.requested !== null };
}

// Ce que le Pilote dépose par ticket : au-delà, le verbe refuse. Le Pilote ne dépose que des points non bloquants de
// la revue de l'humain, et ne lit pas le carnet : sans borne, un texte qu'il a relayé pourrait le remplir.
export const PILOT_OBSERVATIONS_MAX = 5;

// `notebook-add` (Pilote) : un point non bloquant de la revue de l'humain. Mêmes bornes que le rapport de QA
// (`cleanObservation`) ; jamais urgent (l'urgence est celle d'une faille vue par une QA) ; l'auteur est la revue de
// l'humain, jamais la QA. Rien n'est rendu que « ok » : le Pilote ne lit pas le carnet.
async function addToNotebook(d: ChannelDeps, id: string, req: Obj): Promise<ChannelReply> {
  if (d.notebook === undefined) throw new ChannelError("the notebook is not kept here", "refused");
  await d.tickets.getTicket({ id });
  const files = req.files === undefined ? [] : req.files;
  if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) throw new ChannelError("notebook-add: files must be a list of paths");
  if (typeof req.kind !== "string" || typeof req.title !== "string" || typeof req.text !== "string") throw new ChannelError("notebook-add: kind, title and text must be texts");
  const entry = entryFrom({ id: `hr-${randomUUID()}`, ticket: id, event: null, at: new Date().toISOString(), author: "pilot" },
    { kind: req.kind as NotebookKind, title: req.title, files, text: req.text, urgent: false });
  if (entry === null) throw new ChannelError(`notebook-add: kind is one of ${NOTEBOOK_KINDS.join(", ")}; the title is one line of at most ${OBSERVATION_TITLE_MAX} bytes; the text is at most ${OBSERVATION_TEXT_MAX} bytes; at most ${OBSERVATION_FILES_MAX} files of at most ${OBSERVATION_FILE_MAX} bytes`);
  if (d.notebook.list(id).filter((e) => e.author === "pilot").length >= PILOT_OBSERVATIONS_MAX) {
    throw new ChannelError(`notebook-add: ${id} already holds ${PILOT_OBSERVATIONS_MAX} entries from the Pilot, the most one ticket takes: keep the points that matter`);
  }
  // Le même contrôle que le rapport de QA, fait par l'hôte qui tient la liste des secrets (et sur ce qui sera écrit).
  await hostOf(d).checkNotebookEntry({ title: entry.title, text: entry.text, files: entry.files });
  d.notebook.add(entry);
  d.log(`notebook-add ${id}: ${entry.id}`);
  return { ok: true };
}

// `prepare` : un ticket `todo` passe `spec` avec une préparation en `interview`.
// Déjà préparé : rejoué (son statut posé s'il ne l'a pas été).
async function prepareGesture(d: ChannelDeps, id: string, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  const prep = await tickets.getPreparation({ ticket: id });
  if (prep !== null) {
    if (t.status === "todo") await tickets.setTicketStatus({ id, status: "spec" });
    return gestureReply(tickets, id, { already: true });
  }
  if (t.status !== "todo") throw new ChannelError(`${id} is ${t.status}: only a todo ticket is prepared on a screen`, "phase");
  await tickets.setPreparation({ ticket: id, phase: "interview", ...(by === null ? {} : { openedBy: by }) });
  await tickets.setTicketStatus({ id, status: "spec" });
  d.log(`prepare ${id}: todo to spec, interview`);
  return gestureReply(tickets, id, { already: false });
}

// `note` (une précision, aussi sur un ticket `todo`) et `tell` (un message au
// Pilote) : un commentaire de l'humain, une fois par geste. `comment-ticket`
// (T-145) les remplace : le même texte, à toute étape (un ticket terminé ou annulé
// aussi), gardé comme une précision (`detail`). Il n'arrête rien, n'entre dans
// aucune mission et n'est jamais lu comme un geste : c'est un texte, gardé tel quel.
async function textGesture(d: ChannelDeps, op: "note" | "tell" | "comment-ticket", id: string, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const body = text(req.text, `${op}: text`);
  const gesture = gestureId(req.gesture, op);
  const by = label(req.by, op);
  const { comments } = await tickets.listComments({ ticket: id });
  if (comments.some((c) => c.gesture === gesture)) return gestureReply(tickets, id, { already: true });
  const t = await tickets.getTicket({ id });
  if (op !== "comment-ticket" && !(op === "note" && t.status === "todo" && await tickets.getPreparation({ ticket: id }) === null)) {
    await prepared(tickets, id, op, BEFORE_LAUNCH);
  }
  const c = await tickets.addComment({ ticket: id, author: HUMAN_AUTHOR, kind: op === "tell" ? "message" : "detail", text: body, gesture, ...given(by) });
  d.log(`${op} ${id}: comment ${c.id}`);
  return gestureReply(tickets, id, { already: false, comment: c.id });
}

// La réponse à une question du Pilote, en `interview` : un texte ou sa
// proposition, sur la révision que l'écran a vue. La même réponse renvoyée
// après avoir été écrite (sa révision est la suivante) : rejouée.
async function answerQuestion(d: ChannelDeps, id: string, q: Request, req: Obj, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  if (req.accept !== undefined && req.accept !== true) throw new ChannelError("answer: accept must be true");
  if ((req.accept === true) === ("text" in req)) throw new ChannelError(`answer: question ${q.id} of the Pilot takes a text, or accept, one of them`);
  if (req.revision === undefined) {
    throw new ChannelError(`answer: question ${q.id} of the Pilot is answered with its revision, the one the screen saw`);
  }
  const revision = revisionNumber(req.revision, "answer", 0);
  const body = req.accept === true ? q.recommended : text(req.text, "answer: text");
  if (body === null) throw new ChannelError(`answer: question ${q.id} has no proposal to accept`);
  if (q.revision === revision + 1 && q.answer === body) return gestureReply(tickets, id, { already: true, request: { id: q.id, revision: q.revision } });
  await prepared(tickets, id, "answer", ["interview"]);
  if (q.revision !== revision) {
    throw new ChannelError(`${id}: question ${q.id} is at revision ${q.revision}, not ${revision}: read it again`, "stale", q.revision);
  }
  const a = await tickets.answerRequest({ ticket: id, id: q.id, text: body, ...given(by) });
  d.log(`answer ${id}: question ${q.id}, revision ${a.revision}`);
  return gestureReply(tickets, id, { already: false, request: { id: a.id, revision: a.revision } });
}

// T-165 : le dépôt de la spec en entretien. Refusé tant que l'entretien n'est pas clos et tant qu'une question est ouverte : c'est
// la seule chose qui retient le ticket à cette étape (plus de geste de l'humain pour demander la spec). Rend les questions
// enregistrées (pour `answers`), et si le ticket n'a jamais porté de question (T-152 : une demande du ticket sans sous-tâche,
// répondue ou non, ou la trace que `ask` laisse en publiant ; la demande a pu disparaître de la liste).
async function mayDepositInInterview(tickets: Connector, id: string, prep: Preparation): Promise<{ questions: Request[]; withoutQuestion: boolean }> {
  if (prep.interviewEndedAt === null) {
    throw new ChannelError(`${id}: the interview is not ended: end it (end-interview) before the spec is proposed`, "phase");
  }
  const [requests, { comments }] = await Promise.all([tickets.listRequests({ ticket: id }), tickets.listComments({ ticket: id })]);
  const questions = questionsOf(requests);
  const open = questions.filter((q) => q.answer === null);
  if (open.length > 0) {
    throw new ChannelError(
      `${id}: ${open.length === 1 ? "question" : "questions"} ${open.map((q) => q.id).join(", ")} still ${open.length === 1 ? "waits" : "wait"} for the human's answer: the spec is proposed once every question is answered`,
      "phase",
    );
  }
  return { questions, withoutQuestion: questions.length === 0 && !hasForgeNote(comments, QUESTION_ASKED_MARK) };
}

// `spec-request` (retiré, T-165) : l'ancien geste de l'humain. Un poste plus ancien l'envoie encore : il répond sans erreur et ne
// change rien (ni phase, ni fichier, ni commentaire, même pas la reprise des lignes du Pilote : `gestureReply` ne s'y prête pas).
// Ce que fait le reste du ticket (le réveil du Pilote) suit son cours : `wake` dit seulement si le Pilote doit quelque chose.
async function specRequest(d: ChannelDeps, id: string, _by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  await tickets.getTicket({ id });
  const prep = await tickets.getPreparation({ ticket: id });
  let wake = false;
  if (prep !== null) {
    const [requests, { comments }] = await Promise.all([tickets.listRequests({ ticket: id }), tickets.listComments({ ticket: id })]);
    wake = pilotOwes(prep, questionsOf(requests), comments) !== null;
  }
  return { ok: true, already: true, phase: prep?.phase ?? null, wake };
}

// Les phases où un changement se demande sur un fichier, et celle où il ramène.
const CHANGE_PHASES: Record<RevisionFile, PreparationPhase[]> = { spec: ["spec-review", "splitting", "split-review"], split: ["split-review"] };
const CHANGE_BACK: Record<RevisionFile, PreparationPhase> = { spec: "spec-writing", split: "splitting" };

// `request-change` : sur la dernière version d'un fichier, un commentaire
// `change-request` (sa première ligne, celle de forge), puis la phase revient à
// l'écriture. Le même geste renvoyé : rejoué, et fini s'il s'était arrêté
// entre le commentaire et la phase.
async function requestChange(d: ChannelDeps, id: string, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const file = revisionFile(req.file, "request-change");
  const revision = revisionNumber(req.revision, "request-change", 1);
  const body = text(req.text, "request-change: text");
  const gesture = gestureId(req.gesture, "request-change");
  const by = label(req.by, "request-change");
  // Un ticket parti (T-146) : le changement s'ouvre, rien n'arrête de mission.
  if (await phaseOf(tickets, id) === "launched") return changeAfterLaunch(d, id, { file, revision, body, gesture, by });
  const last = lastRevision(await tickets.listRevisions({ ticket: id }), file);
  const mine = (await tickets.listComments({ ticket: id })).comments.find((c) => c.gesture === gesture);
  if (mine !== undefined) {
    const prep = await tickets.getPreparation({ ticket: id });
    const t = await tickets.getTicket({ id });
    if (prep !== null && t.status === "spec" && mine.kind === "change-request" && mine.text.startsWith(`${changeLine(file, revision)}\n`) &&
      last?.revision === revision && CHANGE_PHASES[file].includes(prep.phase)) {
      await tickets.setPreparation({ ticket: id, phase: CHANGE_BACK[file] });
    }
    await clearBriefChange(d, id);
    return gestureReply(tickets, id, { already: true, comment: mine.id });
  }
  await prepared(tickets, id, `request-change on the ${file}`, CHANGE_PHASES[file]);
  if (last === null || last.revision !== revision) {
    const newer = last !== null && last.revision > revision;
    throw new ChannelError(`${id}: the last ${file} is revision ${last?.revision ?? 0}, not ${revision}${newer ? ": a newer version exists, it is the one to read and approve" : ""}: read it again`, "stale", last?.revision ?? 0);
  }
  const c = await tickets.addComment({
    ticket: id, author: HUMAN_AUTHOR, kind: "change-request", text: `${changeLine(file, revision)}\n${body}`, gesture, ...given(by),
  });
  await tickets.setPreparation({ ticket: id, phase: CHANGE_BACK[file] });
  await clearBriefChange(d, id);
  d.log(`request-change ${id}: ${file} ${revision}, ${CHANGE_BACK[file]}`);
  return gestureReply(tickets, id, { already: false, comment: c.id });
}

// `cancel`, le geste de l'humain (ticket.cancel) : de tout statut sauf `done`. Ses branches, ses pull requests et ses liens de brief
// restent. Il répond comme un geste (décision 98), sans jamais réveiller le Pilote. Aussi une des trois décisions sur un brief changé.
async function cancelTicket(d: ChannelDeps, id: string): Promise<ChannelReply> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  if (t.status === "done") throw new ChannelError(`${id} is done`, "phase");
  // La phase lue avant le statut : une lecture qui échoue n'annonce jamais l'échec d'une annulation déjà appliquée.
  const phase = await phaseOf(tickets, id);
  if (t.status !== "cancelled") await tickets.setTicketStatus({ id, status: "cancelled" });
  // Les missions en cours du ticket sont arrêtées sans rien perdre (T-132). L'annulation est déjà écrite : un hôte qui ne répond pas
  // ne la défait pas, le tour arrête ces missions au passage suivant.
  if (d.host) {
    try {
      for (const e of await d.host.status()) if (e.mission?.ticket === id) await d.host.stop(e.name, "cancelled");
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      d.log(`cancel ${id}: the host did not stop its missions: ${e.message}`);
    }
  }
  d.log(`cancel ${id}`);
  return { ok: true, already: t.status === "cancelled", phase, wake: false };
}

// La première ligne de la note qui dit qu'un changement est retiré (forge l'écrit, jamais un agent) : un geste rejoué après le retrait
// ne rouvre pas le changement.
const CHANGE_WITHDRAWN = "[forge change] withdrawn";
// Et celle de la note qui dit qu'un changement est réglé (la nouvelle version approuvée) : il ne se rouvre pas non plus.
const CHANGE_SETTLED = "[forge change] settled";
const NO_CHANGING = "the ticket base does not keep the open change of a ticket (its adapter does not know setTicketChanging): no change is opened";

// `request-change` sur un ticket parti (T-146) : à toute étape de `dev` à `pr-review`, l'humain demande un changement de la spec
// ou du plan, sur la dernière version, avec son texte. Le changement est ouvert : le commentaire `change-request` (le texte, que
// le Pilote lit dans sa boîte de réception), puis la marque du ticket. Rien n'arrête de mission, rien n'est écrit dans un fichier de
// mission : les transitions du ticket sont retenues (le tour, `retainsTransitions`) et le Pilote est réveillé pour déposer la
// nouvelle version (`propose-spec`, `propose-split`). Un seul changement est ouvert à la fois. Le même geste renvoyé : rejoué, et
// fini s'il s'était arrêté entre le commentaire et la marque.
async function changeAfterLaunch(d: ChannelDeps, id: string, c: { file: RevisionFile; revision: number; body: string; gesture: string; by: string | null }): Promise<ChannelReply> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  const { comments } = await tickets.listComments({ ticket: id });
  const first = comments.findIndex((x) => x.gesture === c.gesture);
  if (first >= 0) {
    const mine = comments[first]!;
    const ended = comments.slice(first + 1).some((x) => x.text.startsWith(CHANGE_WITHDRAWN) || x.text.startsWith(CHANGE_SETTLED));
    const open = t.changing !== undefined && t.changing.file !== "brief";
    if (!open && !ended && mine.kind === "change-request" && mine.text.startsWith(`${changeLine(c.file, c.revision)}\n`)) {
      await tickets.setTicketChanging?.({ id, changing: { by: c.by ?? HUMAN_AUTHOR, at: mine.at, file: c.file, revision: c.revision } });
    }
    return gestureReply(tickets, id, { already: true, comment: mine.id, changing: (await tickets.getTicket({ id })).changing ?? null });
  }
  if (t.status === "done" || t.status === "cancelled") throw new ChannelError(`${id} is ${t.status}: no change is asked on it`, "phase");
  if (t.status === "todo" || t.status === "spec") throw new ChannelError(`${id} is ${t.status}: its preparation is launched, but it has not started`, "phase");
  // Le changement d'un brief (T-146) se remplace par la demande que l'humain en tire (c'est sa décision) ; tout autre reste ouvert.
  if (t.changing !== undefined && t.changing.file !== "brief") {
    throw new ChannelError(`${id} already has a change open (${t.changing.file}, version ${t.changing.revision}): withdraw it first, or wait for its new version`, "refused");
  }
  // La présence se prouve par un appel (le client rend `undefined` pour une opération inconnue), avant le commentaire : la marque
  // actuelle, réécrite telle quelle.
  if (await tickets.setTicketChanging?.({ id, changing: t.changing ?? null }) === undefined) throw new ChannelError(`request-change: ${NO_CHANGING}`, "refused");
  const last = lastRevision(await tickets.listRevisions({ ticket: id }), c.file);
  if (last === null || last.revision !== c.revision) {
    throw new ChannelError(`${id}: the last ${c.file} is revision ${last?.revision ?? 0}, not ${c.revision}: read it again`, "stale", last?.revision ?? 0);
  }
  const written = await tickets.addComment({
    ticket: id, author: HUMAN_AUTHOR, kind: "change-request", text: `${changeLine(c.file, c.revision)}\n${c.body}`, gesture: c.gesture, ...given(c.by),
  });
  const after: Ticket | undefined = await tickets.setTicketChanging!({ id, changing: { by: c.by ?? HUMAN_AUTHOR, at: written.at, file: c.file, revision: c.revision } });
  if (after === undefined) throw new ChannelError(`request-change: ${NO_CHANGING}`, "refused");
  d.log(`request-change ${id}: ${c.file} ${c.revision} after the launch, the transitions are held`);
  // Le Pilote dépose la nouvelle version : il est réveillé (la ligne fixe de l'hôte, le ticket seul).
  return gestureReply(tickets, id, { already: false, comment: written.id, changing: after.changing ?? null, wake: true });
}

// `resume-cancelled` (T-146), le geste de l'humain : un nouveau ticket depuis un ticket annulé (resume.ts). Le Pilote n'est pas réveillé :
// la spec proposée attend l'humain ; une spec à écrire (l'ancien n'en avait aucune) réveille le Pilote.
async function resumeGesture(d: ChannelDeps, id: string, gesture: string, by: string | null): Promise<ChannelReply> {
  try {
    const r = await resumeCancelled({
      tickets: d.tickets, log: d.log,
      briefPaths: (t) => linkPaths(d.briefs, t),
      linkBriefs: (t, paths) => writeLinksBy(hostOf(d), t, paths.map((path) => ({ path, hash: null }))),
    }, id, gesture, by);
    return gestureReply(d.tickets, r.ticket, { ticket: r.ticket, already: r.already, resumes: id, from: r.from, spec: r.spec, plan: r.plan, ...(r.spec === "to-write" ? { wake: true } : {}) });
  } catch (e) {
    if (e instanceof ResumeError) throw new ChannelError(`resume-cancelled: ${e.message}`, e.code);
    throw e;
  }
}

// `withdraw-change` (T-146), le geste de l'humain : il retire sa demande, les transitions reprennent, rien d'autre ne change (aucune
// mission n'a été arrêtée, aucune version n'est défaite : celles que le Pilote a déposées restent dans le ticket). Sans changement
// ouvert : rejoué (`already`). Un adaptateur qui ne garde pas la marque n'a rien d'ouvert, et le geste y est sans objet.
async function withdrawChange(d: ChannelDeps, id: string, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  if (t.changing === undefined) return { ok: true, already: true, changing: null, phase: await phaseOf(tickets, id), wake: false };
  if (await tickets.setTicketChanging?.({ id, changing: null }) === undefined) {
    throw new ChannelError(`withdraw-change: ${NO_CHANGING}`, "refused");
  }
  await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${CHANGE_WITHDRAWN} by ${by ?? HUMAN_AUTHOR}: the ${t.changing.file} of version ${t.changing.revision} goes on` });
  d.log(`withdraw-change ${id}: the transitions resume`);
  return { ok: true, already: false, changing: null, phase: await phaseOf(tickets, id), wake: false };
}

// La marque d'un brief changé (T-146) se lève ; tout autre changement ouvert reste.
async function clearBriefChange(d: ChannelDeps, id: string): Promise<void> {
  const t = await d.tickets.getTicket({ id });
  if (t.changing?.file === "brief") await d.tickets.setTicketChanging?.({ id, changing: null });
}

// `decide-brief` (T-146), le geste de l'humain sur un brief changé : `continue` (le changement est sans effet : la marque se lève, les
// transitions reprennent, rien d'autre ne change), `change` (il demande une nouvelle version de la spec ou du plan, comme
// `request-change`, avec son texte : la marque du brief est remplacée par la demande, les transitions restent retenues jusqu'à
// l'approbation) ou `cancel` (le ticket est annulé). Un ticket pas encore parti : `change` suit `request-change` d'avant le départ.
// Rien n'arrête de mission, hors l'annulation. Rejoué : la même issue.
async function decideBrief(d: ChannelDeps, id: string, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const by = label(req.by, "decide-brief");
  const decision = req.decision;
  if (decision !== "continue" && decision !== "change" && decision !== "cancel") throw new ChannelError("decide-brief: decision must be continue, change or cancel");
  // `gesture` n'a de sens que pour `change` : pour `continue` et `cancel` il est ignoré (un poste ancien l'envoie encore, T-188).
  const extra = decision === "change" ? [] : ["file", "revision", "text"].filter((k) => req[k] !== undefined);
  if (extra.length > 0) throw new ChannelError(`decide-brief: ${extra.join(", ")} go with the decision change`);
  if (decision === "cancel") return cancelTicket(d, id);
  if (decision === "change") return requestChange(d, id, req);
  const t = await tickets.getTicket({ id });
  if (t.changing === undefined) return { ok: true, already: true, changing: null, phase: await phaseOf(tickets, id), wake: false };
  if (t.changing.file !== "brief") throw new ChannelError(`${id}: the open change is not a changed brief: withdraw it with withdraw-change`, "phase");
  if (await tickets.setTicketChanging?.({ id, changing: null }) === undefined) {
    throw new ChannelError(`decide-brief: ${NO_CHANGING}`, "refused");
  }
  await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${CHANGE_WITHDRAWN} by ${by ?? HUMAN_AUTHOR}: the change ${t.changing.revision} of the brief has no effect, the transitions resume` });
  d.log(`decide-brief ${id}: continue, the transitions resume`);
  return { ok: true, already: false, changing: null, phase: await phaseOf(tickets, id), wake: false };
}

const REVIEW: Record<RevisionFile, PreparationPhase> = { spec: "spec-review", split: "split-review" };

// `approve` : la dernière version, en revue. La spec : son fichier de mission, puis `splitting`. Le plan : la version
// est approuvée et gardée, rien n'est créé ni écrit et la phase reste `split-review` : le ticket est « prêt », et le geste
// `launch` (T-133) crée la pile. La version approuvée d'abord : rejoué tant que la phase n'a pas bougé, le geste de la spec
// finit ce qui manque, chaque étape sans effet si on la refait.
async function approve(d: ChannelDeps, id: string, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const file = revisionFile(req.file, "approve");
  const revision = revisionNumber(req.revision, "approve", 1);
  const by = label(req.by, "approve");
  // Un ticket parti (T-146) : l'approbation d'une version déposée pour un changement ouvert.
  if ((await tickets.getPreparation({ ticket: id }))?.phase === "launched") return approveAfterLaunch(d, id, file, revision, by, req);
  const last = lastRevision(await tickets.listRevisions({ ticket: id }), file);
  if (last !== null && last.revision === revision && last.approvedAt !== null) {
    const prep = await tickets.getPreparation({ ticket: id });
    const extra = file === "spec" && prep?.phase === REVIEW.spec ? await afterApproval(d, id, last) : {};
    return gestureReply(tickets, id, { already: true, ...extra });
  }
  await prepared(tickets, id, `approve of the ${file}`, [REVIEW[file]]);
  if (last === null || last.revision !== revision) {
    const newer = last !== null && last.revision > revision;
    throw new ChannelError(`${id}: the last ${file} is revision ${last?.revision ?? 0}, not ${revision}${newer ? ": a newer version exists, it is the one to read and approve" : ""}: read it again`, "stale", last?.revision ?? 0);
  }
  const v = await tickets.approveRevision({ ticket: id, file, revision, ...given(by) });
  const extra = await afterApproval(d, id, v);
  d.log(`approve ${id}: ${file} ${revision}`);
  // L'option de lancement lance dès que la spec et le plan en cours sont approuvés, par un geste ou par une option.
  const launched = file === "split" ? await autoLaunch(d, id) : {};
  return gestureReply(tickets, id, { already: false, ...extra, ...launched });
}

const SETTLED = "[forge change] settled";

// `approve` sur un ticket parti (T-146) : la version que le Pilote a déposée pour le changement ouvert, la dernière, déposée après
// l'ouverture. La spec : son fichier de mission, rien d'autre ne bouge (toutes les sous-tâches sont gardées). Le plan : le sort de
// chaque sous-tâche, vérifié avant tout, puis appliqué (plan-apply.ts), le fichier de mission du plan écrit, et, si une sous-tâche
// est refaite, retirée ou ajoutée, le ticket repasse `dev` : sa QA est entière. Le changement se ferme quand aucune version de
// l'autre fichier n'attend, et les transitions reprennent aussitôt. `discard` : les sous-tâches à refaire qui repartent de leur
// base ; elles demandent `confirm` (un oui), un refus dit ce qui serait mis de côté. Rejoué : il finit ce qui manque, sans rien refaire.
async function approveAfterLaunch(d: ChannelDeps, id: string, file: RevisionFile, revision: number, by: string | null, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  const t = await tickets.getTicket({ id });
  const revisions = await tickets.listRevisions({ ticket: id });
  const last = lastRevision(revisions, file);
  if (last === null || last.revision !== revision) {
    const newer = last !== null && last.revision > revision;
    throw new ChannelError(`${id}: the last ${file} is revision ${last?.revision ?? 0}, not ${revision}${newer ? ": a newer version exists, it is the one to read and approve" : ""}: read it again`, "stale", last?.revision ?? 0);
  }
  if (t.changing?.file === "brief") throw new ChannelError(`${id} has a changed brief to decide first: continue, ask a new version of the spec or the plan, or cancel`, "refused");
  if (t.changing === undefined) {
    if (last.approvedAt !== null) return gestureReply(tickets, id, { already: true });
    throw new ChannelError(`${id} is launched and has no change open: a version is approved only for a change (ask one first)`, "phase");
  }
  if (Date.parse(last.at) < Date.parse(t.changing.at)) {
    throw new ChannelError(`${id}: the ${file} revision ${revision} was there before the change was asked: wait for the Pilot's new version`, "refused");
  }
  if (req.confirm !== undefined && req.confirm !== true) throw new ChannelError("approve: confirm is true or absent");
  const discard = req.discard === undefined ? [] : req.discard;
  if (!Array.isArray(discard) || discard.length > STACK_MAX || !discard.every((x) => typeof x === "string" && isSubtaskId(x)) || new Set(discard).size !== discard.length) {
    throw new ChannelError("approve: discard must be a list of different sub-task ids");
  }
  if (file === "spec" && discard.length > 0) throw new ChannelError("approve: discard goes with a plan, not a spec");
  const replay = last.approvedAt !== null;
  let applied: Record<string, unknown> = {};
  if (file === "spec") {
    if (!replay) await tickets.approveRevision({ ticket: id, file, revision, ...given(by) });
    await tickets.writeMission({ ticket: id, file: "spec", text: last.text! });
  } else {
    const subtasks = await tickets.listSubtasks({ ticket: id });
    const items = last.items!;
    const requireYes = async (plan: FatePlan, ids: string[], all: Subtask[]): Promise<void> => {
      if (ids.length === 0) return;
      checkDiscard(plan, ids, all);
      if (req.confirm !== true) throw new FatesError(discardWarning(id, ids, all));
    };
    try {
      const plan = replay ? replayPlan(items, subtasks) : fatesOf(items, subtasks, mergedOf((await tickets.listComments({ ticket: id })).comments));
      if (!replay) {
        await requireSubtaskText(tickets, plan, discard);
        await requireYes(plan, discard, subtasks);
        await tickets.approveRevision({ ticket: id, file, revision, ...given(by) });
      } else {
        // Rejoué : une jetée que la première passe n'a pas faite demande son oui comme au premier geste.
        await requireYes(plan, discard.filter((x) => subtasks.find((s) => s.id === x)?.status !== "cancelled"), subtasks);
      }
      applied = await applyPlan({ tickets, host: d.host, log: d.log }, id, plan, discard, items);
      await tickets.writeMission({ ticket: id, file: "split", text: splitText(items) });
      // Refaite, retirée ou ajoutée : le ticket repasse par le développement, puis par une QA entière. Une QA en cours est libérée par le tour (le ticket n'est plus en `qa`).
      if (changesStack(plan) && ["qa", "human-review", "pr-review"].includes(t.status)) await tickets.setTicketStatus({ id, status: "dev" });
    } catch (e) {
      if (e instanceof FatesError) throw new ChannelError(`approve: ${e.message}`, "refused");
      throw e;
    }
  }
  // Le changement se ferme, sauf si une version de l'autre fichier, déposée depuis, attend l'humain.
  const other = lastRevision(revisions, file === "spec" ? "split" : "spec");
  const waits = other !== null && other.approvedAt === null && Date.parse(other.at) > Date.parse(t.changing.at);
  if (!waits) {
    if (await tickets.setTicketChanging?.({ id, changing: t.changing }) === undefined) throw new ChannelError("approve: the ticket base does not keep the open change", "refused");
    await tickets.addComment({ ticket: id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${SETTLED} by the ${file} revision ${revision}${by === null ? "" : ` (${by})`}: the transitions resume` });
    await tickets.setTicketChanging!({ id, changing: null });
  }
  d.log(`approve ${id}: ${file} ${revision} for the open change${waits ? " (the other file still waits)" : ", the transitions resume"}`);
  return gestureReply(tickets, id, { already: replay, changing: waits ? t.changing : null, ...applied });
}

const stackIds = async (tickets: Connector, id: string) => ({ subtasks: (await tickets.listSubtasks({ ticket: id })).map((s) => s.id) });

// Ce qui suit l'approbation d'une version : la spec écrit son fichier de mission et passe à `splitting` ; le plan ne
// fait rien de plus (il est gardé, `launch` l'écrit et le lance).
async function afterApproval(d: ChannelDeps, id: string, v: Revision): Promise<Record<string, unknown>> {
  const { tickets } = d;
  if (v.file === "spec") {
    await tickets.writeMission({ ticket: id, file: "spec", text: v.text! });
    await tickets.setPreparation({ ticket: id, phase: "splitting" });
  }
  return {};
}

// `launch` : le geste de l'humain qui crée la pile du plan approuvé, passe le ticket `dev` et la phase `launched`.
// Refusé tant que la spec et le plan en cours ne sont pas approuvés (« prêt », `isReady`). Rejoué, il finit ce qu'un
// lancement interrompu a laissé (la pile créée, le ticket passé `dev`, la phase pas encore `launched`) sans rien refaire :
// c'est la reprise qu'`approve` du plan faisait avant T-133. Un ticket déjà lancé répond `already`.
async function launch(d: ChannelDeps, id: string, by: string | null): Promise<ChannelReply> {
  const { tickets } = d;
  const prep = await tickets.getPreparation({ ticket: id });
  if (prep === null) {
    throw new ChannelError(`${id} has no preparation: launch goes only with an opened ticket (forge-team open, or Prepare the ticket in forge)`, "phase");
  }
  if (prep.phase === "launched") return gestureReply(tickets, id, { already: true, ...(await stackIds(tickets, id)) });
  // Le ticket peut avoir avancé depuis un lancement interrompu (dev, qa…) : seule la pile, vérifiée plus bas, le dit ;
  // un ticket annulé ou fini, ou une phase qui n'est pas la relecture du plan, refuse.
  const ticket = await tickets.getTicket({ id });
  if (ticket.status === "cancelled" || ticket.status === "done" || ticket.status === "todo") {
    throw new ChannelError(`${id} is ${ticket.status}, its preparation stopped in ${prep.phase}: launch is refused`, "phase");
  }
  if (prep.phase !== "split-review") throw new ChannelError(`${id} is in ${prep.phase}: launch goes only in split-review`, "phase");
  const revisions = await tickets.listRevisions({ ticket: id });
  const spec = lastRevision(revisions, "spec");
  const split = lastRevision(revisions, "split");
  if (spec === null || spec.approvedAt === null) throw new ChannelError(`${id}: the spec in progress (revision ${spec?.revision ?? 0}) is not approved: approve it first`, "phase");
  if (split === null || split.approvedAt === null) throw new ChannelError(`${id}: the split in progress (revision ${split?.revision ?? 0}) is not approved: approve it first`, "phase");
  const items = split.items!;
  await tickets.writeMission({ ticket: id, file: "split", text: splitText(items) });
  // Repris après la pile, le ticket a pu avancer (dev, qa…) : ses sous-tâches doivent être celles de la version, et rien n'est créé.
  const t = await tickets.getTicket({ id });
  let subtasks: string[];
  if (t.status === "spec") {
    const r = await createStack(d, id, items.map((it) => ({ repository: it.repository, title: it.title, text: it.text })));
    subtasks = (r as unknown as { subtasks: string[] }).subtasks;
  } else {
    const own = (await tickets.listSubtasks({ ticket: id })).filter((x) => x.kind === "implementation").sort((a, b) => a.rank - b.rank);
    const same = own.length === items.length && own.every((x, i) => x.repository === items[i]!.repository && x.text === items[i]!.text);
    if (!same) throw new ChannelError(`${id} is ${t.status} with sub-tasks that are not those of split ${split.revision}: its launch cannot be finished`);
    subtasks = own.map((x) => x.id);
  }
  await tickets.setPreparation({ ticket: id, phase: "launched" });
  d.log(`launch ${id}: split ${split.revision}${by === null ? "" : ` by ${by}`}`);
  return gestureReply(tickets, id, { already: false, subtasks });
}

// Les options (T-133). `autoApprove` : la version que le Pilote vient de déposer est approuvée si l'option de son fichier
// est cochée, sous le nom réservé de forge, avec celui qui avait coché ; l'option se décoche d'abord (une version, pas la
// suivante : un arrêt entre les deux laisse la version à l'humain, jamais la suivante approuvée sans lui). Ce que l'option
// laisse passer est un texte d'agent que personne n'a lu : la version le porte (`approvedBy`, `optionBy`).
async function autoApprove(d: ChannelDeps, id: string, v: Revision): Promise<Record<string, unknown>> {
  const { tickets } = d;
  const name = approvalOption(v.file);
  const ticket = await tickets.getTicket({ id });
  // Rien d'automatique ne joue sur un ticket en pause (T-145), ni sur un ticket dont un changement est ouvert (T-146, un brief changé
  // avant le départ) : la version est gardée, l'option reste cochée.
  if (ticket.parked !== undefined || ticket.changing !== undefined) return {};
  const stamp = ticket.options?.[name];
  if (stamp === undefined) return {};
  await writeOptions(d, id, name, null);
  const approved = await tickets.approveRevision({ ticket: id, file: v.file, revision: v.revision, by: AUTO_APPROVER, optionBy: stamp.by });
  await afterApproval(d, id, approved);
  d.log(`approve ${id}: ${v.file} ${v.revision} by the option ${name} that ${stamp.by} ticked`);
  return { autoApproved: true, ...(v.file === "split" ? await autoLaunch(d, id) : {}) };
}

// `autoLaunch` : l'option de lancement lance dès que la spec et le plan en cours sont approuvés. Un refus du lancement
// (une base absente du miroir, un dépôt vide) ne défait pas l'approbation déjà écrite : le ticket reste « prêt », et
// l'humain lance par son geste ; la raison est dite dans la réponse et dans le journal.
async function autoLaunch(d: ChannelDeps, id: string): Promise<Record<string, unknown>> {
  const { tickets } = d;
  const ticket = await tickets.getTicket({ id });
  // Rien d'automatique ne joue sur un ticket en pause (T-145) ni sur un changement ouvert (T-146) : l'option reste cochée, le lancement attend.
  if (ticket.parked !== undefined || ticket.changing !== undefined) return {};
  const stamp = ticket.options?.launch;
  if (stamp === undefined) return {};
  const [prep, revisions] = await Promise.all([tickets.getPreparation({ ticket: id }), tickets.listRevisions({ ticket: id })]);
  if (!isReady(prep, revisions)) return {};
  try {
    await launch(d, id, AUTO_APPROVER);
  } catch (e) {
    if (!(e instanceof ChannelError || e instanceof ConnectorError)) throw e;
    d.log(`launch ${id}: the option launch (ticked by ${stamp.by}) did not launch: ${e.message}`);
    return { launchRefused: e.message };
  }
  d.log(`launch ${id}: by the option launch that ${stamp.by} ticked`);
  return { autoLaunched: true };
}

// La liste complète des options du ticket, avec `name` posée (`by`, maintenant) ou retirée (null). Un adaptateur qui ne
// connaît pas l'opération la refuse, `undefined` rendu par son client : le canal le dit, forge ne coche rien seul.
const NO_OPTIONS = "the ticket manager's adapter does not keep options (setTicketOptions): approve and launch by the gestures";
async function writeOptions(d: ChannelDeps, id: string, name: OptionName, by: string | null): Promise<Ticket> {
  const { tickets } = d;
  if (tickets.setTicketOptions === undefined) throw new ChannelError(NO_OPTIONS, "refused");
  const t = await tickets.getTicket({ id });
  const { [name]: _old, ...keep } = t.options ?? {};
  const next: TicketOptions = by === null ? keep : { ...keep, [name]: { by, at: new Date().toISOString() } };
  const r: Ticket | undefined = await tickets.setTicketOptions({ id, options: next });
  if (r === undefined) throw new ChannelError(NO_OPTIONS, "refused");
  return r;
}

// `option` : l'humain coche ou décoche une option d'un ticket qui n'est pas lancé. Cochée déjà : rejoué, sans changer son
// auteur ni son heure. Le lancement coché sur un ticket déjà « prêt » lance tout de suite ; une option d'approbation vaut
// pour la version qui sera déposée après, pas pour celle qui attend (l'humain l'approuve par son geste).
async function optionGesture(d: ChannelDeps, id: string, req: Obj): Promise<ChannelReply> {
  const { tickets } = d;
  if (typeof req.option !== "string" || !(OPTION_NAMES as readonly string[]).includes(req.option)) {
    throw new ChannelError(`option: option must be one of ${OPTION_NAMES.join(", ")}`);
  }
  const name = req.option as OptionName;
  if (typeof req.on !== "boolean") throw new ChannelError("option: on must be true or false");
  const by = label(req.by, "option");
  const t = await tickets.getTicket({ id });
  const prep = await tickets.getPreparation({ ticket: id });
  if (t.status === "cancelled" || t.status === "done" || prep?.phase === "launched" || !(t.status === "todo" || t.status === "spec")) {
    throw new ChannelError(`${id} is ${t.status}: an option is ticked only before the launch`, "phase");
  }
  const has = t.options?.[name] !== undefined;
  if (has === req.on) return gestureReply(tickets, id, { already: true });
  await writeOptions(d, id, name, req.on ? (by ?? "human") : null);
  d.log(`option ${id}: ${name} ${req.on ? "ticked" : "cleared"}${by === null ? "" : ` by ${by}`}`);
  const launched = req.on && name === "launch" ? await autoLaunch(d, id) : {};
  return gestureReply(tickets, id, { already: false, ...launched });
}

// `inbox` : ce que le Pilote lit avant d'agir (décision 85) ; il en note l'heure.
async function inbox(d: ChannelDeps, id: string): Promise<ChannelReply> {
  const { tickets } = d;
  const { ticket, prep } = await prepared(tickets, id, "inbox", "any");
  const [requests, { comments }, revisions] = await Promise.all([
    tickets.listRequests({ ticket: id }), tickets.listComments({ ticket: id }), tickets.listRevisions({ ticket: id }),
  ]);
  const questions = questionsOf(requests);
  // Le repère des nouvelles : la plus ancienne de la dernière lecture et de la
  // dernière écriture (tout, si l'une manque). Un Pilote qui lit puis s'arrête
  // sans écrire revoit donc ce que l'humain a écrit à sa lecture suivante.
  const read = prep.pilotReadAt;
  const wrote = prep.pilotWroteAt;
  const since = read === null || wrote === null ? null : Date.parse(read) <= Date.parse(wrote) ? read : wrote;
  const news = humanWrites(questions, comments, since);
  const now = await tickets.setPreparation({ ticket: id, pilotRead: true });
  const version = (v: Revision | null) => v === null ? null
    : { revision: v.revision, note: v.note, at: v.at, approvedAt: v.approvedAt, approval: approvalOf(v), text: v.text, items: v.items };
  const said = (c: Comment) => ({ id: c.id, kind: c.kind, at: c.at, by: c.by, text: c.text });
  d.log(`inbox ${id}`);
  return {
    ok: true,
    ticket: { id: ticket.id, title: ticket.title, description: ticket.description, status: ticket.status, repositories: ticket.repositories, options: optionsList(ticket.options),
      // La pause du ticket (T-145) : qui l'a posée et quand ; null sans pause.
      parked: ticket.parked ?? null,
      // Le changement ouvert (T-146) : qui, quand, le fichier et la version ; le texte de la demande est dans `news.texts` (sa première ligne est celle de forge).
      changing: ticket.changing ?? null },
    preparation: now,
    // Un ticket repris (T-146) : l'ancien ticket annulé (un texte d'agents, une donnée), la branche d'où il part et sa pile, pour proposer le plan.
    resumes: await resumedView(tickets, ticket),
    // La pile du ticket (T-146), quand un changement est ouvert : ce dont la version du plan dit le sort (`subtask` et `fate` de ses items).
    ...(ticket.changing === undefined ? {} : { stack: (await tickets.listSubtasks({ ticket: id })).filter((x) => x.kind === "implementation").map((x) => ({ id: x.id, repository: x.repository, status: x.status, pr: x.pr, title: x.title, text: x.text })) }),
    details: comments.filter((c) => isHumanText(c) && c.kind === "detail").map(said),
    // Les points qu'une QA a proposés pour ce ticket et que l'humain a acceptés : le texte de la QA, pas celui de l'humain.
    qaPoints: comments.filter(isAddedNote).map(said),
    questions: questions.map((q) => ({
      id: q.id, text: q.text, context: q.context, type: q.type ?? null, recommended: q.recommended, answer: q.answer, revision: q.revision, answeredAt: q.answeredAt,
    })),
    since,
    news: { answers: news.answers.map((q) => q.id), texts: news.texts.map(said) },
    spec: version(lastRevision(revisions, "spec")),
    split: version(lastRevision(revisions, "split")),
  };
}

// `ask` : une demande par question, sans sous-tâche ; une question déjà ouverte
// du même texte ne l'est pas deux fois. Une liste vide dit « rien ne change ».
async function askQuestions(d: ChannelDeps, id: string, raw: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length > QUESTIONS_MAX) throw new ChannelError(`ask: questions must be a list of at most ${QUESTIONS_MAX} questions`);
  const items = raw.map((x, i) => {
    const at = `ask: question ${i + 1}`;
    // Trois champs, plus `type` facultatif (T-133) : une valeur de la liste fermée, jamais un texte libre.
    if (!isObj(x) || !("text" in x) || !("context" in x) || !("recommended" in x) || Object.keys(x).some((k) => !["text", "context", "recommended", "type"].includes(k))) {
      throw new ChannelError(`${at} must be {"text", "context", "recommended"} (and "type", optional): a proposal is a complete answer`);
    }
    if ("type" in x && x.type !== null && !isQuestionType(x.type)) {
      throw new ChannelError(`${at}: type must be one of ${QUESTION_TYPES.join(", ")}`);
    }
    return {
      text: text(x.text, `${at}: text`), context: line(x.context, `${at}: context`), recommended: text(x.recommended, `${at}: recommended`),
      ...(isQuestionType(x.type) ? { type: x.type } : {}),
    };
  });
  await prepared(tickets, id, "ask", ["interview"]);
  const open = questionsOf(await tickets.listRequests({ ticket: id, open: true }));
  const opened: string[] = [];
  // T-152 : la trace d'une question, écrite par l'orchestrateur avant la première, une fois.
  if (items.some((q) => !open.some((o) => o.text === q.text)) && !hasForgeNote((await tickets.listComments({ ticket: id })).comments, QUESTION_ASKED_MARK)) {
    await tickets.addComment({ ticket: id, author: FORGE_NOTE_AUTHOR, kind: "note", text: `${QUESTION_ASKED_MARK}\nThe Pilot published a question on this ticket.` });
  }
  for (const q of items) {
    if (open.some((o) => o.text === q.text)) continue;
    const r = await tickets.openRequest({ ticket: id, text: q.text, recommended: q.recommended, context: q.context, ...(q.type !== undefined ? { type: q.type } : {}) });
    open.push(r);
    opened.push(r.id);
  }
  await tickets.setPreparation({ ticket: id, pilotWrote: true, ...(opened.length > 0 ? { interviewEnded: false } : {}) });
  d.log(`ask ${id}: ${opened.length} opened`);
  return { ok: true, opened };
}

// `propose-split` : chaque sous-tâche vérifiée (un titre d'une ligne, un dépôt déclaré),
// avec les points de la spec qu'elle couvre ; la phase passe `split-review`.
async function proposeSplit(d: ChannelDeps, id: string, raw: unknown, rawNote: unknown): Promise<ChannelReply> {
  const { tickets } = d;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > STACK_MAX) {
    throw new ChannelError(`propose-split: subtasks must be a list of 1 to ${STACK_MAX} sub-tasks`);
  }
  const items: SplitItem[] = raw.map((x, i) => {
    const at = `propose-split: sub-task ${i + 1}`;
    // Après le départ (T-146), un item peut dire le sort d'une sous-tâche du ticket : `subtask` et `fate` ensemble.
    const fated = isObj(x) && ("subtask" in x || "fate" in x);
    if (!isObj(x) || Object.keys(x).length !== (fated ? 6 : 4) || !isRepoName(x.repository) || !("title" in x) || !("text" in x) || !("covers" in x)) {
      throw new ChannelError(`${at} must be {"repository", "title", "text", "covers"}, with "subtask" and "fate" for the fate of a sub-task of a launched ticket`);
    }
    if (fated && (!isSubtaskId(x.subtask) || (x.fate !== "keep" && x.fate !== "redo" && x.fate !== "remove"))) {
      throw new ChannelError(`${at}: subtask must be a sub-task id and fate one of keep, redo, remove`);
    }
    if (!Array.isArray(x.covers) || x.covers.length > COVERS_MAX) throw new ChannelError(`${at}: covers must be a list of at most ${COVERS_MAX} lines`);
    return {
      repository: x.repository, title: title(x.title, `${at}: the title`), text: text(x.text, `${at}: the text`),
      covers: x.covers.map((c, k) => line(c, `${at}: covers line ${k + 1}`)),
      ...(fated ? { subtask: x.subtask as string, fate: x.fate as "keep" | "redo" | "remove" } : {}),
    };
  });
  const note = line(rawNote, "propose-split: note");
  const { ticket, prep, changing } = await preparedToDeposit(tickets, id, "propose-split", ["splitting", "split-review"], ["spec", "split"]);
  const declared = new Set(ticket.repositories.map((r) => r.name));
  const unknown = items.find((x) => !declared.has(x.repository));
  if (unknown) throw new ChannelError(`propose-split: ${id} does not declare the repository ${unknown.repository}`);
  // Le sort des sous-tâches n'a de sens que pour un changement ouvert, et il est vérifié dès le dépôt : le Pilote sait tout de suite.
  if (items.some((x) => x.subtask !== undefined) && !changing) throw new ChannelError("propose-split: the fate of sub-tasks is given only for the open change of a launched ticket");
  if (changing) {
    try {
      fatesOf(items, await tickets.listSubtasks({ ticket: id }), mergedOf((await tickets.listComments({ ticket: id })).comments));
    } catch (e) {
      if (e instanceof FatesError) throw new ChannelError(`propose-split: ${e.message}`);
      throw e;
    }
  }
  if (Buffer.byteLength(splitText(items), "utf8") > CHANNEL_FILE_MAX) {
    throw new ChannelError(`propose-split: the split would be longer than its mission file allows (${CHANNEL_FILE_MAX} bytes)`);
  }
  // T-162 : en relecture, une nouvelle version, bornée, que rien n'approuve seul.
  const inReview = !changing && prep.phase === "split-review";
  if (inReview) await mayDepositInReview(tickets, id, "propose-split", "split");
  const v = await tickets.addRevision({ ticket: id, file: "split", items, note });
  // Un changement ouvert (T-146) : la version est déposée, la préparation ne bouge pas et rien ne s'approuve seul.
  if (changing) {
    d.log(`propose-split ${id}: revision ${v.revision} for the open change, ${items.length} sub-tasks`);
    return { ok: true, revision: v.revision };
  }
  if (inReview) return depositedInReview(d, id, v);
  await tickets.setPreparation({ ticket: id, phase: "split-review", pilotWrote: true });
  d.log(`propose-split ${id}: revision ${v.revision}, ${items.length} sub-tasks`);
  return { ok: true, revision: v.revision, ...(await autoApprove(d, id, v)) };
}

// Les verbes d'un même ticket passent l'un après l'autre, sur les deux canaux,
// qui tournent dans le même processus (#240, lot 4) : un geste lit l'état, le
// compare à ce qu'il vise (décision 89), puis écrit, sans qu'un autre écrive
// entre-temps. La base n'a pas de verrou : `setPreparation` et `answerRequest`
// lisent puis réécrivent.
const lanes = new Map<string, Promise<void>>();
const NEW_LANE = " new";
export async function inTurn<T>(key: string | null, fn: () => Promise<T>): Promise<T> {
  if (key === null) return fn();
  const before = lanes.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => { release = resolve; });
  const tail = before.then(() => mine);
  lanes.set(key, tail);
  try {
    await before;
    return await fn();
  } finally {
    release();
    if (lanes.get(key) === tail) lanes.delete(key);
  }
}

// Une requête, une réponse ; ne lève jamais.
export async function handleChannel(d: ChannelDeps, line: string, verbs: ChannelVerbs = "pilot"): Promise<ChannelReply> {
  try {
    if (Buffer.byteLength(line, "utf8") > CHANNEL_LINE_MAX) throw new ChannelError(`the request is longer than ${CHANNEL_LINE_MAX} bytes`);
    const { op, req } = parse(line, verbs === "human" ? HUMAN_VERBS : VERBS);
    // `new` n'a pas encore de ticket : toutes les créations passent par une file à
    // elles (décision 97), d'une clé qu'aucun id de ticket ne prend.
    const lane = op === "new" ? NEW_LANE : typeof req.id === "string" ? req.id : null;
    return await inTurn(lane, () => run(d, op, req));
  } catch (e) {
    if (e instanceof ChannelError && e.code !== undefined) {
      return { ok: false, error: e.message, code: e.code, ...(e.current === undefined ? {} : { current: e.current }) };
    }
    if (e instanceof ConnectorNotFound) return { ok: false, error: e.message, code: "not-found" };
    // Un refus de l'hôte dit quoi faire (une base absente, un dépôt non déclaré) : tel quel.
    if (e instanceof ChannelError || e instanceof RuleError || e instanceof HostError) return { ok: false, error: e.message, code: "refused" };
    if (e instanceof ConnectorError) return { ok: false, error: e.message, code: "connector" };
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

// T-156 : la sensibilité du ticket pour la liste des tickets : un champ optionnel, présent seulement quand une visite existe.
const sensitivityOf = (comments: Comment[]): { sensitivity?: ReadSensitivity } => {
  const level = readTicketSensitivity(tourOf(comments), tourStateOf(comments));
  return level === null ? {} : { sensitivity: level };
};
