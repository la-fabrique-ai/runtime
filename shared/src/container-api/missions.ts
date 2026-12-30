// Le contrat des missions entre un container et l'hôte (design des sous-projets, §5) : les types que
// l'orchestrateur envoie et reçoit par l'API de l'hôte, et que l'hôte lit aussi. Le client, socketHost,
// est dans host.ts ; le format sur le fil y est décrit.
import type { AsideState } from "./aside.ts";
import type { RedoState } from "./rebuild.ts";
import type { CiPass } from "./ci-state.ts";
import type { NotMerged, PrMerged, PrOtherBase, Unproven } from "./merged-proof.ts";
import type { ExecutorPause } from "./pause-state.ts";
import type { QaDossier } from "./qa-dossier.ts";
import type { QaTour } from "./qa-tour.ts";
import type { TourState } from "./qa-tour-state.ts";
import type { QaVerifiedLine } from "./qa-verified.ts";
import type { ResearchQuestion } from "../ticket/research-questions.ts";
import type { ConsolidationFrame, ConsolidationResult } from "../ticket/subjects.ts";

// `dev` : développer une sous-tâche (pour un correctif, `subtask` est l'id du
// correctif et `branch` la branche de la sous-tâche qu'il corrige) ;
// `rebase` : rejouer la sous-tâche `subtask` sur `base` ; `qa` : tester le haut
// de la pile (`subtask` en est la sous-tâche du haut), sans rien commiter ;
// `recheck` (T-56, retiré par T-154) : l'examen en lecture seule d'un ticket relu. Plus aucune mission de ce genre ne s'écrit (l'hôte refuse
// son `assign`, la base qui touche des fichiers de la pile va à une mission `rebase`) ; le mot reste LU, pour une clé de mission ou un état
// stocké d'avant : une lecture plus ancienne ne casse pas ;
// `consolidate` (T-128) : la consolidation du carnet, la seule mission SANS ticket (voir CONSOLIDATE_SUBTASK) : son clone
// de chaque dépôt est détaché sur la branche par défaut, elle ne commite ni ne copie rien, ne pose aucune question, et n'a
// que deux issues : rendre son résultat (`done`, forme dans ticket/subjects.ts) ou dire qu'elle n'a pas pu (`no-object`).
export type MissionKind = "dev" | "rebase" | "qa" | "recheck" | "consolidate";
// Une mission qui ne commite rien et ne copie rien : son clone est détaché (sur le haut de la pile, ou la branche par défaut).
export const readsOnly = (kind: MissionKind): boolean => kind === "qa" || kind === "recheck" || kind === "consolidate";
// Ce que porte une mission `consolidate` là où les autres portent un ticket, une sous-tâche, une branche et une base :
// `ticket`, `branch` et `base` y sont vides (aucun ticket ne porte ce nom), `subtask` y est ce jeton, que l'hôte tient comme
// une sous-tâche (donc une seule consolidation à la fois) sans que ce soit l'id d'une sous-tâche.
export const CONSOLIDATE_SUBTASK = "notebook";

export type MissionSpec = {
  kind: MissionKind;
  ticket: string;
  subtask: string;
  repository: string;
  branch: string;
  base: string;
  instruction: string;
  files: MissionFiles;
  // Les fichiers de brief du ticket (`<jeu>/<chemin>`, 50 au plus), que l'hôte
  // copie de son propre dossier des briefs dans l'exécuteur (spec des briefs, §6.5).
  briefs: string[];
  // Une QA seulement (T-49) : les sous-tâches à livrer, dont elle dépose le texte de PR ; l'hôte
  // refuse au `done` un ok qui n'en nomme pas une. Absent : l'hôte ne vérifie pas la pile.
  ships?: string[];
  // Une QA seulement (T-155) : ce passage est le dernier avant l'humain (le troisième refus de suite, compte fait par l'orchestrateur
  // à la création de la mission). L'hôte accepte alors, sur un refus, les pièces de revue d'un accord (textes de pull request, dossier),
  // sans les rendre obligatoires. Absent : un refus n'en porte aucune.
  lastTry?: true;
  // Une QA seulement (T-155) : la mission courte d'un ticket que l'humain a accepté plus tôt (après un premier ou un second refus). Elle
  // produit le dossier sur le sommet accepté, en lecture seule, sans rendre de verdict : l'hôte refuse alors tout verdict et tout défaut
  // dans son rapport. Exclusive de `lastTry`. Absent : une QA ordinaire.
  dossierOnly?: true;
  // Une consolidation seulement (T-128) : ce que l'orchestrateur a donné à l'agent (les observations en attente, les sujets
  // ouverts, retenus et écartés avec leur empreinte), que l'hôte garde pour vérifier le résultat au `done`. Absent des autres genres.
  consolidation?: ConsolidationFrame;
};

// Les fichiers de mission du ticket, copiés tels quels (null : absent).
// `reports` (T-141, optionnel) : les comptes rendus d'avant du ticket, que l'hôte copie comme les trois autres ; absent : aucun.
export type MissionFiles = { spec: string | null; answers: string | null; split: string | null; reports?: string | null };

export type HeldMission = Omit<MissionSpec, "instruction" | "files" | "briefs" | "ships" | "lastTry" | "dossierOnly" | "consolidation">;

// `blocked` : l'agent attend une réponse à son écran ; l'orchestrateur le signale.
// `error` : la session d'un agent qui tient une mission est arrêtée sur une erreur (statut `error` de hc) ;
// l'orchestrateur la relance un nombre borné de fois, puis libère la mission (T-78).
// `paused` : un exécuteur que l'humain a mis en pause (forge team pause), son
// container arrêté et sa mission gardée ; seul forge team resume le reprend.
export type SessionState = "none" | "idle" | "working" | "done" | "blocked" | "exited" | "lost" | "unknown" | "paused" | "error";

// `aside` (T-183, optionnel) : l'exécuteur écarté parce qu'il perd ses missions (aside.ts), tel que l'hôte le garde ; absent sinon, et d'un hôte
// plus ancien.
// `redo` (T-184, optionnel) : l'exécuteur est à refaire (`marked`) ou en reconstruction (`rebuilding`, sa session se lit alors `unknown`) ; l'hôte le
// rend seulement à une lecture qui le demande (`marks`), après avoir annoncé REBUILD_CAPABILITY : un orchestrateur plus ancien n'en reçoit jamais.
// `ci` (T-189, optionnel) : l'exécuteur fait un passage de CI (le dépôt et la branche de la marque de l'hôte) : il ne reçoit aucune mission ; l'hôte le
// rend seulement à une lecture qui le demande (`ci`), après avoir annoncé CI_STATE_CAPABILITY, et dans un champ à part de `redo`.
// `pause` (T-223, optionnel) : la pause faite de l'exécuteur (qui, depuis quand), jamais une pause seulement demandée ni l'arrêt d'une mission ; l'hôte le
// rend seulement à une lecture qui le demande (`pause`), après avoir annoncé PAUSE_STATE_CAPABILITY.
export type ExecutorStatus = { name: string; mission: HeldMission | null; session: SessionState; aside?: AsideState; redo?: RedoState; ci?: CiPass; pause?: ExecutorPause };

// Pourquoi un défaut retient le ticket (T-143), une liste fermée de trois que l'hôte applique au `done` :
// `unmet` : le ticket le demande et le code ne le fait pas ; `introduced` : le changement le casse ou l'introduit ;
// `aggravated` : un défaut ancien que le changement rend atteignable ou aggrave.
export const DEFECT_REASONS = ["unmet", "introduced", "aggravated"] as const;
export type DefectReason = (typeof DEFECT_REASONS)[number];
// Le compte rendu structuré d'une QA ; `subtask` null : un défaut transverse. `reason` (T-143) est optionnel :
// un rapport d'avant, ou une lecture d'un hôte plus ancien, n'en a pas.
// `security` (T-155, optionnel) : la marque de sécurité, un booléen vrai ou absent ; elle ne change ni la raison ni le compte.
export type QaDefect = { subtask: string | null; text: string; reason?: DefectReason; security?: true };
// `ran` : ce que la QA a lancé et exercé, une ligne chacun (décision du
// mainteneur après la recette des briefs : pas d'ok sans).
//
// `prs` (T-49) : le titre (une ligne) et la description de la pull request de chaque
// sous-tâche à livrer, que seule une QA réussie dépose ; vide pour un ko.
export type PrText = { subtask: string; title: string; body: string };
//
// La relecture de la pile entière (T-52), tous ces champs optionnels (un rapport d'avant
// n'en a pas) : `review` est la relecture du sommet, `required` les verdicts des
// relectures que le dépôt exige, chacun avec le commit qu'il couvre (une valeur que
// l'hôte compare au sommet, jamais une phrase) ; `attention` les points pour l'humain,
// le plus important d'abord ; `observations` ce que la QA voit et qui ne retient pas le
// ticket (T-113) : des entrées du carnet, des textes d'agent que l'orchestrateur garde et que
// l'humain lit, jamais du travail. Vide ou absent dans le cas normal.
export type QaFinding = { subtask: string | null; file: string; line: number; text: string; reason?: DefectReason; security?: true };
export type QaReview = { commit: string; findings: QaFinding[]; notRead: string[]; deduced: string[] };
export type QaRequired = { name: string; commit: string; verdict: "ok" | "ko"; findings: QaFinding[] };
// Le genre d'une entrée du carnet : un défaut qui existait avant le ticket, une faille, une amélioration, une idée.
export const NOTEBOOK_KINDS = ["old-defect", "vulnerability", "improvement", "idea"] as const;
export type NotebookKind = (typeof NOTEBOOK_KINDS)[number];
// Une observation de la QA : un titre d'une ligne, les fichiers concernés, un texte qui se comprend seul.
// `urgent` n'est valide que pour une faille (l'hôte refuse le rapport sinon).
export type QaObservation = { kind: NotebookKind; title: string; files: string[]; text: string; urgent: boolean };
// Les bornes d'une observation : l'hôte les applique au `done`, l'orchestrateur les relit avant d'écrire.
export const OBSERVATIONS_MAX = 5;
export const OBSERVATION_TITLE_MAX = 300;
export const OBSERVATION_TEXT_MAX = 8_192;
export const OBSERVATION_FILES_MAX = 10;
export const OBSERVATION_FILE_MAX = 500;
// T-147 : sur un ok, le dossier (qa-dossier.ts), quatre pièces optionnelles pour qui les lit.
export type QaReport = {
  verdict: "ok" | "ko"; defects: QaDefect[]; ran: string[]; prs?: PrText[];
  // T-244 : l'objectif du ticket (quelques lignes) et son sujet court (une demi-ligne), déposés une fois avec les textes de pull request,
  // contrôlés par l'hôte (safe-text/pr-head.ts) ; absents d'un rapport d'avant et d'une QA qui n'en a pas écrit.
  goal?: string; topic?: string;
  // T-155 : le rapport d'une mission courte (`dossierOnly`) : l'hôte le pose, d'après la mission qu'il tient, jamais d'après le JSON de
  // l'agent. Son `verdict` n'en est pas un (aucun défaut, rien n'est décidé) : l'orchestrateur ne le lit pas comme tel.
  dossierOnly?: true;
  review?: QaReview; required?: QaRequired[]; attention?: string[]; observations?: QaObservation[];
  // T-156 : la visite guidée d'un ok, contrôlée et complétée par l'hôte (qa-tour.ts) ; absente d'un rapport d'avant.
  tour?: QaTour;
  // T-166 : la visite que l'hôte n'a pas pu contrôler, ou qu'aucune QA n'a rendue, avec sa cause (une liste fermée) ; posé par l'hôte seul,
  // jamais lu du rapport de la QA ; absent d'une visite contrôlée, et d'un rapport d'avant.
  tourState?: TourState;
  // T-148 : ce que la QA a vérifié, une ligne par vérification ; absent d'un rapport d'avant.
  verified?: QaVerifiedLine[];
} & QaDossier;

// Les défauts d'un rapport : ceux qu'elle a trouvés en lançant, puis les constats prouvés
// de la relecture de la pile et des relectures exigées. Un constat est un défaut, au même
// titre qu'un test qui échoue : même chemin, même correctif.
export function allDefects(qa: QaReport): QaDefect[] {
  const found = [...(qa.review?.findings ?? []), ...(qa.required ?? []).flatMap((r) => r.findings)];
  return [...qa.defects, ...found.map((f) => ({ subtask: f.subtask, text: `${f.file}:${f.line}: ${f.text}`, ...(f.reason === undefined ? {} : { reason: f.reason }), ...(f.security === true ? { security: true as const } : {}) }))];
}

// `report` : le compte rendu final de l'agent, tel quel ; `mission` : le genre
// de la mission rendue ; `qa` : null sauf pour une mission `qa`.
export type DoneEvent = {
  id: number; kind: "done"; executor: string; ticket: string; subtask: string; branch: string; report: string | null;
  mission: MissionKind; qa: QaReport | null;
  // Le résultat d'une consolidation (T-128), que l'hôte a vérifié contre ce qu'il avait donné ; null pour les autres genres.
  // Optionnel : un hôte d'avant ne l'envoie pas.
  consolidation?: ConsolidationResult | null;
  // T-144, optionnel : la mission est finie sans commit (`done --no-commit`) ; `branch` est celle qu'elle n'a pas portée.
  // Un hôte d'avant ne l'envoie pas : absent, un `done` est une branche à livrer.
  noCommit?: true;
  // T-144, optionnel : les questions que la mission rend avec `done` (forme vérifiée, `shared/src/ticket/research-questions.ts`).
  questions?: ResearchQuestion[];
  // T-154, optionnel : le `done` d'un replacement, comparé par l'hôte aux commits d'avant : le nombre de commits que la mission a
  // posés par-dessus ceux qu'elle a rejoués (0 : aucun). Absent : rien n'a été comparé (un hôte d'avant, ou une branche d'avant
  // que l'hôte ne sait pas rejouer).
  onTop?: number;
};
// Une question pour l'humain (décision 35) : le développeur a rendu son travail
// en cours ; `recommended` est la réponse qu'il recommanderait, ou null ;
// `mission` : le genre de la mission qui demande (une QA demande aussi, sans
// rien rendre).
export type AskEvent = {
  id: number; kind: "ask"; executor: string; ticket: string; subtask: string; text: string; recommended: string | null;
  // Facultatif (T-133) : le type que l'exécuteur a donné à sa question ; absent, sans type.
  type?: "functional" | "technical" | "security";
  mission: MissionKind;
};
// Une mission rendue comme sans objet (T-48) : la sous-tâche n'a rien à changer, `text` en
// donne la raison (jamais vide). Rien n'est copié dans le miroir d'équipe.
export type NoObjectEvent = {
  id: number; kind: "no-object"; executor: string; ticket: string; subtask: string; text: string; mission: MissionKind;
};
// La fin de l'arrêt d'une mission (T-132) : l'exécuteur est libéré, ses commits (le commit « travail en cours »
// compris) sont dans le miroir d'équipe. `report` : le compte rendu d'étape de l'agent (`agentReported`), sinon
// celui, fixe, de l'hôte ; `reason` : le code de la liste fermée que celui qui arrêtait a donné, ou null.
// `lost` (T-135, optionnel) : le travail non commité n'a pas pu être gardé, et pourquoi, un code de la liste fermée
// STOP_LOSSES (jamais un texte venu de l'instance) ; l'exécuteur est libéré quand même. Absent : rien n'a été perdu.
export const STOP_LOSSES = ["not-on-branch", "too-large", "git-failed", "copy-failed", "deadline", "silent"] as const;
export type StopLoss = (typeof STOP_LOSSES)[number];
export type StoppedEvent = {
  id: number; kind: "stopped"; executor: string; ticket: string; subtask: string; report: string; agentReported: boolean;
  reason: "cancelled" | "paused" | "changes" | "priority" | null; mission: MissionKind; lost?: StopLoss;
};
export type HostEvent = DoneEvent | AskEvent | NoObjectEvent | StoppedEvent;

// Une branche d'une pile, et ce que l'hôte sait d'elle : `builtOn` est le
// commit de `base` sur lequel elle était posée à son dernier rendu (null :
// jamais enregistré) ; `current` dit si ce commit est encore la pointe de `base`.
// `top` : pour une branche posée sur `origin/<b>`, la branche du haut de sa
// pile (la fusion d'essai la prend ; aussi pour `fromTicket`), null sinon. `behind` : la base a bougé
// depuis que la branche y est posée ; `current` faux : la branche doit être
// rebasée (dans la pile, sa branche d'en dessous a changé ; sur l'origine,
// le haut de la pile entre en conflit avec la base). Décision 48.
// `fromTicket` (T-23, optionnel) : la base est le sommet de la pile d'un autre ticket, dont ce ticket part ;
// `current` y est faux seulement si cette base a été réécrite (le commit sur lequel la branche est posée n'en
// est plus un ancêtre) ou si la fusion d'essai de la branche avec la base entre en conflit, jamais parce que
// la base a seulement avancé. Absent : l'égalité de pointe, comme une base de la même pile.
export type StackBranch = { repository: string; branch: string; base: string; top?: string | null; fromTicket?: boolean };
// `tip` (T-148, optionnel) : la pointe de la branche dans le miroir de l'équipe ; absent d'un hôte plus ancien.
export type StackState = { branch: string; current: boolean; builtOn: string | null; behind: boolean; tip?: string };

// Ce que rend le verbe `arrived` (T-56) : ce qui est arrivé sur la base d'une pile depuis un point vérifié
// (`since`), contre ce que la pile change, par l'hôte, en lecture seule. `tip` : la pointe de la base ;
// `advanced` : `since` en est un ancêtre (la base a seulement avancé) ; faux, rien d'autre n'est dit
// (`commits`, `files` et `sharedCount` valent 0) et le ticket suit le chemin d'avant. `commits` : les commits
// arrivés ; `files` : les fichiers qu'ils changent ; `sharedCount` : ceux que la pile change aussi, dont les
// `ARRIVED_SHARED_MAX` premiers (par ordre alphabétique) sont dans `shared`. Aucun fichier en commun : rien de
// ce qui est arrivé ne touche le ticket.
export const ARRIVED_SHARED_MAX = 20;
// Ce que rend `overlap` (T-56) pour une autre pile ouverte : son haut, et les fichiers que les deux piles changent
// (le nombre, et les `ARRIVED_SHARED_MAX` premiers par ordre alphabétique). Une pile sans fichier en commun n'y est pas.
export type Overlap = { top: string; sharedCount: number; shared: string[] };
export const OVERLAP_OTHERS_MAX = 24;
export type Arrived = { tip: string; advanced: boolean; commits: number; files: number; sharedCount: number; shared: string[] };

// Ce que rend le verbe `replace` (T-42) : la branche déjà posée sur sa base
// (`current`), rejouée en entier par le programme de l'hôte (`replaced`), ou
// laissée intacte parce qu'il faut un agent (`needs-agent`, avec la raison).
export type ReplaceOutcome =
  | { kind: "current"; onto: string }
  // `oldBase` (T-118, optionnel) : le commit sur lequel la fiche disait la branche posée avant ; avec `oldTip`, la pile
  // d'avant, que le verbe `compare` compare à celle d'après. `needs-agent` les porte aussi (la branche n'a pas bougé).
  // Absents d'un hôte plus ancien ou d'une fiche sans base : la liste est alors inconnue, donc la QA entière.
  | { kind: "replaced"; onto: string; oldTip: string; tip: string; commits: number; oldBase?: string }
  | { kind: "needs-agent"; reason: string; detail: string; oldBase?: string; oldTip?: string }
  // Tous les commits de la branche sont déjà dans sa base (T-48) : rien à rejouer, rien à
  // livrer ; l'orchestrateur close la sous-tâche sans objet, sans mission.
  | { kind: "no-object"; onto: string; commits: number }
  // T-220, seulement pour une lecture qui demande `proof` (merged-proof.ts) : les deux autres valeurs de « fusionnée ? ».
  | NotMerged
  | Unproven
  // T-239, seulement pour une lecture qui demande `pr` (merged-proof.ts).
  | PrMerged
  | PrOtherBase;

// Ce que rend le verbe `align` (T-74) : les branches de l'équipe alignées sur les commits signés, déjà
// alignées (`current`), ou le refus de la première branche qui ne tient pas, rien n'ayant bougé.
// `not-in-mirror` : le miroir d'origine n'a pas encore le commit signé, à retenter.
export type AlignRefusal =
  | "held" | "unknown-branch" | "no-record" | "stale" | "unpaired" | "order" | "not-in-mirror" | "not-on-branch"
  | "tree-differs" | "extra-signed" | "base" | "unlisted-above" | "malformed";
export type AlignOutcome =
  | { kind: "aligned"; branches: { branch: string; oldTip: string; tip: string }[] }
  | { kind: "current" }
  | { kind: "refused"; reason: AlignRefusal; branch: string; detail: string };

// Ce qu'a consommé une session Claude Code, par modèle, le plus sollicité d'abord (verbe `usage`,
// lu par l'hôte dans la transcription : host/src/services/sessions/agent-usage.ts, la même forme).
export type ModelUsage = {
  model: string; requests: number; inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number;
};
export type SessionUsage = { sessionId: string; models: ModelUsage[] };

// Le plafond d'une consigne de mission, en octets UTF-8 : l'API de l'hôte le tient, la machine de dev le vérifie avant d'envoyer.
export const INSTRUCTION_MAX = 65536;

// Les commits qu'une demande `base` peut porter dans `contains` (T-28) : l'hôte refuse au-delà, le client
// de l'orchestrateur découpe sa liste en demandes de cette taille.
export const BASE_CONTAINS_MAX = 256;
