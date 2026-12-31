// Les verbes de mission de l'API d'un projet (forge à tickets) : le container
// de contrôle (l'orchestrateur) confie, libère et observe ; un exécuteur dit
// qu'il a fini. Le contrat sur le fil est celui du client de l'orchestrateur,
// containers/control/src/orchestrator/host-client.ts : mêmes clés, mêmes valeurs. `forge team assign`
// et `release`, la main de l'humain, passent par les mêmes fonctions.
//
// L'appelant vient de la socket, jamais de la requête ; une requête est
// validée à la main, champ par champ ; chaque appel laisse une
// ligne au journal, sauf les lectures acceptées (status, events, et le status d'un exécuteur, que forge-team sonde).
// `assign`, `release` et `done` passent un à la fois (`exclusive()`), et l'id
// d'un `done` se prend en l'écrivant au journal, dans cette file : un
// évènement d'id plus petit n'apparaît jamais après un plus grand.
import { isSha, proveBranchMerged, replayBranch, type ReplayOutcome } from "../services/git/replay.ts";
import { alignBranches } from "../services/git/align.ts";
import { compareStacks } from "../services/git/stack-comparison.ts";
import { parseAlignList } from "../../../shared/src/ticket/aligned.ts";
import { knownBase } from "../services/git/repo-base.ts";
import { noBranch } from "../../../shared/src/ticket/base-messages.ts";
import { PROBABLY_A_READ, prepareFailed } from "../../../shared/src/ticket/prepare-messages.ts";
import { lastFetched, refreshKeyed, refreshOrigin, refreshWithinMs } from "./refresh.ts";
import { provePullRequest, type PrProof } from "../services/git/pr-merged.ts";
import { pushedNote } from "../services/project/pushed.ts";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isQuestionType, QUESTION_TYPES, type QuestionType } from "../../../shared/src/ticket/model.ts";
import type { Context, ExecResult } from "../../../shared/src/system/context.ts";
import { ForgeError, inTime, mustSucceed } from "../../../shared/src/system/context.ts";
import { branchRecord, readBranchRecords, recordBranch, setBase, setBuiltOn, setClean, setReplacing } from "../services/git/branch-records.ts";
import { createMissionTmp, removeMissionTmp, sweepLeftovers } from "../services/sessions/mission-tmp.ts";
import { AGENT_PROFILE_KEY, clearMessages, hcArgv, interruptSession, PILOT_OPERATION_MS, sessionInfo, startSession, SESSION, stopSession, typeNotice } from "../services/sessions/hc-session.ts";
import { readAgentSettings, resolveProfile, roleOfMission } from "../services/project/agents.ts";
import { hostHasCredential, requireAgentCredential, requireCodexAuth, requireOpencodeAuth } from "../services/project/provision-parts.ts";
import { closedListFor } from "../services/egress/effective-list.ts";
import { allowlistReaches, codexHosts, DEFAULT_ALLOWLIST, opencodeHosts, parseAllowlist, readAllowlist } from "../services/egress/allowlist.ts";
import { configRead, configSet, configUnset, execAsAgentArgv, INSTANCE_OUTPUT_MAX, instanceCall, listInstancesOrFail, writeForgeFile, waitAgent } from "../services/incus/incus.ts";
import { RESTART_KEY } from "../services/incus/containers.ts";
import { prepareMark, prepareRefusal } from "../services/project/prepare-state.ts";
import { PILOT_DRAFTS_CAPABILITY, isDraftId } from "../../../shared/src/container-api/drafts.ts";
import { createDraft, markDraft, writeDraft } from "../services/briefs/drafts.ts";
import { ASIDE_ACTIONS, ASIDE_CAPABILITY, ASIDE_REASONS, isAsideAction, isAsideReason, type AsideAction, type AsideReason } from "../../../shared/src/container-api/aside.ts";
import { asideOf, dropRedone } from "../services/project/executor-aside.ts";
import { NOT_READY_CODE, REBUILD_CAPABILITY } from "../../../shared/src/container-api/rebuild.ts";
import { CI_STATE_CAPABILITY, ciPassOf } from "../../../shared/src/container-api/ci-state.ts";
import { MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY } from "../../../shared/src/container-api/merged-proof.ts";
import { PAUSE_STATE_CAPABILITY } from "../../../shared/src/container-api/pause-state.ts";
import { rebuildOf } from "../services/project/rebuild-state.ts";
import { requireExit, setAside } from "./executor-aside.ts";
import { ensureBareTeamMirror, HOST_GIT_CWD } from "../services/git/mirror.ts";
import type {
  Arrived, ExecutorStatus, HeldMission, HostEvent, MissionFiles, MissionKind, MissionSpec, Overlap, PrText, QaFinding, QaReport, SessionState, StackBranch, StackState,
} from "../../../shared/src/container-api/missions.ts";
import { ARRIVED_SHARED_MAX, CONSOLIDATE_SUBTASK, NOTEBOOK_KINDS, OBSERVATIONS_MAX, OBSERVATION_FILES_MAX, OVERLAP_OTHERS_MAX, readsOnly, type NotebookKind, type QaObservation } from "../../../shared/src/container-api/missions.ts";
import type { ConsolidationFrame } from "../../../shared/src/ticket/subjects.ts";
import { ConsolidationRefusal, parseConsolidationFrame, parseConsolidationResult, verifyConsolidation, type ConsolidationResult } from "../../../shared/src/ticket/subjects.ts";
import { allowlistPath, forgeCommand } from "../services/config/paths.ts";
import { CONTROL, projectMembers, repoOriginMirror, repoTeamMirror, type ProjectMember } from "../services/project/project.ts";
import { cloneDir } from "../../../shared/src/config/project-config.ts";
import { REPO_NAME, type ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { briefsDir, readStoreFile } from "../services/briefs/store.ts";
import { spendBriefOptions } from "../services/briefs/options.ts";
import { setLinksOnHost, studioNotice, syncBriefOnHost, writeBriefOnHost } from "../services/briefs/write.ts";
import { ensurePilot, PilotRefusal, restartPilotIfDue, tellPilot } from "../services/sessions/pilot.ts";
import { pilotRequest } from "../services/sessions/pilot-request.ts";
import { refreshPilotClones } from "../workstation-api/pilot.ts";
import { lineSubtask, lineTicket } from "../services/sessions/pilot-lines.ts";
import { queueLiveLine } from "../services/sessions/pilot-notice.ts";
import { hostUptimeMs } from "../services/sessions/pilot-deadline.ts";
import { printable, printableText } from "../../../shared/src/safe-text/printable.ts";
import { checkPrText } from "../../../shared/src/safe-text/pr-check.ts";
import { checkPrHead } from "../../../shared/src/safe-text/pr-head.ts";
import { cleanPrText, eatenWordSign, prLength, PR_BODY_MAX, PR_TITLE_MAX } from "../../../shared/src/safe-text/pr-text.ts";
import { parseResearchQuestions, researchTexts, type ResearchQuestion } from "../../../shared/src/ticket/research-questions.ts";
import { NO_COMMIT_TITLE, noCommitReasonOf } from "../../../shared/src/ticket/no-commit.ts";
import { checkReplacement, type ReplacementCheck } from "../services/git/replay-check.ts";
import { SPLIT_MAX_COMMITS, splitBranch } from "../services/git/split-branch.ts";
import { briefFile, readLinks } from "../../../shared/src/ticket/brief-links.ts";
import { ensureRunning } from "../services/incus/session.ts";
import { missingMessage, vmFit } from "../services/project/team-memory.ts";
import { isEmptyTitle } from "../../../shared/src/safe-text/title.ts";
import { shellQuote } from "../../../shared/src/safe-text/shell.ts";
import { isGitRef, isSubtaskId, isTicketId } from "../../../shared/src/ticket/model.ts";
import { validateGitRef } from "../../../shared/src/safe-text/validate.ts";
import type { ForgeConfig } from "../services/config/config.ts";
import type { Entry, Journal, NewEntry } from "./journal.ts";
import { ciBusy, CI_KEY, ciResult, ciRun, ciSetting } from "./ci-run.ts";
import { checkObservationTexts, checkText, hasSecret, REQUEST_MAX } from "./limits.ts";
import { DOSSIER_FIELDS, parseDossier } from "./qa-dossier.ts";
import { controlTour, TourUncheckedError, type TourGit } from "./qa-tour.ts";
import type { TourState } from "../../../shared/src/container-api/qa-tour-state.ts";
import type { QaTour } from "../../../shared/src/container-api/qa-tour.ts";
import { parseVerified } from "./qa-verified.ts";
import { briefFileSummary, receiveBriefFile, type BriefFileRequest } from "./brief-file.ts";
import { capturesRoot, commitCaptures, declaresNoInterface, refusesNoInterface, storeCapture, type Stored } from "./captures.ts";
import { stackChangesScreen } from "./qa-screens.ts";
import { allDefects, BASE_CONTAINS_MAX, DEFECT_REASONS, INSTRUCTION_MAX, type DefectReason } from "../../../shared/src/container-api/missions.ts";
import { missionChangeTarget, withMissionLock } from "./mission-lock.ts";
import { commitWorkInProgress, WipError } from "./stop-commit.ts";
import { STOP_LOSSES, type StopLoss } from "../../../shared/src/container-api/missions.ts";
import { isTracked, isStopReason, INTERRUPTIBLE, readStop, STOP_FINISH_MS, STOP_KEY, STOP_POLL_MS, STOP_REASONS, STOP_SALVAGE_MS, STOP_WAIT_MS, minimalReport, stopLine, stopValue, trackStop, type StopReason, type Stopping } from "./stop.ts";
import { FROM_HOST_ENV, ownerText, PAUSED_KEY, pausedFor, pauseMarked, readPaused } from "./pause-marks.ts";
import { restartAfterRelease, restartBeforeAssign, RESTART_WAIT_MS, type VmRestarter } from "./restarts.ts";
import { restartFreeVm } from "../services/project/provision.ts";
import { knownModels, parseSessionUsage, type SessionUsage } from "../services/sessions/agent-usage.ts";

const isStopLoss = (v: unknown): v is StopLoss => typeof v === "string" && (STOP_LOSSES as readonly string[]).includes(v);

// `vmStartMs` : l'attente de l'agent d'une VM dans `assign` (VM_START_MS), que les tests raccourcissent.
export type ApiDeps = { ctx: Context; cfg: ForgeConfig; journal: Journal; secrets: readonly string[]; now: () => Date; vmStartMs?: number;
  // Le redémarrage d'une VM libre marquée (restarts.ts), et l'attente de l'assign : les tests les remplacent.
  restartVm?: VmRestarter; restartWaitMs?: number;
  // La RAM de l'hôte contre laquelle une VM arrêtée est vérifiée avant de démarrer ; les tests la fixent.
  hostMemory?: number;
  // L'arrêt d'une mission (stop.ts) : son délai et son pas de regard ; les tests les raccourcissent.
  stopWaitMs?: number; stopPollMs?: number;
  // T-135 : l'échéance d'ensemble de la fin d'un arrêt, et celle du sauvetage qui suit un échec (STOP_FINISH_MS, STOP_SALVAGE_MS).
  stopFinishMs?: number; stopSalvageMs?: number;
  // L'attente d'un `tell` vers le Pilote (TELL_PILOT_MS) et l'envoi lui-même : les tests les remplacent.
  tellPilotMs?: number; tellPilot?: (ctx: Context, line: string, conversation: undefined, expiresAt: number) => Promise<string>;
  // T-161.2 : le lancement de la session du Pilote absente (ses clones d'abord) pour la ligne de demande ; les tests le remplacent.
  startPilot?: () => Promise<void>;
  // T-154 : le contrôle de la fin d'une mission de replacement (replay-check.ts) ; les tests de l'enchaînement le remplacent.
  replacementCheck?: typeof checkReplacement;
  // T-181 : le dossier des captures des QA (captures.ts) ; les tests en donnent un jetable.
  captures?: string;
  // T-183 : refaire sans attendre le minuteur un exécuteur que `aside` vient de marquer ; les tests le remplacent.
  redoNow?: () => Promise<void> };
// `code` (T-126, optionnel : un orchestrateur plus ancien ne lit que `error`) : un refus que l'orchestrateur reconnaît
// sans lire la phrase. `base-not-merged` : le replacement est refusé parce que la branche du dessous n'est pas encore
// prouvée fusionnée dans `origin/<b>` ; il attend le tour suivant, aucun agent n'y peut rien.
export type ApiReply = { ok: true; [k: string]: unknown } | { ok: false; error: string; code?: string };
export const BASE_NOT_MERGED = "base-not-merged";
// `report-required` (T-141) : `done` d'un développement, d'un correctif ou d'un replacement sans compte rendu.
export const REPORT_REQUIRED = "report-required";
export class CodedRefusal extends ForgeError {
  code: string;
  constructor(message: string, code: string) { super(message); this.code = code; }
}

// Le compte rendu est obligatoire à `done` pour un développement, un correctif et un replacement (`dev`, `rebase`) ;
// la QA, l'examen et la consolidation ont le leur par ailleurs, et `ask`, `no-object` n'en rendent pas.
export function requireReport(kind: MissionKind, req: { op: string; report?: string | null }): void {
  if (req.op !== "done" || readsOnly(kind) || (req.report ?? null) !== null) return;
  throw new CodedRefusal(
    "done: a development, a fix and a rebase mission end with a report: write it to a file with the file-writing tool " +
    "(or a quoted heredoc, <<'EOF'), then run forge-team done --report-file <file>", REPORT_REQUIRED);
}

// `assign`, `release` et `done` du service passent un à la fois, tous
// appelants confondus (l'orchestrateur, un exécuteur) : deux demandes au même
// instant ne voient pas le même exécuteur libre. `forge team assign|release`,
// la main de l'humain, tourne dans son propre processus : chaque changement de
// mission, du service comme de l'humain, prend aussi le verrou partagé
// (mission-lock.ts).
let exclusiveChain: Promise<unknown> = Promise.resolve();
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = exclusiveChain.then(fn, fn);
  exclusiveChain = run.catch(() => {});
  return run;
}

// La mission tenue par un exécuteur : le JSON d'une HeldMission, absent quand il est libre.
export const MISSION_KEY = "user.forge.mission";
// La pile à livrer d'une mission de QA (T-49) : les sous-tâches dont la QA doit déposer le
// texte de la pull request, en JSON ; posée à l'assign, retirée avec la mission. L'hôte ne
// tient pas la pile des tickets : c'est l'orchestrateur qui la donne, et `done` la lit.
export const QA_SHIPS_KEY = "user.forge.qa-ships";
// T-156 : combien de fois la visite guidée est déjà revenue à la QA dans cette session (le compteur de l'instance de la mission) ;
// posé au premier renvoi, retiré avec la mission.
export const QA_TOUR_RETURNS_KEY = "user.forge.qa-tour-returns";
// T-155 : « ce passage de QA est le dernier avant l'humain » ; posée avec la mission, retirée avec elle.
export const QA_LAST_TRY_KEY = "user.forge.qa-last-try";
// T-155 : « cette QA est la mission courte d'un ticket accepté plus tôt : le dossier, sans verdict » ; posée avec la mission, retirée avec elle.
export const QA_DOSSIER_ONLY_KEY = "user.forge.qa-dossier-only";
// Ce que l'orchestrateur a donné à une consolidation (T-128) : le cadre contre lequel `done` vérifie son résultat, en JSON ;
// posé à l'assign d'une mission `consolidate`, retiré avec la mission.
export const CONSOLIDATION_KEY = "user.forge.consolidation";

export type MissionRequest =
  // `marks` (T-184) : l'orchestrateur veut `redo` de chaque exécuteur ; il ne le demande qu'à un hôte qui annonce REBUILD_CAPABILITY.
  // `ci` (T-189) : l'orchestrateur veut `ci` de chaque exécuteur en passage de CI ; il ne le demande qu'à un hôte qui annonce CI_STATE_CAPABILITY.
  // `pause` (T-223) : la pause faite de chaque exécuteur ; il ne la demande qu'à un hôte qui annonce PAUSE_STATE_CAPABILITY.
  | { op: "status"; marks?: boolean; ci?: boolean; pause?: boolean }
  | { op: "assign"; to: string; mission: MissionSpec }
  // `publish` (T-48.10) : avant de libérer, les commits de la mission tenue que le miroir d'équipe n'a pas y sont copiés (comme `ask`) : la sous-tâche redonnée à un autre exécuteur repart d'eux.
  | { op: "release"; to: string; publish?: true }
  // T-132 : arrêter la mission tenue par l'exécuteur sans rien perdre (stop.ts). `reason` : un code de la liste fermée STOP_REASONS. Un verbe du contrôle seul.
  | { op: "stop"; to: string; reason?: StopReason }
  | { op: "events"; after: number }
  // `qa` : le compte rendu structuré d'une QA, lu ici tel quel ; il se valide
  // contre la mission tenue (parseQaReport), que la requête ne connaît pas.
  | { op: "done"; report: string | null; qa: unknown; notebook?: unknown; noCommit?: boolean; questions?: ResearchQuestion[]; captures?: unknown }
  // T-181 : une image que la QA dépose avec son dossier (base64, une par requête : le canal porte 2 Mio), jugée par l'hôte seul (captures.ts).
  | { op: "capture"; data: unknown; label: unknown; fresh: boolean }
  // `type` (T-133, facultatif) : le type de la question, une valeur de la liste fermée ; absent, sans type.
  | { op: "ask"; text: string; recommended: string | null; type?: QuestionType }
  // T-48 : la mission tenue n'a rien à changer ; `text` en dit la raison. Un exécuteur ne
  // rend que sa propre mission (celle que l'hôte lit sur lui).
  | { op: "no-object"; text: string }
  // T-132 : le compte rendu d'étape d'une mission que forge arrête (stop.ts), rendu par son propre agent.
  | { op: "interim"; report: string }
  | { op: "stack"; branches: StackBranch[] }
  // T-56 : ce qui est arrivé sur `base` depuis le commit `since` (un point vérifié), contre ce que la pile
  // de `top` change ; lecture seule, rien n'est copié ni écrit. Un verbe du contrôle seul.
  | { op: "arrived"; repository: string; base: string; top: string; since: string }
  // T-56 : les fichiers que la pile de `top` change en commun avec d'autres piles (`others`, des branches
  // `agent/<sous-tâche>`), pour la ligne du compte rendu de relecture ; lecture seule, un verbe du contrôle seul.
  | { op: "overlap"; repository: string; base: string; top: string; others: string[] }
  // T-42 : rejouer une branche sans conflit sur sa base, par le programme de l'hôte
  // (services/git/replay.ts), sans mission ni exécuteur. Un verbe du contrôle seul.
  // T-74 : aligner les branches de l'équipe d'un dépôt sur les commits signés que `forge ship` a livrés,
  // d'après la correspondance (commit de l'équipe, commit signé) du poste, que l'hôte vérifie entière
  // (services/git/align.ts). Un verbe du contrôle seul ; tout ou rien.
  | { op: "align"; repository: string; branches: { branch: string; pairs: [string, string][] }[] }
  // `check` (T-72) : la même lecture, sans rien déplacer ni refuser sur la base de la fiche ou un exécuteur : la branche
  // est-elle dans le socle (`no-object`) ? Le geste « ce ticket est fusionné » s'appuie dessus.
  | { op: "replace"; repository: string; branch: string; base: string; check?: true; proof?: true; linked?: true; pr?: { base: string; merge: string; tip: string } }
  // T-154 : la séparation des `onTop` derniers commits d'une branche rejouée sur la branche `to` de la sous-tâche de résolution
  // que l'orchestrateur a créée (services/git/split-branch.ts). Un verbe du contrôle seul : un exécuteur ne crée aucune branche.
  | { op: "split"; repository: string; branch: string; to: string; onTop: number }
  // T-118 : ce qu'un replacement a changé d'une branche, commit par commit, sur les miroirs de l'hôte, sans agent
  // (services/git/stack-comparison.ts) : la pile d'avant (`oldBase`, `oldTip`, que `replace` a rendus) contre la branche
  // telle qu'elle est posée maintenant (sa pointe, et la base de sa fiche). Lecture seule ; un verbe du contrôle seul.
  | { op: "compare"; repository: string; branch: string; oldBase: string; oldTip: string; byProgram?: true }
  // T-127 : la commande de CI du dépôt (réglage `ci`) sur le sommet d'une branche, dans l'exécuteur libre `to`, sans agent
  // (ci-run.ts) ; `ci-run` lance sans attendre, `ci-result` lit l'état. `branch` : `agent/<sous-tâche>` ou `origin/<base>`.
  // Des verbes du contrôle seul.
  | { op: "ci-run"; to: string; repository: string; branch: string }
  | { op: "ci-result"; repository: string; branch: string }
  // T-142 : le réglage `ci` du dépôt (commande et temps), que la mission d'un développeur nomme ; lecture seule, verbe du contrôle seul.
  | { op: "ci-setting"; repository: string }
  // Décision 51 : les miroirs d'origine des dépôts qui ont une clé de déploiement.
  | { op: "refresh" }
  // La base d'un dépôt (sa branche par défaut, ou la déclarée) et si le miroir
  // d'origine a cette branche, ou `branch` quand il est donné (première installation, §6.1).
  // `contains` (T-28) : des commits (de fusion de pull requests) ; la réponse dit lesquels le miroir a dans cette branche.
  | { op: "base"; repository: string; branch: string | null; contains: string[] | null }
  | { op: "seen"; branches: { repository: string; branch: string }[] }
  // L'hôte seul écrit dans le dossier des briefs (relecture de la PR 215) : un
  // brief du Pilote, et les liens d'un ticket.
  | { op: "brief-write"; set: unknown; path: unknown; text: unknown }
  | { op: "brief-links"; ticket: unknown; briefs: unknown }
  // T-262 : le brouillon de brief que le Pilote écrit (`id` null : un nouveau, dont l'hôte tire l'identifiant) et ce qu'il en dit
  // (`asking`, `ready`). Aucun verbe ne dépose ni ne supprime un brouillon ici : ce sont les gestes de l'humain, par le protocole du poste.
  | { op: "draft-write"; id: unknown; title: unknown; text: unknown }
  | { op: "draft-mark"; id: unknown; state: unknown }
  // T-139 : l'orchestrateur a passé les options d'un brief aux tickets créés ; l'hôte, seul à écrire, les retire.
  | { op: "brief-options-spent"; entries: unknown }
  // Le contrôle des secrets pour ce que le Pilote dépose au carnet : la liste est à l'hôte, l'orchestrateur la lui demande.
  | { op: "notebook-check"; title: unknown; text: unknown; files: unknown }
  // Ce qu'un document du Studio met dans un jeu (spec de la synchro des briefs, §5.4).
  | BriefFileRequest
  | { op: "brief-sync"; set: unknown; path: unknown; text: unknown; expect: unknown }
  // Ce qu'a consommé la session Claude Code d'un exécuteur qui tenait une mission
  // à l'instant `since` (le début d'un passage) : des totaux par modèle, jamais la
  // transcription (les passages d'agents du Studio, lot 2 des métriques).
  | { op: "usage"; executor: string; since: string }
  // T-183 : écarter un exécuteur qui perd ses missions : le refaire (`redo`) ou l'écarter pour l'humain (`human`). Un verbe du contrôle seul
  // (l'orchestrateur) ; la raison est un code de la liste fermée, jamais un texte (executor-aside.ts).
  | { op: "aside"; to: string; action: AsideAction; reason: AsideReason }
  // Une ligne que forge écrit (jamais le texte d'un agent) tapée dans une session : celle d'un
  // exécuteur dont la QA s'arrête (`qa-stopped`), ou celle du Pilote, que forge réveille sur ce
  // qu'il a fait seul (`fixes-created`). Le texte vient de l'hôte ; la requête ne porte que des ids.
  | { op: "tell"; to: string; what: "qa-stopped" | "unreturned" | "idle" | "fixes-created" | "fixes-refused" | "returned"; ticket: string; subtasks: string[] }
  // La ligne de demande du Pilote (T-161.2) : l'hôte décide « au repos ? », tape le texte fixe du ticket, ou dit pourquoi non.
  // `ticket` null : une observation de la session sans ligne ; `type` faux : rien n'est tapé ni lancé ; `minRestMs` : le repos continu
  // exigé avant de taper ; `resetStuck` : le délai d'une session bloquée ou illisible repart de zéro.
  | { op: "tell"; to: "pilot"; what: "pilot-request"; ticket: string | null; subtasks: string[]; type: boolean; minRestMs: number; resetStuck: boolean; drain: boolean };

type Kind = ProjectMember["kind"];
export type MissionVerb = MissionRequest["op"];

// Les verbes de chaque socket : un exécuteur ne confie rien, le contrôle ne finit rien.
const VERBS: Record<Kind, readonly MissionVerb[]> = {
  control: ["status", "assign", "release", "stop", "events", "stack", "arrived", "overlap", "replace", "split", "compare", "ci-run", "ci-result", "ci-setting", "align", "refresh", "base", "seen", "brief-write", "brief-file", "brief-links", "draft-write", "draft-mark", "brief-options-spent", "brief-sync", "notebook-check", "usage", "tell", "aside"],
  executor: ["done", "capture", "status", "ask", "no-object", "interim"],
};
// Les champs exacts de chaque verbe ; `op` est lu à part.
const FIELDS: Record<MissionVerb, readonly string[]> = {
  status: ["marks", "ci", "pause"], assign: ["to", "mission"], release: ["to", "publish"], stop: ["to", "reason"], events: ["after"], done: ["report", "qa", "notebook", "noCommit", "questions", "captures"], capture: ["data", "label", "fresh"], ask: ["text", "recommended", "type"], "no-object": ["text"], interim: ["report"],
  stack: ["branches"], arrived: ["repository", "base", "top", "since"], overlap: ["repository", "base", "top", "others"], replace: ["repository", "branch", "base", "check", "proof", "linked", "pr"], split: ["repository", "branch", "to", "onTop"], compare: ["repository", "branch", "oldBase", "oldTip", "byProgram"], "ci-run": ["to", "repository", "branch"], "ci-result": ["repository", "branch"], "ci-setting": ["repository"], align: ["repository", "branches"], refresh: [], base: ["repository", "branch", "contains"], seen: ["branches"], "brief-write": ["set", "path", "text"], "brief-links": ["ticket", "briefs"], "draft-write": ["id", "title", "text"], "draft-mark": ["id", "state"], "brief-options-spent": ["entries"], "notebook-check": ["title", "text", "files"],
  "brief-file": ["set", "path", "expect", "sha256", "size", "offset", "data"],
  "brief-sync": ["set", "path", "text", "expect"], usage: ["executor", "since"], aside: ["to", "action", "reason"], tell: ["to", "what", "ticket", "subtasks", "type", "minRestMs", "resetStuck", "drain"],
};
const MISSION_FIELDS = ["kind", "ticket", "subtask", "repository", "branch", "base", "instruction"] as const;
const KINDS = ["dev", "rebase", "qa", "recheck", "consolidate"] as const;
const HELD_FIELDS = MISSION_FIELDS.filter((k) => k !== "instruction");

const EXECUTOR = /^agent-executor-[1-9][0-9]*$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const PUT_IN_A_FILE = "put it in a file of your branch and send its path";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function unknownFields(where: string, o: Record<string, unknown>, allowed: readonly string[]): void {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  if (extra.length > 0) {
    throw new ForgeError(`${where}: unknown field${extra.length > 1 ? "s" : ""}: ${extra.map((k) => JSON.stringify(k.slice(0, 40))).join(", ")}`);
  }
}

// La base d'une mission : `origin/<branche>` (une branche de l'origine) ou
// `agent/<sous-tâche>` (la branche d'une autre sous-tâche, dans le miroir d'équipe).
function checkBase(base: string, subtask: string, verb = "assign"): void {
  if (base.startsWith("origin/") && isGitRef(base.slice("origin/".length))) {
    validateGitRef(base);
    return;
  }
  if (base.startsWith("agent/") && isSubtaskId(base.slice("agent/".length))) {
    if (base.slice("agent/".length) === subtask) throw new ForgeError(`${verb}: sub-task ${subtask} cannot start from itself`);
    return;
  }
  throw new ForgeError(`${verb}: base must be origin/<branch> or agent/<sub-task>`);
}

// Les branches d'une pile : au plus STACK_MAX, chacune exactement
// `repository`, `branch` (agent/<sous-tâche>) et `base`.
const STACK_MAX = 50;
const ALIGN_BRANCHES_MAX = 20;
function parseStack(v: unknown): StackBranch[] {
  if (!Array.isArray(v) || v.length > STACK_MAX) throw new ForgeError(`stack: branches must be a list of at most ${STACK_MAX}`);
  return v.map((b, i) => {
    const where = `stack: branches[${i}]`;
    if (!isObj(b)) throw new ForgeError(`${where} must be an object`);
    unknownFields(where, b, ["repository", "branch", "base", "top", "fromTicket"]);
    const { repository, branch, base } = b;
    const top = b.top ?? null;
    if (top !== null && (typeof top !== "string" || !top.startsWith("agent/") || !isSubtaskId(top.slice("agent/".length)))) {
      throw new ForgeError(`${where}.top must be agent/<sub-task> or null`);
    }
    if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError(`${where}.repository is not a repository name`);
    if (typeof branch !== "string" || !branch.startsWith("agent/") || !isSubtaskId(branch.slice("agent/".length))) {
      throw new ForgeError(`${where}.branch must be agent/<sub-task>`);
    }
    if (typeof base !== "string") throw new ForgeError(`${where}.base must be a string`);
    checkBase(base, branch.slice("agent/".length), "stack");
    const fromTicket = b.fromTicket ?? false;
    if (typeof fromTicket !== "boolean") throw new ForgeError(`${where}.fromTicket must be a boolean`);
    if (fromTicket && base.startsWith("origin/")) throw new ForgeError(`${where}.fromTicket needs a base that is a branch of another ticket`);
    return { repository, branch, base, top: top as string | null, ...(fromTicket && { fromTicket }) };
  });
}

// Les branches d'un `seen` : au plus STACK_MAX, chacune exactement
// `repository` et `branch` (agent/<sous-tâche>).
function parseSeenBranches(v: unknown): { repository: string; branch: string }[] {
  if (!Array.isArray(v) || v.length > STACK_MAX) throw new ForgeError(`seen: branches must be a list of at most ${STACK_MAX}`);
  return v.map((b, i) => {
    const where = `seen: branches[${i}]`;
    if (!isObj(b)) throw new ForgeError(`${where} must be an object`);
    unknownFields(where, b, ["repository", "branch"]);
    const { repository, branch } = b;
    if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError(`${where}.repository is not a repository name`);
    if (typeof branch !== "string" || !branch.startsWith("agent/") || !isSubtaskId(branch.slice("agent/".length))) {
      throw new ForgeError(`${where}.branch must be agent/<sub-task>`);
    }
    return { repository, branch };
  });
}

function parseMission(v: unknown, secrets: readonly string[]): MissionSpec {
  if (!isObj(v)) throw new ForgeError("assign: mission must be an object");
  // `files` et `briefs` ne sont pas des chaînes : ils sont lus à part.
  unknownFields("assign: mission", v, [...MISSION_FIELDS, "files", "briefs", "ships", "lastTry", "dossierOnly", "consolidation"]);
  for (const k of MISSION_FIELDS) {
    if (typeof v[k] !== "string") throw new ForgeError(`assign: mission.${k} must be a string`);
  }
  const m = v as Record<(typeof MISSION_FIELDS)[number], string>;
  // Un secret n'a rien à faire dans un nom de branche ni dans une consigne.
  if (HELD_FIELDS.some((k) => hasSecret(m[k], secrets))) throw new ForgeError("assign: the mission holds a secret forge handed out: remove it");
  if (!(KINDS as readonly string[]).includes(m.kind)) throw new ForgeError('assign: mission.kind must be "dev", "rebase", "qa", "recheck" or "consolidate"');
  // T-154 : la mission `recheck` n'existe plus. Le genre reste lu (la clé d'une mission d'avant, ses évènements), jamais écrit.
  if (m.kind === "recheck") throw new ForgeError('assign: mission.kind "recheck" is retired: a base that touched files of the stack goes to a "rebase" mission');
  if (m.kind === "consolidate") return parseConsolidate(v, m, secrets);
  if (v.consolidation !== undefined) throw new ForgeError("assign: mission.consolidation goes with a consolidate mission only");
  if (!isTicketId(m.ticket)) throw new ForgeError("assign: mission.ticket is not a ticket id");
  if (!isSubtaskId(m.subtask)) throw new ForgeError("assign: mission.subtask is not a sub-task id");
  if (m.subtask.slice(0, m.subtask.indexOf(".")) !== m.ticket) {
    throw new ForgeError(`assign: subtask ${m.subtask} is not a sub-task of ${m.ticket}`);
  }
  if (!REPO_NAME.test(m.repository)) throw new ForgeError("assign: mission.repository is not a repository name");
  // Un correctif (dev) travaille sur la branche de la sous-tâche qu'il corrige :
  // une branche d'une sous-tâche du même ticket. Un rebase ou une QA, sur celle
  // de leur sous-tâche.
  const named = m.branch.startsWith("agent/") ? m.branch.slice("agent/".length) : "";
  if (!isSubtaskId(named) || named.slice(0, named.indexOf(".")) !== m.ticket) {
    throw new ForgeError(`assign: mission.branch must be agent/<a sub-task of ${m.ticket}>`);
  }
  if (m.kind !== "dev" && m.branch !== `agent/${m.subtask}`) throw new ForgeError(`assign: branch must be agent/${m.subtask}`);
  checkBase(m.base, named);
  checkText(m.instruction, INSTRUCTION_MAX, "instruction", secrets);
  return {
    kind: m.kind as MissionKind, ticket: m.ticket, subtask: m.subtask, repository: m.repository, branch: m.branch, base: m.base, instruction: m.instruction,
    files: parseFiles(v.files, secrets), briefs: parseBriefs(v.briefs), ships: parseShips(v.ships, m.kind, m.ticket),
    ...(parseLastTry(v.lastTry, m.kind) ? { lastTry: true as const } : {}),
    ...(parseDossierOnly(v.dossierOnly, m.kind, v.lastTry) ? { dossierOnly: true as const } : {}),
  };
}

// La consolidation du carnet (T-128), seule mission sans ticket : ni ticket, ni branche, ni base, ni fichiers de mission, ni
// brief ; `subtask` est le jeton qui la nomme (une seule à la fois), `repository` le dépôt où la session s'ouvre, et le cadre
// qu'elle doit tenir est celui contre lequel `done` vérifie son résultat.
function parseConsolidate(v: Record<string, unknown>, m: Record<(typeof MISSION_FIELDS)[number], string>, secrets: readonly string[]): MissionSpec {
  if (m.ticket !== "" || m.branch !== "" || m.base !== "" || m.subtask !== CONSOLIDATE_SUBTASK) {
    throw new ForgeError(`assign: a consolidate mission has no ticket, branch or base, and its subtask is "${CONSOLIDATE_SUBTASK}"`);
  }
  if (!REPO_NAME.test(m.repository)) throw new ForgeError("assign: mission.repository is not a repository name");
  if (v.ships !== undefined) throw new ForgeError("assign: mission.ships goes with a QA mission only");
  if (v.lastTry !== undefined) throw new ForgeError("assign: mission.lastTry goes with a QA mission only");
  if (v.dossierOnly !== undefined) throw new ForgeError("assign: mission.dossierOnly goes with a QA mission only");
  const files = parseFiles(v.files, secrets);
  if (files.spec !== null || files.answers !== null || files.split !== null || parseBriefs(v.briefs).length > 0) {
    throw new ForgeError("assign: a consolidate mission has no ticket files or briefs");
  }
  checkText(m.instruction, INSTRUCTION_MAX, "instruction", secrets);
  if (v.consolidation === undefined) throw new ForgeError("assign: a consolidate mission carries mission.consolidation");
  return { kind: "consolidate", ticket: "", subtask: CONSOLIDATE_SUBTASK, repository: m.repository, branch: "", base: "", instruction: m.instruction, files, briefs: [], consolidation: frameOf(v.consolidation) };
}

const frameOf = (v: unknown): ConsolidationFrame => {
  try {
    return parseConsolidationFrame(v);
  } catch (e) {
    throw e instanceof ConsolidationRefusal ? new ForgeError(e.message) : e;
  }
};

// T-155 : la marque « dernier essai », vraie ou absente, pour une QA seulement.
function parseLastTry(v: unknown, kind: string): boolean {
  if (v === undefined) return false;
  if (v !== true) throw new ForgeError("assign: mission.lastTry is true or absent");
  if (kind !== "qa") throw new ForgeError("assign: mission.lastTry goes with a QA mission only");
  return true;
}

// T-155 : la marque « mission courte » (le dossier d'un ticket accepté plus tôt), vraie ou absente, pour une QA seulement, jamais
// avec le dernier essai (celle-ci rend un verdict, l'autre n'en rend pas).
function parseDossierOnly(v: unknown, kind: string, lastTry: unknown): boolean {
  if (v === undefined) return false;
  if (v !== true) throw new ForgeError("assign: mission.dossierOnly is true or absent");
  if (kind !== "qa") throw new ForgeError("assign: mission.dossierOnly goes with a QA mission only");
  if (lastTry !== undefined) throw new ForgeError("assign: mission.dossierOnly and mission.lastTry do not go together: one renders no verdict, the other renders one");
  return true;
}

// La pile à livrer d'une QA : des sous-tâches du ticket, une fois chacune ; seule une QA en a.
function parseShips(v: unknown, kind: string, ticket: string): string[] | undefined {
  if (v === undefined) return undefined;
  if (kind !== "qa") throw new ForgeError("assign: mission.ships goes with a QA mission only");
  if (!Array.isArray(v) || v.length > PR_TEXTS_MAX || new Set(v).size !== v.length ||
    !v.every((x) => isSubtaskId(x) && x.slice(0, x.indexOf(".")) === ticket)) {
    throw new ForgeError(`assign: mission.ships must be a list of at most ${PR_TEXTS_MAX} different sub-tasks of ${ticket}`);
  }
  return v as string[];
}

// Les chemins des briefs d'une mission : 0 à 50, chacun `<jeu>/<chemin>`.
// L'hôte les cherche dans son propre dossier : rien d'un brief ne passe par la requête.
const MISSION_BRIEFS_MAX = 50;
function parseBriefs(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MISSION_BRIEFS_MAX) {
    throw new ForgeError(`assign: mission.briefs must be a list of at most ${MISSION_BRIEFS_MAX} brief paths`);
  }
  for (const p of v) {
    if (typeof p !== "string" || Buffer.byteLength(p, "utf8") > 500) throw new ForgeError("assign: mission.briefs holds something that is not a brief path");
  }
  return v as string[];
}

// Les fichiers des briefs d'une mission dans le dossier des briefs de l'hôte,
// vérifiés avant que rien ne soit fait : chacun un fichier ordinaire (aucun
// lien suivi), 50 Mio au plus en tout.
export const MISSION_BRIEFS_BYTES = 52_428_800;
function missionBriefs(p: ProjectConfig, m: MissionSpec): { path: string; file: string; store: string }[] {
  if (m.briefs.length === 0) return [];
  const store = briefsDir(p);
  let total = 0;
  const out = m.briefs.map((path) => {
    const f = briefFile(store, path);
    if (f === null) throw new ForgeError(`assign: brief ${printable(path)} is not in the store`);
    total += f.bytes;
    return { path, file: f.file, store };
  });
  if (total > MISSION_BRIEFS_BYTES) throw new ForgeError(`assign: the briefs of ${m.ticket} are over ${MISSION_BRIEFS_BYTES / 1_048_576} MiB`);
  return out;
}

// Après les fichiers de mission : les dossiers à root (755), puis chaque fichier
// à root (444), sous MISSION_FILES_DIR/briefs/<jeu>/<chemin>. Chaque fichier est
// relu sans suivre de lien (readStoreFile), dans une copie privée de l'hôte qui
// seule est poussée : un lien planté dans le dossier des briefs entre la
// vérification et la copie ne fait pas pousser un fichier de l'hôte.
async function pushBriefs(ctx: Context, to: string, briefs: { path: string; file: string; store: string }[]): Promise<void> {
  if (briefs.length === 0) return;
  const root = `${MISSION_FILES_DIR}/briefs`;
  const dirs = [...new Set(briefs.map((b) => `${root}/${dirname(b.path)}`))].sort();
  await mustSucceed("create the briefs folders", inTime(`create the briefs folders in ${to}`, INCUS_MS,
    instanceCall(ctx, to, ["exec", to, "--", "install", "-d", "-o", "root", "-g", "root", "-m", "755", "--", ...dirs], { timeoutMs: INCUS_MS })));
  const copies = mkdtempSync(join(tmpdir(), "forge-briefs-"));
  try {
    for (const [n, b] of briefs.entries()) {
      const copy = join(copies, String(n));
      writeFileSync(copy, readStoreFile(b.store, b.path), { mode: 0o600 });
      await mustSucceed(`push the brief ${b.path}`, inTime(`push the brief ${b.path} to ${to}`, INCUS_MS,
        writeForgeFile(ctx, to, `${root}/${b.path}`, { file: copy }, { mode: "444", timeoutMs: INCUS_MS })));
      rmSync(copy, { force: true });
    }
  } finally {
    rmSync(copies, { recursive: true, force: true });
  }
}

// Les fichiers de mission : exactement `spec`, `answers` et `split`, chacun
// null ou un texte d'au plus MISSION_FILE_MAX octets, sans secret.
const FILE_NAMES = ["spec", "answers", "split", "reports"] as const;
export const MISSION_FILE_MAX = 262_144;

function parseFiles(v: unknown, secrets: readonly string[]): MissionFiles {
  if (!isObj(v)) throw new ForgeError("assign: mission.files must be an object");
  unknownFields("assign: mission.files", v, FILE_NAMES);
  const out: MissionFiles = { spec: null, answers: null, split: null };
  for (const k of FILE_NAMES) {
    const f = v[k];
    // `reports` est optionnel (T-141) : l'orchestrateur ne l'envoie que s'il y a des comptes rendus.
    if (f === null || (k === "reports" && f === undefined)) continue;
    if (typeof f !== "string") throw new ForgeError(`assign: mission.files.${k} must be a string or null`);
    if (Buffer.byteLength(f, "utf8") > MISSION_FILE_MAX) {
      throw new ForgeError(`assign: mission.files.${k} is longer than ${MISSION_FILE_MAX} bytes`);
    }
    if (hasSecret(f, secrets)) throw new ForgeError(`assign: mission.files.${k} holds a secret forge handed out: remove it`);
    out[k] = f;
  }
  return out;
}

// La copie en lecture seule des fichiers de mission, dans l'exécuteur : un
// dossier à root (755), chaque fichier à root (444) ; l'agent les lit et ne
// peut pas les changer (décision 29 : la base reste la vérité). Hors du home
// d'aiuser, sous un parent à root (/etc/forge) : root n'écrit jamais dans un
// dossier qu'aiuser possède, où un lien symbolique planté détournerait
// l'écriture. Le même chemin que MISSION_DIR de
// containers/control/src/orchestrator/instruction.ts (un test le vérifie).
export const MISSION_FILES_DIR = "/etc/forge/mission";

// En root, dans le container : /etc/forge (sous /etc, à root), puis le dossier
// retiré et recréé neuf.
async function resetMissionFiles(ctx: Context, to: string): Promise<void> {
  const asRoot = (step: string, argv: string[]) =>
    mustSucceed(step, inTime(`${step} in ${to}`, INCUS_MS, instanceCall(ctx, to, ["exec", to, "--", ...argv], { timeoutMs: INCUS_MS })));
  await asRoot("create /etc/forge", ["install", "-d", "-o", "root", "-g", "root", "-m", "755", "--", dirname(MISSION_FILES_DIR)]);
  await asRoot("remove the mission files", ["rm", "-rf", "--", MISSION_FILES_DIR]);
  await asRoot("create the mission files folder", ["mkdir", "-m", "755", "--", MISSION_FILES_DIR]);
}

async function pushMissionFiles(ctx: Context, to: string, files: MissionFiles): Promise<void> {
  await resetMissionFiles(ctx, to);
  for (const k of FILE_NAMES) {
    const text = files[k];
    if (text === null || text === undefined) continue;
    await mustSucceed(`push ${k}.md`, inTime(`push ${k}.md to ${to}`, INCUS_MS,
      writeForgeFile(ctx, to, `${MISSION_FILES_DIR}/${k}.md`, text, { mode: "444", timeoutMs: INCUS_MS })));
  }
}

export function parseMissionRequest(line: string, from: Kind, secrets: readonly string[]): MissionRequest {
  if (Buffer.byteLength(line, "utf8") > REQUEST_MAX) {
    throw new ForgeError(`the request is longer than ${REQUEST_MAX} bytes: ${PUT_IN_A_FILE}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    throw new ForgeError("the request is not valid JSON");
  }
  if (!isObj(json)) throw new ForgeError("the request must be a JSON object");
  const op = json.op;
  if (typeof op !== "string") throw new ForgeError("op must be a string");
  if (!(VERBS[from] as readonly string[]).includes(op)) {
    // Le nom n'est répété que s'il a la forme d'un verbe et ne cache pas un secret.
    const named = /^[a-z][a-z-]{0,30}$/.test(op) && !hasSecret(op, secrets) ? op : "this op";
    throw new ForgeError(`${named} is not a verb of the ${from} container`);
  }
  const verb = op as MissionVerb;
  unknownFields(verb, json, ["op", ...FIELDS[verb]]);
  const to = (): string => {
    const v = json.to;
    if (typeof v !== "string" || !EXECUTOR.test(v)) throw new ForgeError(`${verb}: to must be an executor name (agent-executor-<n>)`);
    return v;
  };
  switch (verb) {
    case "assign":
      return { op: "assign", to: to(), mission: parseMission(json.mission, secrets) };
    case "release":
      if (json.publish !== undefined && json.publish !== true) throw new ForgeError("release: publish must be true when present");
      return json.publish === true ? { op: "release", to: to(), publish: true } : { op: "release", to: to() };
    case "stop":
      if (json.reason !== undefined && !isStopReason(json.reason)) throw new ForgeError(`stop: reason must be one of ${STOP_REASONS.join(", ")}`);
      return json.reason === undefined ? { op: "stop", to: to() } : { op: "stop", to: to(), reason: json.reason };
    case "stack":
      return { op: "stack", branches: parseStack(json.branches) };
    case "arrived": {
      const { repository, base, top, since } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("arrived: repository must be a repository name");
      if (typeof top !== "string" || !top.startsWith("agent/") || !isSubtaskId(top.slice("agent/".length))) throw new ForgeError("arrived: top must be agent/<sub-task>");
      if (typeof base !== "string") throw new ForgeError("arrived: base must be a string");
      checkBase(base, top.slice("agent/".length), "arrived");
      if (typeof since !== "string" || !/^[0-9a-f]{40}$/.test(since)) throw new ForgeError("arrived: since must be a commit id");
      return { op: "arrived", repository, base, top, since };
    }
    case "overlap": {
      const { repository, base, top, others } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("overlap: repository must be a repository name");
      const branch = (b: unknown): b is string => typeof b === "string" && b.startsWith("agent/") && isSubtaskId(b.slice("agent/".length));
      if (!branch(top)) throw new ForgeError("overlap: top must be agent/<sub-task>");
      if (typeof base !== "string") throw new ForgeError("overlap: base must be a string");
      checkBase(base, top.slice("agent/".length), "overlap");
      if (!Array.isArray(others) || others.length > OVERLAP_OTHERS_MAX || !others.every(branch)) {
        throw new ForgeError(`overlap: others must be at most ${OVERLAP_OTHERS_MAX} branches agent/<sub-task>`);
      }
      return { op: "overlap", repository, base, top, others };
    }
    case "replace": {
      const { repository, branch, base } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("replace: repository must be a repository name");
      if (typeof branch !== "string" || !branch.startsWith("agent/") || !isSubtaskId(branch.slice("agent/".length))) {
        throw new ForgeError("replace: branch must be agent/<sub-task>");
      }
      if (typeof base !== "string") throw new ForgeError("replace: base must be a string");
      checkBase(base, branch.slice("agent/".length), "replace");
      if (json.check !== undefined && json.check !== true) throw new ForgeError("replace: check must be true when present");
      // T-220 : `proof` fait rendre les trois valeurs de « fusionnée ? » ; il ne se demande qu'avec `check` (une lecture).
      if (json.proof !== undefined && json.proof !== true) throw new ForgeError("replace: proof must be true when present");
      if (json.proof === true && json.check !== true) throw new ForgeError("replace: proof is a reading: it needs check");
      // T-239 : `linked` (l'épreuve par l'arbre sans « non » contre un lien) et `pr` (ce que le poste a lu de la pull request) sont deux lectures,
      // l'une ou l'autre ; `pr` ne se demande que contre `origin/<branche>`, et ses identifiants sont vérifiés ici, avant tout appel à git.
      if (json.linked !== undefined && json.linked !== true) throw new ForgeError("replace: linked must be true when present");
      if (json.linked === true && json.proof !== true) throw new ForgeError("replace: linked qualifies a proof: it needs proof");
      let pr: { base: string; merge: string; tip: string } | undefined;
      if (json.pr !== undefined) {
        if (json.check !== true) throw new ForgeError("replace: pr is a reading: it needs check");
        if (json.linked === true || json.proof === true) throw new ForgeError("replace: pr does not go with proof or linked");
        if (!base.startsWith("origin/")) throw new ForgeError("replace: pr needs a base origin/<branch>");
        if (!isObj(json.pr)) throw new ForgeError("replace: pr must be an object");
        unknownFields("replace: pr", json.pr, ["base", "merge", "tip"]);
        const { base: prBase, merge, tip } = json.pr;
        if (typeof prBase !== "string" || !isGitRef(prBase)) throw new ForgeError("replace: pr.base must be a branch name");
        if (typeof merge !== "string" || !isSha(merge) || typeof tip !== "string" || !isSha(tip)) throw new ForgeError("replace: pr.merge and pr.tip must be commit ids");
        pr = { base: prBase, merge, tip };
      }
      return json.check === true
        ? { op: "replace", repository, branch, base, check: true, ...(json.proof === true ? { proof: true as const } : {}), ...(json.linked === true ? { linked: true as const } : {}), ...(pr === undefined ? {} : { pr }) }
        : { op: "replace", repository, branch, base };
    }
    case "split": {
      const { repository, branch, to, onTop } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("split: repository must be a repository name");
      const agent = (b: unknown): b is string => typeof b === "string" && b.startsWith("agent/") && isSubtaskId(b.slice("agent/".length));
      if (!agent(branch) || !agent(to) || branch === to) throw new ForgeError("split: branch and to must be two different agent/<sub-task>");
      if (typeof onTop !== "number" || !Number.isInteger(onTop) || onTop < 1 || onTop > SPLIT_MAX_COMMITS) throw new ForgeError(`split: onTop must be a whole number from 1 to ${SPLIT_MAX_COMMITS}`);
      return { op: "split", repository, branch, to, onTop };
    }
    case "compare": {
      const { repository, branch, oldBase, oldTip } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("compare: repository must be a repository name");
      if (typeof branch !== "string" || !branch.startsWith("agent/") || !isSubtaskId(branch.slice("agent/".length))) {
        throw new ForgeError("compare: branch must be agent/<sub-task>");
      }
      if (typeof oldBase !== "string" || !isSha(oldBase) || typeof oldTip !== "string" || !isSha(oldTip)) throw new ForgeError("compare: oldBase and oldTip must be commit ids");
      // Optionnel : absent, ou faux, un agent a replacé la branche (le doute est le chemin long).
      if (json.byProgram !== undefined && typeof json.byProgram !== "boolean") throw new ForgeError("compare: byProgram must be a boolean when present");
      return json.byProgram === true ? { op: "compare", repository, branch, oldBase, oldTip, byProgram: true } : { op: "compare", repository, branch, oldBase, oldTip };
    }
    case "ci-run":
    case "ci-result": {
      const { repository, branch } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError(`${verb}: repository must be a repository name`);
      const isBase = typeof branch === "string" && branch.startsWith("origin/") && isGitRef(branch.slice("origin/".length));
      if (typeof branch !== "string" || !(isBase || (branch.startsWith("agent/") && isSubtaskId(branch.slice("agent/".length))))) {
        throw new ForgeError(`${verb}: branch must be agent/<sub-task> or origin/<branch>`);
      }
      return verb === "ci-run" ? { op: "ci-run", to: to(), repository, branch } : { op: "ci-result", repository, branch };
    }
    case "ci-setting": {
      const { repository } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("ci-setting: repository must be a repository name");
      return { op: "ci-setting", repository };
    }
    case "align": {
      const { repository, branches } = json;
      if (typeof repository !== "string" || !REPO_NAME.test(repository)) throw new ForgeError("align: repository must be a repository name");
      if (!Array.isArray(branches) || branches.length === 0 || branches.length > ALIGN_BRANCHES_MAX) {
        throw new ForgeError(`align: branches must be a list of 1 to ${ALIGN_BRANCHES_MAX}`);
      }
      return {
        op: "align", repository,
        branches: branches.map((b, i) => {
          const l = parseAlignList(isObj(b) ? { repository, ...b } : b);
          if (typeof l === "string") throw new ForgeError(`align: branches[${i}]: ${l}`);
          if (isObj(b) && b.repository !== undefined) throw new ForgeError(`align: branches[${i}]: an alignment must be {branch, pairs}`);
          return { branch: l.branch, pairs: l.pairs };
        }),
      };
    }
    case "refresh":
      return { op: "refresh" };
    case "base": {
      if (typeof json.repository !== "string" || !REPO_NAME.test(json.repository)) throw new ForgeError("base: repository must be a repository name");
      const branch = json.branch ?? null;
      if (branch !== null && !isGitRef(branch)) throw new ForgeError("base: branch must be a branch name");
      const contains = json.contains ?? null;
      if (contains !== null && (!Array.isArray(contains) || contains.length > BASE_CONTAINS_MAX || !contains.every((o) => typeof o === "string" && /^[0-9a-f]{40}$/.test(o)))) {
        throw new ForgeError(`base: contains must be a list of at most ${BASE_CONTAINS_MAX} commit ids`);
      }
      return { op: "base", repository: json.repository, branch: branch as string | null, contains: contains as string[] | null };
    }
    case "seen":
      return { op: "seen", branches: parseSeenBranches(json.branches) };
    // Vérifiés par l'hôte quand il écrit (briefs-host.ts).
    case "brief-write":
      return { op: "brief-write", set: json.set, path: json.path, text: json.text };
    case "brief-links":
      return { op: "brief-links", ticket: json.ticket, briefs: json.briefs };
    case "brief-options-spent":
      return { op: "brief-options-spent", entries: json.entries };
    case "draft-write":
      return { op: "draft-write", id: json.id, title: json.title, text: json.text };
    case "draft-mark":
      return { op: "draft-mark", id: json.id, state: json.state };
    case "notebook-check":
      return { op: "notebook-check", title: json.title, text: json.text, files: json.files };
    case "brief-file":
      return { op: "brief-file", set: json.set, path: json.path, expect: json.expect, sha256: json.sha256, size: json.size, offset: json.offset, data: json.data };
    case "brief-sync":
      return { op: "brief-sync", set: json.set, path: json.path, text: json.text, expect: json.expect };
    case "usage": {
      const { executor, since } = json;
      if (typeof executor !== "string" || !EXECUTOR.test(executor)) throw new ForgeError("usage: executor must be an executor name (agent-executor-<n>)");
      if (typeof since !== "string" || !ISO_INSTANT.test(since) || !Number.isFinite(Date.parse(since))) {
        throw new ForgeError("usage: since must be an ISO 8601 instant");
      }
      return { op: "usage", executor, since };
    }
    case "aside": {
      const { action, reason } = json;
      if (!isAsideAction(action)) throw new ForgeError(`aside: action must be one of ${ASIDE_ACTIONS.join(", ")}`);
      if (!isAsideReason(reason)) throw new ForgeError(`aside: reason must be one of ${ASIDE_REASONS.join(", ")}`);
      return { op: "aside", to: to(), action, reason };
    }
    case "tell": {
      const { to: target, what, ticket, subtasks } = json;
      if (what === "pilot-request") {
        if (target !== "pilot") throw new ForgeError("tell: pilot-request goes to the pilot");
        if (ticket !== null && !isTicketId(ticket)) throw new ForgeError("tell: ticket must be a ticket id or null");
        const { type, minRestMs, resetStuck, drain } = json;
        if (typeof type !== "boolean" || (resetStuck !== undefined && typeof resetStuck !== "boolean") || (drain !== undefined && typeof drain !== "boolean")) throw new ForgeError("tell: type, resetStuck and drain must be booleans");
        if (!Number.isSafeInteger(minRestMs) || (minRestMs as number) < 0 || (minRestMs as number) > 86_400_000) throw new ForgeError("tell: minRestMs must be a number of milliseconds up to a day");
        if (ticket === null && type) throw new ForgeError("tell: a line goes with a ticket");
        return { op: "tell", to: "pilot", what, ticket: ticket as string | null, subtasks: [], type, minRestMs: minRestMs as number, resetStuck: resetStuck === true, drain: drain === true };
      }
      if (what !== "qa-stopped" && what !== "unreturned" && what !== "idle" && what !== "fixes-created" && what !== "fixes-refused" && what !== "returned") {
        throw new ForgeError("tell: what must be qa-stopped, unreturned, idle, fixes-created, fixes-refused or returned");
      }
      const toExecutor = what === "qa-stopped" || what === "unreturned" || what === "idle";
      if (toExecutor ? typeof target !== "string" || !EXECUTOR.test(target) : target !== "pilot") {
        throw new ForgeError(`tell: ${what} goes to ${toExecutor ? "an executor (agent-executor-<n>)" : "the pilot"}`);
      }
      if (!isTicketId(ticket)) throw new ForgeError("tell: ticket must be a ticket id");
      if (!Array.isArray(subtasks) || subtasks.length > 50 || !subtasks.every(isSubtaskId)) throw new ForgeError("tell: subtasks must be up to 50 sub-task ids");
      return { op: "tell", to: target as string, what, ticket, subtasks: subtasks as string[] };
    }
    case "events": {
      const after = json.after;
      if (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0) {
        throw new ForgeError("events: after must be a non-negative integer");
      }
      return { op: "events", after };
    }
    case "done": {
      // Le champ est facultatif : le forge-team de la partie 1 envoie `{"op":"done"}`.
      const raw = json.report ?? null;
      if (raw !== null && typeof raw !== "string") throw new ForgeError("done: report must be a string or null");
      const report = raw === null || raw.trim() === "" ? null : raw;
      if (report !== null) checkText(report, INSTRUCTION_MAX, "report", secrets);
      // T-144 : `--no-commit`, un booléen ; absent ou faux, le refus d'une mission sans commit reste.
      if (json.noCommit !== undefined && typeof json.noCommit !== "boolean") throw new ForgeError("done: noCommit must be a boolean");
      // T-144 : les questions d'une recherche, forme et bornes de `shared/`, secrets contrôlés ici (les textes sont ceux d'un agent).
      let questions: ResearchQuestion[] | undefined;
      if (json.questions !== undefined) {
        try {
          questions = parseResearchQuestions(json.questions);
        } catch (e) {
          throw new ForgeError(`done: ${e instanceof Error ? e.message : String(e)}`);
        }
        questions.forEach((q, i) => researchTexts(q).forEach((t) => checkText(t, INSTRUCTION_MAX, `questions[${i}]`, secrets)));
      }
      return { op: "done", report, qa: json.qa ?? null, ...(json.notebook === undefined ? {} : { notebook: json.notebook }), ...(json.noCommit === true ? { noCommit: true } : {}), ...(questions === undefined ? {} : { questions }), ...(json.captures === undefined ? {} : { captures: json.captures }) };
    }
    case "capture": {
      // Le contenu d'une image ne se juge pas ici : l'hôte le juge à la réception (captures.ts), et un refus n'est jamais celui d'un verdict.
      if (json.fresh !== undefined && typeof json.fresh !== "boolean") throw new ForgeError("capture: fresh must be a boolean");
      return { op: "capture", data: json.data, label: json.label, fresh: json.fresh === true };
    }
    case "ask": {
      const text = json.text;
      if (typeof text !== "string") throw new ForgeError("ask: text must be a string");
      checkText(text, INSTRUCTION_MAX, "question", secrets);
      const raw = json.recommended ?? null;
      if (raw !== null && typeof raw !== "string") throw new ForgeError("ask: recommended must be a string or null");
      const recommended = raw === null || raw.trim() === "" ? null : raw;
      if (recommended !== null) checkText(recommended, INSTRUCTION_MAX, "recommended answer", secrets);
      // Le type est une valeur de la liste fermée, jamais un texte : une autre est refusée.
      const type = json.type ?? null;
      if (type !== null && !isQuestionType(type)) throw new ForgeError(`ask: type must be one of ${QUESTION_TYPES.join(", ")}`);
      return { op: "ask", text, recommended, ...(type === null ? {} : { type }) };
    }
    case "no-object": {
      const text = json.text;
      if (typeof text !== "string" || text.trim() === "") throw new ForgeError("no-object: the reason must be a non-empty string");
      checkText(text, INSTRUCTION_MAX, "reason", secrets);
      return { op: "no-object", text };
    }
    case "interim": {
      const report = json.report;
      if (typeof report !== "string" || report.trim() === "") throw new ForgeError("interim: the report must be a non-empty string");
      checkText(report, INSTRUCTION_MAX, "report", secrets);
      return { op: "interim", report };
    }
    default: {
      // T-184 : `marks` seul ; une autre forme est un refus, jamais « faux » en silence.
      if (json.marks !== undefined && typeof json.marks !== "boolean") throw new ForgeError("status: marks must be true or false");
      // T-189 : `ci`, une demande à part (`marks` n'accepte qu'un booléen, et un orchestrateur de T-184 ne la fait pas).
      if (json.ci !== undefined && typeof json.ci !== "boolean") throw new ForgeError("status: ci must be true or false");
      // T-223 : `pause`, une demande à part, booléenne comme les autres.
      if (json.pause !== undefined && typeof json.pause !== "boolean") throw new ForgeError("status: pause must be true or false");
      return { op: "status", ...(json.marks === true ? { marks: true } : {}), ...(json.ci === true ? { ci: true } : {}), ...(json.pause === true ? { pause: true } : {}) };
    }
  }
}

// Le compte rendu structuré d'une QA, écrit par un agent : exactement
// `verdict` et `defects` ; `ok` sans défaut, `ko` avec 1 à 50 ; un défaut est
// exactement `subtask` (null : transverse, ou une sous-tâche de `ticket`) et
// `text` (non vide, au plus QA_DEFECT_MAX octets, sans secret).
const QA_DEFECTS_MAX = 50;
const QA_DEFECT_MAX = 8_192;
// Pourquoi un défaut retient le ticket (T-143) : optionnel, mais une valeur hors de la liste fermée refuse le rapport.
function parseReason(v: unknown, where: string): DefectReason | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !(DEFECT_REASONS as readonly string[]).includes(v)) throw new ForgeError(`done: ${where} must be one of ${DEFECT_REASONS.join(", ")}`);
  return v as DefectReason;
}
// La marque de sécurité (T-155) : un booléen ; faux est omis (un orchestrateur plus ancien lit le rapport comme avant).
// Elle ne change ni la raison du défaut ni le compte.
function parseSecurity(v: unknown, where: string): boolean {
  if (v === undefined) return false;
  if (typeof v !== "boolean") throw new ForgeError(`done: ${where} must be true or false`);
  return v;
}
// `ran` : ce que la QA a lancé et exercé comme un utilisateur ; un ok en tient
// au moins une ligne (décision du mainteneur), un ko peut n'en tenir aucune.
const QA_RAN_MAX = 20;
const QA_RAN_LINE_MAX = 500;
export function parseQaReport(v: unknown, ticket: string, secrets: readonly string[], lastTry = false): QaReport {
  if (!isObj(v)) throw new ForgeError("done: qa must be an object");
  // `followUp` a quitté le rapport (T-113) : un refus qui dit où va ce qui ne retient pas le ticket, plutôt qu'un « champ inconnu ».
  if ("followUp" in v) throw new ForgeError("done: qa.followUp is gone: what does not hold the ticket is deposited in qa.observations (the qa skill)");
  unknownFields("done: qa", v, ["ticket", "verdict", "defects", "ran", "prs", "goal", "topic", "review", "required", "attention", "observations", "tour", "verified", ...DOSSIER_FIELDS]);
  // Le compte rendu nomme son ticket : celui d'une mission d'avant, resté sur
  // l'exécuteur, n'est jamais rendu pour celle-ci (T-21).
  if (v.ticket === undefined) throw new ForgeError(`done: qa.ticket must be ${ticket}, the ticket of this mission`);
  if (v.ticket !== ticket) {
    const named = typeof v.ticket === "string" && /^[A-Za-z0-9.-]{1,40}$/.test(v.ticket) ? v.ticket : "another ticket";
    throw new ForgeError(`done: qa.ticket is ${named}: this mission is the QA of ${ticket}`);
  }
  if (v.verdict !== "ok" && v.verdict !== "ko") throw new ForgeError('done: qa.verdict must be "ok" or "ko"');
  if (!Array.isArray(v.defects)) throw new ForgeError("done: qa.defects must be a list");
  const list = v.defects as unknown[];
  if (v.verdict === "ok" && list.length > 0) throw new ForgeError("done: qa.defects: an ok report has no defect");
  if (list.length > QA_DEFECTS_MAX) throw new ForgeError(`done: qa.defects: at most ${QA_DEFECTS_MAX} defects`);
  const defects = list.map((d, i) => {
    const where = `qa.defects[${i}]`;
    if (!isObj(d)) throw new ForgeError(`done: ${where} must be an object`);
    unknownFields(`done: ${where}`, d, ["subtask", "text", "reason", "security"]);
    const sub = d.subtask;
    if (sub !== null && (!isSubtaskId(sub) || sub.slice(0, sub.indexOf(".")) !== ticket)) {
      throw new ForgeError(`done: ${where}.subtask is not a sub-task of ${ticket}`);
    }
    if (typeof d.text !== "string") throw new ForgeError(`done: ${where}.text must be a string`);
    checkText(d.text, QA_DEFECT_MAX, `${where}.text`, secrets);
    const reason = parseReason(d.reason, `${where}.reason`);
    const security = parseSecurity(d.security, `${where}.security`);
    return { subtask: sub as string | null, text: d.text, ...(reason === undefined ? {} : { reason }), ...(security ? { security: true as const } : {}) };
  });
  const rawRan = v.ran ?? [];
  if (!Array.isArray(rawRan)) throw new ForgeError("done: qa.ran must be a list of one-line entries");
  if (rawRan.length > QA_RAN_MAX) throw new ForgeError(`done: qa.ran holds at most ${QA_RAN_MAX} entries`);
  const ran = rawRan.map((line, i) => {
    if (typeof line !== "string" || line.trim() === "" || /[\r\n]/.test(line)) throw new ForgeError(`done: qa.ran[${i}] must be one line of text`);
    checkText(line, QA_RAN_LINE_MAX, `qa.ran[${i}]`, secrets);
    return line;
  });
  if (v.verdict === "ok" && ran.length === 0) {
    throw new ForgeError("done: qa.ran: an ok verdict lists what the QA ran and exercised (the qa skill): an ok without it is not accepted; " +
      "if nothing could be run, it is a question for the human (forge-team ask)");
  }
  // `prs` vide est omis : un orchestrateur plus ancien, qui ne connaît pas ce champ, lit un ko (ou une pile vide) sans refuser le done.
  const prs = parsePrTexts(v.prs, v.verdict, ticket, secrets, lastTry);
  const out: QaReport = { verdict: v.verdict, defects, ran, ...(prs.length > 0 ? { prs } : {}), ...parsePrHead(v, v.verdict, secrets, lastTry) };
  parseStackReview(v, out, ticket, secrets);
  // T-148 : ce que la QA a vérifié, optionnel (le skill ne le demande pas encore) ; vide, il est omis comme `prs`.
  if (v.verified !== undefined) {
    const verified = parseVerified(v.verified, secrets);
    if (verified.length > 0) out.verified = verified;
  }
  // T-147 : le dossier d'un ok (le résumé, les notes de livraison, les tests de l'humain, l'écart avec le cadre) ; un ko n'en porte aucun,
  // sauf au dernier essai (T-155) : il en porte les pièces qu'il a pu produire, aucune obligatoire.
  Object.assign(out, parseDossier(v, v.verdict, secrets, lastTry));
  // T-156 : la visite guidée d'un ok est contrôlée contre le dépôt par `handBack` (git) ; un ko n'en écrit aucune.
  if (v.verdict === "ko" && v.tour !== undefined) throw new ForgeError("done: qa.tour: a ko report writes no walkthrough");
  // Un ko nomme au moins un défaut, trouvé en lançant ou par une relecture : le correctif part de lui.
  const found = allDefects(out).length;
  if (v.verdict === "ko" && (found === 0 || found > QA_DEFECTS_MAX)) {
    throw new ForgeError(`done: qa.defects: a ko report has 1 to ${QA_DEFECTS_MAX} defects (review findings count)`);
  }
  if (v.verdict === "ok" && found > 0) throw new ForgeError("done: qa: an ok report has no defect and no review finding");
  return out;
}

// T-155 : le rapport de la mission courte d'un ticket accepté plus tôt : le dossier de la pile telle qu'elle est, sans verdict. Ni
// verdict, ni défaut, ni relecture, ni observation : cette mission ne décide rien et ne compte ni pour un accord ni pour un refus.
// Chaque pièce du dossier et chaque texte de pull request est facultatif (un trou se dit dans `attention`, il ne retient jamais le
// ticket), contrôlé comme celui d'un ok. L'hôte pose lui-même `dossierOnly` : le rapport ne peut pas le dire.
const DOSSIER_ONLY_REFUSED = ["verdict", "defects", "review", "required", "observations"] as const;
export function parseDossierReport(v: unknown, ticket: string, secrets: readonly string[]): QaReport {
  if (!isObj(v)) throw new ForgeError("done: qa must be an object");
  unknownFields("done: qa", v, ["ticket", "ran", "prs", "goal", "topic", "attention", ...DOSSIER_ONLY_REFUSED, ...DOSSIER_FIELDS]);
  const given = DOSSIER_ONLY_REFUSED.find((k) => v[k] !== undefined);
  if (given !== undefined) throw new ForgeError(`done: qa.${given}: this QA is the short mission of a ticket the human accepted: it renders no verdict, no defect and no review, only the dossier (the qa skill)`);
  if (v.ticket !== ticket) throw new ForgeError(`done: qa.ticket must be ${ticket}, the ticket of this mission`);
  const rawRan = v.ran ?? [];
  if (!Array.isArray(rawRan) || rawRan.length > QA_RAN_MAX) throw new ForgeError(`done: qa.ran must be a list of at most ${QA_RAN_MAX} one-line entries`);
  const ran = rawRan.map((line, i) => {
    if (typeof line !== "string" || line.trim() === "" || /[\r\n]/.test(line)) throw new ForgeError(`done: qa.ran[${i}] must be one line of text`);
    checkText(line, QA_RAN_LINE_MAX, `qa.ran[${i}]`, secrets);
    return line;
  });
  const prs = parsePrTexts(v.prs, "ok", ticket, secrets);
  const out: QaReport = { verdict: "ok", defects: [], ran, ...(prs.length > 0 ? { prs } : {}), ...parsePrHead(v, "ok", secrets), dossierOnly: true };
  if (v.attention !== undefined) out.attention = oneLines(v.attention, "qa.attention", secrets);
  Object.assign(out, parseDossier(v, "ko", secrets, true));
  return out;
}

// La relecture de la pile entière et ce qui s'y rattache (T-52), champs optionnels : un
// rapport d'avant n'en a pas. Un ok porte la relecture (comme `ran`) : sans elle il est
// refusé. Le commit qu'elle et les relectures exigées couvrent est une valeur (40 chiffres
// hexadécimaux), que `checkCovered` compare au sommet de la pile ; l'hôte ne juge ni le
// nom d'une relecture ni la langue. Un constat prouvé donne fichier, ligne et scénario ;
// une déduction non vérifiée est une ligne de `deduced`, jamais un constat.
const FULL_SHA = /^[0-9a-f]{40}$/;
const QA_LIST_MAX = 30;
const QA_LINE_MAX = 500;
function oneLines(v: unknown, where: string, secrets: readonly string[], max = QA_LIST_MAX): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ForgeError(`done: ${where} must be a list of one-line entries`);
  if (v.length > max) throw new ForgeError(`done: ${where} holds at most ${max} entries`);
  return v.map((line, i) => {
    if (typeof line !== "string" || line.trim() === "" || /[\r\n]/.test(line)) throw new ForgeError(`done: ${where}[${i}] must be one line of text`);
    checkText(line, QA_LINE_MAX * 4, `${where}[${i}]`, secrets);
    return line;
  });
}
function parseFindings(v: unknown, where: string, ticket: string, secrets: readonly string[]): QaFinding[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ForgeError(`done: ${where} must be a list`);
  if (v.length > QA_DEFECTS_MAX) throw new ForgeError(`done: ${where} holds at most ${QA_DEFECTS_MAX} findings`);
  return v.map((f, i) => {
    const at = `${where}[${i}]`;
    if (!isObj(f)) throw new ForgeError(`done: ${at} must be an object`);
    unknownFields(`done: ${at}`, f, ["subtask", "file", "line", "text", "reason", "security"]);
    const sub = f.subtask;
    if (sub !== null && (!isSubtaskId(sub) || sub.slice(0, sub.indexOf(".")) !== ticket)) throw new ForgeError(`done: ${at}.subtask is not a sub-task of ${ticket}`);
    // Un constat se prouve : le fichier et la ligne, puis le scénario qui échoue.
    if (typeof f.file !== "string" || f.file.trim() === "" || /[\r\n]/.test(f.file)) throw new ForgeError(`done: ${at}.file must be one line: a finding names its file`);
    if (typeof f.line !== "number" || !Number.isInteger(f.line) || f.line < 1) throw new ForgeError(`done: ${at}.line must be a line number: a finding names its line`);
    if (typeof f.text !== "string" || f.text.trim() === "") throw new ForgeError(`done: ${at}.text must be the failing scenario`);
    checkText(f.file, QA_LINE_MAX * 4, `${at}.file`, secrets);
    checkText(f.text, QA_DEFECT_MAX, `${at}.text`, secrets);
    const reason = parseReason(f.reason, `${at}.reason`);
    const security = parseSecurity(f.security, `${at}.security`);
    return { subtask: sub as string | null, file: f.file, line: f.line, text: f.text, ...(reason === undefined ? {} : { reason }), ...(security ? { security: true as const } : {}) };
  });
}
function parseStackReview(v: Record<string, unknown>, out: QaReport, ticket: string, secrets: readonly string[]): void {
  if (v.review !== undefined) {
    if (!isObj(v.review)) throw new ForgeError("done: qa.review must be an object");
    const r = v.review;
    unknownFields("done: qa.review", r, ["commit", "findings", "notRead", "deduced"]);
    if (typeof r.commit !== "string" || !FULL_SHA.test(r.commit)) throw new ForgeError("done: qa.review.commit must be the full sha (40 hex digits) of the commit the review covers");
    out.review = {
      commit: r.commit, findings: parseFindings(r.findings, "qa.review.findings", ticket, secrets),
      notRead: oneLines(r.notRead, "qa.review.notRead", secrets), deduced: oneLines(r.deduced, "qa.review.deduced", secrets),
    };
  } else if (out.verdict === "ok") {
    throw new ForgeError("done: qa.review: an ok verdict carries the review of the whole stack (the qa skill): an ok without it is not accepted; " +
      "read the whole stack diff against the brief and the spec with the stack reviewer, then report it");
  }
  if (v.required !== undefined) {
    if (!Array.isArray(v.required)) throw new ForgeError("done: qa.required must be a list");
    if (v.required.length > QA_LIST_MAX) throw new ForgeError(`done: qa.required holds at most ${QA_LIST_MAX} reviews`);
    out.required = v.required.map((x: unknown, i: number) => {
      const at = `qa.required[${i}]`;
      if (!isObj(x)) throw new ForgeError(`done: ${at} must be an object`);
      unknownFields(`done: ${at}`, x, ["name", "commit", "verdict", "findings"]);
      if (typeof x.name !== "string" || x.name.trim() === "" || /[\r\n]/.test(x.name)) throw new ForgeError(`done: ${at}.name must be one line`);
      checkText(x.name, QA_LINE_MAX * 4, `${at}.name`, secrets);
      if (typeof x.commit !== "string" || !FULL_SHA.test(x.commit)) throw new ForgeError(`done: ${at}.commit must be the full sha (40 hex digits) of the commit the review covers`);
      if (x.verdict !== "ok" && x.verdict !== "ko") throw new ForgeError(`done: ${at}.verdict must be "ok" or "ko"`);
      const findings = parseFindings(x.findings, `${at}.findings`, ticket, secrets);
      if (x.verdict === "ok" && findings.length > 0) throw new ForgeError(`done: ${at}: an ok review has no finding`);
      if (x.verdict === "ko" && findings.length === 0) throw new ForgeError(`done: ${at}: a ko review gives its findings`);
      return { name: x.name, commit: x.commit, verdict: x.verdict, findings };
    });
  }
  if (v.attention !== undefined) out.attention = oneLines(v.attention, "qa.attention", secrets);
  const observations = parseObservations(v.observations, secrets);
  // Vide, le champ est omis : un orchestrateur plus ancien, qui ne le connaît pas, lit un rapport sans refuser le done.
  if (observations.length > 0) out.observations = observations;
}

// Les observations de la QA (T-113) : ce qu'elle voit et qui ne retient pas le ticket, déposé au carnet par l'orchestrateur.
// Des textes d'agent, vérifiés comme les autres textes du rapport (un secret ou une valeur de l'hôte fait refuser le rapport) ;
// un titre d'une ligne, un texte qui se comprend seul, des fichiers d'une ligne chacun. `urgent` ne vaut que pour une faille :
// une amélioration « urgente » n'a pas de sens, et c'est ce qui remonte en tête de la console.
function parseObservations(v: unknown, secrets: readonly string[]): QaObservation[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ForgeError("done: qa.observations must be a list (empty when there is nothing to note)");
  if (v.length > OBSERVATIONS_MAX) throw new ForgeError(`done: qa.observations holds at most ${OBSERVATIONS_MAX} entries: keep the ones that matter`);
  return v.map((o: unknown, i: number): QaObservation => {
    const at = `qa.observations[${i}]`;
    if (!isObj(o)) throw new ForgeError(`done: ${at} must be an object`);
    unknownFields(`done: ${at}`, o, ["kind", "title", "files", "text", "urgent"]);
    if (typeof o.kind !== "string" || !(NOTEBOOK_KINDS as readonly string[]).includes(o.kind)) {
      throw new ForgeError(`done: ${at}.kind must be one of ${NOTEBOOK_KINDS.join(", ")}`);
    }
    if (typeof o.title !== "string" || o.title.trim() === "" || /[\r\n]/.test(o.title)) throw new ForgeError(`done: ${at}.title must be one non-empty line`);
    // Un titre qui ne dit rien (une ponctuation) ou qui commence par un dièse (un titre markdown à l'affichage) n'est pas un titre.
    if (o.title.trimStart().startsWith("#")) throw new ForgeError(`done: ${at}.title must not start with #`);
    if (isEmptyTitle(o.title)) throw new ForgeError(`done: ${at}.title says nothing: once cleaned it is empty or only punctuation; write the title itself`);
    if (typeof o.text !== "string" || o.text.trim() === "") throw new ForgeError(`done: ${at}.text must be a text that stands alone`);
    const rawFiles = o.files ?? [];
    if (!Array.isArray(rawFiles) || rawFiles.length > OBSERVATION_FILES_MAX) throw new ForgeError(`done: ${at}.files is a list of at most ${OBSERVATION_FILES_MAX} files`);
    const files = rawFiles.map((f: unknown, j: number) => {
      if (typeof f !== "string" || f.trim() === "" || /[\r\n]/.test(f)) throw new ForgeError(`done: ${at}.files[${j}] must be one line`);
      return f;
    });
    // Le contrôle des textes (bornes, secrets) est celui que `notebook-check` applique au dépôt du Pilote.
    checkObservationTexts({ title: o.title, text: o.text, files }, at, secrets);
    const urgent = o.urgent ?? false;
    if (typeof urgent !== "boolean") throw new ForgeError(`done: ${at}.urgent must be true or false`);
    if (urgent && o.kind !== "vulnerability") throw new ForgeError(`done: ${at}.urgent is only for a vulnerability: an old and serious security hole`);
    return { kind: o.kind as NotebookKind, title: o.title, files, text: o.text, urgent };
  });
}

// Un ok se tient sur l'état final : la relecture de la pile et chaque relecture exigée
// couvrent le sommet de la pile tel que le miroir d'équipe le porte (`tip`). Une valeur
// d'un autre commit ne vaut pas : l'hôte refuse le `done`, la QA relit et recommence.
// Un ko garde ses constats, quel que soit le commit qu'ils couvrent.
export function checkCovered(qa: QaReport, tip: string | null, branch: string): void {
  if (qa.verdict !== "ok") return;
  if (tip === null || !FULL_SHA.test(tip)) throw new ForgeError(`done: qa: ${branch} is not in the team mirror: the top of the stack cannot be told`);
  const covers: { name: string; commit: string }[] = [
    ...(qa.review === undefined ? [] : [{ name: "qa.review", commit: qa.review.commit }]),
    ...(qa.required ?? []).map((r) => ({ name: `qa.required "${r.name}"`, commit: r.commit })),
  ];
  for (const c of covers) {
    if (c.commit !== tip) {
      throw new ForgeError(`done: ${c.name} covers ${c.commit.slice(0, 12)}, not the top of the stack (${tip.slice(0, 12)}, ${branch}): ` +
        "a review of an earlier commit does not count; run it again on the top, then report done again");
    }
  }
}

// Les textes de pull request d'une QA réussie (T-49) : un titre d'une ligne et
// une description par sous-tâche de ce ticket, une fois chacune, dans les bornes
// de `forge ship` ; l'hôte ne juge ni la langue ni le contenu. Un ko n'en porte
// aucun (il n'écrit rien). Que chaque sous-tâche à livrer ait le sien, `handBack` le
// vérifie au done contre la pile de la mission (`ships`) ; l'orchestrateur le revérifie à la réception.
const PR_TEXTS_MAX = 50;
function parsePrTexts(v: unknown, verdict: "ok" | "ko", ticket: string, secrets: readonly string[], lastTry = false): PrText[] {
  // Au dernier essai (T-155), un refus porte les textes qu'il a pu écrire, forme contrôlée comme celle d'un ok.
  if (verdict === "ko" && !lastTry) {
    if (v !== undefined && !(Array.isArray(v) && v.length === 0)) throw new ForgeError("done: qa.prs: a ko report writes no pull request text");
    return [];
  }
  const fix = "give the title and the description of each sub-task to ship with forge-team done --pr-texts-file <file>";
  // Un ok sans texte passe ici : que la pile en demande un (ou aucun, tout étant fusionné), `handBack` le tranche contre `ships`.
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ForgeError(`done: qa.prs must be a list: ${fix}`);
  if (v.length > PR_TEXTS_MAX) throw new ForgeError(`done: qa.prs holds at most ${PR_TEXTS_MAX} texts`);
  const seen = new Set<string>();
  return (v as unknown[]).map((t, i) => {
    const where = `qa.prs[${i}]`;
    if (!isObj(t)) throw new ForgeError(`done: ${where} must be an object`);
    unknownFields(`done: ${where}`, t, ["subtask", "title", "body"]);
    const { subtask, title, body } = t;
    if (!isSubtaskId(subtask) || subtask.slice(0, subtask.indexOf(".")) !== ticket) throw new ForgeError(`done: ${where}.subtask is not a sub-task of ${ticket}`);
    if (seen.has(subtask)) throw new ForgeError(`done: ${where}: ${subtask} has two texts: the QA of the ticket gives one`);
    seen.add(subtask);
    if (typeof title !== "string" || /[\r\n]/.test(title)) throw new ForgeError(`done: ${where}.title must be one non-empty line`);
    if (typeof body !== "string") throw new ForgeError(`done: ${where}.body must be a non-empty string: ${fix}`);
    // The text `forge ship` will read: cleaned as it cleans it (control and invisible characters
    // removed), then counted in code points as it counts. A title that cleans to nothing (or to
    // punctuation only) is refused here, with the reason, not found empty at ship.
    const clean = cleanPrText({ title, body });
    // `parseProposal` retire un dièse ou un `title:` en tête : un tel titre serait lu autrement qu'écrit, ou vide.
    if (isEmptyTitle(clean.title)) throw new ForgeError(`done: ${where}.title says nothing: once cleaned it is empty or only punctuation; write the title itself`);
    if (/^\s*(#|title:)/i.test(clean.title)) throw new ForgeError(`done: ${where}.title must be the title itself: it starts with # or "title:", which forge would strip; write the plain title`);
    if (prLength(clean.title) > PR_TITLE_MAX) throw new ForgeError(`done: ${where}.title is longer than ${PR_TITLE_MAX} characters`);
    checkText(clean.title, PR_TITLE_MAX * 4, `${where}.title`, secrets);
    if (clean.body === "") throw new ForgeError(`done: ${where}.body must be a non-empty string: ${fix}`);
    if (prLength(clean.body) > PR_BODY_MAX) throw new ForgeError(`done: ${where}.body is longer than ${PR_BODY_MAX} characters`);
    checkText(clean.body, PR_BODY_MAX * 4, `${where}.body`, secrets);
    // A word the shell ate (an unquoted heredoc turns `word` into nothing): refused with the reason, so the QA rewrites the file without redoing its work.
    for (const [field, text] of [["title", clean.title], ["body", clean.body]] as const) {
      const sign = eatenWordSign(text);
      if (sign === null) continue;
      // A double space is mended by hand; a hole or an empty item means the shell ate words.
      if (sign.kind === "double-space") throw new ForgeError(`done: ${where}.${field} has a double space between words (${sign.fragment}): remove the extra space in the file, with a small edit, not a rewrite of the whole text, then give it again`);
      const what = sign.kind === "empty-item" ? `an empty list item (${sign.fragment})` : `a hole where a word was (${sign.fragment})`;
      throw new ForgeError(`done: ${where}.${field} has ${what}: a shell probably ate the words between backticks; write the file with the file-writing tool or a quoted heredoc (<<'EOF'), then give it again`);
    }
    // The four checks of T-140, by the one function the workstation shares: a secret or a value forge handed
    // out refuses the text (the reason, never the value); the links, the mentions, the closing words and the
    // remote images are made inert, and the text so rendered is the one kept on the ticket.
    const checked = checkPrText(clean, { hostValues: secrets });
    if (!checked.ok) throw new ForgeError(`done: ${where}: ${checked.problems.join("; ")}: rewrite the file and give it again`);
    return { subtask, title: checked.text.title, body: checked.text.body };
  });
}

// T-244 : l'objectif et le sujet court du ticket, deux champs facultatifs du rapport (à côté de `prs`, que `--pr-texts-file` y met : un
// tableau d'avant reste valide tel quel). Mêmes contrôles que les textes de pull request, par la fonction que le poste rejoue à la
// livraison ; refusés avec la raison, jamais gardés. Comme `prs`, un ko n'en porte pas (sauf au dernier essai) ; vides ou absents, ils
// sont omis : un orchestrateur plus ancien lit le rapport comme avant.
function parsePrHead(v: Record<string, unknown>, verdict: "ok" | "ko", secrets: readonly string[], lastTry = false): { goal?: string; topic?: string } {
  if (v.goal === undefined && v.topic === undefined) return {};
  if (verdict === "ko" && !lastTry) throw new ForgeError("done: qa.goal and qa.topic: a ko report writes no pull request text");
  const checked = checkPrHead({ goal: v.goal, topic: v.topic }, { hostValues: secrets });
  if (!checked.ok) throw new ForgeError(`done: qa: ${checked.problems.join("; ")}: rewrite the report and give it again`);
  return checked.head;
}

// ---------------------------------------------------------------- l'état tenu

const heldOf = (m: MissionSpec): HeldMission => ({
  kind: m.kind, ticket: m.ticket, subtask: m.subtask, repository: m.repository, branch: m.branch, base: m.base,
});

// La valeur de MISSION_KEY : null quand l'exécuteur est libre, "unreadable"
// pour une valeur abîmée (éditée à la main) : il n'est alors pas libre.
export function readHeld(value: string | undefined): HeldMission | null | "unreadable" {
  if (value === undefined || value.trim() === "") return null;
  try {
    const v: unknown = JSON.parse(value);
    if (!isObj(v) || Object.keys(v).length !== HELD_FIELDS.length || !HELD_FIELDS.every((k) => typeof v[k] === "string") ||
      !(KINDS as readonly unknown[]).includes(v.kind)) {
      return "unreadable";
    }
    return { kind: v.kind as MissionKind, ticket: v.ticket as string, subtask: v.subtask as string, repository: v.repository as string, branch: v.branch as string, base: v.base as string };
  } catch {
    return "unreadable";
  }
}

function requireProject(d: ApiDeps): ProjectConfig {
  if (d.cfg.project === null) throw new ForgeError("no project in the configuration");
  return d.cfg.project;
}

const executors = (p: ProjectConfig) => projectMembers(p).filter((m) => m.kind === "executor");

// ---------------------------------------------------------------- les verbes

export async function handleMission(d: ApiDeps, caller: ProjectMember, line: string): Promise<ApiReply> {
  let req: MissionRequest;
  try {
    req = parseMissionRequest(line, caller.kind, d.secrets);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    d.journal.append(entryFields(caller, null, "refused", e.message), d.now());
    return { ok: false, error: e.message };
  }
  try {
    const out = await run(d, caller, req);
    if (out.quiet) return out.reply(0);
    // `done` a écrit sa ligne lui-même, dans la file d'`exclusive()`.
    if (out.skipped !== undefined) {
      const id = d.journal.append(entryFields(caller, req, "refused", out.skipped), d.now()).id;
      return out.reply(id);
    }
    const id = out.entry?.id ?? d.journal.append({ ...entryFields(caller, req, "ok", null), ...(out.note !== undefined && { summary: out.note }) }, d.now()).id;
    return out.reply(id);
  } catch (e) {
    const why = e instanceof ForgeError ? e.message : "internal error";
    d.journal.append(entryFields(caller, req, "refused", why), d.now());
    if (e instanceof CodedRefusal) return { ok: false, error: why, code: e.code };
    if (e instanceof ForgeError) return { ok: false, error: why };
    throw e;
  }
}

const briefSummary = (r: { set: unknown; path: unknown; text: unknown }): string | null =>
  typeof r.set === "string" && typeof r.path === "string" && typeof r.text === "string"
    ? `${r.set.slice(0, 64)}/${r.path.slice(0, 400)}: ${Buffer.byteLength(r.text, "utf8")} bytes` : null;
// Le journal garde l'identifiant et la taille d'un brouillon, jamais son texte.
const draftSummary = (id: string, text: string): string => `draft ${id}: ${Buffer.byteLength(text, "utf8")} bytes`;
const syncSummary = (r: { set: unknown; path: unknown; text: unknown }): string | null =>
  typeof r.set === "string" && typeof r.path === "string"
    ? `${r.set.slice(0, 64)}/${r.path.slice(0, 400)}: ${typeof r.text === "string" ? `${Buffer.byteLength(r.text, "utf8")} bytes from the Studio` : "removed by the Studio"}` : null;
const linksSummary = (r: { ticket: unknown; briefs: unknown }): string | null =>
  typeof r.ticket === "string" && Array.isArray(r.briefs) ? `${r.ticket.slice(0, 40)}: ${r.briefs.length} brief files` : null;

function entryFields(
  caller: ProjectMember, req: MissionRequest | null, outcome: Entry["outcome"], error: string | null, held?: HeldMission, qa?: QaReport, consolidation?: ConsolidationResult,
  replacement?: ReplacementCheck,
): NewEntry {
  const mission = req?.op === "assign" ? heldOf(req.mission) : held;
  return {
    caller: caller.name, op: req?.op ?? null,
    to: req !== null && "to" in req ? req.to : null,
    task: mission?.subtask ?? null,
    // Un brief écrit : son chemin et sa taille, jamais son texte.
    outcome, error, summary: req?.op === "replace" ? `${req.branch} on ${req.base}` : req?.op === "align" ? `${req.repository}: ${req.branches.map((b) => b.branch).join(" ")}` : req?.op === "brief-write" ? briefSummary(req) : req?.op === "draft-write" ? (typeof req.text === "string" ? `${typeof req.id === "string" ? req.id.slice(0, 40) : "new"}: ${Buffer.byteLength(req.text, "utf8")} bytes` : null) : req?.op === "draft-mark" ? (typeof req.id === "string" && typeof req.state === "string" ? `${req.id.slice(0, 40)}: ${req.state.slice(0, 16)}` : null) : req?.op === "brief-sync" ? syncSummary(req) : req?.op === "brief-links" ? linksSummary(req)
      // Un `tell` : ce qui est dit et de quel ticket, jamais la ligne tapée (l'hôte l'écrit, mais le journal garde des faits).
      : req?.op === "tell" ? `${req.what} ${req.ticket}` : req?.op === "stop" ? (req.reason ?? null) : null,
    text: req === null ? null
      : req.op === "assign" ? req.mission.instruction
        : req.op === "done" || req.op === "interim" ? req.report
          : req.op === "ask" || req.op === "no-object" ? req.text : null,
    ...(mission === undefined ? {} : { mission }),
    ...(req?.op === "ask" && req.recommended !== null ? { recommended: req.recommended } : {}),
    ...(req?.op === "ask" && req.type !== undefined ? { type: req.type } : {}),
    ...(qa === undefined ? {} : { qa }),
    ...(consolidation === undefined ? {} : { consolidation }),
    ...(req?.op === "done" && req.noCommit === true ? { noCommit: true as const } : {}),
    ...(req?.op === "done" && req.questions !== undefined ? { questions: req.questions } : {}),
    // T-154 : ce que le contrôle d'un replacement a trouvé ; sans comparaison possible, la raison reste au journal.
    ...(replacement?.kind === "checked" ? { onTop: replacement.onTop } : {}),
    ...(replacement?.kind === "unchecked" ? { summary: `replacement not compared with the earlier branch: ${replacement.why}` } : {}),
  };
}

// L'attente d'un `tell` vers le Pilote : sous les 30 s de l'orchestrateur, qui sinon reçoit une erreur de l'hôte. Elle borne la ligne de
// demande de dépôt (pilot-request.ts) ; les autres lignes de forge n'attendent rien : elles entrent dans la file (T-161.3).
export const TELL_PILOT_MS = 20_000;
// Une ligne de forge au Pilote qui n'est pas une demande de dépôt (un ticket revenu, des correctifs, le Studio) n'est jamais tapée
// ici : elle entre dans la file des lignes (pilot-queue.ts, une seule), que l'hôte vide quand la session est au repos et qu'aucune
// demande n'attend. `queued` dit qu'elle est acceptée ; elle n'est tapée qu'à son tour.
async function notifyPilot(ctx: Context, line: string): Promise<{ queued: boolean; why: string }> {
  const r = await queueLiveLine(ctx, line);
  return { queued: r === "told", why: r === "not running" ? "the Pilot's session is not running: nothing is kept for it (it reads its inbox when it returns)" : "the line was refused by the queue of lines" };
}

// Les deux lignes de `tell` : écrites ici, à partir d'ids que l'hôte a validés.
export const qaStoppedNotice = (ticket: string): string =>
  `[forge] qa: stop. The human's review of ${ticket} arrived: the code is about to change, so this QA has no object. ` +
  "If you already have findings, report them now with forge-team done (the verdict ko and its defects, as the qa skill says); then stop. Start no new check.";
export const unreturnedNotice = (ticket: string, qa = false): string => qa
  ? `[forge] qa ${ticket}: your turn ended and your QA is not handed in. Call forge-team done --qa-report-file <json> --report-file <report> (your verdict, its defects and what you ran, as the qa skill says), ` +
    "or forge-team ask if a doubt the spec does not settle blocks you (your clone must be clean). A QA commits nothing and has no no-object. Nothing else ends the mission."
  : `[forge] mission ${ticket}: your turn ended and your mission is not handed in. Call forge-team done (your work is committed), forge-team ask (a question for the human), ` +
  "or, if the sub-task has nothing left to change, forge-team no-object with the reason. Nothing else ends the mission.";
// Une session occupée sans rien consommer (T-109) : écrite ici, sans aucun texte d'agent.
export const idleNotice = (ticket: string): string =>
  `[forge] mission ${ticket}: your session has been busy for a long time without producing anything. Look at your background commands now: stop any that is waiting ` +
  "(one that reads input nobody gives it, such as cat > file without a heredoc), then finish your mission (hand it in with forge-team done, or forge-team ask if a doubt blocks you). " +
  "If you do not move, forge will release this executor.";
export const fixesCreatedNotice = (ticket: string, subtasks: string[]): string =>
  `[forge] review ${lineTicket(ticket)}: forge created the fixes of the human's review: ${subtasks.length === 0 ? "none new" : subtasks.map(lineSubtask).join(" ")}. ` +
  "Tell the human what was created and how it is split; ask nothing more unless a precise point of the review is in doubt.";

export const fixesRefusedNotice = (ticket: string): string =>
  `[forge] review ${lineTicket(ticket)}: forge refused a review of the human that was deposited but altered in the ticket base: nothing was created from it. ` +
  "Read it with forge-team ticket, tell the human why it was refused, then deposit it again (forge-team create-fixes) or discard it (forge-team discard-fixes).";

export const returnedNotice = (ticket: string): string =>
  `[forge] review ${lineTicket(ticket)}: the ticket is back in human-review after its QA. If the human gave you a review of it that you have not deposited yet, deposit it now ` +
  "(it is an order, the ticket is open to it); otherwise tell the human the ticket is ready for review. Never ask the human to wake you.";

// `quiet` : une lecture du contrôle (status, events), qu'il fait toutes les
// quelques secondes : acceptée, elle n'est pas journalisée ; refusée, si.
// `skipped` : le geste n'a rien fait (un `tell` qui n'a rien tapé) ; le journal le dit `refused`, avec cette raison.
type Outcome = { reply: (id: number) => ApiReply; entry?: Entry; quiet?: boolean; note?: string; skipped?: string };

// T-184 : la file de reconstruction (prepare-redo.ts) est demandée, sans attendre : elle ne refait que ce qui est marqué ET libre, sous le verrou
// des missions et sur l'instance relue (holdsWork). Un échec ne défait rien : le minuteur de l'hôte la reprend. Importé ici : prepare-redo.ts
// importe ce fichier. Le nom d'un exécuteur n'est que le dire du journal ; la file lit tout l'état elle-même.
function kickRedo(d: ApiDeps, name?: string): void {
  const redo = d.redoNow ?? (async () => {
    const { redoWhenFree } = await import("../services/project/prepare-redo.ts");
    await redoWhenFree(d.ctx, d.cfg, d.hostMemory === undefined ? {} : { hostMemory: d.hostMemory });
  });
  void redo().catch((e: unknown) => d.ctx.err(`WARNING: redoing ${name ?? "the executors"} failed (${printableText(e instanceof ForgeError ? e.message : "internal error").slice(0, 200)}): the host tries again`));
}

const restarter = (d: ApiDeps) => ({ ctx: d.ctx, cfg: d.cfg, restartVm: d.restartVm ?? restartFreeVm });
const member = (p: ProjectConfig, name: string): ProjectMember => projectMembers(p).find((m) => m.name === name)!;

async function run(d: ApiDeps, caller: ProjectMember, req: MissionRequest): Promise<Outcome> {
  const p = requireProject(d);
  const requireExecutor = (to: string) => {
    if (!executors(p).some((m) => m.name === to)) throw new ForgeError(`${to} is not an executor of this project`);
  };
  switch (req.op) {
    case "assign": {
      requireExecutor(req.to);
      if (!Object.hasOwn(p.repositories, req.mission.repository)) {
        throw new ForgeError(`repository ${req.mission.repository} is not declared in the project`);
      }
      const { to, mission } = req;
      // Une VM libre qui attend un redémarrage est redémarrée d'abord, hors de la file et du verrou.
      await restartBeforeAssign(restarter(d), member(p, to), d.restartWaitMs ?? RESTART_WAIT_MS);
      const cleared = await exclusive(() => withMissionLock(() => assign(bounded(d.ctx), d.cfg, p, to, mission, d.vmStartMs, d.hostMemory), { target: to }));
      // Les verrous orphelins levés avant la préparation : au journal, et dans la réponse (le ticket les note).
      return {
        reply: () => ({ ok: true, ...(cleared.length > 0 && { cleared }) }),
        ...(cleared.length > 0 && { note: `cleared stale git lock${cleared.length === 1 ? "" : "s"} in ${to}: ${cleared.join(", ")}` }),
      };
    }
    case "release": {
      requireExecutor(req.to);
      const { to } = req;
      await exclusive(() => withMissionLock(async () => {
        if (req.publish) await refuseIfPausedAndStopped(bounded(d.ctx), to);
        if (req.publish) await publishHeldWork(bounded(d.ctx), to);
        await release(bounded(d.ctx), to);
      }, { target: to }));
      // Libre, elle repart redémarrer si elle attendait (au mieux, sans attendre).
      restartAfterRelease(restarter(d), member(p, to));
      // T-184 : libéré et marqué « à refaire » (quelle qu'en soit la raison), il est refait tout de suite, pas au prochain tour du minuteur.
      kickRedo(d, to);
      return { reply: () => ({ ok: true }) };
    }
    case "stop": {
      requireExecutor(req.to);
      const { to } = req;
      // La décision de marquer se prend sous la file et le verrou ; l'attente, hors des deux.
      const mark = await exclusive(() => withMissionLock(() => markStopping(bounded(d.ctx), to, req.reason, d.now()), { target: to }));
      if (mark !== null) beginStop(d, to, mark, true);
      return { reply: () => ({ ok: true, stopping: mark !== null }), ...(mark === null && { note: `${to} holds no mission: nothing to stop` }) };
    }
    case "status":
      if (caller.kind === "executor") {
        const mine = readHeld(await configRead(d.ctx, caller.name, MISSION_KEY, { timeoutMs: STATUS_MS }));
        if (mine === "unreadable") throw new ForgeError(`${caller.name}'s mission key is unreadable: ask for it to be released`);
        return { reply: () => ({ ok: true, mission: mine }), quiet: true };
      }
      {
        // Un arrêt marqué que ce processus ne suit pas (l'hôte a redémarré) reprend ici, au tour de l'orchestrateur.
        const rows = await status(d.ctx, p, (name, mark) => beginStop(d, name, mark, false), { marks: req.marks === true, ci: req.ci === true, pause: req.pause === true, onRedoFree: () => kickRedo(d) });
        // `capabilities` (T-183, T-184) : ce que l'hôte annonce à l'orchestrateur ; absent d'un hôte plus ancien.
        return { reply: () => ({ ok: true, executors: rows, capabilities: [ASIDE_CAPABILITY, REBUILD_CAPABILITY, CI_STATE_CAPABILITY, MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY, PAUSE_STATE_CAPABILITY, PILOT_DRAFTS_CAPABILITY] }), quiet: true };
      }
    case "events":
      return events(d, req.after);
    case "tell": {
      // La ligne de demande du Pilote (T-161.2) : l'hôte décide « au repos ? » (pilot-request.ts) ; la réponse dit pourquoi elle n'est pas tapée.
      if (req.what === "pilot-request") {
        const tell = d.tellPilot ?? tellPilot;
        const reply = await pilotRequest(d.ctx, { ticket: req.ticket, type: req.type, minRestMs: req.minRestMs, resetStuck: req.resetStuck, drain: req.drain }, {
          now: () => d.now().getTime(),
          start: d.startPilot ?? (async () => {
            await refreshPilotClones(d.ctx, Object.keys(p.repositories));
            await ensurePilot(d.ctx);
          }),
          restart: () => restartPilotIfDue(d.ctx, () => d.now().getTime()),
          tell: async (line) => {
            try {
              return await tell(d.ctx, line, undefined, hostUptimeMs() + (d.tellPilotMs ?? TELL_PILOT_MS));
            } catch (e) {
              if (e instanceof PilotRefusal) return "not told";
              throw e;
            }
          },
        });
        // Une ligne tapée est journalisée ; un passage qui n'en tape pas, qui se répète à chaque tour, ne l'est pas.
        return { reply: () => ({ ok: true, ...reply }), ...(reply.told ? {} : { quiet: true }) };
      }
      // Au mieux : une session absente ou occupée ne fait rien échouer (l'orchestrateur a déjà agi).
      let told = false;
      let queued = false;
      let why = "";
      try {
        if (req.what === "fixes-created" || req.what === "fixes-refused" || req.what === "returned") {
          // Jamais tapée ici : elle entre dans la file des lignes (T-161.3). `told` reste faux, `queued` dit qu'elle est acceptée.
          const o = await notifyPilot(d.ctx, req.what === "returned" ? returnedNotice(req.ticket) : req.what === "fixes-refused" ? fixesRefusedNotice(req.ticket) : fixesCreatedNotice(req.ticket, req.subtasks));
          queued = o.queued;
          if (!queued) why = o.why;
        } else {
          requireExecutor(req.to);
          // Seule la session qui tient la QA de ce ticket est prévenue de son arrêt ; seule celle qui
          // tient une mission de ce ticket (développement, replacement ou QA), de ce qu'elle ne l'a pas rendue.
          const held = readHeld(await configRead(d.ctx, req.to, MISSION_KEY, { timeoutMs: STATUS_MS }));
          const stop = req.what === "qa-stopped";
          if (held === "unreadable" || held === null || held.kind === "recheck" || (stop && held.kind !== "qa") || held.ticket !== req.ticket) {
            throw new ForgeError(`${req.to} does not hold ${stop ? "the QA" : "a mission"} of ${req.ticket}`);
          }
          await typeNotice(bounded(d.ctx), req.to, stop ? qaStoppedNotice(req.ticket) : req.what === "idle" ? idleNotice(req.ticket) : unreturnedNotice(req.ticket, held.kind === "qa"));
          told = true;
        }
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        why = e.message;
      }
      // Journalisé comme les verbes qui agissent : il tape une ligne dans une session. Une ligne
      // qui n'a rien tapé n'est pas `ok` au journal : `refused`, avec la raison ; la réponse reste ok.
      return { reply: () => ({ ok: true, told, ...(queued ? { queued } : {}) }), ...(told || queued ? {} : { skipped: why }) };
    }
    case "aside": {
      requireExecutor(req.to);
      const effect = await exclusive(() => setAside(bounded(d.ctx), req.to, req.action, req.reason, d.now));
      // Un exécuteur libre est refait tout de suite, hors de la file et du verrou (qui durent : la recréation) ; sinon l'hôte le refait
      // dès qu'il est libre, par le minuteur (restarts.ts). Un échec ici ne défait pas la marque : le minuteur la reprend.
      if (effect === "marked") kickRedo(d, req.to);
      return { reply: () => ({ ok: true, effect }), note: `${req.to} set aside (${req.action}, ${req.reason}): ${effect}` };
    }
    case "usage": {
      requireExecutor(req.executor);
      const usage = await sessionUsage(bounded(d.ctx), req.executor, req.since);
      return { reply: () => ({ ok: true, usage }), quiet: true };
    }
    case "stack": {
      for (const b of req.branches) {
        if (!Object.hasOwn(p.repositories, b.repository)) throw new ForgeError(`repository ${b.repository} is not declared in the project`);
      }
      const states = await stackStates(d.ctx, req.branches);
      return { reply: () => ({ ok: true, branches: states }), quiet: true };
    }
    case "arrived": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      const out = await arrivedSince(d.ctx, req);
      return { reply: () => ({ ok: true, ...out }), quiet: true };
    }
    case "overlap": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      const overlaps = await overlapWith(d.ctx, req);
      return { reply: () => ({ ok: true, overlaps }), quiet: true };
    }
    case "replace": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      // Un à la fois avec `done`, qui copie des branches dans le même miroir ; la
      // réf ne bouge que si elle est encore à l'ancienne pointe (replay.ts). Les
      // refus se lisent dans la section, après le dernier assign : l'orchestrateur
      // les vérifie aussi, mais l'hôte ne s'y fie pas (fichier critique).
      // `check` : une lecture, hors du verrou des exécuteurs ; la fusion se lit dans le socle donné, jamais dans une fiche.
      if (req.check === true) {
        const pr = req.pr;
        const read = await exclusive((): Promise<ReplayOutcome | PrProof> => pr === undefined
          ? replayBranch(d.ctx, req.repository, req.branch, req.base, { dryRun: true, proof: req.proof === true, linked: req.linked === true })
          : provePullRequest(d.ctx, { team: repoTeamMirror(req.repository), origin: repoOriginMirror(req.repository) },
            { branch: req.branch, base: req.base.slice("origin/".length), prBase: pr.base, merge: pr.merge, tip: pr.tip },
            { refresh: () => refreshOrigin(d.ctx, p, req.repository) }));
        return { reply: () => ({ ok: true, ...read }) };
      }
      const r = await exclusive(async () => {
        const instances = await listInstancesOrFail(bounded(d.ctx), { timeoutMs: INCUS_MS });
        const record = branchRecord(req.repository, req.branch);
        // La base de la fiche est celle de la dernière mission : une fois la branche d'en dessous fusionnée, la pile pose
        // celle-ci sur la branche par défaut. La preuve est l'épreuve unique de replay.ts (T-220) appliquée à la branche du
        // dessous, jamais la parole de l'appelant.
        const holders = executors(p).map((m) => ({ name: m.name, held: readHeld(instances.find((i) => i.name === m.name)?.config[MISSION_KEY]) }));
        // Les refus propres à l'hôte d'abord (une branche tenue, une clé abîmée), sans aucun appel git : un refus ne touche à rien.
        refuseReplace(req, holders, null);
        const changed = record !== null && record.base !== req.base;
        // La branche par défaut ne se lit que si la base demandée est `origin/<b>` : sinon rien n'est à prouver.
        const home = changed && req.base.startsWith("origin/") ? await knownBase(d.ctx, p, req.repository, repoOriginMirror(req.repository)) : null;
        let why: string | null = null;
        let moved = false;
        if (changed && record.base.startsWith("agent/") && home !== null && req.base === `origin/${home}`) {
          const proof = await proveBranchMerged(d.ctx, req.repository, record.base, req.base);
          moved = proof.kind === "merged";
          if (proof.kind === "unproven") why = `${proof.reason}: ${proof.detail}`;
          else if (proof.kind === "no") why = "the base does not hold its changes";
        }
        refuseReplace(req, holders, record, moved, why);
        // La pile d'avant (T-118) : la base de la fiche et la pointe, lues avant que rien ne bouge, pour que `compare` la retrouve.
        const before = { oldBase: record?.builtOn ?? null, oldTip: await mirrorTip(d.ctx, repoTeamMirror(req.repository), `refs/heads/${req.branch}`) };
        const out = await replayBranch(d.ctx, req.repository, req.branch, req.base);
        // La fiche suit la pile seulement quand la branche est posée sur sa nouvelle base (ou n'a plus d'objet).
        if (moved && (out.kind === "replaced" || out.kind === "current")) setBase(req.repository, req.branch, req.base);
        return out.kind === "replaced" || out.kind === "needs-agent"
          ? { ...out, ...(before.oldBase !== null && before.oldTip !== null && isSha(before.oldBase) && isSha(before.oldTip) ? before : {}) }
          : out;
      });
      return { reply: () => ({ ok: true, ...r }) };
    }
    case "split": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      // Sous la même section que `done` et `replace` : la branche ne change pas sous un exécuteur qui la tient.
      const out = await exclusive(async () => {
        const instances = await listInstancesOrFail(bounded(d.ctx), { timeoutMs: INCUS_MS });
        for (const m of executors(p)) {
          const held = readHeld(instances.find((i) => i.name === m.name)?.config[MISSION_KEY]);
          if (held === "unreadable") throw new ForgeError(`split ${req.branch}: ${m.name} has an unreadable mission key: release it first`);
          if (held !== null && held.repository === req.repository && (held.branch === req.branch || held.branch === req.to)) {
            throw new ForgeError(`split ${req.branch}: ${m.name} holds ${held.subtask}, on one of the two branches`);
          }
        }
        const record = branchRecord(req.repository, req.branch);
        if (record === null) throw new ForgeError(`split ${req.branch}: the host has no record of this branch`);
        // Le sommet : aucune autre branche publiée du ticket n'est posée sur celle-ci (la branche à créer n'en compte pas).
        let above: string | null = null;
        for (const r of readBranchRecords()) {
          if (r.repository !== req.repository || r.ticket !== record.ticket || r.base !== req.branch || r.branch === req.branch || r.branch === req.to) continue;
          if ((await mirrorTip(d.ctx, repoTeamMirror(req.repository), `refs/heads/${r.branch}`)) !== null) { above = r.branch; break; }
        }
        return splitBranch(d.ctx, { repository: req.repository, branch: req.branch, record, to: req.to, onTop: req.onTop, above });
      });
      return { reply: () => ({ ok: true, kept: out.kept, tip: out.tip, already: out.already }), note: `${req.repository} ${req.branch} -> ${req.to}` };
    }
    case "compare": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      // Une lecture, sous le verrou des exécuteurs : la pointe de la branche et la base de sa fiche se lisent ensemble
      // (un `done` qui la copie ne passe pas entre les deux). Sans fiche ou sans base posée, rien ne prouve : « inconnue ».
      const comparison = await exclusive(async () => {
        const record = branchRecord(req.repository, req.branch);
        const tip = await mirrorTip(d.ctx, repoTeamMirror(req.repository), `refs/heads/${req.branch}`);
        if (record === null || record.builtOn === null || tip === null) return { kind: "unknown" as const, reason: "the branch has no record of its base, or no tip" };
        return compareStacks(d.ctx, req.repository, { oldBase: req.oldBase, oldTip: req.oldTip, newBase: record.builtOn, newTip: tip }, { byProgram: req.byProgram === true });
      });
      return { reply: () => ({ ok: true, comparison }), quiet: true };
    }
    case "ci-run": {
      const ci = await ciRun(d, p, req);
      return { reply: () => ({ ok: true, ci }), note: `${req.repository} ${req.branch}` };
    }
    case "ci-result": {
      const ci = await ciResult(d, p, req);
      return { reply: () => ({ ok: true, ci }), quiet: true };
    }
    case "ci-setting": {
      return { reply: () => ({ ok: true, setting: ciSetting(p, req) }), quiet: true };
    }
    case "align": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      // Sous la même section que `done` et `replace` : la branche de l'équipe ne change pas sous un exécuteur
      // qui la tient, et l'alignement lit ce que `done` écrit. Les exécuteurs se lisent dans la section, après le dernier assign.
      const r = await exclusive(async () => {
        const instances = await listInstancesOrFail(bounded(d.ctx), { timeoutMs: INCUS_MS });
        const held = new Set<string>();
        let unreadable = false;
        for (const m of executors(p)) {
          const h = readHeld(instances.find((i) => i.name === m.name)?.config[MISSION_KEY]);
          if (h === "unreadable") unreadable = true;
          else if (h !== null && h.repository === req.repository) held.add(h.branch);
        }
        const defaultBranch = await knownBase(d.ctx, p, req.repository, repoOriginMirror(req.repository));
        return alignBranches(d.ctx, req.repository, req.branches, { held: unreadable ? "unreadable" : held, defaultBranch });
      });
      return { reply: () => ({ ok: true, ...r }) };
    }
    case "base": {
      if (!Object.hasOwn(p.repositories, req.repository)) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
      const origin = repoOriginMirror(req.repository);
      const base = await knownBase(d.ctx, p, req.repository, origin);
      const wanted = req.branch ?? base;
      const present = wanted !== null && (await mirrorTip(d.ctx, origin, `refs/heads/${wanted}`)) !== null;
      // `fetchedAt` : l'instant (ms) du dernier fetch du miroir, null s'il n'y en a pas ; l'orchestrateur
      // s'en sert pour ne lancer un ticket qui en attend un autre que sur un main rafraîchi depuis (T-12).
      const fetched = lastFetched(origin);
      // `pushedAt` (optionnel) : pour un dépôt de niveau 2 (poussé par la machine de l'humain), l'instant (ms)
      // du dernier envoi reçu, null avant le premier. Un envoi n'écrit pas FETCH_HEAD : `fetchedAt` ne dit
      // rien d'un tel miroir, et l'orchestrateur lit `pushedAt` à sa place quand il est là.
      const note = pushedNote(p, req.repository);
      const pushedMs = note?.pushedAt ? Date.parse(note.pushedAt) : Number.NaN;
      const pushed = note === null ? {} : { pushedAt: Number.isNaN(pushedMs) ? null : pushedMs };
      // `contains` (T-28, seulement s'il est demandé) : ceux de ces commits que la branche contient. C'est ce qui
      // prouve une fusion, un squash ou un rebase ; l'instant du fetch n'est plus nécessaire quand ils y sont.
      const held = req.contains === null || !present ? null : await mirrorContains(d.ctx, origin, `refs/heads/${wanted}`, req.contains);
      // `deployKey` et `refreshWithinMs` (T-28.2) : le dépôt a une clé de déploiement (l'hôte le rafraîchit seul) et le
      // délai au plus d'un rafraîchissement (la période, le fetch, le fetch LFS) ; sans clé, seul un geste de l'humain
      // le rafraîchit : `refreshWithinMs` est alors null.
      const keyed = p.repositories[req.repository]!;
      const within = keyed.deployKey === null ? null : refreshWithinMs(keyed.lfs);
      return { reply: () => ({ ok: true, base, present, fetchedAt: fetched === 0 ? null : fetched, ...pushed, deployKey: keyed.deployKey !== null, refreshWithinMs: within, ...(held === null ? {} : { contains: held }) }), quiet: true };
    }
    case "refresh": {
      const r = await refreshKeyed(d.ctx, p, d.now());
      return { reply: () => ({ ok: true, refreshed: r.refreshed, failed: r.failed }), quiet: true };
    }
    case "brief-write": {
      const r = writeBriefOnHost(briefsDir(p), req.set, req.path, req.text);
      return { reply: () => ({ ok: true, tickets: r.tickets, bytes: r.bytes }) };
    }
    case "draft-write": {
      // L'identifiant est celui que l'hôte a rendu (sa forme est vérifiée), ou null : un brouillon neuf, dont l'hôte tire le nom.
      if (req.id !== null && !isDraftId(req.id)) throw new ForgeError("draft-write: id must be a draft identifier the host gave, or null for a new draft");
      const at = d.now();
      const draft = req.id === null ? createDraft(briefsDir(p), req, at) : writeDraft(briefsDir(p), req.id, req, at);
      return { reply: () => ({ ok: true, id: draft.id, revision: draft.revision, state: draft.state }), note: draftSummary(draft.id, draft.text) };
    }
    case "draft-mark": {
      if (!isDraftId(req.id)) throw new ForgeError("draft-mark: id must be a draft identifier the host gave");
      if (req.state !== "asking" && req.state !== "ready") throw new ForgeError("draft-mark: state must be asking or ready");
      const draft = markDraft(briefsDir(p), req.id, req.state, d.now());
      return { reply: () => ({ ok: true, id: draft.id, revision: draft.revision, state: draft.state }), note: `draft ${draft.id}: ${draft.state}` };
    }
    case "brief-file": {
      const r = receiveBriefFile(briefsDir(p), req);
      if (r.outcome === "part") return { reply: () => ({ ok: true, ...r }), quiet: true };
      // Une ligne au Pilote seulement quand des tickets sont touchés : un dossier d'images en ferait autant que
      // d'images, et la file des lignes est courte. Un brief qui les cite a déjà la sienne.
      if (r.change !== null) {
        const what = req.expect === null ? "arrived" : req.sha256 === null ? "removed" : "changed";
        void notifyPilot(d.ctx, studioNotice(req.set as string, req.path as string, what, r.change)).catch(() => undefined);
      }
      return { reply: () => ({ ok: true, ...r }), note: briefFileSummary(req) };
    }
    case "brief-sync": {
      const r = syncBriefOnHost(briefsDir(p), req.set, req.path, req.text, req.expect);
      // Le Pilote apprend qu'un brief est arrivé du Studio, après la réponse :
      // la frappe dans sa session peut durer plus que l'attente de l'orchestrateur.
      // Un en-tête réécrit (`same`) ne le réveille que si une colonne a bougé dans le brief d'un ticket.
      if (r.outcome === "written" || r.change !== null) {
        const what = req.expect === null ? "arrived" : req.text === null ? "removed" : "changed";
        void notifyPilot(d.ctx, studioNotice(req.set as string, req.path as string, what, r.change)).catch(() => undefined);
      }
      return { reply: () => ({ ok: true, ...r }) };
    }
    case "brief-links": {
      const links = setLinksOnHost(briefsDir(p), req.ticket, req.briefs);
      return { reply: () => ({ ok: true, links }) };
    }
    case "brief-options-spent": {
      const spent = spendBriefOptions(briefsDir(p), req.entries, () => d.now().getTime());
      return { reply: () => ({ ok: true, spent }) };
    }
    case "notebook-check": {
      // Les mêmes bornes et la même liste de secrets que le rapport de QA ; un refus ne répète jamais le texte.
      const { title, text, files } = req;
      if (typeof title !== "string" || typeof text !== "string" || !Array.isArray(files) || !files.every((f) => typeof f === "string")) {
        throw new ForgeError("notebook-check: title and text are texts, files a list of texts");
      }
      checkObservationTexts({ title, text, files: files as string[] }, "entry", d.secrets);
      return { reply: () => ({ ok: true }) };
    }
    case "seen": {
      for (const b of req.branches) {
        if (!Object.hasOwn(p.repositories, b.repository)) throw new ForgeError(`repository ${b.repository} is not declared in the project`);
      }
      const out: { branch: string; seen: boolean }[] = [];
      for (const b of req.branches) {
        const inMirror = (await mirrorTip(d.ctx, repoTeamMirror(b.repository), `refs/heads/${b.branch}`)) !== null;
        out.push({ branch: b.branch, seen: inMirror || branchRecord(b.repository, b.branch) !== null });
      }
      return { reply: () => ({ ok: true, branches: out }), quiet: true };
    }
    case "interim": {
      const r = req;
      return exclusive(() => withMissionLock(() => interimReport(d, caller, r), { target: caller.name }));
    }
    case "capture": {
      const r = req;
      return exclusive(() => withMissionLock(() => receiveCapture(d, caller, r), { target: caller.name }));
    }
    case "done":
    case "ask":
    case "no-object": {
      const r = req;
      const out = await exclusive(() => withMissionLock(() => handBack({ ...d, ctx: bounded(d.ctx) }, caller, r), { target: caller.name }));
      // T-183 : une mission qui finit normalement (rendue, sans objet, rendue avec une question) efface « refait » : l'exécuteur a fait ses preuves.
      dropRedone(caller.name);
      // T-184 : l'exécuteur qui rend sa mission ne demande pas la file lui-même (un agent n'a aucune main sur la reconstruction d'une machine) : la
      // prochaine lecture d'état de l'orchestrateur, au tour même, le voit libre et marqué, et la lance (status).
      return out;
    }
  }
}

// ---------------------------------------------------------------- la main de l'humain

// `forge team assign` et `forge team release` (spec §6.10) : les fonctions des
// verbes, appelées de l'hôte par l'humain, sans l'orchestrateur, sous le verrou
// partagé avec le service. La mission est lue comme celle de l'API (mêmes
// refus) ; chaque appel est journalisé, accepté ou refusé (ses arguments
// compris), sous l'appelant `human` et l'id 0, hors de la suite que le service
// numérote en mémoire (comme `forge notify`) : ce n'est jamais un évènement.
export type HumanEntry = Omit<NewEntry, "caller" | "outcome" | "error">;

export async function asHuman(journal: Journal, entry: HumanEntry, fn: () => Promise<void>): Promise<void> {
  const write = (outcome: Entry["outcome"], error: string | null) =>
    journal.append({ caller: "human", ...entry, outcome, error }, new Date(), 0);
  try {
    await fn();
  } catch (e) {
    write("refused", e instanceof ForgeError ? e.message : "internal error");
    throw e;
  }
  write("ok", null);
}

export function requireHumanTarget(p: ProjectConfig, to: string): void {
  if (!EXECUTOR.test(to) || !executors(p).some((m) => m.name === to)) throw new ForgeError(`${to} is not an executor of this project`);
}

export async function humanAssign(
  ctx: Context, cfg: ForgeConfig, p: ProjectConfig, journal: Journal, secrets: readonly string[], to: string, spec: unknown,
): Promise<void> {
  // Complétée une fois la mission lue ; un refus des arguments garde ce qui est connu.
  const entry: HumanEntry = { op: "assign", to, task: null, summary: null, text: null };
  await asHuman(journal, entry, async () => {
    requireHumanTarget(p, to);
    const mission = parseMission(spec, secrets);
    Object.assign(entry, { task: mission.subtask, text: mission.instruction, mission: heldOf(mission) });
    if (!Object.hasOwn(p.repositories, mission.repository)) {
      throw new ForgeError(`repository ${mission.repository} is not declared in the project`);
    }
    await withMissionLock(() => assign(bounded(ctx), cfg, p, to, mission), { target: to });
  });
}

export async function humanRelease(ctx: Context, p: ProjectConfig, journal: Journal, to: string): Promise<void> {
  await asHuman(journal, { op: "release", to, task: null, summary: null, text: null }, async () => {
    requireHumanTarget(p, to);
    await withMissionLock(() => release(bounded(ctx), to), { target: to });
  });
}

// Libre, ou tenant déjà cette sous-tâche (la reprise de l'orchestrateur : sa
// session repart) ; la sous-tâche n'est tenue par aucun autre exécuteur. Puis,
// dans le clone et en aiuser, la branche ; puis la fiche de la branche, la clé,
// et une session neuve dans le clone.
export async function assign(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, to: string, m: MissionSpec, vmStartMs = VM_START_MS, hostMemory?: number): Promise<string[]> {
  forgetCloneStates(to);
  const instances = await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS });
  const target = instances.find((i) => i.name === to);
  // T-184 : retiré ou en création, de son retrait à la fin de sa préparation (jeton, consignes et clones compris) : rien ne lui est confié, ni sur
  // une machine sans lanceur ni sur une instance qui n'existe pas encore. Un code que l'orchestrateur reconnaît : la mission va à un autre.
  const rebuilding = rebuildOf(to, target);
  if (rebuilding !== null) {
    throw new CodedRefusal(`${to} is being rebuilt (${rebuilding.step}): it takes a mission once its preparation is done`, NOT_READY_CODE);
  }
  if (target === undefined) throw new ForgeError(`${to} does not exist: converge the project first`);
  // En pause, ou qui attend son repos pour s'y mettre : rien ne lui est confié,
  // pas même la reprise de ce qu'il tient (forge team resume la fait).
  if (pauseMarked(target.config)) throw new ForgeError(`${to} is paused: forge team resume ${to} first`);
  if (readStop(target.config[STOP_KEY]) !== null) throw new ForgeError(`${to} is stopping its mission: it gets none until it is released`);
  const mine = readHeld(target.config[MISSION_KEY]);
  if (mine === "unreadable") throw new ForgeError(`${to} has an unreadable mission key: release it first`);
  // Une vérification de CI en cours (ci-run.ts) tient l'exécuteur : rien ne lui est confié avant sa fin.
  const checking = ciBusy(target.config[CI_KEY], Date.now());
  // T-189 : un refus que l'orchestrateur reconnaît (le code de T-184) : la mission va à un autre exécuteur, sans délai ni problème ; la phrase reste celle d'avant.
  if (checking !== null) throw new CodedRefusal(`${to} runs a CI check of ${checking.branch}: the next tick retries`, NOT_READY_CODE);
  if (mine !== null && mine.subtask !== m.subtask) throw new ForgeError(`${to} holds ${mine.subtask}: release it first`);
  // Une reprise reprend la même mission : un autre genre, un autre dépôt ou
  // une autre base demande de libérer d'abord.
  if (mine !== null && mine.kind !== m.kind) throw new ForgeError(`${to} holds a ${mine.kind} mission on ${mine.subtask}: release it first`);
  if (mine !== null && (mine.repository !== m.repository || mine.base !== m.base)) {
    throw new ForgeError(`${m.subtask} is held with another repository or base`);
  }
  // Une VM qui attend un redémarrage (spec 5.5) ne reçoit pas de nouvelle
  // mission ; la reprise de celle qu'elle tient passe (la marque attend sa libération).
  const waits = target.config[RESTART_KEY];
  if (mine === null && waits !== undefined) {
    throw new ForgeError(`${to} waits for a restart (${printableText(waits)}): the host restarts it when it is free, ` +
      `at the latest at an assign; if that failed, forge team converge restarts it`);
  }
  // Un exécuteur dont la préparation a échoué, ou qui attend d'être refait (T-169), ne reçoit pas de nouvelle mission.
  const unprepared = prepareRefusal(to, target.config);
  if (mine === null && unprepared !== null) {
    // À refaire : un refus que l'orchestrateur reconnaît (T-184), la mission va à un autre exécuteur sans délai. Hors service : un refus comme avant.
    const mk = prepareMark(target.config);
    throw mk !== null && mk !== "unreadable" && mk.state === "redo" ? new CodedRefusal(unprepared, NOT_READY_CODE) : new ForgeError(unprepared);
  }
  for (const other of executors(p)) {
    if (other.name === to) continue;
    const theirs = readHeld(instances.find((i) => i.name === other.name)?.config[MISSION_KEY]);
    // Une clé abîmée (éditée à la main) cache la sous-tâche qu'il tient : la
    // donner à un autre ferait écrire la même branche depuis deux clones (#190).
    if (theirs === "unreadable") throw new ForgeError(`${other.name} has an unreadable mission key: release it before any assign`);
    if (theirs !== null && theirs.subtask === m.subtask) {
      throw new ForgeError(`${m.subtask} is held by ${other.name}`);
    }
  }

  // Avant toute chose : un brief absent ou trop lourd, des réglages d'agents
  // illisibles ou la connexion de l'outil choisi absente ne laissent rien de fait.
  const briefs = missionBriefs(p, m);
  const profile = resolveProfile(readAgentSettings(), roleOfMission(m.kind), m.ticket === "" ? null : m.ticket);
  requireAgentCredential(profile.agent);
  if (profile.agent === "codex" && p.executors.strict) requireCodexEgress(p);
  if (profile.agent === "opencode" && p.executors.strict) requireOpencodeEgress(profile.model, p);
  // Une VM arrêtée ne démarre pas si la place manque (T-18) : seule la mémoire en place compte.
  if (target.type === "virtual-machine" && target.status === "Stopped") {
    const fit = await vmFit(ctx, cfg, instances, to, (e) => e.inPlace, hostMemory);
    if (!fit.fits) throw new ForgeError(`${to} is stopped and ${missingMessage(to, "start", fit)}: free memory, then the next tick retries`);
  }
  await ensureRunning(ctx, to, { timeoutMs: INCUS_MS });
  // Une VM démarrée à l'instant n'a pas encore d'agent : l'attente tient dans
  // le délai de l'orchestrateur ; au-delà, un refus, rien d'écrit, et le tick
  // suivant réessaie pendant que la VM finit de démarrer.
  if (target.type === "virtual-machine") await waitAgent(ctx, to, { timeoutMs: vmStartMs, delayMs: Math.min(2000, vmStartMs / 4) });
  // T-183 : avant une mission neuve, un contrôle court de sortie, dans l'exécuteur, sans session ni secret ; un échec refuse l'assign, que
  // l'orchestrateur compte comme une perte de l'exécuteur (jamais de la sous-tâche, qui n'a pas démarré).
  if (mine === null) await requireExit(ctx, to);
  // Un verrou git orphelin est levé avant de préparer ; un échec de préparation
  // porte la phrase que l'orchestrateur reconnaît (prepare-messages.ts) : la
  // mission va à un autre exécuteur.
  let cleared: string[] = [];
  try {
    cleared = await clearStaleLocks(ctx, to, m.repository);
    if (m.kind === "consolidate") {
      // Une consolidation lit le code de chaque dépôt sur sa branche par défaut : aucun ticket, aucune branche.
      await prepareConsolidate(ctx, p, to);
    } else if (readsOnly(m.kind)) {
      // Une QA ou un examen ne commite rien : aucune fiche de branche.
      await prepareQa(ctx, to, m);
    } else {
      await prepareBranch(ctx, to, m);
    }
  } catch (e) {
    // Seule la panne du clone envoie la mission ailleurs : un refus qui tient au travail
    // (changements non commités, branche divergente) ou à la base reste le refus qu'il est,
    // car un autre exécuteur repartirait sans le travail que ce clone porte.
    if (!(e instanceof CloneFault)) throw e;
    // Les verrous déjà levés restent dits (au journal, par le refus) même si la suite échoue.
    const lifted = cleared.length > 0 ? ` (before that, removed stale git lock${cleared.length === 1 ? "" : "s"}: ${boundedNames(cleared).join(", ")})` : "";
    throw new ForgeError(`${to}: ${prepareFailed(m.repository, `${e.message.startsWith(`${to}: `) ? e.message.slice(to.length + 2) : e.message}${lifted}`)}`);
  }
  if (!readsOnly(m.kind)) {
    // La fiche porte la sous-tâche dont la branche a le nom (pas l'id d'un correctif).
    recordBranch({
      branch: m.branch, repository: m.repository, ticket: m.ticket, subtask: m.branch.slice("agent/".length), base: m.base, executor: to,
    });
  }
  await mustSucceed("record the mission",
    inTime(`recording the mission of ${to}`, INCUS_MS, configSet(ctx, to, MISSION_KEY, JSON.stringify(heldOf(m)), { timeoutMs: INCUS_MS })));
  // Claude Code reçoit l'id de sa conversation ; une autre session (Codex, OpenCode) laisse sa
  // marque sans id, pour qu'un passage ne prenne jamais la consommation d'une session d'avant.
  const sessionId = profile.agent === "claude" ? randomUUID() : null;
  await markSession(ctx, to, target.config[SESSIONS_KEY], sessionId);
  try {
    // La pile de la QA se pose et se retire dans ce `try` : une panne d'Incus ici ne laisse pas
    // l'exécuteur marqué occupé (MISSION_KEY posée) sans session.
    if (m.kind === "qa" && m.ships !== undefined) {
      await mustSucceed("record the stack of the QA",
        inTime(`recording the stack of ${to}`, INCUS_MS, configSet(ctx, to, QA_SHIPS_KEY, JSON.stringify(m.ships), { timeoutMs: INCUS_MS })));
    } else if ((await configRead(ctx, to, QA_SHIPS_KEY, { timeoutMs: INCUS_MS })) !== "") {
      await configUnset(ctx, to, QA_SHIPS_KEY, { timeoutMs: INCUS_MS });
    }
    // Une mission neuve repart sans renvoi de visite (T-156).
    if ((await configRead(ctx, to, QA_TOUR_RETURNS_KEY, { timeoutMs: INCUS_MS })) !== "") await configUnset(ctx, to, QA_TOUR_RETURNS_KEY, { timeoutMs: INCUS_MS });
    // T-155 : la marque « dernier essai », posée avec la QA qui la porte, retirée sinon.
    if (m.kind === "qa" && m.lastTry === true) {
      await mustSucceed("record the last try of the QA",
        inTime(`recording the last try of ${to}`, INCUS_MS, configSet(ctx, to, QA_LAST_TRY_KEY, "1", { timeoutMs: INCUS_MS })));
    } else if ((await configRead(ctx, to, QA_LAST_TRY_KEY, { timeoutMs: INCUS_MS })) !== "") {
      await configUnset(ctx, to, QA_LAST_TRY_KEY, { timeoutMs: INCUS_MS });
    }
    // T-155 : la mission courte (le dossier sans verdict), posée avec la QA qui la porte, retirée sinon.
    if (m.kind === "qa" && m.dossierOnly === true) {
      await mustSucceed("record the dossier-only mission of the QA",
        inTime(`recording the dossier-only mission of ${to}`, INCUS_MS, configSet(ctx, to, QA_DOSSIER_ONLY_KEY, "1", { timeoutMs: INCUS_MS })));
    } else if ((await configRead(ctx, to, QA_DOSSIER_ONLY_KEY, { timeoutMs: INCUS_MS })) !== "") {
      await configUnset(ctx, to, QA_DOSSIER_ONLY_KEY, { timeoutMs: INCUS_MS });
    }
    // Le cadre d'une consolidation : ce que `done` vérifiera ; retiré des autres missions.
    if (m.kind === "consolidate" && m.consolidation !== undefined) {
      await mustSucceed("record the frame of the consolidation",
        inTime(`recording the frame of ${to}`, INCUS_MS, configSet(ctx, to, CONSOLIDATION_KEY, JSON.stringify(m.consolidation), { timeoutMs: INCUS_MS })));
    } else if ((await configRead(ctx, to, CONSOLIDATION_KEY, { timeoutMs: INCUS_MS })) !== "") {
      await configUnset(ctx, to, CONSOLIDATION_KEY, { timeoutMs: INCUS_MS });
    }
    // Les fichiers de la mission précédente partent, ceux de celle-ci arrivent.
    await pushMissionFiles(ctx, to, m.files);
    await pushBriefs(ctx, to, briefs);
    // Le dossier temporaire de la mission (T-77) ; ce qu'avaient laissé les missions d'avant part une fois.
    if (!(await sweepLeftovers(ctx, to, INCUS_MS).catch(() => false))) ctx.err(`WARNING: could not sweep the old test folders of ${to}'s /tmp: the next assign tries again.`);
    await createMissionTmp(ctx, to, m.subtask, INCUS_MS);
    await startSession(ctx, { name: to }, m.subtask, m.instruction, {
      cwd: cloneDir(m.repository), timeoutMs: INCUS_MS, permissionMode: "bypassPermissions", profile, ...(sessionId && { sessionId }),
    });
  } catch (e) {
    // Une session qui ne démarre pas ne laisse pas l'exécuteur marqué occupé,
    // ni des briefs copiés à moitié.
    await configUnset(ctx, to, MISSION_KEY, { timeoutMs: INCUS_MS });
    await configUnset(ctx, to, QA_SHIPS_KEY, { timeoutMs: INCUS_MS }).catch(() => {});
    await configUnset(ctx, to, CONSOLIDATION_KEY, { timeoutMs: INCUS_MS }).catch(() => {});
    await resetMissionFiles(ctx, to).catch(() => {});
    await removeMissionTmp(ctx, to, INCUS_MS).catch(() => {});
    throw e;
  }
  return cleared;
}

// Les verrous que git laisse dans un `.git` quand il est coupé en pleine écriture :
// ceux de l'index, de HEAD, de la config, de shallow, des références ; ceux des
// sous-modules (`modules/*`) et des worktrees (`worktrees/*`) s'y ajoutent. Le
// script tourne dans l'exécuteur, en aiuser, et ne suit aucun lien : le clone et
// chaque dossier traversé sont lus par lstat, et seul un fichier ordinaire dont le
// nom est dans cette liste (ou, sous `refs/`, qui finit par `.lock`) est retiré.
const LOCK_SCRIPT = `
const fs = require("fs"), path = require("path");
const clone = process.argv[1];
const NAMES = ["index.lock", "HEAD.lock", "ORIG_HEAD.lock", "FETCH_HEAD.lock", "config.lock", "config.worktree.lock", "shallow.lock", "packed-refs.lock"];
const removed = [];
const kind = (p) => { try { const s = fs.lstatSync(p); return s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other"; } catch { return "none"; } };
const drop = (p) => { if (kind(p) === "file") { fs.unlinkSync(p); removed.push(path.relative(clone, p)); } };
const refs = (dir, depth) => {
  if (depth > 12 || kind(dir) !== "dir") return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) refs(p, depth + 1);
    else if (e.isFile() && e.name.length > 5 && e.name.endsWith(".lock")) drop(p);
  }
};
const children = (dir, depth) => {
  if (kind(dir) !== "dir") return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) gitDir(path.join(dir, e.name), depth + 1);
};
const gitDir = (dir, depth) => {
  if (depth > 6 || kind(dir) !== "dir") return;
  for (const n of NAMES) drop(path.join(dir, n));
  refs(path.join(dir, "refs"), 0);
  children(path.join(dir, "modules"), depth);
  children(path.join(dir, "worktrees"), depth);
};
if (kind(clone) === "dir") gitDir(path.join(clone, ".git"), 0);
process.stdout.write(JSON.stringify(removed));
`;

// Les noms que le script rend viennent du clone, donc de l'agent : seuls des chemins
// simples (sans retour à la ligne ni caractère de contrôle) et en petit nombre vont au
// journal et au ticket ; le reste n'est que compté.
const SAFE_LOCK_NAME = /^\.git\/[A-Za-z0-9._@+\/-]{1,200}$/;
const LOCK_NAMES_KEPT = 20;
export function boundedNames(names: string[]): string[] {
  const safe = names.filter((n) => SAFE_LOCK_NAME.test(n)).slice(0, LOCK_NAMES_KEPT);
  const more = names.length - safe.length;
  return more > 0 ? [...safe, `${more} more`] : safe;
}

// Avant de préparer un clone : aucun git ne tourne dans l'exécuteur (la session
// précédente est finie, et un `ps` le vérifie juste avant), donc un verrou de git est orphelin et se retire. Un git
// qui tourne, ou une sonde sans réponse, ne retire rien : la préparation échoue
// avec ce motif, et la mission va à un autre exécuteur.
//
// Les lectures de forge (`cloneStates`) lancent un `git status` dans l'exécuteur, depuis
// plusieurs programmes de l'hôte : le garde ne les connaît ni par un nom ni par un argument
// (l'agent les imiterait), ni par une mémoire d'un seul programme. Il se fonde sur ce qu'une
// lecture ne peut pas faire : durer. Chaque git porte son âge (`etimes`, lu par `ps` dans
// l'exécuteur, que l'agent ne règle pas) ; une lecture est coupée au plus tard à
// STATUS_MS, donc un git plus vieux que READ_GIT_MAX_S est un vrai git : refus tout de suite,
// compté contre l'exécuteur, conseil d'attendre ou d'arrêter. Un git plus jeune peut être
// une lecture, ou le git d'un agent : rien n'est retiré tant qu'il tourne, mais le garde
// regarde de nouveau, `looks` fois à `everyMs`, et ne conclut qu'à un instant sans git.
// Toujours un git jeune au bout : refus « sans doute une lecture de forge », qui ne met
// pas l'exécuteur de côté. Le garde tourne sous `exclusive()` et sous le verrou de mission : tout
// `done`, `ask`, `release` et `replace` des autres exécuteurs attend pendant qu'il regarde. L'attente est
// donc courte et bornée dans le temps : au plus `looks` regards espacés de `everyMs`, et jamais plus de
// looks × everyMs × 1,5 de pause plus le dernier `ps` en cours (STATUS_MS) : 2 s de regards et 3 s de
// borne en temps avec GUARD_LOOK, 11 s au pire (un `ps` qui n'ose pas répondre), contre 10 à 23 s avant.
// Un git jeune encore là au bout est un refus qui ne coûte rien à l'exécuteur : mieux vaut le dire vite
// que bloquer les autres. Un verrou n'est jamais retiré sous un git vu.
export const GUARD_LOOK = { looks: 4, everyMs: 500 };
export async function clearStaleLocks(
  ctx: Context, to: string, repository: string, look: { looks: number; everyMs: number; pause?: (ms: number) => Promise<void> } = GUARD_LOOK,
): Promise<string[]> {
  // Un `ps` lent ne rallonge pas l'attente : passé ce délai, le regard en cours est le dernier.
  const started = Date.now();
  const until = started + look.looks * look.everyMs * 1.5;
  for (let i = 0; ; i++) {
    const ps = await execAsAgentArgv(ctx, to, ["ps", "-u", "1001", "-o", "etimes=", "-o", "comm="], { timeoutMs: STATUS_MS });
    if (ps.timedOut || ps.code !== 0) {
      throw new CloneFault(`${to}: cannot tell whether a git runs there (ps failed or did not answer), so no git lock is cleared: look at ${to} with forge team status, then retry`);
    }
    // Un git sans âge lisible compte pour vieux : dans le doute, un vrai git.
    const gits = ps.stdout.split("\n").map((l) => /^\s*(\d+)\s+(.*?)\s*$/.exec(l) ?? [l, "", l.trim()])
      .map((m) => ({ age: m[1] === "" ? Infinity : Number(m[1]), comm: m[2] ?? "" }))
      .filter((g) => /^git(-|$)/.test(g.comm));
    if (gits.length === 0) break;
    const names = [...new Set(gits.map((g) => g.comm))].join(", ");
    if (gits.some((g) => g.age > READ_GIT_MAX_S)) {
      throw new CloneFault(`a git is still running in ${to} (${names}) and has been for more than ${READ_GIT_MAX_S} s, longer than a read by forge lasts: nothing is touched; ` +
        `wait for it to end, or stop it (incus exec ${to} -- pkill -u 1001 git), then retry`);
    }
    const byTime = i + 1 < look.looks && Date.now() >= until;
    if (i + 1 >= look.looks || byTime) {
      const seen = byTime
        ? `still there after ${Math.round((Date.now() - started) / 1000)} s, the time the guard may wait`
        : `seen ${look.looks} times in ${Math.round(look.looks * look.everyMs / 1000)} s`;
      throw new CloneFault(`${PROBABLY_A_READ}: a git (${names}) started less than ${READ_GIT_MAX_S} s ago keeps running in ${to}, ` +
        `${seen}: nothing is touched, the next try looks again`);
    }
    await (look.pause ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms))))(look.everyMs);
  }
  const dir = cloneDir(repository);
  const r = await execAsAgentArgv(ctx, to, ["node", "-e", LOCK_SCRIPT, dir], { timeoutMs: STATUS_MS });
  if (r.timedOut || r.code !== 0) {
    throw new CloneFault(`the git locks of ${dir} could not be cleared (${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}): ` +
      `remove the *.lock files under ${dir}/.git by hand, as aiuser in ${to}, then retry`);
  }
  try {
    const removed: unknown = JSON.parse(r.stdout);
    if (Array.isArray(removed) && removed.every((x) => typeof x === "string")) return boundedNames(removed as string[]);
  } catch { /* illisible : ci-dessous */ }
  throw new CloneFault(`the git locks of ${dir} could not be cleared: the answer of ${to} was unreadable`);
}

// Tout git passe par un argv, dans le container, en aiuser : l'hôte ne lance
// jamais git dans le clone d'un agent. Le clone est à l'agent, sa config aussi :
// git ne doit ni y lancer un programme qu'elle nomme (fsmonitor, hooks,
// uploadpack des remotes) ni sortir des chemins locaux ; et chaque appel a un
// délai, pour qu'un git qui attend ne bloque pas la file d'`exclusive()`, donc
// tout le projet. Un délai dépassé est un refus qui nomme l'étape. Les appels
// incus et hc de la file (démarrer le container, la clé, la session) ont le
// leur, INCUS_MS ; ceux de `status`, que l'orchestrateur lit toutes les
// quelques secondes, un plus court, STATUS_MS.
// Tout appel de la file lancé sans délai à lui en reçoit un, INCUS_MS (#190) :
// la lecture des instances et de la clé, les étapes d'egress, le démarrage du
// proxy. Un seul appel muet ne bloque plus toutes les attributions, ni les
// commandes de l'humain qui attendent le verrou.
export function bounded(ctx: Context): Context {
  return { ...ctx, exec: (argv, opts) => ctx.exec(argv, opts?.timeoutMs === undefined ? { ...opts, timeoutMs: INCUS_MS } : opts) };
}
const FETCH_MS = 60_000;
const SWITCH_MS = 60_000;
const GIT_MS = 20_000;
const MIRROR_MS = 120_000;
export const INCUS_MS = 30_000;
// L'agent d'une VM dans `assign` : l'orchestrateur attend 120 s la réponse
// (host-client.ts), le reste de l'assign doit y tenir.
export const VM_START_MS = 60_000;
export const STATUS_MS = 8_000;
// Un git de lecture vit au plus STATUS_MS (`timeout` le coupe avant) : au-delà, ce n'est pas une lecture.
export const READ_GIT_MAX_S = Math.ceil(STATUS_MS / 1000) + 2;
// La liste des instances de `status` : un hôte chargé la sert lentement, et le
// reste de la réponse (STATUS_MS) doit tenir dans les 30 s de l'orchestrateur.
const LIST_MS = 20_000;
// Ce qu'un clone a rendu de chaque branche, au dernier rendu qui l'a copiée.
const PUBLISHED = "refs/forge/published";
// La marque d'un replacement : posée à l'attribution d'une mission de rebase
// dont la branche part, intacte, de la pointe du miroir d'équipe (ou de ce que
// le clone a rendu) ; effacée à toute autre attribution sur cette branche. Elle
// dit que ce que le clone porte au-delà, tant qu'elle est là, est la réécriture
// des commits de l'équipe par cette mission, et rien d'autre : une mission dev
// ou un correctif l'efface avant d'écrire, un travail neuf ne la porte jamais.
const REPLACING = "refs/forge/replacing";
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SAFE_GIT = [
  "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null",
  "-c", "remote.origin.uploadpack=git-upload-pack", "-c", "remote.team.uploadpack=git-upload-pack",
  "-c", "protocol.allow=never", "-c", "protocol.file.allow=always",
  // Un git qui ne fait que lire (status, rev-parse) ne prend jamais le verrou de l'index
  // pour le rafraîchir : coupé en plein travail par un délai, il n'en laisse pas un orphelin.
  "--no-optional-locks",
];

// Le délai de chaque git se tient AUSSI dans la VM : `timeout` envoie SIGTERM
// (git retire alors ses verrous) à 3/4 du délai de l'hôte, SIGKILL 2 s après. Le
// SIGKILL du client incus, à l'échéance de l'hôte, reste le dernier recours :
// c'est lui qui laisse un `index.lock` quand git est coupé en pleine écriture.
const inVm = (timeoutMs: number, argv: string[]): string[] =>
  ["timeout", "-k", "2", String(Math.max(1, Math.floor((timeoutMs / 1000) * 0.75))), ...argv];

// Un git du clone qui échoue ou qu'un délai coupe, ou un verrou qu'on ne peut lever : la panne est celle de
// l'exécuteur, pas de la mission.
export class CloneFault extends ForgeError {}
const mustGit = (step: string, p: Promise<ExecResult>): Promise<ExecResult> =>
  mustSucceed(step, p).catch((e: unknown) => { throw e instanceof ForgeError ? new CloneFault(e.message) : e; });

export const gitIn = (ctx: Context, container: string, repository: string) =>
  async (timeoutMs: number, ...args: string[]): Promise<ExecResult> => {
    const r = await execAsAgentArgv(ctx, container, inVm(timeoutMs, ["git", "-C", cloneDir(repository), ...SAFE_GIT, ...args]), { timeoutMs });
    // 124 : le `timeout` de la VM a coupé git (SIGTERM, verrous retirés), avant le délai de l'hôte.
    if (r.timedOut || r.code === 124) throw new CloneFault(`git ${args[0]} in ${container}:${cloneDir(repository)} timed out after ${timeoutMs / 1000} s`);
    return r;
  };

// Les changements suivis du clone (`--untracked-files=no`) : un fichier non
// suivi reste où il est (un switch qui l'écraserait échoue, et le refus nomme
// l'étape). Un clone illisible ou muet est `unreadable`.
type CloneState = "clean" | "dirty" | "unreadable";
const TRACKED_STATUS = ["status", "--porcelain", "--untracked-files=no"];
const changeCount = (stdout: string) => stdout.split("\n").filter((l) => l.trim() !== "").length;

// L'état de chaque clone d'un exécuteur, un `git status` par clone, en
// parallèle, chacun avec son délai : ce que `status` (l'API) et `forge team
// status` lisent d'un exécuteur libre.
//
// Un clone lu propre il y a moins de CLONE_STATE_TTL_MS resert, avec son âge (`ageMs`,
// absent d'une lecture fraîche), aux appelants de l'hôte qui lisent l'état d'un exécuteur libre (ni la préparation, ni `fresh`) : le tour de l'orchestrateur,
// ses gestes d'événements et `forge team status` ne lancent qu'un `git status` par clone et
// par fenêtre. Seul « propre » se garde (un clone sale ou illisible se relit), et une
// lecture déjà en cours se partage (son appelant attend donc au plus ce que la lecture
// attend : tous lisent avec STATUS_MS, le délai du poste). `fresh` lit toujours l'état réel : un rendu
// (`done`, `ask`) ne s'appuie jamais sur une valeur gardée ; la préparation et la libération
// ne passent pas par ici et lisent le clone elles-mêmes. Une mission qui commence ou finit
// sur l'exécuteur (`forgetCloneStates`) vide ce qui est gardé.
export const CLONE_STATE_TTL_MS = 5_000;
type CloneRead = { repository: string; state: CloneState; ageMs?: number };
const cloneCache = new Map<string, { at: number; state: CloneState }>();
const cloneReads = new Map<string, Promise<CloneState>>();
const cloneKey = (container: string, repository: string) => `${container}\0${repository}`;
export function forgetCloneStates(container: string): void {
  for (const k of [...cloneCache.keys(), ...cloneReads.keys()]) if (k.startsWith(`${container}\0`)) { cloneCache.delete(k); cloneReads.delete(k); }
}
export async function cloneStates(
  ctx: Context, container: string, p: ProjectConfig, timeoutMs = STATUS_MS, opts: { fresh?: boolean } = {},
): Promise<CloneRead[]> {
  return Promise.all(Object.keys(p.repositories).map(async (repository): Promise<CloneRead> => {
    const key = cloneKey(container, repository);
    if (!opts.fresh) {
      const kept = cloneCache.get(key);
      const age = kept === undefined ? Infinity : Date.now() - kept.at;
      if (kept !== undefined && age >= 0 && age < CLONE_STATE_TTL_MS) return { repository, state: kept.state, ageMs: age };
      const running = cloneReads.get(key);
      if (running !== undefined) return { repository, state: await running };
    }
    const read = (async (): Promise<CloneState> => {
      const r = await execAsAgentArgv(ctx, container, inVm(timeoutMs, ["git", "-C", cloneDir(repository), ...SAFE_GIT, ...TRACKED_STATUS]), { timeoutMs });
      if (r.timedOut || r.code !== 0) return "unreadable";
      return changeCount(r.stdout) > 0 ? "dirty" : "clean";
    })();
    if (!opts.fresh) cloneReads.set(key, read);
    try {
      const state = await read;
      // Une lecture lancée avant un `forgetCloneStates` ne regarde plus l'exécuteur tel qu'il est : rien n'est gardé.
      if (opts.fresh || cloneReads.get(key) === read) {
        if (state === "clean") cloneCache.set(key, { at: Date.now(), state }); else cloneCache.delete(key);
      }
      return { repository, state };
    } finally {
      if (cloneReads.get(key) === read) cloneReads.delete(key);
    }
  }));
}

// La reprise se lit dans le clone : sur `agent/<sous-tâche>`, la branche de
// cette sous-tâche, son travail (même non commité) est le sien. C'est le cas
// d'une session perdue que l'orchestrateur reprend par `release` puis
// `assign` : à l'assign, la clé est déjà vide. Mais le clone ne fait foi que
// s'il contient `team/<branche>` : une sous-tâche rendue puis reprise ailleurs
// a pu avancer dans le miroir d'équipe. Un clone en retard, propre, avance en
// fast-forward ; sale ou divergent, il est refusé : le garder ferait travailler
// l'agent sur une branche périmée, et la copie forcée de `done` écraserait
// ensuite le travail plus récent dans le miroir des agents. Jamais de switch
// sur un arbre aux changements suivis, jamais de `switch -C` par-dessus des
// commits que `team/<branche>` n'a pas.
//
// Une mission de rebase interrompue (rebase en cours, ou fini et pas rendu)
// reprend seule : la marque REPLACING dit que la branche du clone est son
// replacement, donc une réécriture du miroir d'équipe où rien n'est perdu ; elle
// repart du miroir (un rebase en cours est abandonné d'abord). Sans la marque
// (du travail d'une mission dev ou d'un correctif), le refus reste.
async function prepareBranch(ctx: Context, to: string, m: MissionSpec): Promise<void> {
  const git = gitIn(ctx, to, m.repository);
  const marker = `${REPLACING}/${m.branch}`;
  const replacing = m.kind === "rebase" && (await git(GIT_MS, "rev-parse", "--verify", "--quiet", marker)).code === 0;
  if (replacing) {
    // Un rebase arrêté au milieu (dossier de rebase, conflits) : abandonné, la
    // branche revient où elle était. Sans rebase en cours, git refuse, sans suite.
    await git(GIT_MS, "rebase", "--abort");
  }
  await prepareBranchFrom(ctx, to, m, replacing);
  // La marque suit ce que la branche est devenue : posée seulement quand elle
  // ne porte rien que le miroir ou un rendu n'ait (un travail non rendu, resté
  // sur la branche, ne devient jamais « replacement »).
  const tip = async (ref: string): Promise<string | null> => {
    const r = await git(GIT_MS, "rev-parse", "--verify", "--quiet", ref);
    return r.code === 0 && r.stdout.trim() !== "" ? r.stdout.trim() : null;
  };
  const head = await tip("HEAD");
  const mirror = await tip(`refs/remotes/team/${m.branch}`);
  const sent = await tip(`${PUBLISHED}/${m.branch}`);
  const clean = m.kind === "rebase" && head !== null && (head === mirror || head === sent);
  await mustGit("mark the branch",
    clean ? git(GIT_MS, "update-ref", marker, "HEAD") : git(GIT_MS, "update-ref", "-d", marker));
}

async function prepareBranchFrom(ctx: Context, to: string, m: MissionSpec, replacing: boolean): Promise<void> {
  const dir = cloneDir(m.repository);
  const git = gitIn(ctx, to, m.repository);
  await mustGit("git fetch team", git(FETCH_MS, "fetch", "team"));
  await mustGit("git fetch origin", git(FETCH_MS, "fetch", "origin"));
  const has = async (ref: string) => (await git(GIT_MS, "rev-parse", "--verify", "--quiet", ref)).code === 0;
  // `--is-ancestor` : 0 oui, 1 non, autre chose une erreur, lue comme un non
  // (qui mène au plus à un refus, jamais à un écrasement).
  const anc = async (x: string, y: string) => (await git(GIT_MS, "merge-base", "--is-ancestor", x, y)).code === 0;
  const team = `team/${m.branch}`;
  const inTeam = await has(`refs/remotes/${team}`);
  const diverged = () => new ForgeError(
    `${m.branch} in ${to} has commits that ${team} does not have, and the reverse: ` +
    `forge team abandon ${to} ${m.branch} --repository ${m.repository} drops the clone's branch (it says what, and asks first), then assign again`);
  // Divergé, mais le clone n'a rien que le miroir n'ait : il a rendu tout ce qu'il a (sa branche est la réf qu'il
  // a publiée : une mission de rebase l'a réécrite ailleurs), ou sa pointe a l'arbre de celle du miroir (l'équipe a
  // repris les commits signés). Il repart du miroir d'équipe. Appelé sur un clone sans changement suivi.
  const handedBack = async (): Promise<boolean> => {
    if (replacing) return true;
    const r = await git(GIT_MS, "rev-parse", `refs/heads/${m.branch}`, `${PUBLISHED}/${m.branch}`);
    const [mine, sent] = r.stdout.trim().split("\n");
    if (r.code === 0 && mine !== undefined && mine !== "" && mine === sent) return true;
    // T-74 : l'équipe a repris les commits signés de la livraison (services/git/align.ts) : la branche du miroir a
    // d'autres identifiants, mais l'arbre de sa pointe est celui de la pointe du clone, dont rien ne se perd. Un clone
    // qui a un commit de plus (un autre arbre) reste refusé.
    const t = await git(GIT_MS, "rev-parse", `refs/heads/${m.branch}^{tree}`, `refs/remotes/${team}^{tree}`);
    const [a, b] = t.stdout.trim().split("\n");
    return t.code === 0 && a !== undefined && a !== "" && a === b;
  };
  const fromTeam = () => mustSucceed(`switch to ${m.branch}`, git(SWITCH_MS, "switch", "-C", m.branch, team));

  const head = await git(GIT_MS, "symbolic-ref", "--short", "HEAD");
  if (head.code === 0 && head.stdout.trim() === m.branch) {
    // Le clone contient le miroir (ou le miroir ne l'a jamais reçue) : la
    // reprise, l'arbre reste tel quel, sale ou non.
    if (!inTeam || await anc(team, "HEAD")) return;
    const dirty = changeCount((await mustGit("git status", git(GIT_MS, ...TRACKED_STATUS))).stdout);
    if (dirty > 0) {
      throw new ForgeError(`${to}: ${dir} is on ${m.branch} with uncommitted changes, and ${team} has moved beyond it: ` +
        "commit or discard them, then assign again");
    }
    if (!(await anc("HEAD", team))) {
      if (!(await handedBack())) throw diverged();
      await fromTeam();
      return;
    }
    await mustGit(`fast-forward ${m.branch}`, git(SWITCH_MS, "merge", "--ff-only", team));
    return;
  }
  const dirty = changeCount((await mustGit("git status", git(GIT_MS, ...TRACKED_STATUS))).stdout);
  if (dirty > 0) {
    throw new ForgeError(`${to}: ${dir} has ${dirty} uncommitted change${dirty === 1 ? "" : "s"} and is not on ${m.branch}: ` +
      "commit or discard them before assigning a mission");
  }
  const local = await has(`refs/heads/${m.branch}`);

  // La branche est dans le miroir d'équipe (une sous-tâche reprise, ici ou
  // ailleurs) : son travail repart de là. Une branche locale en retard est
  // recréée sur le miroir ; une branche locale qui le contient déjà (des
  // commits pas encore rendus) est gardée telle quelle ; divergente, refusée.
  if (inTeam) {
    if (!local || await anc(m.branch, team)) {
      await mustGit(`switch to ${m.branch}`, git(SWITCH_MS, "switch", "-C", m.branch, team));
    } else if (await anc(team, m.branch)) {
      await mustGit(`switch to ${m.branch}`, git(SWITCH_MS, "switch", m.branch));
    } else if (await handedBack()) {
      await fromTeam();
    } else {
      throw diverged();
    }
    return;
  }
  // Jamais rendue, mais déjà commencée dans ce clone : on la reprend.
  if (local) {
    await mustGit(`switch to ${m.branch}`, git(SWITCH_MS, "switch", m.branch));
    return;
  }
  if (m.base.startsWith("origin/")) {
    // Une base absente de l'origine (un dépôt vide, une branche jamais poussée) :
    // la phrase qui dit quoi faire, pas le `invalid reference` de git.
    if (!(await has(`refs/remotes/${m.base}`))) throw new ForgeError(noBranch(m.repository, m.base.slice("origin/".length)));
    await mustGit(`create ${m.branch}`, git(SWITCH_MS, "switch", "-c", m.branch, m.base));
    return;
  }
  // `agent/<sous-tâche>` : la branche d'une sous-tâche rendue, dans le miroir d'équipe.
  if (!(await has(`refs/remotes/team/${m.base}`))) throw new ForgeError(`base ${m.base} is not in the team mirror`);
  await mustGit(`create ${m.branch}`, git(SWITCH_MS, "switch", "-c", m.branch, `team/${m.base}`));
}

// ------------------------------------------------ abandonner la branche d'un clone (T-19.2)

// Le geste qui sort du refus de prepareBranch (« has commits that … does not
// have, and the reverse ») sans SSH : la branche du clone est ramenée sur le
// miroir d'équipe, ses commits non rendus sont abandonnés. Irréversible (le
// reflog du clone les garde un temps, rien ne les rend). Deux temps, pour que
// l'humain voie avant d'agir : `inspectBranch` dit ce que le clone porte, et
// `abandonBranch` n'agit que sur la pointe que l'humain a vue (`tip`), jamais
// sur une branche qui a bougé depuis.
export class AbandonError extends ForgeError {
  readonly kind: "stale" | "not-found" | "refused";
  constructor(kind: "stale" | "not-found" | "refused", message: string) {
    super(message);
    this.kind = kind;
  }
}

export type CloneBranch = {
  executor: string; repository: string; branch: string;
  tip: string; // la pointe de la branche du clone
  commits: number; // ses commits que le miroir d'équipe n'a pas : ce que le geste abandonne
  behind: number; // ceux du miroir qu'elle n'a pas
  onBranch: boolean; dirty: number;
  marked: boolean; // la marque REPLACING : c'est le replacement d'une mission de rebase
  held: string | null; // la sous-tâche que l'exécuteur tient
};

async function readCloneBranch(ctx: Context, p: ProjectConfig, to: string, repository: string, branch: string): Promise<{ info: CloneBranch; teamTip: string }> {
  if (!EXECUTOR.test(to) || !executors(p).some((m) => m.name === to)) throw new AbandonError("not-found", `${to} is not an executor of this project`);
  if (!Object.hasOwn(p.repositories, repository)) throw new AbandonError("not-found", `repository ${repository} is not declared in the project`);
  const target = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to);
  if (target === undefined) throw new AbandonError("not-found", `${to} does not exist: converge the project first`);
  const held = readHeld(target.config[MISSION_KEY]);
  if (held === "unreadable") throw new AbandonError("refused", `${to} has an unreadable mission key: release it first`);
  // Une lecture ne démarre jamais un exécuteur en pause (ni qui attend son repos) : seule sa reprise le fait (T-30).
  if (pauseMarked(target.config) && target.status !== "Running") throw new AbandonError("refused", `${to} is paused: forge team resume ${to} first`);
  await ensureRunning(ctx, to, { timeoutMs: INCUS_MS });
  const git = gitIn(ctx, to, repository);
  await mustSucceed("git fetch team", git(FETCH_MS, "fetch", "team"));
  const rev = async (ref: string): Promise<string | null> => {
    const r = await git(GIT_MS, "rev-parse", "--verify", "--quiet", ref);
    return r.code === 0 && SHA.test(r.stdout.trim()) ? r.stdout.trim() : null;
  };
  const tip = await rev(`refs/heads/${branch}`);
  if (tip === null) throw new AbandonError("not-found", `${to} has no ${branch} in ${cloneDir(repository)}: nothing to abandon`);
  const teamTip = await rev(`refs/remotes/team/${branch}`);
  if (teamTip === null) {
    throw new AbandonError("refused", `team/${branch} does not exist: ${branch} was never handed back, an assign resumes it as it is`);
  }
  const count = async (range: string) => {
    const r = await mustSucceed("git rev-list", git(GIT_MS, "rev-list", "--count", range));
    return Number.parseInt(r.stdout.trim(), 10);
  };
  const head = await git(GIT_MS, "symbolic-ref", "--short", "HEAD");
  const info: CloneBranch = {
    executor: to, repository, branch, tip,
    commits: await count(`${teamTip}..${tip}`), behind: await count(`${tip}..${teamTip}`),
    onBranch: head.code === 0 && head.stdout.trim() === branch,
    dirty: changeCount((await mustSucceed("git status", git(GIT_MS, ...TRACKED_STATUS))).stdout),
    marked: (await rev(`${REPLACING}/${branch}`)) !== null,
    held: held === null ? null : held.subtask,
  };
  return { info, teamTip };
}

// Ce que le clone porte : rien n'est changé (un fetch du miroir d'équipe mis à part).
export async function inspectBranch(ctx: Context, p: ProjectConfig, to: string, repository: string, branch: string): Promise<CloneBranch> {
  return (await readCloneBranch(bounded(ctx), p, to, repository, branch)).info;
}

// `forge team abandon`, après le oui de l'humain : journalisé, accepté ou refusé,
// sous l'appelant `human`, et sous le verrou des changements de mission.
export async function humanAbandon(
  ctx: Context, p: ProjectConfig, journal: Journal, to: string, repository: string, branch: string, tip: string,
): Promise<CloneBranch> {
  let done: CloneBranch | undefined;
  await asHuman(journal, { op: "abandon", to, task: null, summary: null, text: `${repository} ${branch} ${tip}` }, async () => {
    done = await withMissionLock(() => abandonBranch(bounded(ctx), p, to, repository, branch, tip), { target: to });
  });
  return done as CloneBranch;
}

async function abandonBranch(ctx: Context, p: ProjectConfig, to: string, repository: string, branch: string, tip: string): Promise<CloneBranch> {
  const { info, teamTip } = await readCloneBranch(ctx, p, to, repository, branch);
  // Une mission tenue travaille sur cette branche : la libérer d'abord, jamais l'abandonner dessous.
  if (info.held !== null) throw new AbandonError("refused", `${to} holds ${info.held}: release it first, then abandon`);
  if (info.tip !== tip) throw new AbandonError("stale", `${branch} in ${to} moved since you looked (now ${info.tip}): look again`);
  if (info.commits === 0) throw new AbandonError("refused", `${branch} in ${to} has no commit beyond team/${branch}: nothing to abandon`);
  const git = gitIn(ctx, to, repository);
  // Un rebase arrêté au milieu : abandonné d'abord (sans rebase en cours, git refuse, sans suite).
  await git(GIT_MS, "rebase", "--abort");
  const dirty = changeCount((await mustSucceed("git status", git(GIT_MS, ...TRACKED_STATUS))).stdout);
  if (dirty > 0) {
    throw new AbandonError("refused", `${to}: ${cloneDir(repository)} has ${dirty} uncommitted change${dirty === 1 ? "" : "s"}: commit or discard them first`);
  }
  const head = await git(GIT_MS, "symbolic-ref", "--short", "HEAD");
  // Le clone quitte la branche (sur la pointe du miroir) avant qu'elle ne bouge ; la prochaine
  // attribution la recrée sur le miroir. Le déplacement vérifie la pointe vue : un `update-ref`
  // avec l'ancienne valeur, jamais un `-f` aveugle.
  if (head.code === 0 && head.stdout.trim() === branch) {
    await mustSucceed(`leave ${branch}`, git(SWITCH_MS, "switch", "--detach", teamTip));
  }
  await mustSucceed(`move ${branch}`, git(GIT_MS, "update-ref", `refs/heads/${branch}`, teamTip, tip));
  await mustSucceed("clear the marks", git(GIT_MS, "update-ref", "-d", `${REPLACING}/${branch}`));
  await mustSucceed("clear the marks", git(GIT_MS, "update-ref", "-d", `${PUBLISHED}/${branch}`));
  return info;
}

// Une QA : le clone, propre, détaché sur la branche du haut de la pile telle
// que le miroir d'équipe la porte. Une QA suivante, ou une mission dev, repart
// de là comme d'un clone hors de sa branche.
async function prepareQa(ctx: Context, to: string, m: MissionSpec): Promise<void> {
  const dir = cloneDir(m.repository);
  const git = gitIn(ctx, to, m.repository);
  await mustGit("git fetch team", git(FETCH_MS, "fetch", "team"));
  const dirty = changeCount((await mustGit("git status", git(GIT_MS, ...TRACKED_STATUS))).stdout);
  if (dirty > 0) {
    // Une QA tourne détachée : le clone n'est jamais « sur » sa branche.
    throw new ForgeError(`${to}: ${dir} has ${dirty} uncommitted change${dirty === 1 ? "" : "s"}: ` +
      "commit or discard them before assigning a QA mission");
  }
  const team = `team/${m.branch}`;
  if ((await git(GIT_MS, "rev-parse", "--verify", "--quiet", `refs/remotes/${team}`)).code !== 0) {
    throw new ForgeError(`${m.branch} is not in the team mirror of ${m.repository}`);
  }
  await mustGit(`detach on ${team}`, git(SWITCH_MS, "switch", "--detach", team));
}

// Une consolidation (T-128) : le clone de CHAQUE dépôt du projet est détaché sur la pointe de sa branche par défaut, telle que
// le miroir d'origine l'a ; aucun n'est « sur » une branche, et rien n'y est commité. Un clone aux changements suivis, ou un
// dépôt dont la branche par défaut est inconnue, fait refuser la mission (la panne du clone envoie la mission ailleurs).
async function prepareConsolidate(ctx: Context, p: ProjectConfig, to: string): Promise<void> {
  for (const repository of Object.keys(p.repositories)) {
    const git = gitIn(ctx, to, repository);
    const base = await knownBase(ctx, p, repository, repoOriginMirror(repository));
    if (base === null) throw new ForgeError(`${repository} has no default branch known to the host: a consolidation reads the code of each repository on it`);
    await mustGit("git fetch origin", git(FETCH_MS, "fetch", "origin"));
    const dirty = changeCount((await mustGit("git status", git(GIT_MS, ...TRACKED_STATUS))).stdout);
    if (dirty > 0) {
      throw new ForgeError(`${to}: ${cloneDir(repository)} has ${dirty} uncommitted change${dirty === 1 ? "" : "s"}: commit or discard them before assigning a consolidation`);
    }
    await mustGit(`detach on origin/${base}`, git(SWITCH_MS, "switch", "--detach", `origin/${base}`));
  }
}

// Les sessions lancées sur un exécuteur, les plus récentes au bout : l'id de la
// conversation Claude Code (null pour un autre outil) et l'heure de l'hôte avant
// son lancement. Le passage qu'une mission ouvre commence après : sa session est
// la dernière lancée avant lui, même quand une reprise en a lancé une autre depuis.
export const SESSIONS_KEY = "user.forge.sessions";
const SESSIONS_KEPT = 8;
type SessionMark = { id: string | null; at: string };
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// Une valeur abîmée (éditée à la main) vaut une liste vide : rien n'est déclaré.
export function readSessionMarks(value: string | undefined): SessionMark[] {
  try {
    const v: unknown = JSON.parse(value ?? "");
    if (!Array.isArray(v)) return [];
    return v.filter((m): m is SessionMark => isObj(m) && (m.id === null || (typeof m.id === "string" && UUID.test(m.id))) &&
      typeof m.at === "string" && Number.isFinite(Date.parse(m.at)));
  } catch {
    return [];
  }
}

// Une marque qui ne s'écrit pas ne retient pas la mission : son passage ne sera pas déclaré.
async function markSession(ctx: Context, to: string, previous: string | undefined, id: string | null): Promise<void> {
  const marks = [...readSessionMarks(previous), { id, at: new Date().toISOString() }].slice(-SESSIONS_KEPT);
  const r = await configSet(ctx, to, SESSIONS_KEY, JSON.stringify(marks), { timeoutMs: INCUS_MS }).catch(() => null);
  if (r === null || r.code !== 0) ctx.err(`WARNING: could not record the session of ${to}: its agent run will not be reported.`);
}

// Le lecteur de transcription, envoyé tel quel et lancé en aiuser dans l'exécuteur :
// seuls ses totaux en sortent, relus ici à la forme exacte.
const USAGE_MS = 20_000;
async function sessionUsage(ctx: Context, executor: string, since: string): Promise<SessionUsage | null> {
  const at = Date.parse(since);
  const mark = readSessionMarks(await configRead(ctx, executor, SESSIONS_KEY, { timeoutMs: STATUS_MS }))
    .filter((m) => Date.parse(m.at) <= at).at(-1);
  if (!mark || mark.id === null) return null;
  const reader = readFileSync(new URL("../services/sessions/agent-usage.ts", import.meta.url), "utf8");
  const script = reader + "\nconsole.log(JSON.stringify(readSessionUsage(process.argv[1])));";
  const r = await execAsAgentArgv(ctx, executor, ["node", "--input-type=module-typescript", "-e", script, mark.id], { timeoutMs: USAGE_MS });
  if (r.timedOut || r.code !== 0) throw new ForgeError(`${executor}: could not read the session's transcript`);
  let usage: SessionUsage | null;
  try {
    usage = parseSessionUsage(JSON.parse(r.stdout));
  } catch {
    throw new ForgeError(`${executor}: unreadable session usage`);
  }
  // Décision 35 : seuls les noms de modèle que l'hôte connaît passent (knownModels).
  return usage && { ...usage, models: knownModels(usage.models, configuredModels()) };
}

// Les modèles que les réglages des agents nomment ; illisibles, aucun (les ids de Claude Code passent encore).
function configuredModels(): Set<string> {
  try {
    const s = readAgentSettings();
    const profiles = [...Object.values(s.roles), ...Object.values(s.tickets).flatMap((t) => Object.values(t))];
    return new Set(profiles.flatMap((p) => (p?.model ? [p.model] : [])));
  } catch {
    return new Set();
  }
}

// Libérer un exécuteur libre ne change rien et n'est pas un refus. Un échec de
// l'arrêt de la session ne défait pas la libération.
async function release(ctx: Context, to: string): Promise<void> {
  forgetCloneStates(to);
  if ((await configRead(ctx, to, MISSION_KEY, { timeoutMs: INCUS_MS })) !== "") {
    await mustSucceed("clear the mission",
      inTime(`clearing the mission of ${to}`, INCUS_MS, configUnset(ctx, to, MISSION_KEY, { timeoutMs: INCUS_MS })));
  }
  if ((await configRead(ctx, to, QA_SHIPS_KEY, { timeoutMs: INCUS_MS })) !== "") {
    await configUnset(ctx, to, QA_SHIPS_KEY, { timeoutMs: INCUS_MS });
  }
  if ((await configRead(ctx, to, CONSOLIDATION_KEY, { timeoutMs: INCUS_MS })) !== "") {
    await configUnset(ctx, to, CONSOLIDATION_KEY, { timeoutMs: INCUS_MS });
  }
  if ((await configRead(ctx, to, QA_TOUR_RETURNS_KEY, { timeoutMs: INCUS_MS })) !== "") {
    await configUnset(ctx, to, QA_TOUR_RETURNS_KEY, { timeoutMs: INCUS_MS });
  }
  // Libéré, quel que soit le chemin (stop, release, done) : plus d'arrêt en cours.
  if ((await configRead(ctx, to, STOP_KEY, { timeoutMs: INCUS_MS })) !== "") {
    await configUnset(ctx, to, STOP_KEY, { timeoutMs: INCUS_MS });
  }
  // Un exécuteur en pause est arrêté : sa session n'est plus à reprendre (sa
  // mission vient de partir), et il n'y a rien à arrêter ni à vider dedans ;
  // le prochain assign remplace ses fichiers de mission.
  const paused = readPaused(await configRead(ctx, to, PAUSED_KEY, { timeoutMs: INCUS_MS }));
  if (paused !== null) {
    if (paused.session !== null) {
      await mustSucceed("forget the paused session", inTime(`forgetting the paused session of ${to}`, INCUS_MS,
        configSet(ctx, to, PAUSED_KEY, JSON.stringify({ at: paused.at, session: null, by: ownerText(paused) }), { timeoutMs: INCUS_MS })));
    }
    return;
  }
  let stopped: boolean;
  try {
    stopped = await stopSession(ctx, to, { timeoutMs: INCUS_MS });
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    stopped = false;
  }
  if (!stopped) ctx.err(`WARNING: could not stop ${to}'s session: it stays as it is until the next assign.`);
  await clearMessages(ctx, to, { timeoutMs: INCUS_MS });
  try {
    await resetMissionFiles(ctx, to);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: could not empty ${to}'s mission files: the next assign replaces them.`);
  }
  // Le dossier temporaire de la mission part avec elle, quelle que soit la façon dont elle revient (T-77).
  // Un exécuteur en pause est arrêté (retour plus haut) : le prochain assign retire ce qu'il garde.
  try {
    await removeMissionTmp(ctx, to, INCUS_MS);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: could not remove ${to}'s mission temp folder: the next assign removes it.`);
  }
}

// Un retrait par l'orchestrateur (T-48.10) ne perd jamais un travail commité : les commits de la
// mission tenue (dev ou rebase) que le miroir d'équipe n'a pas y sont copiés avant la libération,
// comme le fait `ask`. L'exécuteur suivant, ce même exécuteur ou un autre, repart de cette
// branche (prepareBranch). Un refus ici (copie impossible) empêche la libération : la mission
// reste tenue et l'orchestrateur le dit, plutôt que de laisser des commits que seul ce clone a.
// Les changements suivis non commités ne sont pas copiés : ils restent dans le clone, qui est
// alors `unknown` pour tout nouvel assign tant que quelqu'un ne les a pas commités ou défaits.
// Une instance arrêtée et marquée en pause ne démarre pas pour la copie : `upload-pack` la
// démarrerait sans contrôle de pause ni de mémoire (`assign` fait les deux). La mission reste
// tenue ; elle sera rendue ou libérée à la reprise.
async function refuseIfPausedAndStopped(ctx: Context, to: string): Promise<void> {
  const inst = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to);
  if (inst !== undefined && inst.status !== "Running" && pauseMarked(inst.config)) {
    throw new ForgeError(`${to} is stopped and paused: its commits are not copied and its mission is kept; it is released or returned once \`forge team resume ${to}\` has run`);
  }
}

// ---------------------------------------------------------------- l'arrêt d'une mission (stop.ts)

// Sous la file et le verrou : marquer l'exécuteur. Null : rien à arrêter (libre). Déjà marqué : la marque
// existante est rendue, sans en poser une seconde ni changer son heure (un arrêt demandé deux fois n'en fait qu'un).
async function markStopping(ctx: Context, to: string, reason: StopReason | undefined, now: Date): Promise<Stopping | null> {
  const inst = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to);
  if (inst === undefined) throw new ForgeError(`${to} does not exist: converge the project first`);
  const m = readHeld(inst.config[MISSION_KEY]);
  if (m === "unreadable") throw new ForgeError(`${to} has an unreadable mission key: release it first`);
  if (m === null) return null;
  const already = readStop(inst.config[STOP_KEY]);
  if (already !== null) return already;
  // Un exécuteur arrêté et en pause n'a pas de session à interrompre : sa mission est gardée, comme pour `release`.
  if (inst.status !== "Running" && pauseMarked(inst.config)) {
    throw new ForgeError(`${to} is stopped and paused: its mission is kept; stop it once \`forge team resume ${to}\` has run`);
  }
  await mustSucceed("mark the stop", inTime(`marking the stop of ${to}`, INCUS_MS, configSet(ctx, to, STOP_KEY, stopValue(now, reason), { timeoutMs: INCUS_MS })));
  return { at: now.toISOString(), ...(reason === undefined ? {} : { reason }) };
}

// Le suivi d'un arrêt : l'attente tourne ici, hors de la file et du verrou. Chaque décision, elle, les reprend.
function beginStop(d: ApiDeps, to: string, mark: Stopping, fresh: boolean): void {
  if (isTracked(to)) return;
  const ctx = d.ctx;
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const read = async () => (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to)?.config ?? {};
  const fail = (e: unknown) => {
    const why = e instanceof ForgeError ? e.message : "internal error";
    ctx.err(`WARNING: stopping ${to}'s mission failed: ${why}`);
    d.journal.append({ caller: "host", op: "stop", to, task: null, outcome: "refused", error: why, summary: null, text: null }, d.now(), 0);
  };
  trackStop(to, {
    config: read,
    // Un outil qu'on ne sait pas interrompre passe de la marque à la mort de la session : ni touche, ni ligne.
    interrupt: async () => {
      const config = await read();
      let tool: unknown;
      try { tool = (JSON.parse(config[AGENT_PROFILE_KEY] ?? "null") as { agent?: unknown } | null)?.agent; } catch { tool = undefined; }
      if (typeof tool !== "string" || !INTERRUPTIBLE.includes(tool)) return;
      const outcome = await interruptSession(ctx, to, { timeoutMs: INCUS_MS });
      // Rien de vivant à qui parler : pas de ligne.
      if (outcome === null || outcome === "exited") return;
      await typeNotice(ctx, to, stopLine(mark.reason)).catch(() => {});
    },
    // L'agent a rendu son compte rendu d'étape (interimReport) : plus rien à attendre. Ou la session n'existe plus.
    sessionGone: async () => {
      if (interimOf(d, to, mark) !== null) return true;
      const s = (await sessionInfo(ctx, to, STATUS_MS)).state;
      return s === "exited" || s === "none" || s === "lost";
    },
    finish: () => exclusive(() => withMissionLock(async () => {
      const config = await read();
      // Déjà libérée, ou marque levée, pendant l'attente : plus rien à décider.
      if (readStop(config[STOP_KEY]) === null || readHeld(config[MISSION_KEY]) === null) return;
      const c = bounded(ctx);
      const clock = () => d.now().getTime();
      const held = readHeld(config[MISSION_KEY]);
      // T-135 : un arrêt finit toujours par une libération. Tout ce qui précède (tuer la session, commiter, copier) tient dans
      // une échéance d'ensemble ; un échec, ou son dépassement, ne laisse ni la mission, ni la file, ni le verrou : le travail
      // non commité est perdu, dit par un code fermé, et l'exécuteur est libéré comme par `release`.
      const until = clock() + (d.stopFinishMs ?? STOP_FINISH_MS);
      const hit = { expired: false };
      const k = deadlined(c, clock, until, hit);
      let committed = false;
      let lost: StopLoss | undefined;
      try {
        try {
          await stopSession(k, to, { timeoutMs: INCUS_MS });
        } catch (e) {
          if (!(e instanceof ForgeError)) throw e;
        }
        committed = await keepStoppedWork(d, k, to);
      } catch (e) {
        lost = hit.expired || clock() >= until ? "deadline" : e instanceof StopFault ? e.cause : "git-failed";
        ctx.err(`WARNING: stopping ${to}'s mission could not keep its uncommitted work (${lost}${e instanceof ForgeError ? `; ${e.message}` : ""}): ${to} is released, and that work will be redone.`);
        const salvage = deadlined(c, clock, clock() + (d.stopSalvageMs ?? STOP_SALVAGE_MS), { expired: false });
        await salvageStoppedClone(d, salvage, to, lost).catch(() => {});
      }
      try {
        await release(c, to);
      } catch (e) {
        // La libération échoue aussi (l'instance ne répond pas) : le traitement d'un exécuteur qui ne répond pas s'applique, sans
        // règle neuve. La marque est levée pour que l'arrêt ne soit pas recommencé sans fin ; le refus est dit.
        await configUnset(ctx, to, STOP_KEY, { timeoutMs: INCUS_MS }).catch(() => {});
        throw e;
      }
      // La fin de l'arrêt, dite à l'orchestrateur (un évènement `stopped`) : le compte rendu de l'agent, ou celui, fixe, de l'hôte.
      // Écrite après la libération : un échec plus haut n'en laisse aucune, et l'exécuteur n'est jamais dit libéré avant de l'être.
      if (held !== null && held !== "unreadable") {
        const said = interimOf(d, to, mark);
        d.journal.append({
          caller: to, op: "stopped", to, task: held.subtask, outcome: "ok", error: null, summary: mark.reason ?? null,
          text: said ?? minimalReport(held.kind, committed, lost), mission: held, ...(said !== null && { interim: true }),
          ...(lost !== undefined && { lost }),
        }, d.now());
      }
    }, { target: to })),
    sleep, now: () => d.now().getTime(),
  }, mark, fresh, d.stopWaitMs ?? STOP_WAIT_MS, d.stopPollMs ?? STOP_POLL_MS, fail);
}

// Ce que l'arrêt garde, selon le genre de la mission tenue (sous `exclusive()` et le verrou, la session morte) :
// - dev ou correctif : le commit « travail en cours » (stop-commit.ts, `git` dans l'instance sous le compte de l'agent),
//   la copie dans le miroir d'équipe, puis la preuve que le clone n'a plus de changement suivi ;
// - replacement : ni commit ni copie. Un rebase arrêté au milieu est abandonné (`rebase --abort`, ce que fait `prepareBranch`
//   à la reprise), la branche revient où elle était et la marque REPLACING la laisse reprendre seule ;
// - QA ou examen : rien n'est commité ni copié ; ce qu'elle a rendu est déjà dans le ticket, et elle repart entière.
// Une panne lève, avant la libération : la mission, le clone et ses changements restent (jamais de nettoyage forcé).
async function keepStoppedWork(d: ApiDeps, ctx: Context, to: string): Promise<boolean> {
  const m = readHeld(await configRead(ctx, to, MISSION_KEY, { timeoutMs: INCUS_MS }));
  if (m === "unreadable") throw new StopFault("git-failed", `${to}'s mission key is unreadable: forge cannot tell which commits to keep`);
  if (m === null || readsOnly(m.kind)) return false;
  const git = gitIn(ctx, to, m.repository);
  if (m.kind === "rebase") {
    await git(GIT_MS, "rebase", "--abort").catch((e: unknown) => { if (!(e instanceof ForgeError)) throw e; });
    return false;
  }
  const wip = await commitWorkInProgress(git, (argv, timeoutMs) => execAsAgentArgv(ctx, to, argv, { timeoutMs }), cloneDir(m.repository), m.branch)
    .catch((e: unknown) => { throw e instanceof WipError ? new StopFault(e.cause, `${to}: ${e.message}`) : e instanceof CloneFault ? new StopFault("silent", e.message) : e; });
  if (wip.skipped > 0) ctx.err(`WARNING: ${to}'s stop left ${wip.skipped} changed file(s) out of the work-in-progress commit (too large, too many, or a nested repository): they are not kept.`);
  await publishHeldWork(ctx, to).catch((e: unknown) => { throw e instanceof ForgeError ? new StopFault(e instanceof CloneFault ? "silent" : "copy-failed", e.message) : e; });
  forgetCloneStates(to);
  for (const c of await cloneStates(ctx, to, requireProject(d), STATUS_MS, { fresh: true })) {
    if (c.state !== "clean") {
      throw new StopFault(c.state === "dirty" ? "too-large" : "silent", `${to}: ${cloneDir(c.repository)} still has changes the stop could not commit`);
    }
  }
  return wip.committed;
}

// Une panne de la fin d'un arrêt, avec sa cause : un code de la liste fermée (STOP_LOSSES). Le message reste dans le journal
// de l'hôte ; seul le code part dans l'évènement.
class StopFault extends ForgeError {
  readonly cause: StopLoss;
  constructor(cause: StopLoss, message: string) { super(message); this.cause = cause; }
}

// Un contexte dont aucun appel ne dépasse `until` (l'heure de l'hôte, en ms) : chaque délai est réduit à ce qui reste, et passé
// l'échéance rien ne part, la commande est rendue comme coupée. `hit` dit qu'elle a joué. C'est ce qui rend la fin d'un arrêt
// bornée dans son ensemble, sans laisser de commande tourner sous la file et le verrou après coup.
function deadlined(ctx: Context, now: () => number, until: number, hit: { expired: boolean }): Context {
  return {
    ...ctx,
    exec: async (argv, opts) => {
      const left = until - now();
      if (left <= 0) { hit.expired = true; return { code: 124, stdout: "", stderr: "", timedOut: true }; }
      const wanted = opts?.timeoutMs ?? INCUS_MS;
      if (wanted > left) hit.expired = true;
      return ctx.exec(argv, { ...opts, timeoutMs: Math.min(wanted, left) });
    },
  };
}

// Après un échec de la fin d'un arrêt, avant la libération : ce que `release` ne fait pas d'un clone. Le travail non commité est
// abandonné (un rebase, une fusion ou un picorage arrêtés au milieu sont défaits, les changements suivis annulés : jamais de
// `clean`, les fichiers non suivis ne changent rien à l'état du clone), pour que l'exécuteur libéré accepte la mission suivante
// au lieu d'être lu `unknown`. Ce qui est commité est copié dans le miroir d'équipe si c'est possible (sauf quand la copie
// vient d'échouer, ou que l'instance ne répond pas). Au mieux : chaque pas qui échoue est laissé, la libération suit.
async function salvageStoppedClone(d: ApiDeps, ctx: Context, to: string, lost: StopLoss): Promise<void> {
  const m = readHeld(await configRead(ctx, to, MISSION_KEY, { timeoutMs: INCUS_MS }));
  if (m === null || m === "unreadable" || readsOnly(m.kind)) return;
  const git = gitIn(ctx, to, m.repository);
  for (const argv of [["rebase", "--abort"], ["merge", "--abort"], ["cherry-pick", "--abort"], ["reset", "--hard"]]) {
    await git(GIT_MS, ...argv).catch((e: unknown) => { if (!(e instanceof ForgeError)) throw e; });
  }
  forgetCloneStates(to);
  if (lost === "copy-failed" || lost === "silent") return;
  await publishHeldWork(ctx, to).catch((e: unknown) => { if (!(e instanceof ForgeError)) throw e; });
}

// Le compte rendu d'étape que l'agent a rendu depuis la marque (le plus récent), ou null.
function interimOf(d: ApiDeps, to: string, mark: Stopping): string | null {
  d.journal.refresh();
  const since = Date.parse(mark.at);
  const e = d.journal.entries().filter((x) => x.op === "interim" && x.caller === to && x.outcome === "ok" && x.text !== null && Date.parse(x.time) >= since).at(-1);
  return e?.text ?? null;
}

// Le rendu d'un compte rendu d'étape par l'agent de l'exécuteur marqué « en arrêt » (verbe `interim`, sa socket seule).
// Sous la file et le verrou, comme la libération : un rendu n'arrive jamais au milieu d'elle. Un seul par arrêt ;
// l'échéance est celle de l'hôte (celle de la marque), l'agent ne la prolonge pas : après elle, ou après la libération,
// le rendu est refusé. Rien n'est copié ni commité ici : le commit de travail en cours reste à l'hôte.
async function interimReport(d: ApiDeps, caller: ProjectMember, req: { op: "interim"; report: string }): Promise<Outcome> {
  const m = readHeld(await configRead(d.ctx, caller.name, MISSION_KEY, { timeoutMs: INCUS_MS }));
  if (m === null) throw new ForgeError(`${caller.name} holds no mission: there is no interim report to give`);
  if (m === "unreadable") throw new ForgeError(`${caller.name}'s mission key is unreadable: ask for it to be released`);
  const mark = readStop(await configRead(d.ctx, caller.name, STOP_KEY, { timeoutMs: INCUS_MS }));
  if (mark === null) throw new ForgeError("forge is not stopping your mission: end it with forge-team done (or ask, or no-object)");
  if (d.now().getTime() > Date.parse(mark.at) + (d.stopWaitMs ?? STOP_WAIT_MS)) {
    throw new ForgeError("the time forge gave to stop this mission has passed: the interim report is refused; forge keeps your work and writes the report itself");
  }
  if (interimOf(d, caller.name, mark) !== null) throw new ForgeError("the interim report of this stop was already given");
  const entry = d.journal.append(entryFields(caller, req, "ok", null, m), d.now());
  return { entry, reply: (id) => ({ ok: true, id }) };
}

async function publishHeldWork(ctx: Context, to: string): Promise<void> {
  const m = readHeld(await configRead(ctx, to, MISSION_KEY, { timeoutMs: INCUS_MS }));
  if (m === "unreadable") throw new ForgeError(`${to}'s mission key is unreadable: forge cannot tell which commits to keep; release it by hand`);
  if (m === null || readsOnly(m.kind)) return;
  const git = gitIn(ctx, to, m.repository);
  const stacked = m.base.startsWith("agent/");
  // Le fetch ne sert qu'à compter ; son échec ne fait pas renoncer à la copie, qui est la protection.
  const fetched = (await git(FETCH_MS, "fetch", stacked ? "team" : "origin")).code === 0;
  const from = stacked ? `team/${m.base}` : m.base;
  const count = await git(GIT_MS, "rev-list", "--count", `${from}..${m.branch}`);
  if (fetched && count.code === 0 && !(Number.parseInt(count.stdout.trim(), 10) > 0)) return;
  await copyHeldBranch(ctx, to, m);
  await recordPublished(ctx, git, m);
}

// T-154 : la copie d'une branche tenue (une question, un arrêt avec publication, `release --publish`). Pour une mission de
// replacement, le rendu en cours de route n'est jamais jugé : il ne devient donc pas la « branche d'avant » du contrôle de
// `done`. La première copie note la pointe du miroir et la base de la fiche d'avant la mission (`replacing`) ; les suivantes
// la gardent tant que la branche du miroir est celle que la mission y a posée. Une pointe que le miroir ne rend pas se refuse :
// sans elle, le contrôle de `done` ne saurait plus d'où il part.
async function copyHeldBranch(ctx: Context, executor: string, m: HeldMission): Promise<void> {
  if (m.kind !== "rebase") return copyToTeamMirror(ctx, executor, m.repository, m.branch);
  const team = repoTeamMirror(m.repository);
  const before = await mirrorTip(ctx, team, `refs/heads/${m.branch}`);
  const record = branchRecord(m.repository, m.branch);
  const kept = record?.replacing ?? null;
  const reference = kept !== null && before !== null && kept.published === before
    ? kept : { tip: before, builtOn: record?.builtOn ?? null, published: before ?? "" };
  await copyToTeamMirror(ctx, executor, m.repository, m.branch);
  const after = await mirrorTip(ctx, team, `refs/heads/${m.branch}`);
  if (after === null || !SHA.test(after)) throw new ForgeError(`${m.branch} could not be read in the team mirror after the copy`);
  setReplacing(m.repository, m.branch, { ...reference, published: after });
}

// Le contrat de `session` (orchestrator/host.ts) : `none` seulement pour un
// container démarré dont hc répond, sans terminal ; arrêté, ou hc injoignable,
// c'est `unknown`. après un not_found, `hc ls` confirme que le core
// répond toujours avant de déclarer l’exécuteur libre ou perdu ; passé le
// délai, `unknown`, jamais `lost` (une panne passagère ne déclenche pas de
// reprise). Une mission tenue sans terminal est `lost`, que l'orchestrateur
// reprend. Un exécuteur libre dont un clone a des changements suivis (ou ne
// répond pas) est `unknown` : il refuserait toute mission, l'orchestrateur ne
// lui en donne pas, et `forge team status` le dit à l'humain.
// `hc ls` répond `{"hidden_finished": n, "terminals": [...]}` (vu sur hc, le
// 5 décembre 2026) : vrai si le terminal de l'agent y est, par son nom ; null
// pour une réponse d'une autre forme, qu'on ne tranche pas.
function agentListed(stdout: string): boolean | null {
  try {
    const v = JSON.parse(stdout) as { terminals?: unknown };
    if (!Array.isArray(v.terminals)) return null;
    return v.terminals.some((t) => typeof t === "object" && t !== null &&
      ((t as { name?: unknown }).name === SESSION || (t as { id?: unknown }).id === SESSION));
  } catch {
    return null;
  }
}

async function executorSession(ctx: Context, p: ProjectConfig, name: string, running: boolean, holds: boolean): Promise<SessionState> {
  if (!running) return "unknown";
  const info = await sessionInfo(ctx, name, STATUS_MS);
  let state = info.state;
  // Une session arrêtée sur une erreur de l'agent (T-78) : l'orchestrateur la relance, puis la libère.
  if (info.errored && holds) return "error";
  if (state === "none") {
    const ls = await ctx.exec(hcArgv(name, ["ls"]), { timeoutMs: STATUS_MS, maxOutputBytes: INSTANCE_OUTPUT_MAX });
    if (ls.timedOut || ls.code !== 0) return "unknown";
    // Le terminal de l'agent encore listé : un `hc get` en échec passager,
    // jamais une session perdue (#190, point 10).
    if (agentListed(ls.stdout) !== false) return "unknown";
    state = holds ? "lost" : "none";
  }
  if (holds || state === "unknown") return state;
  const clones = await cloneStates(ctx, name, p);
  return clones.every((c) => c.state === "clean") ? state : "unknown";
}

// Les deux refus propres à l'hôte du verbe `replace` : une branche qu'un
// exécuteur tient (un replacement sous lui lui ferait perdre son travail, ou le
// ferait diverger), et une base qui n'est pas celle que la fiche de la branche
// note (la branche ne se replace que sur sa base). Une clé de mission abîmée
// cache ce qu'un exécuteur tient : refus aussi. Sans fiche, rien ne se refuse
// ici : le replacement répond lui-même `no-base-record`.
export function refuseReplace(
  req: { repository: string; branch: string; base: string },
  holders: { name: string; held: HeldMission | null | "unreadable" }[],
  record: { base: string } | null,
  bottomMerged = false,
  // La raison que l'épreuve a donnée de la branche du dessous (T-220), dite dans le refus.
  why: string | null = null,
): void {
  for (const { name, held } of holders) {
    if (held === "unreadable") throw new ForgeError(`replace ${req.branch}: ${name} has an unreadable mission key: release it first`);
    if (held !== null && held.repository === req.repository && held.branch === req.branch) {
      throw new ForgeError(`replace ${req.branch}: ${name} holds ${held.subtask}, on this branch`);
    }
  }
  // Une base autre que la note n'est acceptée que si le socle noté (la branche du bas) est prouvé fusionné dans
  // elle : le replacement de la suite sur `origin/<b>` après la fusion du bas (T-65).
  if (record !== null && record.base !== req.base && !bottomMerged) {
    const message = `replace ${req.branch}: its base is ${record.base}, not ${req.base}${why === null ? "" : ` (${record.base} is not proven merged: ${why})`}`;
    // La branche du dessous n'est pas (encore) prouvée dans `origin/<b>` : un refus que l'orchestrateur attend (il ne
    // part pas chez un agent). Toute autre base demandée reste un refus ordinaire.
    throw record.base.startsWith("agent/") && req.base.startsWith("origin/")
      ? new CodedRefusal(`${message} (its bottom branch is not proven merged yet)`, BASE_NOT_MERGED) : new ForgeError(message);
  }
}

// Les exécuteurs en parallèle : le délai de l'orchestrateur (30 s) borne la
// réponse entière, pas celle d'un seul.
// Une liste en échec est un refus : jamais « tous libres » (#190, point 4).
// L'exécuteur dont la mission change en ce moment (le verrou le nomme) est
// `unknown` : sa session est en train d'être remplacée, rien ne doit la
// reprendre (#190, point 11).
// T-184 : un exécuteur en reconstruction (retiré, ou en création) se lit `unknown` : jamais libre, aucune mission, aucune reprise. Avec `marks`
// (un orchestrateur qui annonce la lecture, REBUILD_CAPABILITY), `redo` le dit : `rebuilding`, ou `marked` (à refaire, quelle qu'en soit la
// raison : le script a changé, ou l'orchestrateur l'a demandé). `ci` (T-189, CI_STATE_CAPABILITY) : `ci` de chaque exécuteur qui fait un passage de CI (sa marque).
// `onRedoFree` : un exécuteur marqué est libre à cet instant, la file le refait.
async function status(
  ctx: Context, p: ProjectConfig, onStopping?: (name: string, mark: Stopping) => void, opts: { marks?: boolean; ci?: boolean; pause?: boolean; onRedoFree?: () => void } = {},
): Promise<ExecutorStatus[]> {
  const instances = await listInstancesOrFail(ctx, { timeoutMs: LIST_MS });
  const changing = missionChangeTarget();
  const rows = await Promise.all(executors(p).map(async (m): Promise<ExecutorStatus> => {
    const inst = instances.find((i) => i.name === m.name);
    const mission = readHeld(inst?.config[MISSION_KEY]);
    if (rebuildOf(m.name, inst) !== null) return { name: m.name, mission: null, session: "unknown", ...(opts.marks ? { redo: "rebuilding" as const } : {}) };
    if (mission === "unreadable") {
      // Ni libre ni reprenable : `unknown`, et l'humain est prévenu.
      ctx.err(`WARNING: ${m.name} has an unreadable ${MISSION_KEY}: release it.`);
      return { name: m.name, mission: null, session: "unknown" };
    }
    if (m.name === changing) return { name: m.name, mission, session: "unknown" };
    const running = inst?.status === "Running";
    // Une mission en arrêt (stop.ts) : rien ne la reprend ni ne lui confie rien, comme pour une pause.
    const stopping = mission === null ? null : readStop(inst?.config[STOP_KEY]);
    if (stopping !== null) {
      onStopping?.(m.name, stopping);
      return { name: m.name, mission, session: "paused" };
    }
    // En pause : ni libre, ni perdu ; rien ne le reprend que forge team resume.
    if (pausedFor(inst?.config, mission !== null, running)) return { name: m.name, mission, session: "paused" };
    return { name: m.name, mission, session: await executorSession(ctx, p, m.name, running, mission !== null) };
  }));
  // T-183 : l'exécuteur écarté parce qu'il perd ses missions, tel que l'hôte le garde (sa marque, ou le fichier de l'exécuteur refait).
  return rows.map((row) => {
    const inst = instances.find((i) => i.name === row.name);
    const mark = prepareMark(inst?.config);
    const aside = asideOf(row.name, mark)?.state;
    const asideShown = aside === undefined ? row : { ...row, aside };
    // T-189 : le passage de CI, tel que la marque de l'hôte le dit (champ à part de `redo`, demandé par `ci`).
    const pass = opts.ci && row.redo === undefined ? ciBusy(inst?.config[CI_KEY], Date.now()) : null;
    const ciShown = pass === null ? asideShown : { ...asideShown, ci: ciPassOf(pass) };
    // T-223 : la pause faite, telle que la marque la dit (lectures de pause-marks.ts : propriétaire et date ramenés à une forme fermée). Ni la pause
    // seulement demandée (DRAIN_KEY) ni l'arrêt d'une mission (STOP_KEY) : aucun des deux n'a de marque PAUSED_KEY.
    const paused = opts.pause && row.redo === undefined ? readPaused(inst?.config[PAUSED_KEY]) : null;
    const shown = paused === null ? ciShown : { ...ciShown, pause: { by: paused.by, since: paused.at } };
    if (row.redo !== undefined || mark === null || mark === "unreadable" || mark.state !== "redo") return shown;
    // À refaire : libre, la file le prend tout de suite ; qu'il tienne du travail ou non, il ne reçoit rien (assign le refuse).
    if (inst !== undefined && row.mission === null && ciBusy(inst.config[CI_KEY], Date.now()) === null && !pauseMarked(inst.config)) opts.onRedoFree?.();
    return opts.marks ? { ...shown, redo: "marked" as const } : shown;
  });
}

// Pour chaque branche, sur l'hôte et sans toucher un container : elle doit être
// dans le miroir d'équipe ; la pointe de sa base se lit dans le miroir
// d'origine (`origin/<b>`) ou d'équipe (`agent/<x>`) ; elle est à jour quand sa
// fiche dit qu'elle était posée sur cette pointe. Lu à chaque tour, comme
// `events` : aucune ligne au journal.
// La pointe d'une réf dans un miroir de l'hôte, par le git de l'hôte : null si
// elle n'y est pas.
export async function mirrorTip(ctx: Context, mirror: string, ref: string): Promise<string | null> {
  const r = await ctx.exec(["git", `--git-dir=${mirror}`, "rev-parse", "--verify", "--quiet", ref],
    { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: GIT_MS });
  if (r.timedOut) throw new ForgeError(`git rev-parse in ${mirror} timed out after ${GIT_MS / 1000} s`);
  return r.code === 0 ? r.stdout.trim() : null;
}

// Ceux de `oids` qui sont ancêtres de `ref` (ou `ref` elle-même) dans le miroir ; un objet que le miroir n'a pas
// n'y est pas.
export async function mirrorContains(ctx: Context, mirror: string, ref: string, oids: string[]): Promise<string[]> {
  const held: string[] = [];
  for (const oid of oids) {
    const r = await ctx.exec(["git", `--git-dir=${mirror}`, "merge-base", "--is-ancestor", oid, ref],
      { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: GIT_MS });
    if (r.timedOut) throw new ForgeError(`git merge-base in ${mirror} timed out after ${GIT_MS / 1000} s`);
    if (r.code === 0) held.push(oid);
  }
  return held;
}

// La fusion d'essai du haut d'une pile avec la pointe de sa base (décision 48),
// dans le miroir des agents, les objets du miroir d'origine en alternates, et
// les objets qu'elle écrit dans un dossier temporaire : aucun miroir que lit un
// container ne change. 0 : propre ; 1 : conflit ; autre chose : ni l'un ni l'autre.
// `mergeBase` : ce que le rebase rejouerait (le `builtOn` de la branche), quand
// c'est un ancêtre du haut. Sans lui, git prendrait la base commune : après le
// squash (ou la re-signature) de la PR du bas, le haut garde les commits
// d'origine de la branche fusionnée, que git rejouerait contre la base, en un
// faux conflit (relecture finale de la PR 222).
export async function trialMerge(
  ctx: Context, repository: string, baseTip: string, topTip: string, label: string, mergeBase: string | null = null,
): Promise<"clean" | "conflict"> {
  const team = repoTeamMirror(repository);
  const objects = mkdtempSync(join(tmpdir(), "forge-merge-"));
  const env = {
    GIT_TERMINAL_PROMPT: "0", GIT_OBJECT_DIRECTORY: objects,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: `${join(team, "objects")}:${join(repoOriginMirror(repository), "objects")}`,
  };
  try {
    let from: string[] = [];
    if (mergeBase !== null) {
      const a = await ctx.exec(["git", `--git-dir=${team}`, "merge-base", "--is-ancestor", mergeBase, topTip], { cwd: HOST_GIT_CWD, timeoutMs: GIT_MS, env });
      if (a.code === 0) from = [`--merge-base=${mergeBase}`];
    }
    const r = await ctx.exec(["git", `--git-dir=${team}`, "merge-tree", "--write-tree", "--no-messages", ...from, baseTip, topTip], {
      cwd: HOST_GIT_CWD, timeoutMs: GIT_MS, env,
    });
    if (r.timedOut) throw new ForgeError(`cannot try the merge of ${label}: git merge-tree timed out after ${GIT_MS / 1000} s`);
    if (r.code === 0) return "clean";
    if (r.code === 1) return "conflict";
    throw new ForgeError(`cannot try the merge of ${label}: ${r.stderr.trim() || `git merge-tree exited with code ${r.code}`}`);
  } finally {
    rmSync(objects, { recursive: true, force: true });
  }
}

// L'état de chaque branche d'une pile. Sur une base de la pile (agent/…) :
// `current` comme avant, la pointe de la base est celle sur laquelle la branche
// est posée. Sur `origin/<b>` : `behind` si la base a bougé ; la branche ne doit
// être rebasée que si le haut de sa pile entre en conflit avec la base.
export async function stackStates(ctx: Context, branches: StackBranch[]): Promise<StackState[]> {
  const tip = (mirror: string, ref: string) => mirrorTip(ctx, mirror, ref);
  const out: StackState[] = [];
  for (const b of branches) {
    const team = repoTeamMirror(b.repository);
    const branchTip = await tip(team, `refs/heads/${b.branch}`);
    if (branchTip === null) {
      throw new ForgeError(`${b.branch} is not in the team mirror of ${b.repository}`);
    }
    const record = branchRecord(b.repository, b.branch);
    const builtOn = record?.builtOn ?? null;
    if (!b.base.startsWith("origin/")) {
      const baseTip = await tip(team, `refs/heads/${b.base}`);
      if (b.fromTicket === true && builtOn !== null && baseTip !== null && baseTip !== builtOn) {
        // La base est le sommet d'un autre ticket (T-23) : elle a avancé. Replacer seulement si elle a été
        // réécrite (builtOn n'en est plus un ancêtre) ou si la fusion d'essai entre en conflit.
        // Le sommet de la pile attendue de ce ticket (pas sa première branche) : c'est lui qui sera livré.
        const own = await tip(team, `refs/heads/${b.top ?? b.branch}`);
        const a = await ctx.exec(["git", `--git-dir=${team}`, "merge-base", "--is-ancestor", builtOn, baseTip], { cwd: HOST_GIT_CWD, timeoutMs: GIT_MS });
        let clean = false;
        if (a.code === 0 && own !== null) clean = (await trialMerge(ctx, b.repository, baseTip, own, `${b.top ?? b.branch} with ${b.base}`, builtOn)) === "clean";
        out.push({ branch: b.branch, current: clean, builtOn, behind: true, tip: branchTip });
        continue;
      }
      out.push({ branch: b.branch, current: builtOn !== null && baseTip !== null && baseTip === builtOn, builtOn, behind: false, tip: branchTip });
      continue;
    }
    const label = `${b.branch} with ${b.base}`;
    const baseTip = await tip(repoOriginMirror(b.repository), `refs/heads/${b.base.slice("origin/".length)}`);
    if (baseTip === null) throw new ForgeError(`cannot try the merge of ${label}: ${b.base} is not in the origin mirror`);
    const behind = builtOn !== baseTip;
    if (!behind) {
      out.push({ branch: b.branch, current: true, builtOn, behind, tip: branchTip });
      continue;
    }
    // Une branche dont la pointe est dans la branche par défaut est fusionnée (l'ascendance, pas la comparaison
    // de changements) : il n'y a rien à replacer, ni à rendre à un agent.
    const own = await tip(team, `refs/heads/${b.branch}`);
    if (own !== null && (await ctx.exec(["git", `--git-dir=${repoOriginMirror(b.repository)}`, "merge-base", "--is-ancestor", own, baseTip],
      { cwd: HOST_GIT_CWD, timeoutMs: GIT_MS })).code === 0) {
      out.push({ branch: b.branch, current: true, builtOn, behind, tip: branchTip });
      continue;
    }
    const topRef = b.top ?? b.branch;
    const topTip = await tip(team, `refs/heads/${topRef}`);
    if (topTip === null) throw new ForgeError(`cannot try the merge of ${label}: ${topRef} is not in the team mirror`);
    let clean = record?.clean?.base === baseTip && record.clean.top === topTip;
    if (!clean) {
      clean = (await trialMerge(ctx, b.repository, baseTip, topTip, label, builtOn)) === "clean";
      if (clean) setClean(b.repository, b.branch, { base: baseTip, top: topTip });
    }
    out.push({ branch: b.branch, current: clean, builtOn, behind, tip: branchTip });
  }
  return out;
}

// Ce qui est arrivé sur la base d'une pile depuis `since`, contre ce que la pile change (T-56). Lecture seule,
// dans le miroir des agents (les objets de l'origine en alternates, rien n'y est écrit) : la pointe de la
// base, son avance depuis `since` (un ancêtre : la base a seulement avancé), puis deux listes de chemins
// dont seule l'intersection sort. Ce que la pile change se compte depuis le dernier ancêtre commun de
// `since` et du haut : le code du ticket, pas ce que la base a apporté. Sans commit arrivé, aucune liste n'est lue.
// Une liste trop longue pour être lue, ou un git qui échoue, est une erreur : rien ne se conclut.
export async function arrivedSince(
  ctx: Context, req: { repository: string; base: string; top: string; since: string },
): Promise<Arrived> {
  const { tip, top, git, names } = await readingOf(ctx, req.repository, req.base, req.top, "what arrived");
  const none: Arrived = { tip, advanced: false, commits: 0, files: 0, sharedCount: 0, shared: [] };
  if (tip === req.since) return { ...none, advanced: true };
  // Un point que le miroir n'a plus, ou qui n'est pas un ancêtre : la base a été réécrite, pas seulement avancée.
  const ancestor = await git("merge-base --is-ancestor", "merge-base", "--is-ancestor", req.since, tip);
  // 1 : pas un ancêtre (ou un objet que le miroir n'a plus) ; toute autre sortie est une panne, pas un verdict.
  if (ancestor.code === 1 || ancestor.code === 128) return none;
  if (ancestor.code !== 0) throw new ForgeError(`cannot read what arrived: git merge-base exited with code ${ancestor.code}`);
  const commits = Number.parseInt((await git("rev-list", "rev-list", "--count", `${req.since}..${tip}`)).stdout.trim(), 10);
  const common = await git("merge-base", "merge-base", req.since, top);
  // Sans ancêtre commun lisible, on ne sait pas ce que la pile change : une erreur, jamais « rien en commun »
  // (le ticket resterait noté vérifié sur une panne).
  if (common.code !== 0 || !SHA.test(common.stdout.trim())) throw new ForgeError(`cannot read what arrived: git merge-base exited with code ${common.code} for ${req.since} and ${req.top}`);
  const arrived = await names(req.since, tip);
  const own = await names(common.stdout.trim(), top);
  const shared = [...arrived].filter((f) => own.has(f)).sort();
  return {
    tip, advanced: true, commits: Number.isInteger(commits) ? commits : 0, files: arrived.size,
    sharedCount: shared.length, shared: shared.slice(0, ARRIVED_SHARED_MAX),
  };
}

// Les fichiers qu'une pile change en commun avec d'autres piles ouvertes du même dépôt (T-56, la ligne du compte
// rendu de relecture) : même calcul que `arrivedSince`, entre deux piles. Ce qu'une pile change se compte depuis
// le dernier ancêtre commun de la base et de son haut. Lecture seule ; une pile dont la branche n'est pas dans
// le miroir d'équipe n'est pas comptée (elle n'a rien de lisible), au lieu de faire échouer les autres.
export async function overlapWith(
  ctx: Context, req: { repository: string; base: string; top: string; others: string[] },
): Promise<Overlap[]> {
  const { tip, git, names, team } = await readingOf(ctx, req.repository, req.base, req.top, "what stacks share");
  const own = async (branch: string): Promise<Set<string> | null> => {
    const at = await mirrorTip(ctx, team, `refs/heads/${branch}`);
    if (at === null) return null;
    const common = await git("merge-base", "merge-base", tip, at);
    if (common.code !== 0 || !SHA.test(common.stdout.trim())) return null;
    return names(common.stdout.trim(), at);
  };
  const mine = await own(req.top);
  if (mine === null) return [];
  const out: Overlap[] = [];
  for (const other of req.others) {
    const theirs = await own(other);
    if (theirs === null) continue;
    const shared = [...mine].filter((f) => theirs.has(f)).sort();
    if (shared.length > 0) out.push({ top: other, sharedCount: shared.length, shared: shared.slice(0, ARRIVED_SHARED_MAX) });
  }
  return out;
}

// Ce que les deux lectures ci-dessus partagent : la pointe de la base, celle du haut de la pile, et git en
// lecture seule dans le miroir d'équipe (les objets de l'origine en alternates), avec ses bornes de temps et de taille.
async function readingOf(ctx: Context, repository: string, base: string, topBranch: string, what: string) {
  const team = repoTeamMirror(repository);
  const origin = repoOriginMirror(repository);
  const fromOrigin = base.startsWith("origin/");
  const tip = await mirrorTip(ctx, fromOrigin ? origin : team, `refs/heads/${fromOrigin ? base.slice("origin/".length) : base}`);
  if (tip === null) throw new ForgeError(`cannot read ${what}: ${base} is not in the ${fromOrigin ? "origin" : "team"} mirror of ${repository}`);
  const top = await mirrorTip(ctx, team, `refs/heads/${topBranch}`);
  if (top === null) throw new ForgeError(`cannot read ${what}: ${topBranch} is not in the team mirror of ${repository}`);
  const env = { GIT_TERMINAL_PROMPT: "0", GIT_ALTERNATE_OBJECT_DIRECTORIES: join(origin, "objects") };
  const git = async (label: string, ...args: string[]) => {
    const r = await ctx.exec(["git", `--git-dir=${team}`, ...args], { cwd: HOST_GIT_CWD, env, timeoutMs: GIT_MS, maxOutputBytes: ARRIVED_OUTPUT_MAX });
    if (r.timedOut) throw new ForgeError(`cannot read ${what}: git ${label} timed out after ${GIT_MS / 1000} s`);
    if (r.tooLarge) throw new ForgeError(`cannot read ${what}: git ${label} printed more than ${ARRIVED_OUTPUT_MAX} bytes`);
    return r;
  };
  const names = async (a: string, b: string): Promise<Set<string>> => {
    const r = await git("diff", "diff", "--name-only", "--no-renames", "-z", a, b);
    if (r.code !== 0) throw new ForgeError(`cannot read ${what}: git diff exited with code ${r.code}`);
    return new Set(r.stdout.split("\0").filter((x) => x !== ""));
  };
  return { tip, top, team, git, names };
}
// De combien de commits la base d'une pile a avancé depuis le commit sur lequel sa première branche est posée (ce que la
// dernière QA a testé), pour `forge ship` (T-56). Lecture seule ; null quand rien ne se dit : une base qui n'est pas
// `origin/<b>`, une branche sans fiche, une base réécrite, un git qui échoue. Jamais une raison de refuser.
export async function commitsBehind(ctx: Context, repository: string, base: string, branch: string): Promise<number | null> {
  if (!base.startsWith("origin/")) return null;
  try {
    const builtOn = branchRecord(repository, branch)?.builtOn ?? null;
    if (builtOn === null) return null;
    const { tip, git } = await readingOf(ctx, repository, base, branch, "how far behind the base is");
    if (tip === builtOn) return 0;
    if ((await git("merge-base --is-ancestor", "merge-base", "--is-ancestor", builtOn, tip)).code !== 0) return null;
    const n = Number.parseInt((await git("rev-list", "rev-list", "--count", `${builtOn}..${tip}`)).stdout.trim(), 10);
    return Number.isInteger(n) ? n : null;
  } catch (e) {
    if (e instanceof ForgeError) return null;
    throw e;
  }
}
const ARRIVED_OUTPUT_MAX = 4 * 1024 * 1024;

// Les `done` et les `ask` acceptés d'id > after, par id croissant ; `last` est
// le plus grand id du journal (0 s'il est vide), lu dans le même instant.
function events(d: ApiDeps, after: number): Outcome {
  d.journal.refresh();
  const entries = d.journal.entries();
  const last = entries.reduce((max, e) => Math.max(max, e.id), 0);
  const list: HostEvent[] = entries
    .filter((e) => (e.op === "done" || e.op === "ask" || e.op === "no-object" || e.op === "stopped") && e.outcome === "ok" && e.id > after && e.mission !== undefined)
    .sort((a, b) => a.id - b.id)
    .map((e): HostEvent => {
      const base = { id: e.id, executor: e.caller, ticket: e.mission!.ticket, subtask: e.mission!.subtask };
      // Une ligne écrite par la partie 2 n'a pas d'autre genre que `dev`.
      const mission: MissionKind = (e.mission!.kind as MissionKind | undefined) ?? "dev";
      if (e.op === "stopped") {
        const reason = isStopReason(e.summary) ? e.summary : null;
        return { ...base, kind: "stopped", report: e.text ?? "", agentReported: e.interim === true, reason, mission, ...(isStopLoss(e.lost) && { lost: e.lost }) };
      }
      if (e.op === "no-object") return { ...base, kind: "no-object", text: e.text ?? "", mission };
      if (e.op === "ask") return { ...base, kind: "ask", text: e.text ?? "", recommended: e.recommended ?? null, ...(e.type === undefined ? {} : { type: e.type }), mission };
      return { ...base, kind: "done", branch: e.mission!.branch, report: e.text ?? null, mission, qa: e.qa ?? null, ...(e.consolidation === undefined ? {} : { consolidation: e.consolidation }), ...(e.noCommit === true ? { noCommit: true } : {}), ...(e.questions === undefined ? {} : { questions: e.questions }), ...(e.onTop === undefined ? {} : { onTop: e.onTop }) };
    });
  return { reply: () => ({ ok: true, events: list, last }), quiet: true };
}

// `done`, `ask` et `no-object` rendent la mission : une mission tenue, des clones sans
// changements suivis, la branche copiée dans le miroir d'équipe du dépôt ;
// puis la ligne du journal, dont l'id est celui de l'évènement. `done` exige
// au moins un commit au-delà de la base ; `ask` (décision 35 : une question
// pour l'humain, avec le travail en cours) l'accepte sans commit, et ne copie
// alors rien ; `no-object` (T-48 : rien à changer, la raison est le texte)
// aussi, sans rien copier. L'hôte ne libère pas l'exécuteur : l'orchestrateur le fait. Les clones
// sont lus comme `status` les lit (tous, pas seulement celui de la mission) :
// un done accepté sur un clone sale libérerait un exécuteur que `status` dit
// ensuite `unknown`, et qui ne recevrait plus de mission.
// T-181 : une image que la QA tenue dépose avec son dossier. Jugée par l'hôte seul (captures.ts) ; un refus est une réponse, jamais
// une erreur de la mission : le verdict ne dépend d'aucune image. Rien n'est journalisé de l'image (ni ses octets, ni son étiquette).
async function receiveCapture(d: ApiDeps, caller: ProjectMember, req: { op: "capture"; data: unknown; label: unknown; fresh: boolean }): Promise<Outcome> {
  const m = readHeld(await configRead(d.ctx, caller.name, MISSION_KEY, { timeoutMs: INCUS_MS }));
  if (m === null) throw new ForgeError(`${caller.name} holds no mission: there is nothing to attach an image to`);
  if (m === "unreadable") throw new ForgeError(`${caller.name}'s mission key is unreadable: ask for it to be released`);
  if (m.kind !== "qa") throw new ForgeError("capture: images go with a QA mission only (a development mission names its captures in its report, as paths)");
  let stored: Stored;
  try {
    stored = storeCapture(d.captures ?? capturesRoot(), m.ticket, req);
  } catch (e) {
    d.ctx.err(`forge api: ${caller.name}: capture not kept: ${e instanceof Error ? e.message : String(e)}`);
    stored = { ok: false, reason: "the host could not keep the image" };
  }
  return { quiet: true, reply: () => stored.ok ? { ok: true, capture: stored.id } : { ok: false, error: `image refused: ${stored.reason}` } };
}

async function handBack(
  d: ApiDeps, caller: ProjectMember,
  req: { op: "done"; report: string | null; qa: unknown; notebook?: unknown; noCommit?: boolean; questions?: ResearchQuestion[]; captures?: unknown } | { op: "ask"; text: string; recommended: string | null; type?: QuestionType } | { op: "no-object"; text: string },
): Promise<Outcome> {
  const { ctx } = d;
  const again = req.op === "done" ? "report done again" : req.op === "ask" ? "ask again" : "return it again";
  const m = readHeld(await configRead(ctx, caller.name, MISSION_KEY, { timeoutMs: INCUS_MS }));
  if (m === null) {
    throw new ForgeError(`${caller.name} holds no mission: there is nothing to ${req.op === "done" ? "report done" : req.op === "ask" ? "ask about" : "return"}`);
  }
  if (m === "unreadable") throw new ForgeError(`${caller.name}'s mission key is unreadable: ask for it to be released`);
  requireReport(m.kind, req);
  if (req.op === "done" && req.questions !== undefined) checkQuestionsMission(m);
  const noCommit = req.op === "done" && req.noCommit === true;
  if (noCommit) checkNoCommit(m, req.report);
  // Une QA n'a pas de sous-tâche à rendre sans objet : son doute passe par `ask`, son verdict par `done`.
  if (req.op === "no-object" && m.kind === "qa") throw new ForgeError("a QA mission is not returned as without object: end it with forge-team done --qa-report-file");
  // Un examen (T-56) rend un verdict, jamais une question ni un « sans objet » : un doute y est « à replacer ».
  if (m.kind === "recheck" && req.op !== "done") throw new ForgeError("a recheck mission ends with forge-team done (a doubt is a verdict: replace), never ask or no-object");
  // Une consolidation n'a que deux issues, son résultat (`done`) ou « je n'ai pas pu » (`no-object`) : jamais une question.
  if (m.kind === "consolidate" && req.op === "ask") throw new ForgeError("a consolidate mission asks nothing: end it with forge-team done --notebook-file <file>, or forge-team no-object (the reason on stdin) when you could not");
  // Le résultat d'une consolidation, vérifié contre ce que la mission a reçu avant tout git : refusé en entier au moindre écart.
  let consolidation: ConsolidationResult | undefined;
  if (req.op === "done" && m.kind === "consolidate") {
    consolidation = await checkedConsolidation(d, caller.name, req.notebook);
  } else if (req.op === "done" && req.notebook !== undefined && req.notebook !== null) {
    throw new ForgeError("this is not a consolidate mission");
  }
  // Le compte rendu d'une QA, validé contre la mission tenue avant tout git.
  let qa: QaReport | undefined;
  if (req.op === "done" && m.kind === "qa") {
    if (req.qa === null) throw new ForgeError("a QA mission ends with forge-team done --qa-report-file <file>");
    // Le dernier essai est une marque de la mission que l'hôte a posée ; la lire d'un rapport ne la donnerait jamais.
    const lastTry = (await configRead(d.ctx, caller.name, QA_LAST_TRY_KEY, { timeoutMs: INCUS_MS })) === "1";
    // T-155 : de même la mission courte (le dossier d'un ticket accepté plus tôt) : sans verdict, sans rien à couvrir ni à livrer d'obligatoire.
    const dossierOnly = (await configRead(d.ctx, caller.name, QA_DOSSIER_ONLY_KEY, { timeoutMs: INCUS_MS })) === "1";
    qa = dossierOnly ? parseDossierReport(req.qa, m.ticket, d.secrets) : parseQaReport(req.qa, m.ticket, d.secrets, lastTry);
    await checkNoInterface(d, m, req.captures);
    // Un ok sans le texte d'une sous-tâche de la pile est refusé ici, avec la sous-tâche nommée :
    // l'agent complète et redépose, sans que la QA soit rejouée.
    if (qa.verdict === "ok" && qa.dossierOnly !== true) {
      let ships: unknown;
      try { ships = JSON.parse(await configRead(d.ctx, caller.name, QA_SHIPS_KEY, { timeoutMs: INCUS_MS }) || "null"); } catch { ships = null; }
      if (!Array.isArray(ships) || !ships.every((x) => typeof x === "string")) {
        // Pile inconnue (mission d'avant `ships`) : un ok porte au moins un texte, comme avant.
        if ((qa.prs ?? []).length === 0) throw new ForgeError("done: qa.prs: an ok report carries the pull request text of each sub-task to ship: none given; give the title and the description of each sub-task to ship with forge-team done --pr-texts-file <file>");
      } else {
        // Une pile vide (tout est fusionné) n'attend aucun texte.
        const missing = (ships as string[]).filter((id) => !(qa!.prs ?? []).some((t) => t.subtask === id));
        if (missing.length > 0) {
          throw new ForgeError(`done: qa.prs: the pull request text of ${missing.join(", ")} is missing: give its title and description (forge-team done --pr-texts-file), then report done again`);
        }
      }
    }
    // Un ok couvre le sommet de la pile : le miroir d'équipe le porte, l'hôte compare (T-52).
    const top = qa.verdict === "ok" ? await mirrorTip(ctx, repoTeamMirror(m.repository), `refs/heads/${m.branch}`) : null;
    if (qa.verdict === "ok" && qa.dossierOnly !== true) checkCovered(qa, top, m.branch);
    // T-156 : la visite guidée, contrôlée contre le dépôt par l'hôte ; elle revient à la QA deux fois au plus, puis elle est complétée.
    if (qa.verdict === "ok" && qa.dossierOnly !== true) {
      const kept = await checkedTour(d, caller.name, m, (req.qa as Record<string, unknown>).tour, top!);
      if (kept.tour !== undefined) qa.tour = kept.tour;
      if (kept.state !== undefined) qa.tourState = kept.state;
    }
  } else if (req.op === "done" && req.qa !== null) {
    throw new ForgeError("this is not a QA mission");
  }
  for (const c of await cloneStates(ctx, caller.name, requireProject(d), STATUS_MS, { fresh: true })) {
    if (c.state === "dirty") {
      // Une QA ne commite rien : elle ne peut que les défaire.
      const fix = readsOnly(m.kind) ? "discard them" : "commit or discard them";
      throw new ForgeError(`${caller.name}: ${cloneDir(c.repository)} has uncommitted changes: ${fix}, then ${again}`);
    }
    if (c.state === "unreadable") {
      // Un dépôt ajouté à la config sans converge : son clone n'existe pas (#190).
      const there = await execAsAgentArgv(ctx, caller.name, ["test", "-d", `${cloneDir(c.repository)}/.git`], { timeoutMs: STATUS_MS });
      if (!there.timedOut && there.code === 1) {
        throw new ForgeError(`${caller.name}: the project declares ${c.repository}, but ${cloneDir(c.repository)} does not exist: ` +
          `it comes with forge team converge, on the host; ${again} once it is there`);
      }
      throw new ForgeError(`${caller.name}: git status in ${cloneDir(c.repository)} did not answer: try ${req.op} again`);
    }
  }
  if (readsOnly(m.kind)) {
    // Une QA ou un examen ne commite rien : ni son done ni son ask ne copient quoi que ce soit.
    const entry = d.journal.append(entryFields(caller, req, "ok", null, m, qa, consolidation), d.now());
    // T-181 : le dossier d'images du tour, gardé après le verdict et sans pouvoir le changer : un échec se dit, il ne se tait pas
    // (le dossier garde alors la raison), et ne refuse rien.
    if (req.op === "done" && m.kind === "qa") await keepCaptures(d, caller, m, req.captures);
    return { entry, reply: (id) => ({ ok: true, id }) };
  }
  if (req.op === "no-object") {
    // Rien n'est copié : la branche, avec ce qu'elle porte, ne part nulle part. La raison est journalisée.
    const entry = d.journal.append(entryFields(caller, req, "ok", null, m), d.now());
    return { entry, reply: (id) => ({ ok: true, id }) };
  }
  const git = gitIn(ctx, caller.name, m.repository);
  // La base, à jour dans le clone : `origin/<b>` après `git fetch origin`,
  // `agent/<x>` est `team/agent/<x>` après `git fetch team`.
  const stacked = m.base.startsWith("agent/");
  await mustSucceed(stacked ? "git fetch team" : "git fetch origin", git(FETCH_MS, "fetch", stacked ? "team" : "origin"));
  const from = stacked ? `team/${m.base}` : m.base;
  const count = await mustSucceed("git rev-list", git(GIT_MS, "rev-list", "--count", `${from}..${m.branch}`));
  let ahead = Number.parseInt(count.stdout.trim(), 10) > 0;
  // T-144 : `--no-commit` finit sans commit ; une branche qui en porte est rendue comme toujours, jamais perdue en silence.
  if (noCommit && ahead) throw new ForgeError(`done --no-commit: ${m.branch} carries commits beyond ${m.base}: run forge-team done without --no-commit, so they are published`);
  if (!ahead && req.op === "done" && noCommit) {
    // Rien n'est copié ni retiré : la sous-tâche est finie, sans branche à livrer. La raison est dans le compte rendu journalisé.
    const entry = d.journal.append(entryFields(caller, req, "ok", null, m), d.now());
    return { entry, reply: (id) => ({ ok: true, id }) };
  }
  if (!ahead && req.op === "done") throw new ForgeError(`nothing committed on ${m.branch} beyond ${m.base}: if the sub-task has nothing to change, return it with forge-team no-object (the reason on stdin)`);
  let published = false;
  let replacement: ReplacementCheck | undefined;
  if (m.kind === "rebase" && req.op === "done") {
    // Un rebase garde au moins un commit au-delà de sa base (plus haut) ; il
    // doit être posé sur la pointe de sa base, et la branche réécrite est
    // toujours copiée. Un rebase arrêté par une question (abandonné, donc pas
    // encore posé) rend sa branche comme tout `ask`.
    if ((await git(GIT_MS, "merge-base", "--is-ancestor", from, m.branch)).code !== 0) {
      throw new ForgeError(`${m.branch} does not stand on ${m.base}: rebase it, then ${again}`);
    }
    ahead = true;
    // T-154 : le rendu est jugé avant d'entrer dans le miroir d'équipe : les commits rejoués sont ceux d'avant, et rien
    // d'autre n'entre que des commits par-dessus, sur le sommet de la pile. Un refus laisse la branche d'avant.
    replacement = await publishReplacement(d, caller.name, m);
    published = true;
  } else if (m.kind === "dev" && req.op === "done" && m.branch !== `agent/${m.subtask}`) {
    // Un correctif travaille sur la branche de la sous-tâche qu'il corrige, qui
    // porte déjà ses commits : il doit en ajouter au-delà de ce que le miroir
    // d'équipe en a.
    const tip = await mirrorTip(ctx, repoTeamMirror(m.repository), `refs/heads/${m.branch}`);
    if (tip !== null && SHA.test(tip)) {
      const beyond = await mustSucceed("git rev-list", git(GIT_MS, "rev-list", "--count", `${tip}..${m.branch}`));
      if (!(Number.parseInt(beyond.stdout.trim(), 10) > 0)) {
        throw new ForgeError(`nothing committed on ${m.branch} beyond team/${m.branch}: a fix adds its own commits; if there is nothing to fix, return it with forge-team no-object (the reason on stdin)`);
      }
    }
  }
  if (ahead) {
    if (!published) await copyHeldBranch(ctx, caller.name, m);
    await recordPublished(ctx, git, m);
  }
  const entry = d.journal.append(entryFields(caller, req, "ok", null, m, undefined, undefined, replacement), d.now());
  return { entry, reply: (id) => ({ ok: true, id }) };
}

// T-232 : « ce ticket change un écran », décidé sur les fichiers du diff de la pile contre sa base et sur le réglage `screens` du dépôt
// (jamais sur un texte d'un agent) ; vrai ou faux, ou null quand le diff n'a pas pu être lu (l'hôte ne marque ni ne refuse alors).
async function ticketChangesScreen(d: ApiDeps, m: HeldMission): Promise<boolean | null> {
  const screens = d.cfg.project?.repositories[m.repository]?.screens;
  if (screens === undefined) return false;
  try {
    const team = repoTeamMirror(m.repository);
    const origin = repoOriginMirror(m.repository);
    const tip = await mirrorTip(d.ctx, team, `refs/heads/${m.branch}`);
    // Le haut d'une pile repose sur la branche d'en dessous (`agent/…`) : le diff de la PILE se lit contre la base du dépôt, pas contre elle,
    // sinon un écran changé par une sous-tâche du bas échapperait à la décision (revue de sécurité de T-232).
    const home = m.base.startsWith("origin/") ? m.base.slice("origin/".length) : await knownBase(d.ctx, d.cfg.project!, m.repository, origin);
    if (home === null) return null;
    const baseTip = await mirrorTip(d.ctx, origin, `refs/heads/${home}`);
    if (tip === null || baseTip === null) return null;
    return await stackChangesScreen(d.ctx, screens, team, join(origin, "objects"), baseTip, tip);
  } catch (e) {
    d.ctx.err(`forge api: could not read the diff of ${m.ticket} to decide whether it changes a screen: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

// Les noms de fichier des briefs du ticket (les liens du ticket dans le dossier des briefs) : ce contre quoi un nom de maquette se vérifie.
function briefFileNames(d: ApiDeps, ticket: string): string[] {
  try {
    if (d.cfg.project === null) return [];
    return readLinks(briefsDir(d.cfg.project), ticket).map((l) => l.path.slice(l.path.lastIndexOf("/") + 1));
  } catch {
    return [];
  }
}

// `no-interface` n'est accepté que si le diff ne touche aucun écran : un ticket qui en change un le refuse, la QA le redépose avec ses
// captures ou avec `no-tool` / `failed`. Un diff illisible ne refuse rien.
async function checkNoInterface(d: ApiDeps, m: HeldMission, field: unknown): Promise<void> {
  if (!declaresNoInterface(field)) return;
  if (refusesNoInterface(field, await ticketChangesScreen(d, m))) {
    throw new ForgeError(`done: captures: none.reason "no-interface" is not accepted: the files of this ticket's diff touch a screen the project declares; ` +
      "take the captures at each declared width, or say no-tool or failed when the tool is missing or the capture failed, then report done again");
  }
}

async function keepCaptures(d: ApiDeps, caller: ProjectMember, m: HeldMission, field: unknown): Promise<void> {
  try {
    const screenChanged = await ticketChangesScreen(d, m);
    commitCaptures(d.captures ?? capturesRoot(), m.ticket, field, d.now(), { mockups: briefFileNames(d, m.ticket), screenChanged });
  } catch (e) {
    d.ctx.err(`forge api: ${caller.name}: the images of ${m.ticket} were not kept: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// T-154 : la fin d'une mission de replacement. Le rendu de l'agent est copié sous une réf d'attente du miroir d'équipe,
// jugé par `checkReplacement` (les commits rejoués sont ceux d'avant ; un commit par-dessus n'entre que sur le sommet de la
// pile du ticket), puis la branche avance sur CE commit-là, jamais sur ce que le clone dirait ensuite. Un refus, ou un
// échec, laisse la branche d'avant : le miroir d'équipe ne reçoit rien. La copie ne prend que la branche de la mission.
const CANDIDATE = "refs/forge/candidate";
async function publishReplacement(d: ApiDeps, executor: string, m: HeldMission): Promise<ReplacementCheck> {
  const { ctx } = d;
  const team = repoTeamMirror(m.repository);
  const stacked = m.base.startsWith("agent/");
  const onto = stacked
    ? await mirrorTip(ctx, team, `refs/heads/${m.base}`)
    : await mirrorTip(ctx, repoOriginMirror(m.repository), `refs/heads/${m.base.slice("origin/".length)}`);
  const mirrorNow = await mirrorTip(ctx, team, `refs/heads/${m.branch}`);
  // Une question ou un arrêt avec publication a pu poser un rendu non jugé dans le miroir : la référence est alors la branche
  // d'avant la mission (`replacing`), tant que le miroir porte encore ce que la mission y a posée.
  const record = branchRecord(m.repository, m.branch);
  const earlier = record?.replacing ?? null;
  const fromEarlier = earlier !== null && mirrorNow !== null && earlier.published === mirrorNow;
  const oldTip = fromEarlier ? earlier.tip : mirrorNow;
  const builtOn = fromEarlier ? earlier.builtOn : (record?.builtOn ?? null);
  const ref = `${CANDIDATE}/${m.branch}`;
  const refGit = (timeoutMs: number, args: string[]) =>
    ctx.exec(["git", `--git-dir=${team}`, "-c", "core.hooksPath=/dev/null", ...args], { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs });
  await copyToTeamMirror(ctx, executor, m.repository, m.branch, ref);
  try {
    const candidate = await mirrorTip(ctx, team, ref);
    if (candidate === null || !SHA.test(candidate)) throw new ForgeError(`${m.branch} could not be read in the team mirror after the copy: report done again`);
    // Une branche de ce ticket posée sur celle-ci (publiée dans le miroir d'équipe) : elle n'est pas le sommet.
    let above: string | null = null;
    for (const r of readBranchRecords()) {
      if (r.repository !== m.repository || r.ticket !== m.ticket || r.base !== m.branch || r.branch === m.branch) continue;
      if ((await mirrorTip(ctx, team, `refs/heads/${r.branch}`)) !== null) { above = r.branch; break; }
    }
    const check = await (d.replacementCheck ?? checkReplacement)(ctx, {
      repository: m.repository, branch: m.branch, candidate, onto: onto ?? "", oldTip, builtOn, topAllowed: above === null, above,
    });
    const moved = await refGit(GIT_MS, ["update-ref", `refs/heads/${m.branch}`, candidate]);
    if (moved.timedOut || moved.code !== 0) throw new ForgeError(`${m.branch} could not be moved in the team mirror: ${moved.stderr.trim().split("\n")[0] || "timed out"}`);
    setReplacing(m.repository, m.branch, null);
    return check;
  } finally {
    await refGit(GIT_MS, ["update-ref", "-d", ref]).catch(() => undefined);
  }
}

// T-156 : le contrôle de la visite guidée d'une QA qui dit ok, par git dans les miroirs de l'hôte (sans clone, la configuration de git
// coupée, des chemins littéraux, la sortie bornée). Rend la visite à garder et, quand elle n'est pas contrôlée ou absente, l'état et sa
// cause (T-166, une liste fermée posée ici seulement) : une visite que l'hôte ne peut pas lire n'est pas gardée, jamais un refus de la
// QA, mais l'humain le lit. Un renvoi à la QA est une `ForgeError` (le `done` refusé) et compte dans la clé de l'instance.
const TOUR_OUTPUT_MAX = 8 * 1024 * 1024;
type KeptTour = { tour?: QaTour; state?: TourState };
async function checkedTour(d: ApiDeps, executor: string, m: HeldMission, raw: unknown, tip: string): Promise<KeptTour> {
  const { ctx } = d;
  if (raw === undefined) return { state: { state: "none", cause: "not-rendered" } };
  const team = repoTeamMirror(m.repository);
  const origin = repoOriginMirror(m.repository);
  const env = {
    GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(origin, "objects"),
  };
  const git: TourGit = async (label, ...args) => {
    const r = await ctx.exec(["git", `--git-dir=${team}`, ...args], { cwd: HOST_GIT_CWD, env, timeoutMs: GIT_MS, maxOutputBytes: TOUR_OUTPUT_MAX });
    if (r.timedOut) throw new TourUncheckedError("timeout", `git ${label} timed out after ${GIT_MS / 1000} s`);
    if (r.tooLarge) throw new TourUncheckedError("too-large", `git ${label} printed more than ${TOUR_OUTPUT_MAX} bytes`);
    return r;
  };
  // La pointe d'une base : `origin/<b>` se lit dans le miroir d'origine, `agent/<x>` dans celui de l'équipe.
  const baseTip = async (base: string): Promise<string | null> => base.startsWith("origin/")
    ? mirrorTip(ctx, origin, `refs/heads/${base.slice("origin/".length)}`) : mirrorTip(ctx, team, `refs/heads/${base}`);
  const ticketBase = await baseTip(m.base);
  if (ticketBase === null) {
    ctx.err(`WARNING: the walkthrough of ${m.ticket} is not kept: ${m.base} is not in a mirror of ${m.repository}`);
    return { state: { state: "unchecked", cause: "base-missing" } };
  }
  // Les sous-tâches à livrer : une liste illisible, ou une sous-tâche dont le miroir n'a pas la branche ou la base, ne se calcule pas ;
  // l'étape ne dit alors plus quelle sous-tâche elle touche, et l'humain le lit (cause « sous-tâches non calculées »).
  let shipIds: unknown;
  try { shipIds = JSON.parse(await configRead(ctx, executor, QA_SHIPS_KEY, { timeoutMs: INCUS_MS }) || "null"); } catch { shipIds = null; }
  let shipsKnown = Array.isArray(shipIds) && shipIds.every((x) => typeof x === "string");
  const ships: { id: string; tip: string; baseTip: string }[] = [];
  for (const id of shipsKnown ? (shipIds as string[]) : []) {
    const record = branchRecord(m.repository, `agent/${id}`);
    const at = await mirrorTip(ctx, team, `refs/heads/agent/${id}`);
    const from = record === null ? null : await baseTip(record.base);
    if (at !== null && from !== null) ships.push({ id, tip: at, baseTip: from }); else shipsKnown = false;
  }
  let returned = 0;
  try { returned = Number.parseInt(await configRead(ctx, executor, QA_TOUR_RETURNS_KEY, { timeoutMs: INCUS_MS }) || "0", 10) || 0; } catch { returned = 0; }
  const out = await controlTour(raw, { git, tip, baseTip: ticketBase, ships }, d.secrets, returned);
  if (out.kind === "refused") {
    await configSet(ctx, executor, QA_TOUR_RETURNS_KEY, String(returned + 1), { timeoutMs: INCUS_MS });
    throw new ForgeError(out.message);
  }
  if (out.kind === "unchecked") {
    ctx.err(`WARNING: the walkthrough of ${m.ticket} is not kept: ${out.why}`);
    return { state: { state: "unchecked", cause: out.cause } };
  }
  if (out.kind !== "checked") return {};
  if (!shipsKnown) ctx.err(`WARNING: the sub-tasks to ship of ${m.ticket} could not be computed: the walkthrough names no sub-task`);
  return shipsKnown ? { tour: out.tour } : { tour: out.tour, state: { state: "unchecked", cause: "subtasks-not-computed" } };
}

// T-144 : des questions rendues avec `done` : seulement un développement (jamais un correctif, un replacement, une QA, un
// examen ni une consolidation, qui ont leurs issues) ; elles retiennent la suite du ticket.
function checkQuestionsMission(m: HeldMission): void {
  if (m.kind !== "dev" || m.branch !== `agent/${m.subtask}`) throw new ForgeError(`done: a questions file goes with a development mission only, not a ${m.kind === "dev" ? "fix" : `${m.kind} mission`}`);
}

// T-144 : ce que `done --no-commit` exige de la mission, avant tout git. Un développement seulement (ni un correctif, qui
// ajoute toujours un commit, ni un replacement, ni une QA, un examen ou une consolidation) ; le compte rendu porte la raison
// sous `## No commit` : l'hôte ne la juge pas, il refuse le titre manquant ou la section vide.
function checkNoCommit(m: HeldMission, report: string | null): void {
  if (m.kind !== "dev") throw new ForgeError(`done --no-commit: only a development mission ends without a commit, not a ${m.kind} mission`);
  if (m.branch !== `agent/${m.subtask}`) throw new ForgeError("done --no-commit: a fix adds its own commit on the branch it fixes; if there is nothing to fix, return it with forge-team no-object (the reason on stdin)");
  if (noCommitReasonOf(report) === null) {
    throw new ForgeError(`done --no-commit: the report gives the reason under the title "## ${NO_COMMIT_TITLE}", and that section is missing or empty: write why this sub-task ends without a commit, then run done again`);
  }
}

// Le résultat d'une consolidation : sa forme, les textes (bornes et secrets, le contrôle des observations), puis le résultat
// contre le cadre que l'orchestrateur a donné à la mission (verifyConsolidation, une seule vérification pour l'hôte et l'orchestrateur).
async function checkedConsolidation(d: ApiDeps, executor: string, raw: unknown): Promise<ConsolidationResult> {
  if (raw === undefined || raw === null) throw new ForgeError("a consolidate mission ends with forge-team done --notebook-file <file> (forge-team no-object, the reason on stdin, when you could not)");
  try {
    return await checkedConsolidationInner(d, executor, raw);
  } catch (e) {
    throw e instanceof ConsolidationRefusal ? new ForgeError(e.message) : e;
  }
}

async function checkedConsolidationInner(d: ApiDeps, executor: string, raw: unknown): Promise<ConsolidationResult> {
  const result = parseConsolidationResult(raw);
  result.subjects.forEach((s, i) => checkObservationTexts({ title: s.title, text: s.text, files: s.files }, `notebook result.subjects[${i}]`, d.secrets));
  result.setAside.forEach((a, i) => { if (a.ref !== null) checkText(a.ref, 500, `notebook result.setAside[${i}].ref`, d.secrets); });
  let frame;
  try {
    frame = frameOf(JSON.parse(await configRead(d.ctx, executor, CONSOLIDATION_KEY, { timeoutMs: INCUS_MS }) || "null"));
  } catch {
    throw new ForgeError(`${executor} holds no readable frame for its consolidation: ask for it to be released`);
  }
  verifyConsolidation(frame, result);
  return result;
}

// Après la copie : la pointe de la base dans les miroirs de l'hôte (d'origine,
// ou d'équipe pour une base empilée), si la branche copiée dans le miroir
// d'équipe la contient, est ce sur quoi elle est posée ; ce que le clone dit de
// sa base n'y entre pas. Puis le clone retient ce qu'il a rendu (prepareBranch
// s'en sert). La branche est nommée par sa réf, jamais par HEAD : le clone
// peut être ailleurs.
async function recordPublished(ctx: Context, git: ReturnType<typeof gitIn>, m: HeldMission): Promise<void> {
  const stacked = m.base.startsWith("agent/");
  const tip = stacked
    ? await mirrorTip(ctx, repoTeamMirror(m.repository), `refs/heads/${m.base}`)
    : await mirrorTip(ctx, repoOriginMirror(m.repository), `refs/heads/${m.base.slice("origin/".length)}`);
  if (tip !== null && SHA.test(tip)) {
    // `--is-ancestor` : 0 oui ; 1 non, ou une erreur (un objet absent) : la fiche reste.
    const a = await ctx.exec(["git", `--git-dir=${repoTeamMirror(m.repository)}`, "merge-base", "--is-ancestor", tip, `refs/heads/${m.branch}`],
      { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: GIT_MS });
    if (!a.timedOut && a.code === 0) setBuiltOn(m.repository, m.branch, tip);
  }
  await mustSucceed("record what was published",
    git(GIT_MS, "update-ref", `${PUBLISHED}/${m.branch}`, `refs/heads/${m.branch}`));
}

// Git de l'hôte n'ouvre que le miroir des agents du dépôt, hooks coupés,
// vérifie chaque objet reçu (fetch.fsckObjects), et ne prend que la branche de
// la mission (forcée : une branche réécrite remplace l'ancienne) ; le container répond par `forge upload-pack`, qui sert le clone
// nommé par l'URL du remote, /workspace/<dépôt>.
// `into` (T-154) : une autre réf du miroir que la branche elle-même, pour y poser un rendu avant de le juger.
export async function copyToTeamMirror(ctx: Context, container: string, repository: string, branch: string, into = `refs/heads/${branch}`): Promise<void> {
  const mirror = repoTeamMirror(repository);
  await ensureBareTeamMirror(ctx, mirror);
  const uploadpack = `${shellQuote(forgeCommand())} upload-pack ${container}`;
  const r = await ctx.exec([
    "git", `--git-dir=${mirror}`, "-c", "core.hooksPath=/dev/null", "-c", "fetch.fsckObjects=true",
    "-c", `remote.src.url=${cloneDir(repository)}`, "-c", `remote.src.uploadpack=${uploadpack}`,
    "fetch", "--no-tags", "src", `+refs/heads/${branch}:${into}`,
  ], { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0", [FROM_HOST_ENV]: "1" }, timeoutMs: MIRROR_MS });
  if (r.timedOut) throw new ForgeError(`copying ${branch} to the team mirror timed out after ${MIRROR_MS / 1000} s`);
  if (r.code !== 0) {
    throw new ForgeError(`${branch} could not be copied to the team mirror: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
  }
}

// Un exécuteur strict ne sort que par la liste blanche : sans les hôtes de
// Codex, sa session démarrerait sans pouvoir rien faire, l'exécuteur occupé.
// La liste lue est celle du fichier ; forge setup l'applique au proxy.
function requireCodexEgress(p: ProjectConfig): void {
  requireEgress("Codex", codexHosts(readLogin(requireCodexAuth())), p);
}

// De même pour OpenCode : les hôtes des fournisseurs de sa connexion que forge
// connaît (allowlist.ts) ; un autre fournisseur n'est pas vérifié. Sans
// connexion, ou avec un modèle opencode/… (les gratuits), opencode.ai.
function requireOpencodeEgress(model: string | null, p: ProjectConfig): void {
  const hosts = hostHasCredential("opencode") ? opencodeHosts(readLogin(requireOpencodeAuth())) : [];
  if (!hostHasCredential("opencode") || model?.startsWith("opencode/")) hosts.push("opencode.ai");
  requireEgress("OpenCode", [...new Set(hosts)], p);
}

function readLogin(path: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

function requireEgress(tool: string, hosts: string[], project: ProjectConfig): void {
  // What the proxy serves: the host's file, what forge adds for the tools (this tool included) and the project's list.
  // A host the tool needs is therefore never refused here for being absent from the host's file.
  const base = readAllowlist(allowlistPath()) ?? parseAllowlist("default allowlist", DEFAULT_ALLOWLIST);
  const entries = closedListFor(base, project).entries;
  const missing = hosts.filter((h) => !allowlistReaches(entries, h));
  if (missing.length > 0) {
    throw new ForgeError(`the executors are strict and their allowlist does not reach ${tool} (${missing.join(", ")}): ` +
      `add ${missing.length > 1 ? "them" : "it"} to the project's egress.allowlist in the host's config, then run forge setup on the host, or set this role to claude (forge agents)`);
  }
}
