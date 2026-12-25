// Le vocabulaire des tickets : types, gardes d'identifiants et parseurs.
// Les parseurs valident à la main (aucune dépendance) ce qu'un connecteur
// renvoie ; toute anomalie lève ConnectorError, message montré à l'humain.

export class ConnectorError extends Error {}
// Ce que la base n'a pas (un ticket, une demande, une version…) : le canal le dit `not-found`.
export class ConnectorNotFound extends ConnectorError {}

export const TICKET_STATUSES = ["todo", "spec", "dev", "qa", "human-review", "pr-review", "done", "cancelled"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

// `cancelled` (spec des briefs, décision 46) : une sous-tâche jamais lancée, qui sort de sa pile.
export const SUBTASK_STATUSES = ["ready", "in-dev", "done", "cancelled"] as const;
export type SubtaskStatus = (typeof SUBTASK_STATUSES)[number];

export type SubtaskKind = "implementation" | "fix";
// `detail`, `message`, `change-request` : les textes de l'humain sur un écran (#240, lot 4, décision 86).
export const COMMENT_KINDS = ["answer", "qa-report", "link", "note", "detail", "message", "change-request"] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];
export type MissionFile = "spec" | "answers" | "split";
// Le passage d'une sous-tâche (#240, lot 3) : son genre, et comment il a fini.
export const RUN_KINDS = ["dev", "rebase", "qa"] as const;
export type RunKind = (typeof RUN_KINDS)[number];
export const RUN_OUTCOMES = ["done", "released", "asked"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];
// La préparation d'un ticket sur un écran (#240, lot 4) : ses phases, et les fichiers versionnés.
export const PREPARATION_PHASES = ["interview", "spec-writing", "spec-review", "splitting", "split-review", "launched"] as const;
export type PreparationPhase = (typeof PREPARATION_PHASES)[number];
export const REVISION_FILES = ["spec", "split"] as const;
export type RevisionFile = (typeof REVISION_FILES)[number];

// `base` : une branche, ou `stack:<id de ticket>`.
export type Repo = { name: string; base: string };

// Priorité : 1 la plus urgente, 4 la moins, 0 aucune.
export type Ticket = {
  id: string;
  title: string;
  description: string;
  status: TicketStatus;
  priority: 0 | 1 | 2 | 3 | 4;
  repositories: Repo[];
  // La date de son dernier changement, donnée par le gestionnaire (#240, lot 3).
  updatedAt: string;
  // Le geste d'un écran qui l'a créé et le nom donné (décision 96) ; null sinon.
  gesture: string | null;
  createdBy: string | null;
  // Le sprint où son gestionnaire l'a mis, et son rang dans l'ordre du backlog
  // (comparable entre tickets d'un même gestionnaire seulement) : facultatifs,
  // un gestionnaire sans sprint ne les donne pas.
  sprint?: Sprint | null;
  rank?: string | null;
  // Ce que le gestionnaire dit de la tâche d'où vient le ticket (le pont du Studio) : sa clé, et son titre, sa priorité
  // et son statut là-bas, que la copie du runtime ne suit pas après l'import. Absent d'un ticket qui n'en vient pas.
  studio?: StudioView;
  // Les tickets qu'il attend (T-12) : facultatif, un gestionnaire qui ne connaît pas
  // la donnée ne la donne pas, et aucun ticket n'y attend rien. Sans doublon, sans lui-même.
  dependsOn?: string[];
  // « Enchaîner » (T-134) : l'option posée par l'humain, qui laisse le ticket partir du travail de celui qu'il attend dès
  // la QA de celui-ci ; absente, il attend que sa revue soit validée. Facultatif : un gestionnaire qui ne la connaît pas ne
  // la donne pas, et forge fait comme par défaut (le ticket attend la livraison).
  chain?: ChainStamp;
  // « Faire passer maintenant » (T-134) : la marque posée par l'humain, avec son auteur et son heure, et la mission que le
  // geste a interrompue pour lui. Facultatif : un gestionnaire qui ne la connaît pas ne la donne pas, et forge fait sans
  // (aucun ticket n'y est marqué, et le geste y est refusé).
  pass?: PassStamp;
  // La pause du ticket (T-145) : la marque posée par l'humain, avec son auteur et son heure. Facultatif : un gestionnaire qui
  // ne la connaît pas ne la donne pas, aucun ticket n'y est en pause, et le geste y est refusé (jamais ignoré en silence).
  // Le champ ne porte pas le nom de la pause d'un exécuteur (`paused`) : ce sont deux gestes.
  parked?: ChainStamp;
  // Le changement ouvert du ticket (T-146) : la demande de l'humain de changer la spec ou le plan d'un ticket parti, avec son
  // auteur, son heure, le fichier et la version qu'il avait sous les yeux. Tant qu'elle est là, les transitions du ticket sont
  // retenues ; aucune mission n'est arrêtée. Facultatif : un gestionnaire qui ne la connaît pas ne la donne pas, aucun ticket n'y
  // a de changement ouvert, et la demande y est refusée (jamais ignorée en silence).
  changing?: ChangeStamp;
  // Le ticket annulé que celui-ci reprend (T-146) : son lien vers l'ancien, qui reste annulé. Le ticket repris part du sommet de la pile de
  // l'ancien (`stackedOn`, waits.ts) ; il n'en hérite aucune approbation. Facultatif : un gestionnaire qui ne le connaît pas ne le donne
  // pas, aucun ticket n'y en reprend un, et le geste y est refusé avant de créer quoi que ce soit (jamais ignoré en silence).
  resumes?: string;
  // Les options cochées par l'humain (T-133) : facultatif, un gestionnaire qui ne les connaît pas ne les donne pas,
  // et aucune option n'y est cochée. Une option absente est décochée.
  options?: TicketOptions;
};

// Qui a posé l'option « enchaîner », et quand.
export type ChainStamp = { by: string; at: string };
// `file` est la spec ou le plan quand l'humain a demandé une nouvelle version ; `brief` quand un brief a changé (T-146) : `revision` est
// alors le numéro du changement des briefs (`/workspace/briefs/.forge/changes/<n>/`), et l'humain n'a pas encore décidé.
export type ChangeFile = RevisionFile | "brief";
export type ChangeStamp = { by: string; at: string; file: ChangeFile; revision: number };

// Qui a fait passer le ticket maintenant, quand, et la mission que le geste a interrompue pour lui (`interrupted`,
// facultatif : absent quand un exécuteur était libre, ou que le ticket attend). `subtask` est null pour une QA ou un examen.
export type InterruptedMission = { ticket: string; subtask: string | null; mission: "dev" | "rebase" | "qa" | "recheck" };
export type PassStamp = { by: string; at: string; interrupted?: InterruptedMission };

// Les trois options d'un ticket (T-133) : approuver la spec, approuver le plan, lancer, chacune posée par l'humain
// (`by`, `at`). Une option d'approbation vaut pour une version, puis se décoche.
export const OPTION_NAMES = ["approve-spec", "approve-plan", "launch"] as const;
export type OptionName = (typeof OPTION_NAMES)[number];
export type OptionStamp = { by: string; at: string };
export type TicketOptions = Partial<Record<OptionName, OptionStamp>>;

// `planned` ou `active` ; un autre état d'un gestionnaire plus récent est gardé tel quel.
export type Sprint = { name: string; state: string };
export type StudioView = { key: string; title: string | null; priority: number | null; status: { name: string; category: string } | null };

export type Subtask = {
  id: string;
  ticket: string;
  repository: string;
  position: number;
  rank: number;
  status: SubtaskStatus;
  kind: SubtaskKind;
  fixes: string | null;
  reason: "rebase" | null;
  branch: string | null;
  pr: string | null;
  // Une ligne, écrite par le Pilote au découpage ; null pour une sous-tâche d'avant (#240, lot 3).
  title: string | null;
  text: string;
};

// Le type d'une question (T-133) : une valeur d'une liste fermée, jamais un texte libre.
export const QUESTION_TYPES = ["functional", "technical", "security"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const isQuestionType = (v: unknown): v is QuestionType => (QUESTION_TYPES as readonly unknown[]).includes(v);

export type Request = {
  id: string;
  ticket: string;
  // null : une question du Pilote sur le ticket entier (#240, lot 4).
  subtask: string | null;
  text: string;
  recommended: string | null;
  answer: string | null;
  // Quand elle a été ouverte (#240, lot 3).
  at: string;
  // Pourquoi elle est posée, une ligne ; null pour la demande d'un développeur (#240, lot 4).
  context: string | null;
  // 0 sans réponse, un de plus à chaque réponse ; qui a répondu et quand, null sans réponse.
  revision: number;
  answeredAt: string | null;
  answeredBy: string | null;
  // Facultatif (T-133) : le type que celui qui pose la question lui a donné ; absent ou null, la question est sans type.
  type?: QuestionType | null;
};

// `subtask` : la sous-tâche dont il parle, ou null (#240, lot 3).
// `gesture` : l'identifiant que l'écran a donné ; `by` : le nom qu'il a donné, une étiquette (#240, lot 4).
export type Comment = {
  id: string; ticket: string; author: string; kind: CommentKind; subtask: string | null; at: string; text: string;
  gesture: string | null; by: string | null;
};
// Le travail d'un exécuteur sur une sous-tâche, de l'assign à sa fin ; ouvert,
// `endedAt` et `outcome` sont null (#240, lot 3).
export type Run = {
  id: string; ticket: string; subtask: string; executor: string; kind: RunKind;
  startedAt: string; endedAt: string | null; outcome: RunOutcome | null;
};
// La préparation d'un ticket sur un écran (#240, lot 4) ; les heures sont celles du gestionnaire.
export type Preparation = {
  ticket: string; phase: PreparationPhase; at: string; openedBy: string | null;
  interviewEndedAt: string | null; pilotReadAt: string | null; pilotWroteAt: string | null;
};
// Une sous-tâche d'un découpage : `covers`, les points de la spec qu'elle couvre.
// T-146 : après le départ, une version du plan dit le sort de chaque sous-tâche : `subtask` (l'id de la sous-tâche du ticket) et `fate`
// vont ensemble ; absents tous deux, l'item est une sous-tâche neuve. `keep` : rien ne bouge ; `redo` : refaite, avec le texte de l'item ;
// `remove` : retirée (annulée, ses commits restent). Facultatifs : une version d'avant le départ n'en porte pas.
export const SPLIT_FATES = ["keep", "redo", "remove"] as const;
export type SplitFate = (typeof SPLIT_FATES)[number];
export type SplitItem = { repository: string; title: string; text: string; covers: string[]; subtask?: string; fate?: SplitFate };
// Une version de la spec (`text`) ou du découpage (`items`).
export type Revision = {
  ticket: string; file: RevisionFile; revision: number; text: string | null; items: SplitItem[] | null;
  note: string; at: string; approvedAt: string | null; approvedBy: string | null;
  // Facultatif (T-133) : qui avait coché l'option quand la version a été approuvée automatiquement (`approvedBy` est
  // alors `AUTO_APPROVER`) ; null ou absent pour un geste.
  optionBy?: string | null;
};
export type Mission = { spec: string | null; answers: string | null; split: string | null };
export type Problem = { id: string; message: string };

const TICKET_ID = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;
const SEQ = /^[1-9][0-9]{0,8}$/;
const COMMENT_ID = /^[0-9]{6}$/;
// Le nom d'un dépôt, celui que l'hôte accepte dans la config du projet (#190) :
// un ticket ne nomme jamais un dépôt que l'hôte refuserait toujours.
// project-config.ts le reprend d'ici.
export const REPO_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// Le nom d'un exécuteur, tel que l'hôte le donne (agent-executor-<n>), borné.
const EXECUTOR_NAME = /^[A-Za-z0-9._-]{1,64}$/;
// Une date et heure ISO 8601.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/;
// Même charset que validateGitRef (shared/src/safe-text/validate.ts), sans sa forme qui lève.
const REF = /^[A-Za-z0-9._/-]+$/;

export const isTicketId = (s: unknown): s is string => typeof s === "string" && TICKET_ID.test(s);
export const isSeq = (s: unknown): s is string => typeof s === "string" && SEQ.test(s);
export const isSubtaskId = (s: unknown): s is string => {
  if (typeof s !== "string") return false;
  const dot = s.indexOf(".");
  return dot > 0 && isTicketId(s.slice(0, dot)) && isSeq(s.slice(dot + 1));
};
export const isCommentId = (s: unknown): s is string => typeof s === "string" && COMMENT_ID.test(s);
export const isRepoName = (s: unknown): s is string => typeof s === "string" && REPO_NAME.test(s);
// Une base contient au plus un « : », et seulement dans la forme `stack:`.
export const isBranchBase = (s: unknown): s is string => {
  if (typeof s !== "string") return false;
  if (s.startsWith("stack:")) return isTicketId(s.slice("stack:".length));
  return isGitRef(s);
};
// Un nom de branche que git accepte, sans la forme `stack:` ; ce qui ferait
// passer la valeur pour un intervalle ou une réf invalide est refusé.
export const isGitRef = (s: unknown): s is string =>
  typeof s === "string" &&
  REF.test(s) &&
  !s.startsWith("-") &&
  !s.includes("..") &&
  !s.includes("//") &&
  !s.startsWith("/") &&
  !s.endsWith("/") &&
  !s.endsWith(".") &&
  !s.endsWith(".lock");

// Lit `raw[name]` et vérifie qu'il passe `check` ; sinon « <type>: <champ> … ».
function field<T>(raw: unknown, type: string, name: string, check: (v: unknown) => v is T): T {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ConnectorError(`${type}: expected an object`);
  }
  const v = (raw as Record<string, unknown>)[name];
  if (!check(v)) throw new ConnectorError(`${type}: ${name} is missing or invalid`);
  return v;
}

const isString = (v: unknown): v is string => typeof v === "string";
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === "string";
export const isIsoDate = (v: unknown): v is string => typeof v === "string" && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v));
// Un titre : une ligne non vide.
export const isTitle = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && !/[\r\n]/.test(v);
export const isExecutorName = (v: unknown): v is string => typeof v === "string" && EXECUTOR_NAME.test(v) && !v.startsWith("-");
// Une étiquette (décision 91) : une ligne sans caractère de contrôle, 64 octets au plus.
export const isLabel = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "" && !/[\u0000-\u001f\u007f-\u009f]/.test(v) && Buffer.byteLength(v, "utf8") <= 64;
// L'identifiant d'un geste d'un écran.
export const isGesture = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(v);
const nullOr = <T>(check: (v: unknown) => v is T) => (v: unknown): v is T | null => v === null || check(v);
const isNumber1 = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
const isPosInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const oneOf =
  <T extends string>(list: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === "string" && (list as readonly string[]).includes(v);
const isPriority = (v: unknown): v is 0 | 1 | 2 | 3 | 4 =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 4;

function parseRepo(raw: unknown): Repo {
  return {
    name: field(raw, "repository", "name", isRepoName),
    base: field(raw, "repository", "base", isBranchBase),
  };
}

// Un nom de sprint : une ligne de 200 octets au plus ; un état : un mot.
export const isSprint = (v: unknown): v is Sprint => typeof v === "object" && v !== null && !Array.isArray(v) &&
  isTitle((v as Sprint).name) && !/[\u0000-\u001f\u007f-\u009f]/.test((v as Sprint).name) && Buffer.byteLength((v as Sprint).name, "utf8") <= 200 &&
  typeof (v as Sprint).state === "string" && /^[a-z][a-z_-]{0,31}$/.test((v as Sprint).state);
// Un rang : des caractères ASCII visibles, 255 au plus (comparés octet par octet).
// Le reflet d'une tâche du Studio : des lignes courtes sans caractère de contrôle, jamais un texte libre.
const isShortLine = (v: unknown, max: number): v is string => isTitle(v) && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v) && Buffer.byteLength(v, "utf8") <= max;
export const isStudioView = (v: unknown): v is StudioView => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const { key, title, priority, status } = v as StudioView;
  return typeof key === "string" && /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,8}$/.test(key) && (title === null || isShortLine(title, 800)) &&
    (priority === null || (Number.isInteger(priority) && priority >= 0 && priority <= 4)) &&
    (status === null || (typeof status === "object" && !Array.isArray(status) && isShortLine(status.name, 200) &&
      typeof status.category === "string" && /^[a-z][a-z_-]{0,31}$/.test(status.category)));
};

export const isRank = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{1,255}$/.test(v);

// Les options : un objet dont chaque clé est une option connue, posée par `by` à `at`. Une clé d'un gestionnaire plus
// récent est refusée, jamais gardée : une option qu'on ne sait pas lire n'est pas une option cochée.
export function parseOptions(raw: unknown): TicketOptions {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConnectorError("ticket: options must be an object");
  const out: TicketOptions = {};
  for (const [name, stamp] of Object.entries(raw)) {
    if (!(OPTION_NAMES as readonly string[]).includes(name)) throw new ConnectorError(`ticket: unknown option ${JSON.stringify(name).slice(0, 40)}`);
    out[name as OptionName] = { by: field(stamp, "option", "by", isLabel), at: field(stamp, "option", "at", isIsoDate) };
  }
  return out;
}

const isDependsOn = (v: unknown): v is string[] => Array.isArray(v) && v.every(isTicketId) && new Set(v).size === v.length;

export const isChainStamp = (v: unknown): v is ChainStamp => typeof v === "object" && v !== null && !Array.isArray(v) &&
  Object.keys(v).length === 2 && isLabel((v as ChainStamp).by) && isIsoDate((v as ChainStamp).at);

const MISSIONS: readonly unknown[] = ["dev", "rebase", "qa", "recheck"];
const isInterrupted = (v: unknown): v is InterruptedMission => typeof v === "object" && v !== null && !Array.isArray(v) &&
  Object.keys(v).length === 3 && isTicketId((v as InterruptedMission).ticket) &&
  ((v as InterruptedMission).subtask === null || isSubtaskId((v as InterruptedMission).subtask)) && MISSIONS.includes((v as InterruptedMission).mission);
const isPassStamp = (v: unknown): v is PassStamp => typeof v === "object" && v !== null && !Array.isArray(v) &&
  Object.keys(v).every((k) => k === "by" || k === "at" || k === "interrupted") && isLabel((v as PassStamp).by) && isIsoDate((v as PassStamp).at) &&
  ((v as PassStamp).interrupted === undefined || isInterrupted((v as PassStamp).interrupted));

export const isChangeStamp = (v: unknown): v is ChangeStamp => typeof v === "object" && v !== null && !Array.isArray(v) &&
  Object.keys(v).length === 4 && isLabel((v as ChangeStamp).by) && isIsoDate((v as ChangeStamp).at) &&
  ((v as ChangeStamp).file === "spec" || (v as ChangeStamp).file === "split" || (v as ChangeStamp).file === "brief") &&
  Number.isSafeInteger((v as ChangeStamp).revision) && (v as ChangeStamp).revision >= 1;

export function parseTicket(raw: unknown): Ticket {
  const repos = field(raw, "ticket", "repositories", Array.isArray) as unknown[];
  const planning = raw as { sprint?: unknown; rank?: unknown; studio?: unknown; dependsOn?: unknown; chain?: unknown; pass?: unknown; parked?: unknown; changing?: unknown; resumes?: unknown; options?: unknown };
  return {
    id: field(raw, "ticket", "id", isTicketId),
    title: field(raw, "ticket", "title", isString),
    description: field(raw, "ticket", "description", isString),
    status: field(raw, "ticket", "status", oneOf(TICKET_STATUSES)),
    priority: field(raw, "ticket", "priority", isPriority),
    repositories: repos.map(parseRepo),
    updatedAt: field(raw, "ticket", "updatedAt", isIsoDate),
    gesture: field(raw, "ticket", "gesture", nullOr(isGesture)),
    createdBy: field(raw, "ticket", "createdBy", nullOr(isLabel)),
    ...(planning.sprint !== undefined && { sprint: field(raw, "ticket", "sprint", nullOr(isSprint)) }),
    ...(planning.rank !== undefined && { rank: field(raw, "ticket", "rank", nullOr(isRank)) }),
    ...(planning.studio !== undefined && { studio: field(raw, "ticket", "studio", isStudioView) }),
    ...(planning.dependsOn !== undefined && { dependsOn: field(raw, "ticket", "dependsOn", isDependsOn) }),
    ...(planning.chain !== undefined && { chain: field(raw, "ticket", "chain", isChainStamp) }),
    ...(planning.pass !== undefined && { pass: field(raw, "ticket", "pass", isPassStamp) }),
    ...(planning.parked !== undefined && { parked: field(raw, "ticket", "parked", isChainStamp) }),
    ...(planning.changing !== undefined && { changing: field(raw, "ticket", "changing", isChangeStamp) }),
    ...(planning.resumes !== undefined && { resumes: field(raw, "ticket", "resumes", isTicketId) }),
    ...(planning.options !== undefined && { options: parseOptions(planning.options) }),
  };
}

export function parseSubtask(raw: unknown): Subtask {
  return {
    id: field(raw, "subtask", "id", isSubtaskId),
    ticket: field(raw, "subtask", "ticket", isTicketId),
    repository: field(raw, "subtask", "repository", isRepoName),
    position: field(raw, "subtask", "position", isPosInt),
    rank: field(raw, "subtask", "rank", isPosInt),
    status: field(raw, "subtask", "status", oneOf(SUBTASK_STATUSES)),
    kind: field(raw, "subtask", "kind", oneOf(["implementation", "fix"] as const)),
    fixes: field(raw, "subtask", "fixes", (v): v is string | null => v === null || isSubtaskId(v)),
    reason: field(raw, "subtask", "reason", (v): v is "rebase" | null => v === null || v === "rebase"),
    branch: field(raw, "subtask", "branch", (v): v is string | null => v === null || isGitRef(v)),
    pr: field(raw, "subtask", "pr", isNullableString),
    title: field(raw, "subtask", "title", (v): v is string | null => v === null || isTitle(v)),
    text: field(raw, "subtask", "text", isString),
  };
}

export function parseRequest(raw: unknown): Request {
  return {
    id: field(raw, "request", "id", isSeq),
    ticket: field(raw, "request", "ticket", isTicketId),
    subtask: field(raw, "request", "subtask", nullOr(isSubtaskId)),
    text: field(raw, "request", "text", isString),
    recommended: field(raw, "request", "recommended", isNullableString),
    answer: field(raw, "request", "answer", isNullableString),
    at: field(raw, "request", "at", isIsoDate),
    context: field(raw, "request", "context", nullOr(isTitle)),
    revision: field(raw, "request", "revision", isPosInt),
    answeredAt: field(raw, "request", "answeredAt", nullOr(isIsoDate)),
    answeredBy: field(raw, "request", "answeredBy", nullOr(isLabel)),
    // Un adaptateur qui ne connaît pas le type ne le donne pas : la question est sans type. Une valeur hors liste est refusée.
    ...((raw as { type?: unknown }).type != null && { type: field(raw, "request", "type", isQuestionType) }),
  };
}

export function parseComment(raw: unknown): Comment {
  return {
    id: field(raw, "comment", "id", isCommentId),
    ticket: field(raw, "comment", "ticket", isTicketId),
    author: field(raw, "comment", "author", isString),
    kind: field(raw, "comment", "kind", oneOf(COMMENT_KINDS)),
    subtask: field(raw, "comment", "subtask", (v): v is string | null => v === null || isSubtaskId(v)),
    at: field(raw, "comment", "at", isString),
    text: field(raw, "comment", "text", isString),
    gesture: field(raw, "comment", "gesture", nullOr(isGesture)),
    by: field(raw, "comment", "by", nullOr(isLabel)),
  };
}

export function parsePreparation(raw: unknown): Preparation {
  return {
    ticket: field(raw, "preparation", "ticket", isTicketId),
    phase: field(raw, "preparation", "phase", oneOf(PREPARATION_PHASES)),
    at: field(raw, "preparation", "at", isIsoDate),
    openedBy: field(raw, "preparation", "openedBy", nullOr(isLabel)),
    interviewEndedAt: field(raw, "preparation", "interviewEndedAt", nullOr(isIsoDate)),
    pilotReadAt: field(raw, "preparation", "pilotReadAt", nullOr(isIsoDate)),
    pilotWroteAt: field(raw, "preparation", "pilotWroteAt", nullOr(isIsoDate)),
  };
}

// Un point couvert : une ligne non vide.
export const isCoverLine = isTitle;

export function parseSplitItem(raw: unknown): SplitItem {
  const o = raw as { subtask?: unknown; fate?: unknown };
  if ((o?.subtask === undefined) !== (o?.fate === undefined)) throw new ConnectorError("split item: subtask and fate go together");
  return {
    repository: field(raw, "split item", "repository", isRepoName),
    title: field(raw, "split item", "title", isTitle),
    text: field(raw, "split item", "text", isString),
    covers: field(raw, "split item", "covers", (v): v is string[] => Array.isArray(v) && v.every(isCoverLine)),
    ...(o.subtask !== undefined && { subtask: field(raw, "split item", "subtask", isSubtaskId), fate: field(raw, "split item", "fate", oneOf(SPLIT_FATES)) }),
  };
}

// Une spec a un texte et pas de sous-tâches ; un découpage, l'inverse (au moins une).
export function parseRevision(raw: unknown): Revision {
  const file = field(raw, "revision", "file", oneOf(REVISION_FILES));
  const text = field(raw, "revision", "text", isNullableString);
  const items = field(raw, "revision", "items", (v): v is unknown[] | null => v === null || Array.isArray(v));
  if (file === "spec" ? text === null || items !== null : text !== null || items === null || items.length === 0) {
    throw new ConnectorError(`revision: a ${file} has ${file === "spec" ? "a text and no items" : "items and no text"}`);
  }
  return {
    ticket: field(raw, "revision", "ticket", isTicketId),
    file,
    revision: field(raw, "revision", "revision", isNumber1),
    text,
    items: items === null ? null : items.map(parseSplitItem),
    note: field(raw, "revision", "note", isTitle),
    at: field(raw, "revision", "at", isIsoDate),
    approvedAt: field(raw, "revision", "approvedAt", nullOr(isIsoDate)),
    approvedBy: field(raw, "revision", "approvedBy", nullOr(isLabel)),
    ...((raw as { optionBy?: unknown }).optionBy !== undefined && { optionBy: field(raw, "revision", "optionBy", nullOr(isLabel)) }),
  };
}

export function parseRun(raw: unknown): Run {
  return {
    id: field(raw, "run", "id", isSeq),
    ticket: field(raw, "run", "ticket", isTicketId),
    subtask: field(raw, "run", "subtask", isSubtaskId),
    executor: field(raw, "run", "executor", isExecutorName),
    kind: field(raw, "run", "kind", oneOf(RUN_KINDS)),
    startedAt: field(raw, "run", "startedAt", isIsoDate),
    endedAt: field(raw, "run", "endedAt", (v): v is string | null => v === null || isIsoDate(v)),
    outcome: field(raw, "run", "outcome", (v): v is RunOutcome | null => v === null || oneOf(RUN_OUTCOMES)(v)),
  };
}

export function parseMission(raw: unknown): Mission {
  return {
    spec: field(raw, "mission", "spec", isNullableString),
    answers: field(raw, "mission", "answers", isNullableString),
    split: field(raw, "mission", "split", isNullableString),
  };
}

export function parseProblem(raw: unknown): Problem {
  return {
    id: field(raw, "problem", "id", isString),
    message: field(raw, "problem", "message", isString),
  };
}

// Les sous-tâches vivantes : celles qui ne sont pas annulées. Une sous-tâche
// annulée sort de tout : sa pile, la sous-tâche active, la QA (décision 46). Un correctif de
// la sous-tâche annulée n'a plus rien à corriger : il sort avec elle (T-48.12).
export function live(subtasks: Subtask[]): Subtask[] {
  const gone = new Set(subtasks.filter((s) => s.status === "cancelled").map((s) => s.id));
  return subtasks.filter((s) => s.status !== "cancelled" && !(s.kind === "fix" && s.fixes !== null && gone.has(s.fixes)));
}

// La pile d'un dépôt : ses sous-tâches d'implémentation vivantes, par
// position. Un correctif partage la position de celle qu'il corrige : il n'y est pas.
// `merged` : les sous-tâches dont la PR est fusionnée, qui en sortent (décision 50).
export function stackOf(subtasks: Subtask[], repository: string, merged: Set<string> = new Set()): Subtask[] {
  return live(subtasks)
    .filter((s) => s.kind === "implementation" && s.repository === repository && !merged.has(s.id))
    .sort((a, b) => a.position - b.position);
}

// La borne d'un titre de ticket, en octets : le canal de l'orchestrateur refuse au-delà ; l'hôte la
// tient aussi pour la proposition de suite d'une QA, qu'il ne doit pas accepter si le canal la refuse.
export const TICKET_TITLE_MAX = 200;
