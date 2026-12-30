import { DRAFT_STATES, isDraftId, type DraftMark, type DraftStamp, type DraftState } from "../../../../shared/src/container-api/drafts.ts";
import { isRedoState, REBUILD_CAPABILITY } from "../../../../shared/src/container-api/rebuild.ts";
import { CI_STATE_CAPABILITY, isCiPass } from "../../../../shared/src/container-api/ci-state.ts";
import { isUnprovenReason, MERGED_PROOF_CAPABILITY, PR_LEFTOVER_IDS_MAX, PR_MERGED_CAPABILITY } from "../../../../shared/src/container-api/merged-proof.ts";
import { isExecutorPause, PAUSE_STATE_CAPABILITY } from "../../../../shared/src/container-api/pause-state.ts";
import { ASIDE_STATES, type AsideAction, type AsideEffect, type AsideReason, type AsideState } from "../../../../shared/src/container-api/aside.ts";
import { connect } from "node:net";
import { parseResearchQuestions, type ResearchQuestion } from "../../../../shared/src/ticket/research-questions.ts";
import type { ConsolidationResult } from "../../../../shared/src/ticket/subjects.ts";
import { isQuestionType } from "../../../../shared/src/ticket/model.ts";
import type { BriefLink } from "../../../../shared/src/ticket/brief-links.ts";
import { BRIEF_FILE_PART } from "../../../../shared/src/ticket/brief-files.ts";
import { BASE_CONTAINS_MAX, DEFECT_REASONS, NOTEBOOK_KINDS, STOP_LOSSES, type DefectReason, type NotebookKind } from "../../../../shared/src/container-api/missions.ts";
import { DELIVERY_KINDS, type DeliveryKind } from "../../../../shared/src/container-api/qa-dossier.ts";
import type { QaTour } from "../../../../shared/src/container-api/qa-tour.ts";
import type { VerifiedResult } from "../../../../shared/src/container-api/qa-verified.ts";
import { readTourState } from "../../../../shared/src/container-api/qa-tour-state.ts";
import { readTour } from "../../../../shared/src/ticket/tour.ts";
import { parseStackComparison, type StackComparison } from "../../../../shared/src/ticket/stack-comparison.ts";
import { parseCiState, type CiState } from "../../../../shared/src/container-api/ci.ts";
import type {
  Arrived, AlignOutcome, ExecutorStatus, HeldMission, HostEvent, MissionKind, StoppedEvent, MissionSpec, ModelUsage, Overlap, QaFinding, QaReport, ReplaceOutcome, SessionState, SessionUsage, StackBranch, StackState,
} from "../../../../shared/src/container-api/missions.ts";

// Contrat de l'API hôte, vu de l'orchestrateur (qui tourne dans un container).
// L'hôte l'implémente (plan 1c) sur un socket ; `socketHost` en est le client.
//
// Format sur le fil, une ligne JSON dans chaque sens :
//   {"op":"status"}                                  -> {"ok":true,"executors":[ExecutorStatus…]}
//   {"op":"assign","to":…,"mission":{MissionSpec}}   -> {"ok":true,"cleared":["<chemin sous le clone>"…]} (cleared : facultatif, les verrous git orphelins levés)
//   {"op":"release","to":…,"publish"?:true}          -> {"ok":true} (publish : T-48.10, les commits non rendus de la mission sont copiés dans le miroir d'équipe avant)
//   {"op":"events","after":<n>}                      -> {"ok":true,"events":[HostEvent…],"last":<n>}
//   {"op":"stack","branches":[{"repository":…,"branch":…,"base":…,"top"?:…,"fromTicket"?:<bool>}…]}   (fromTicket : T-23, la base est le sommet d'un autre ticket)
//                                                    -> {"ok":true,"branches":[{"branch":…,"current":<bool>,"builtOn":<sha or null>}…]}
//   {"op":"arrived","repository":…,"base":…,"top":…,"since":<sha>}   (T-56, lecture seule : ce qui est arrivé sur la base depuis `since`, contre ce que la pile de `top` change)
//                                                    -> {"ok":true,"tip":<sha>,"advanced":<bool>,"commits":<n>,"files":<n>,"sharedCount":<n>,"shared":[<chemin>…]} (Arrived)
//   {"op":"overlap","repository":…,"base":…,"top":…,"others":[<branche>…]}   (T-56, lecture seule : les fichiers que la pile de `top` change en commun avec d'autres piles)
//                                                    -> {"ok":true,"overlaps":[{"top":…,"sharedCount":<n>,"shared":[<chemin>…]}…]}
//   {"op":"replace","repository":…,"branch":…,"base":…}
//                                                    -> {"ok":true,"kind":"current"|"replaced"|"needs-agent",…} (ReplaceOutcome)
//   {"op":"split","repository":…,"branch":…,"to":…,"onTop":<n>}   (T-154 : les n derniers commits de `branch` vont sur la branche `to` de la sous-tâche de résolution)
//                                                    -> {"ok":true,"kept":<sha>,"tip":<sha>,"already":<bool>}
//   {"op":"compare","repository":…,"branch":…,"oldBase":<sha>,"oldTip":<sha>}   (T-118, lecture seule : ce qu'un replacement a changé de la branche, commit par commit)
//                                                    -> {"ok":true,"comparison":{StackComparison}}
//   {"op":"ci-setting","repository":…}   (T-142, lecture seule : le réglage `ci` du dépôt) -> {"ok":true,"setting":{"command":…,"timeoutSeconds":<n>}|null}
//   {"op":"align","repository":…,"branches":[{"branch":…,"pairs":[[<équipe>,<signé>]…]}…]}
//                                                    -> {"ok":true,"kind":"aligned"|"current"|"refused",…} (AlignOutcome)
//   {"op":"usage","executor":…,"since":<ISO>}       -> {"ok":true,"usage":{SessionUsage}|null}
//   tout refus                                       -> {"ok":false,"error":"…"}
//
// `events` : les évènements d'id > `after`, par id croissant ; `last` est le
// plus grand id du journal de l'hôte (0 s'il est vide). L'id d'un `done` est
// pris au moment où l'hôte l'ajoute au journal. Un `last` inférieur au curseur
// de l'orchestrateur signale un journal reparti de zéro.
//
// `assign` refuse une sous-tâche déjà tenue par un autre exécuteur
// (`"<sous-tâche> is held by <exécuteur>"`). Il peut être long (préparer le
// clone, lancer la session) : son délai est séparé, 120 s par défaut. Chaque
// étape de l'hôte a son propre délai (git 20 à 60 s, incus et hc 30 s), dont la
// somme dépasse 120 s : un assign très lent peut être accepté par l'hôte après
// que ce client a abandonné. Le tour suivant le voit tenu et `ready`, et le
// remet `in-dev` (la branche « tenue mais ready » de tick.ts) : rien ne se perd.
//
// La reprise d'une session perdue est `release` puis `assign` de la même
// mission : l'hôte la reconnaît au clone, déjà sur `agent/<sous-tâche>`, dont
// il garde le travail tel quel, même non commité.
//
// `session` (de l'état d'un exécuteur) : `none` = container démarré, hc joignable, aucun terminal ;
// un container arrêté, un exec en échec ou hors délai vaut `unknown`, comme un
// exécuteur libre dont un clone a des changements suivis (il refuserait tout). Seuls `lost` et
// `exited` déclenchent une reprise ; un exécuteur `unknown` n'est pas libre
// (aucune mission ne lui est donnée) et la reprise ne le libère jamais.

const KINDS: readonly string[] = ["dev", "rebase", "qa", "recheck", "consolidate"];
const STOP_REASONS: readonly string[] = ["cancelled", "paused", "changes", "priority"];

// Ce que l'hôte répond à la demande d'une ligne au Pilote (T-161.2) : s'il l'a tapée, dans quel état il a trouvé la session
// (`rest` : idle ou done ; `absent` : lancée si elle l'a pu, `failed` sinon), depuis quand elle est au repos (`restMs`) ou bloquée ou
// illisible (`stuckMs`), et si la garde de 60 s après la ligne précédente a retenu la ligne (`settling`).
export type PilotAsked = {
  told: boolean; started: boolean; settling: boolean;
  state: "rest" | "working" | "blocked" | "unknown" | "absent" | "failed";
  restMs: number | null; stuckMs: number | null;
};
export type PilotAskRequest = { ticket: string | null; type: boolean; minRestMs: number; resetStuck?: boolean; drain?: boolean };
const PILOT_STATES: readonly string[] = ["rest", "working", "blocked", "unknown", "absent", "failed"];
function parsePilotAsked(r: Obj): PilotAsked {
  const ms = (v: unknown): number | null => (v === null || v === undefined ? null : Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : (() => { throw new Error("durée invalide"); })());
  if (typeof r.told !== "boolean" || !isStr(r.state) || !PILOT_STATES.includes(r.state)) throw new Error("réponse de ligne au Pilote invalide");
  return { told: r.told, started: r.started === true, settling: r.settling === true, state: r.state as PilotAsked["state"], restMs: ms(r.restMs), stuckMs: ms(r.stuckMs) };
}

export interface HostApi {
  // La ligne de demande du Pilote pour un ticket (T-161.2) : l'hôte décide « au repos ? » et tape un texte fixe, le ticket seul.
  // Absent d'un hôte plus ancien : aucune ligne n'est demandée.
  askPilot?(req: PilotAskRequest): Promise<PilotAsked>;
  status(): Promise<ExecutorStatus[]>;
  // T-183 : les capacités que l'hôte a annoncées à la dernière lecture d'état (`status`) ; absent d'un hôte plus ancien, ou avant la
  // première lecture : aucune. L'orchestrateur n'envoie `aside` qu'à un hôte qui annonce ASIDE_CAPABILITY.
  capabilities?(): readonly string[];
  // T-183 : écarter un exécuteur qui perd ses missions (le faire refaire, ou l'écarter pour l'humain) ; seul ce canal le peut.
  aside?(to: string, action: AsideAction, reason: AsideReason): Promise<AsideEffect>;
  // Les verrous git orphelins que l'hôte a levés avant de préparer le clone (absent d'un hôte plus ancien).
  assign(to: string, mission: MissionSpec): Promise<{ cleared?: string[] } | void>;
  release(to: string, opts?: { publish?: boolean }): Promise<void>;
  // T-132 : arrête la mission de l'exécuteur sans rien perdre (60 s pour commiter et rendre un compte rendu d'étape, puis
  // l'hôte copie les commits dans le miroir d'équipe et libère). Rend la main tout de suite ; demandé deux fois, il n'en
  // fait qu'un. Un hôte d'avant le verbe ne le connaît pas : `release` d'avant (`released: true`), comme avant ce ticket.
  stop(to: string, reason?: "cancelled" | "paused" | "changes" | "priority"): Promise<{ released: boolean }>;
  events(after: number): Promise<{ events: HostEvent[]; last: number }>;
  // Un état par branche, dans l'ordre demandé.
  stack(branches: StackBranch[]): Promise<StackState[]>;
  // T-56 : ce qui est arrivé sur la base d'une pile depuis un point vérifié, contre ce que la pile change (lecture seule).
  arrived(repository: string, base: string, top: string, since: string): Promise<Arrived>;
  // T-56 : les fichiers que la pile de `top` change en commun avec celles de `others` (lecture seule) ; une pile sans fichier en commun n'est pas rendue.
  overlap(repository: string, base: string, top: string, others: string[]): Promise<Overlap[]>;
  // T-42 : rejoue la branche sur sa base par le programme de l'hôte, sans exécuteur ;
  // `needs-agent` laisse la branche intacte (conflit, commit vide, branche inhabituelle).
  replace(branch: StackBranch): Promise<ReplaceOutcome>;
  // T-154 : sépare les `onTop` derniers commits de la branche rejouée sur `to`, la branche de la sous-tâche de résolution que
  // l'orchestrateur vient de créer (l'hôte le refuse hors du sommet de la pile) ; rejoué, sans effet de plus.
  split(repository: string, branch: string, to: string, onTop: number): Promise<{ kept: string; tip: string }>;
  // T-118 : ce qu'un replacement a changé de la branche, établi par le programme de l'hôte sur ses miroirs (lecture
  // seule) : `oldBase` et `oldTip` sont ceux que `replace` a rendus. Une liste que l'hôte ne sait pas établir, ou un hôte
  // qui ne connaît pas le verbe (une HostError), vaut « inconnue » : la QA entière.
  compare(branch: StackBranch, before: { oldBase: string; oldTip: string; byProgram?: boolean }): Promise<StackComparison>;
  // T-127 : l'état de la vérification de CI d'une branche (`agent/<sous-tâche>`) ou de la base (`origin/<branche>`) :
  // rien, en cours, ou un résultat que l'hôte a établi sur le code de sortie. `unset` : le dépôt n'a pas de commande de CI ;
  // `unsupported` : un hôte qui ne connaît pas le verbe. Dans les deux cas, rien ne change pour le ticket.
  ciResult(repository: string, branch: string): Promise<CiState | "unset" | "unsupported">;
  // T-127 : lance la commande sur la branche, dans l'exécuteur libre `to`, sans attendre (l'hôte la lance sans agent) ;
  // rend l'état (`running`, ou `done` quand le résultat est déjà gardé). Une HostError : l'exécuteur n'est pas libre, le suivant.
  ciRun(to: string, repository: string, branch: string): Promise<CiState>;
  // T-142 : le réglage `ci` du dépôt (la commande et son temps), que la mission d'un développeur nomme ; null : sans réglage,
  // ou un hôte qui ne connaît pas le verbe (rien ne change).
  ciSetting(repository: string): Promise<{ command: string; timeoutSeconds: number } | null>;
  // T-74 : aligne les branches de l'équipe d'un dépôt sur les commits signés que `forge ship` a livrés, d'après
  // la correspondance du poste, que l'hôte vérifie entière ; tout ou rien. Un hôte sans la capacité `git.align`
  // répond par une erreur (HostError) : rien n'a bougé.
  align(repository: string, branches: { branch: string; pairs: [string, string][] }[]): Promise<AlignOutcome>;
  // T-72 : la même lecture, sans rien déplacer : `no-object` dit que la branche est dans le socle (sommet dans
  // `base`, ou rejeu vide : la fusion par écrasement) ; tout autre résultat dit qu'elle n'y est pas. Absent d'un
  // hôte plus ancien : une HostError (« unknown field check »), jamais « fusionnée ».
  // T-220 : avec `proof`, et seulement si l'hôte annonce MERGED_PROOF_CAPABILITY (sinon la demande reste celle d'avant), la
  // réponse a trois valeurs : `no-object` (fusionnée), `not-merged` (non) et `unproven` (pas prouvé, avec sa raison).
  // T-239 : seulement si l'hôte annonce PR_MERGED_CAPABILITY (sinon la demande reste celle d'avant, sans `linked` ni `pr`) : `linked` garde
  // l'épreuve par l'arbre mais la fait dire « pas prouvé : la pull request n'est pas encore lue » au lieu de « non » ou « conflit » ;
  // `pr` (ce que le poste a lu : la branche où elle est entrée, le commit de fusion, le sommet à la fusion) fait refaire par l'hôte les
  // deux contrôles de la pull request fusionnée : `pr-merged` (avec le travail non livré), `pr-other-base` ou `unproven`.
  inBase(branch: StackBranch, opts?: { proof?: boolean; linked?: boolean; pr?: { base: string; merge: string; tip: string } }): Promise<ReplaceOutcome>;
  // Décision 51 : l'hôte rafraîchit les miroirs des dépôts qui ont une clé de
  // déploiement, au plus toutes les cinq minutes ; un échec n'échoue pas le verbe.
  refresh(): Promise<Refreshed>;
  // La base d'un dépôt (null : aucun commit) et si le miroir d'origine a cette
  // branche, ou `branch` quand il est donné.
  // `fetchedAt` : l'instant (ms) du dernier fetch du miroir, null s'il n'y en a pas ; absent d'un
  // hôte plus ancien. `pushedAt` : pour un dépôt que la machine de l'humain pousse, l'instant (ms) du
  // dernier envoi reçu (null avant le premier) ; il remplace `fetchedAt`, qu'un envoi n'écrit pas.
  // Absent d'un hôte plus ancien ou d'un dépôt qui n'est pas poussé.
  // `contains` (T-28) : ceux des commits donnés que la branche du miroir contient ; absent d'un hôte plus ancien,
  // et quand aucun commit n'est donné.
  // `deployKey` et `refreshWithinMs` (T-28.2) : le dépôt a une clé de déploiement (l'hôte le rafraîchit seul) et le
  // délai au plus d'un rafraîchissement, null sans clé ; absents d'un hôte plus ancien : le conseil dit les deux gestes.
  base(repository: string, branch?: string, contains?: string[]): Promise<{
    base: string | null; present: boolean; fetchedAt?: number | null; pushedAt?: number | null; contains?: string[]; deployKey?: boolean; refreshWithinMs?: number | null;
  }>;
  // Les branches que l'hôte a déjà vues (le miroir des agents, ou une fiche de
  // branche) : une sous-tâche dont la branche a été vue n'est jamais annulée.
  seen(branches: { repository: string; branch: string }[]): Promise<{ branch: string; seen: boolean }[]>;
  // L'hôte seul écrit dans le dossier des briefs : un brief du Pilote (les
  // tickets qui pointent vers lui), et les liens d'un ticket.
  writeBrief(set: string, path: string, text: string): Promise<{ tickets: string[] }>;
  // T-262 : le brouillon de brief du Pilote (`id` null : un nouveau, dont l'hôte tire l'identifiant), et ce qu'il en dit. Absents d'un hôte
  // plus ancien, ou qui n'annonce pas PILOT_DRAFTS_CAPABILITY : le canal le refuse sans rien envoyer. Ni dépôt ni suppression : ce sont
  // les gestes de l'humain, par le protocole du poste.
  writeDraft?(id: string | null, title: string, text: string): Promise<DraftStamp>;
  markDraft?(id: string, state: DraftMark): Promise<DraftStamp>;
  setLinks(ticket: string, briefs: string[]): Promise<BriefLink[]>;
  // T-139 : les options d'un brief passent une fois aux tickets créés ; l'hôte retire ces entrées (l'empreinte dit laquelle) et
  // rend combien il en a retiré : moins que demandé, c'est qu'un autre appel les a déjà passées.
  spendOptions(entries: { set: string; name: string; hash: string }[]): Promise<number>;
  // Le contrôle des secrets et des bornes de texte d'une entrée que le Pilote dépose au carnet : la liste des secrets
  // est à l'hôte. Refuse (HostError) ; ne rend rien d'autre que « ok ».
  checkNotebookEntry(entry: { title: string; text: string; files: string[] }): Promise<void>;
  // Ce qu'un document du Studio met dans un jeu, ou retire (text null), si le
  // fichier a encore le hash `expect` (spec de la synchro des briefs, §5.4).
  syncBrief(set: string, path: string, text: string | null, expect: string | null): Promise<BriefSynced>;
  // Un fichier du Studio (PDF, PNG, JPEG) mis dans un jeu, ou retiré (file null), aux mêmes conditions ; en morceaux,
  // sous la borne d'une requête (host/src/container-api/brief-file.ts).
  syncBriefFile(set: string, path: string, file: { bytes: Buffer; sha256: string } | null, expect: string | null): Promise<BriefSynced>;
  // Ce qu'a consommé la session Claude Code lancée sur `executor` avant `since` (le début
  // d'un passage) ; null : aucune (une autre session, un autre outil, pas de transcription).
  usage(executor: string, since: string): Promise<SessionUsage | null>;
  // Une ligne que l'hôte écrit (T-26) : `qa-stopped` à l'exécuteur dont la QA n'a plus d'objet, `unreturned` à celui dont le tour est fini sans rendre sa mission, `idle` à celui dont la session est occupée sans consommer (T-109),
  // `fixes-created` au Pilote, réveillé sur ce que forge a créé seul (ids seulement). Rend
  // si la ligne a été tapée ; une session absente ou occupée n'est pas une erreur.
  notify(to: string, what: "qa-stopped" | "unreturned" | "idle" | "fixes-created" | "fixes-refused" | "returned", ticket: string, subtasks?: string[]): Promise<boolean>;
}

const USAGE_FIELDS = ["requests", "inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"] as const;
function parseUsage(v: unknown): SessionUsage | null {
  if (v === null) return null;
  if (!exact(v, ["sessionId", "models"]) || !isStr(v.sessionId) || !Array.isArray(v.models)) throw new Error("usage invalide");
  const models = v.models.map((m: unknown): ModelUsage => {
    if (!exact(m, ["model", ...USAGE_FIELDS]) || !isStr(m.model) || !USAGE_FIELDS.every((k) => isId(m[k]))) throw new Error("usage invalide");
    return m as unknown as ModelUsage;
  });
  return { sessionId: v.sessionId, models };
}

export type BriefSynced = {
  outcome: "written" | "moved" | "same"; hash: string | null;
  change: { number: number; tickets: { ticket: string; paths: string[] }[] } | null;
};

function parseSynced(r: Obj): BriefSynced {
  if (!exact(r, ["ok", "outcome", "hash", "change"]) || !["written", "moved", "same"].includes(r.outcome as string) ||
    !(r.hash === null || isStr(r.hash))) throw new Error("réponse brief-sync ou brief-file invalide");
  let change: BriefSynced["change"] = null;
  if (r.change !== null) {
    const c = r.change as Obj;
    if (typeof c !== "object" || !exact(c, ["number", "tickets"]) || typeof c.number !== "number" || !Array.isArray(c.tickets) ||
      !c.tickets.every((t: unknown) => exact(t, ["ticket", "paths"]) && isStr((t as Obj).ticket) &&
        Array.isArray((t as Obj).paths) && ((t as Obj).paths as unknown[]).every(isStr))) throw new Error("changement invalide");
    change = { number: c.number, tickets: c.tickets as { ticket: string; paths: string[] }[] };
  }
  return { outcome: r.outcome as BriefSynced["outcome"], hash: r.hash as string | null, change };
}

function parseCiReply(r: Obj): CiState {
  const c = parseCiState(r.ci);
  if (c === null || !exact(r, ["ok", "ci"])) throw new Error("réponse ci invalide");
  return c;
}

export type Refreshed = { refreshed: string[]; failed: { repository: string; error: string }[] };

// `code` (T-126, optionnel : un hôte plus ancien n'en donne pas) : un refus que l'orchestrateur reconnaît sans lire la phrase.
export const BASE_NOT_MERGED = "base-not-merged";
export class HostError extends Error {
  code: string | undefined;
  constructor(message?: string, code?: string) { super(message); this.code = code; }
}
// Une requête dont la réponse ne s'est pas lue (délai, connexion fermée, ligne illisible ou invalide) :
// l'hôte a pu l'appliquer. Un refus de l'hôte est une réponse, et n'en est pas une.
export class HostLost extends HostError {}
// Une requête restée sans réponse dans son délai.
export class HostTimeout extends HostLost {}

// `paused` : un exécuteur que l'humain a mis en pause (forge team pause) ; il garde sa mission.
const SESSIONS: readonly string[] = ["none", "idle", "working", "done", "blocked", "exited", "lost", "unknown", "paused", "error"];
const MAX_REPLY = 4 * 1024 * 1024;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Les clés de l'objet sont exactement `keys` : toute dérive de l'hôte est bruyante.
// Les clés exactes, plus celles de `optional` si elles sont là (un champ ajouté sans casser un hôte plus ancien).
function exact(v: unknown, keys: string[], optional: string[] = []): v is Obj {
  return isObj(v) && keys.every((k) => k in v) && Object.keys(v).every((k) => keys.includes(k) || optional.includes(k));
}

const isStr = (v: unknown): v is string => typeof v === "string";
const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function parseHeld(v: unknown): HeldMission | null {
  if (v === null) return null;
  const keys = ["kind", "ticket", "subtask", "repository", "branch", "base"];
  if (!exact(v, keys) || !keys.every((k) => isStr(v[k])) || !KINDS.includes(v.kind as string)) throw new Error("mission invalide");
  return { kind: v.kind as MissionKind, ticket: v.ticket as string, subtask: v.subtask as string, repository: v.repository as string, branch: v.branch as string, base: v.base as string };
}

function parseExecutors(v: unknown): ExecutorStatus[] {
  if (!Array.isArray(v)) throw new Error("executors n'est pas un tableau");
  return v.map((e) => {
    if (
      !exact(e, ["name", "mission", "session"], ["aside", "redo", "ci", "pause"]) || !isStr(e.name) || !isStr(e.session) || !SESSIONS.includes(e.session) ||
      (e.aside !== undefined && !(isStr(e.aside) && (ASIDE_STATES as readonly string[]).includes(e.aside))) ||
      (e.redo !== undefined && !isRedoState(e.redo)) ||
      (e.ci !== undefined && !isCiPass(e.ci)) ||
      (e.pause !== undefined && !isExecutorPause(e.pause))
    ) {
      throw new Error("exécuteur invalide");
    }
    return { name: e.name, mission: parseHeld(e.mission), session: e.session as SessionState, ...(e.aside === undefined ? {} : { aside: e.aside as AsideState }), ...(e.redo === undefined ? {} : { redo: e.redo }), ...(e.ci === undefined ? {} : { ci: { repository: e.ci.repository, branch: e.ci.branch } }), ...(e.pause === undefined ? {} : { pause: { by: e.pause.by, since: e.pause.since } }) };
  });
}

function parseEvent(e: unknown): HostEvent {
  if (!isObj(e) || !isId(e.id) || !isStr(e.executor) || !isStr(e.ticket) || !isStr(e.subtask)) {
    throw new Error("évènement invalide");
  }
  const base = { id: e.id, executor: e.executor, ticket: e.ticket, subtask: e.subtask };
  if (
    e.kind === "ask" && exact(e, ["id", "kind", "executor", "ticket", "subtask", "text", "recommended", "mission"], ["type"]) &&
    isStr(e.text) && (e.recommended === null || isStr(e.recommended)) && KINDS.includes(e.mission as string) &&
    (e.type === undefined || isQuestionType(e.type))
  ) {
    return { ...base, kind: "ask", text: e.text, recommended: e.recommended as string | null, ...(e.type === undefined ? {} : { type: e.type }), mission: e.mission as MissionKind };
  }
  if (e.kind === "no-object" && exact(e, ["id", "kind", "executor", "ticket", "subtask", "text", "mission"]) && isStr(e.text) && KINDS.includes(e.mission as string)) {
    return { ...base, kind: "no-object", text: e.text, mission: e.mission as MissionKind };
  }
  // T-132 : la fin de l'arrêt d'une mission. Un hôte qui n'arrête rien n'en journalise pas.
  if (
    e.kind === "stopped" && exact(e, ["id", "kind", "executor", "ticket", "subtask", "report", "agentReported", "reason", "mission"], ["lost"]) &&
    isStr(e.report) && typeof e.agentReported === "boolean" && KINDS.includes(e.mission as string) &&
    (e.reason === null || (isStr(e.reason) && STOP_REASONS.includes(e.reason))) &&
    (e.lost === undefined || (isStr(e.lost) && (STOP_LOSSES as readonly string[]).includes(e.lost)))
  ) {
    return {
      ...base, kind: "stopped", report: e.report, agentReported: e.agentReported, reason: e.reason as StoppedEvent["reason"], mission: e.mission as MissionKind,
      ...(e.lost === undefined ? {} : { lost: e.lost as StoppedEvent["lost"] }),
    };
  }
  if (
    e.kind === "done" && exact(e, ["id", "kind", "executor", "ticket", "subtask", "branch", "report", "mission", "qa"], ["consolidation", "noCommit", "onTop", "questions"]) &&
    isStr(e.branch) && (e.report === null || isStr(e.report)) && KINDS.includes(e.mission as string) && (e.noCommit === undefined || e.noCommit === true) &&
    (e.onTop === undefined || (typeof e.onTop === "number" && Number.isInteger(e.onTop) && e.onTop >= 0))
  ) {
    const mission = e.mission as MissionKind;
    // Le compte rendu structuré n'existe que pour une QA, et la QA l'a toujours.
    const qa = mission === "qa" ? parseQa(e.qa) : e.qa === null ? null : bad();
    // Le résultat d'une consolidation (T-128) : gardé tel que l'hôte l'a vérifié ; l'orchestrateur le relit et le borne avant d'écrire.
    if (mission !== "consolidate" && e.consolidation !== undefined && e.consolidation !== null) bad();
    // T-144 : les questions d'une recherche, d'une mission de développement seulement ; la forme est celle que l'hôte a vérifiée, relue ici.
    if (e.questions !== undefined && mission !== "dev") bad();
    let questions: ResearchQuestion[] | undefined;
    if (e.questions !== undefined) {
      try {
        questions = parseResearchQuestions(e.questions);
      } catch {
        bad();
      }
    }
    return { ...base, kind: "done", branch: e.branch, report: e.report as string | null, mission, qa, ...(questions === undefined ? {} : { questions }), ...(mission === "consolidate" ? { consolidation: (e.consolidation ?? null) as ConsolidationResult | null } : {}), ...(e.noCommit === true && mission === "dev" ? { noCommit: true as const } : {}), ...(typeof e.onTop === "number" && mission === "rebase" ? { onTop: e.onTop } : {}) };
  }
  throw new Error("évènement invalide");
}

const bad = (): never => {
  throw new Error("évènement invalide");
};

// Un `done` journalisé avant `ran`, `prs` ou la relecture de la pile n'en a pas : une
// liste vide ou rien, jamais un évènement invalide (qui bloquerait le tour).
const QA_OPTIONAL = ["ran", "prs", "goal", "topic", "review", "required", "attention", "followUp", "observations", "summary", "deliveryNotes", "humanTests", "frameGap", "tour", "tourState", "dossierOnly", "verified"];
// La raison d'un défaut (T-143), optionnelle : une valeur hors de la liste fermée rend l'évènement invalide.
function parseReason(v: unknown): { reason?: DefectReason } {
  if (v === undefined) return {};
  return isStr(v) && (DEFECT_REASONS as readonly string[]).includes(v) ? { reason: v as DefectReason } : bad();
}
// La marque de sécurité (T-155), optionnelle : vraie ou absente (l'hôte omet « faux »).
function parseSecurity(v: unknown): { security?: true } {
  if (v === undefined) return {};
  return v === true ? { security: true } : bad();
}
function parseFindings(v: unknown): QaFinding[] {
  if (!Array.isArray(v)) return bad();
  return v.map((f) => {
    if (!exact(f, ["subtask", "file", "line", "text"], ["reason", "security"]) || !(f.subtask === null || isStr(f.subtask)) || !isStr(f.file) || typeof f.line !== "number" || !isStr(f.text)) bad();
    const o = f as Obj;
    return { subtask: o.subtask as string | null, file: o.file as string, line: o.line as number, text: o.text as string, ...parseReason(o.reason), ...parseSecurity(o.security) };
  });
}
function parseStrings(v: unknown): string[] {
  return Array.isArray(v) && v.every(isStr) ? (v as string[]) : bad();
}
// La forme de la visite que l'hôte a contrôlée et complétée (shared/src/ticket/tour.ts) : une autre forme rend l'évènement invalide.
const parseTour = (v: unknown): QaTour => readTour(v) ?? bad();
function parseQa(v: unknown): QaReport {
  const keys = ["verdict", "defects", ...(isObj(v) ? QA_OPTIONAL.filter((k) => k in v) : [])];
  if (!exact(v, keys) || (v.verdict !== "ok" && v.verdict !== "ko") || !Array.isArray(v.defects)) bad();
  const r = v as Obj;
  const ran = r.ran === undefined ? [] : parseStrings(r.ran);
  const defects = (r.defects as unknown[]).map((d) => {
    if (!exact(d, ["subtask", "text"], ["reason", "security"]) || !(d.subtask === null || isStr(d.subtask)) || !isStr(d.text)) bad();
    const o = d as Obj;
    return { subtask: o.subtask as string | null, text: o.text as string, ...parseReason(o.reason), ...parseSecurity(o.security) };
  });
  const prs = r.prs === undefined ? [] : Array.isArray(r.prs) ? (r.prs as unknown[]).map((t) => {
    if (!exact(t, ["subtask", "title", "body"]) || !isStr(t.subtask) || !isStr(t.title) || !isStr(t.body)) bad();
    const o = t as Obj;
    return { subtask: o.subtask as string, title: o.title as string, body: o.body as string };
  }) : bad();
  const out: QaReport = { verdict: r.verdict as "ok" | "ko", defects, ran, prs };
  // T-244 : l'objectif et le sujet court du ticket, deux textes déjà contrôlés par l'hôte ; absents d'un rapport d'avant.
  if (r.goal !== undefined) out.goal = isStr(r.goal) ? r.goal : bad();
  if (r.topic !== undefined) out.topic = isStr(r.topic) ? r.topic : bad();
  // T-155 : le rapport d'une mission courte, que l'hôte marque ; vrai ou absent.
  if (r.dossierOnly !== undefined) out.dossierOnly = r.dossierOnly === true ? true : bad();
  if (r.review !== undefined) {
    if (!exact(r.review, ["commit", "findings", "notRead", "deduced"]) || !isStr(r.review.commit)) bad();
    const o = r.review as Obj;
    out.review = { commit: o.commit as string, findings: parseFindings(o.findings), notRead: parseStrings(o.notRead), deduced: parseStrings(o.deduced) };
  }
  if (r.required !== undefined) {
    if (!Array.isArray(r.required)) bad();
    out.required = (r.required as unknown[]).map((x) => {
      if (!exact(x, ["name", "commit", "verdict", "findings"]) || !isStr(x.name) || !isStr(x.commit) || (x.verdict !== "ok" && x.verdict !== "ko")) bad();
      const o = x as Obj;
      return { name: o.name as string, commit: o.commit as string, verdict: o.verdict as "ok" | "ko", findings: parseFindings(o.findings) };
    });
  }
  if (r.attention !== undefined) out.attention = parseStrings(r.attention);
  // T-147 : les pièces du dossier d'un ok, optionnelles (un évènement d'avant n'en a pas) ; la forme seule, les bornes sont celles de l'hôte.
  if (r.summary !== undefined) out.summary = isStr(r.summary) ? r.summary : bad();
  if (r.frameGap !== undefined) out.frameGap = isStr(r.frameGap) ? r.frameGap : bad();
  if (r.deliveryNotes !== undefined) {
    if (!Array.isArray(r.deliveryNotes)) bad();
    out.deliveryNotes = (r.deliveryNotes as unknown[]).map((x) => {
      if (!exact(x, ["kind", "text"]) || !isStr(x.kind) || !(DELIVERY_KINDS as readonly string[]).includes(x.kind) || !isStr(x.text)) bad();
      const o = x as Obj;
      return { kind: o.kind as DeliveryKind, text: o.text as string };
    });
  }
  if (r.humanTests !== undefined) {
    if (!Array.isArray(r.humanTests)) bad();
    out.humanTests = (r.humanTests as unknown[]).map((x) => {
      if (!exact(x, ["run", "expect"]) || !isStr(x.run) || !isStr(x.expect)) bad();
      const o = x as Obj;
      return { run: o.run as string, expect: o.expect as string };
    });
  }
  // T-156 : la visite guidée d'un ok, optionnelle (un évènement d'avant n'en a pas) ; la forme seule, les contrôles sont ceux de l'hôte.
  if (r.tour !== undefined) out.tour = parseTour(r.tour);
  // T-166 : l'état « non vérifié » ou « sans visite » que l'hôte pose seul, d'une liste fermée ; une autre forme rend l'évènement invalide.
  if (r.tourState !== undefined) out.tourState = readTourState(r.tourState) ?? bad();
  // T-148 : les lignes vérifiées, optionnelles ; la forme seule (les bornes sont celles de l'hôte, le relevé les relit).
  if (r.verified !== undefined) {
    if (!Array.isArray(r.verified)) bad();
    out.verified = (r.verified as unknown[]).map((x) => {
      if (!exact(x, ["text", "result", "commit", "covers"]) || !isStr(x.text) || !isStr(x.result) || !isStr(x.commit)) bad();
      const o = x as Obj;
      const covers = Array.isArray(o.covers) && o.covers.every(isStr) ? (o.covers as string[]) : o.covers === "repo" ? ("repo" as const) : bad();
      return { text: o.text as string, result: o.result as VerifiedResult, commit: o.commit as string, covers };
    });
  }
  // `followUp` d'un `done` journalisé avant T-113 : toléré et laissé de côté (la QA ne propose plus de suite).
  if (r.observations !== undefined) {
    if (!Array.isArray(r.observations)) bad();
    out.observations = (r.observations as unknown[]).map((x) => {
      if (!exact(x, ["kind", "title", "files", "text", "urgent"]) || !isStr(x.kind) || !(NOTEBOOK_KINDS as readonly string[]).includes(x.kind) ||
        !isStr(x.title) || !isStr(x.text) || typeof x.urgent !== "boolean") bad();
      const o = x as Obj;
      return { kind: o.kind as NotebookKind, title: o.title as string, files: parseStrings(o.files), text: o.text as string, urgent: o.urgent as boolean };
    });
  }
  return out;
}

function parseStack(r: Obj, asked: number): StackState[] {
  if (!exact(r, ["ok", "branches"]) || !Array.isArray(r.branches) || r.branches.length !== asked) {
    throw new Error("réponse stack invalide");
  }
  return (r.branches as unknown[]).map((b) => {
    if (!exact(b, ["branch", "current", "builtOn", "behind"], ["tip"]) || !isStr(b.branch) || typeof b.current !== "boolean" ||
      !(b.builtOn === null || isStr(b.builtOn)) || typeof b.behind !== "boolean" || !(b.tip === undefined || isStr(b.tip))) {
      throw new Error("état de branche invalide");
    }
    return { branch: b.branch, current: b.current, builtOn: b.builtOn as string | null, behind: b.behind, ...(b.tip === undefined ? {} : { tip: b.tip }) };
  });
}

function parseArrived(r: Obj): Arrived {
  const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (!exact(r, ["ok", "tip", "advanced", "commits", "files", "sharedCount", "shared"]) || !isStr(r.tip) || typeof r.advanced !== "boolean" ||
    !count(r.commits) || !count(r.files) || !count(r.sharedCount) || !Array.isArray(r.shared) || !r.shared.every(isStr)) {
    throw new Error("réponse arrived invalide");
  }
  return { tip: r.tip, advanced: r.advanced, commits: r.commits, files: r.files, sharedCount: r.sharedCount, shared: r.shared as string[] };
}

function parseOverlap(r: Obj): Overlap[] {
  if (!exact(r, ["ok", "overlaps"]) || !Array.isArray(r.overlaps)) throw new Error("réponse overlap invalide");
  return r.overlaps.map((o: unknown) => {
    const x = o as Obj;
    if (typeof x !== "object" || x === null || !exact(x, ["top", "sharedCount", "shared"]) || !isStr(x.top) || typeof x.sharedCount !== "number" ||
      !Number.isInteger(x.sharedCount) || x.sharedCount < 0 || !Array.isArray(x.shared) || !x.shared.every(isStr)) throw new Error("réponse overlap invalide");
    return { top: x.top, sharedCount: x.sharedCount, shared: x.shared as string[] };
  });
}

function parseReplaced(r: Obj): ReplaceOutcome {
  const { ok: _ok, ...o } = r;
  if (o.kind === "current" && exact(o, ["kind", "onto"]) && isStr(o.onto)) return { kind: "current", onto: o.onto };
  if (o.kind === "replaced" && exact(o, ["kind", "onto", "oldTip", "tip", "commits"], ["oldBase"]) && isStr(o.onto) && isStr(o.oldTip) && isStr(o.tip) && isId(o.commits) && (o.oldBase === undefined || isStr(o.oldBase))) {
    return { kind: "replaced", onto: o.onto, oldTip: o.oldTip, tip: o.tip, commits: o.commits, ...(o.oldBase === undefined ? {} : { oldBase: o.oldBase }) };
  }
  if (o.kind === "no-object" && exact(o, ["kind", "onto", "commits"]) && isStr(o.onto) && isId(o.commits)) {
    return { kind: "no-object", onto: o.onto, commits: o.commits };
  }
  if (o.kind === "not-merged" && exact(o, ["kind", "onto", "teamAhead"]) && isStr(o.onto) && typeof o.teamAhead === "boolean") {
    return { kind: "not-merged", onto: o.onto, teamAhead: o.teamAhead };
  }
  if (o.kind === "unproven" && exact(o, ["kind", "onto", "reason", "detail"]) && isStr(o.onto) && isUnprovenReason(o.reason) && isStr(o.detail)) {
    return { kind: "unproven", onto: o.onto, reason: o.reason, detail: o.detail };
  }
  if (o.kind === "pr-other-base" && exact(o, ["kind", "base", "onto"]) && isStr(o.base) && isStr(o.onto)) return { kind: "pr-other-base", base: o.base, onto: o.onto };
  if (o.kind === "pr-merged" && exact(o, ["kind", "onto", "leftover"]) && isStr(o.onto) && exact(o.leftover, ["count", "ids"]) &&
    typeof o.leftover.count === "number" && Number.isInteger(o.leftover.count) && o.leftover.count >= 0 &&
    Array.isArray(o.leftover.ids) && o.leftover.ids.length <= PR_LEFTOVER_IDS_MAX && o.leftover.ids.every((i) => isStr(i) && /^[0-9a-f]{12}$/.test(i))) {
    return { kind: "pr-merged", onto: o.onto, leftover: { count: o.leftover.count, ids: o.leftover.ids as string[] } };
  }
  if (o.kind === "needs-agent" && exact(o, ["kind", "reason", "detail"], ["oldBase", "oldTip"]) && isStr(o.reason) && isStr(o.detail) &&
    (o.oldBase === undefined || isStr(o.oldBase)) && (o.oldTip === undefined || isStr(o.oldTip))) {
    return { kind: "needs-agent", reason: o.reason, detail: o.detail, ...(o.oldBase === undefined || o.oldTip === undefined ? {} : { oldBase: o.oldBase, oldTip: o.oldTip }) };
  }
  throw new Error("réponse replace invalide");
}

const REFUSALS = ["held", "unknown-branch", "no-record", "stale", "unpaired", "order", "not-in-mirror", "not-on-branch", "tree-differs", "extra-signed", "base", "unlisted-above", "malformed"];
function parseAligned(r: Obj): AlignOutcome {
  const { ok: _ok, ...o } = r;
  if (o.kind === "current" && exact(o, ["kind"])) return { kind: "current" };
  if (o.kind === "aligned" && exact(o, ["kind", "branches"]) && Array.isArray(o.branches) &&
    o.branches.every((b: unknown) => exact(b, ["branch", "oldTip", "tip"]) && isStr((b as Obj).branch) && isStr((b as Obj).oldTip) && isStr((b as Obj).tip))) {
    return { kind: "aligned", branches: o.branches as { branch: string; oldTip: string; tip: string }[] };
  }
  if (o.kind === "refused" && exact(o, ["kind", "reason", "branch", "detail"]) && isStr(o.reason) && REFUSALS.includes(o.reason) && isStr(o.branch) && isStr(o.detail)) {
    return { kind: "refused", reason: o.reason as AlignOutcome extends { reason: infer R } ? R : never, branch: o.branch, detail: o.detail };
  }
  throw new Error("réponse align invalide");
}

function parseWritten(r: Obj): { tickets: string[] } {
  if (!exact(r, ["ok", "tickets", "bytes"]) || !Array.isArray(r.tickets) || !r.tickets.every(isStr)) throw new Error("réponse brief-write invalide");
  return { tickets: r.tickets as string[] };
}

function parseStamp(r: Obj): DraftStamp {
  if (!exact(r, ["ok", "id", "revision", "state"]) || !isDraftId(r.id) || !Number.isSafeInteger(r.revision) ||
    !(DRAFT_STATES as readonly unknown[]).includes(r.state)) throw new Error("réponse draft invalide");
  return { id: r.id, revision: r.revision as number, state: r.state as DraftState };
}

function parseLinksReply(r: Obj): BriefLink[] {
  if (!exact(r, ["ok", "links"]) || !Array.isArray(r.links)) throw new Error("réponse brief-links invalide");
  return (r.links as unknown[]).map((l) => {
    if (!exact(l, ["path", "hash"]) || !isStr(l.path) || !(l.hash === null || isStr(l.hash))) throw new Error("lien invalide");
    return { path: l.path, hash: l.hash as string | null };
  });
}

function parseSeen(r: Obj, asked: number): { branch: string; seen: boolean }[] {
  if (!exact(r, ["ok", "branches"]) || !Array.isArray(r.branches) || r.branches.length !== asked) throw new Error("réponse seen invalide");
  return (r.branches as unknown[]).map((b) => {
    if (!exact(b, ["branch", "seen"]) || !isStr(b.branch) || typeof b.seen !== "boolean") throw new Error("état de branche invalide");
    return { branch: b.branch, seen: b.seen };
  });
}

// La réponse entière : ses clés sont exactement `ok`, `events` et `last`.
function parseEvents(r: Obj): { events: HostEvent[]; last: number } {
  if (!exact(r, ["ok", "events", "last"])) throw new Error("réponse events invalide");
  const { events: v, last } = r;
  if (!Number.isSafeInteger(last) || (last as number) < 0) throw new Error("last invalide");
  if (!Array.isArray(v)) throw new Error("events n'est pas un tableau");
  const events = v.map(parseEvent);
  // Par id croissant, aucun au-delà de `last` : le curseur ne fait qu'avancer.
  events.forEach((e, i) => {
    if ((i > 0 && e.id <= events[i - 1]!.id) || e.id > (last as number)) throw new Error("évènements hors d'ordre");
  });
  return { events, last: last as number };
}

// Une connexion par appel : écrire la requête, lire une ligne, fermer.
function call(path: string, timeoutMs: number, request: Obj): Promise<Obj> {
  const op = String(request.op);
  return new Promise((resolve, reject) => {
    let done = false;
    let buf = "";
    let size = 0;
    const socket = connect(path);
    const finish = (err: Error | null, value?: Obj): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(value as Obj);
    };
    const fail = (why: string, replied = false, code?: string): void =>
      finish(replied ? new HostError(`hôte, ${op} : ${why}`, code) : new HostLost(`hôte, ${op} : ${why}`));
    const timer = setTimeout(() => {
      if (!done) finish(new HostTimeout(`hôte, ${op} : délai de ${timeoutMs} ms dépassé`));
    }, timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(JSON.stringify(request) + "\n"));
    socket.on("data", (chunk: string) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_REPLY) return fail("réponse trop grosse");
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(buf.slice(0, nl));
      } catch {
        return fail("réponse illisible");
      }
      if (!isObj(parsed) || typeof parsed.ok !== "boolean") return fail("réponse invalide");
      if (!parsed.ok) return fail(isStr(parsed.error) ? parsed.error : "refus sans message", true, isStr(parsed.code) ? parsed.code : undefined);
      finish(null, parsed);
    });
    socket.on("error", (e) => fail(e.message));
    socket.on("close", () => fail("connexion fermée sans réponse"));
  });
}

function parseRefreshed(r: Obj): Refreshed {
  if (!Array.isArray(r.refreshed) || !r.refreshed.every(isStr)) throw new Error("refreshed invalide");
  if (!Array.isArray(r.failed)) throw new Error("failed invalide");
  const failed = r.failed.map((f: unknown) => {
    const o = f as Obj;
    if (typeof f !== "object" || f === null || !exact(o, ["repository", "error"]) || !isStr(o.repository) || typeof o.error !== "string") {
      throw new Error("failed invalide");
    }
    return { repository: o.repository, error: o.error };
  });
  return { refreshed: r.refreshed as string[], failed };
}

export function socketHost(path: string, opts: { timeoutMs?: number; assignTimeoutMs?: number } = {}): HostApi {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const assignTimeoutMs = opts.assignTimeoutMs ?? 120_000;
  // `replace` attend comme `assign` : le rejeu de l'hôte a un budget de 60 s (replay.ts), plus que `timeoutMs`.
  // Valide la réponse ; toute erreur de forme devient une HostError nommant l'op.
  const run = async <T>(request: Obj, pick: (r: Obj) => T): Promise<T> => {
    const reply = await call(path, request.op === "assign" || request.op === "replace" || request.op === "align" ? assignTimeoutMs : timeoutMs, request);
    try {
      return pick(reply);
    } catch (e) {
      // Une réponse ok que la forme refuse : l'hôte a agi, le résultat est perdu.
      throw new HostLost(`hôte, ${String(request.op)} : ${(e as Error).message}`);
    }
  };
  let announced: readonly string[] = [];
  return {
    // T-184 : `marks` (le champ `redo` de chaque exécuteur) n'est demandé qu'à un hôte qui a annoncé REBUILD_CAPABILITY à une lecture d'avant ; la
    // première lecture, et celle d'un hôte plus ancien, n'en portent pas : l'hôte plus ancien refuserait un champ qu'il ne connaît pas.
    // T-189 : `ci` (le passage de CI de chaque exécuteur) se demande de même, à part, après CI_STATE_CAPABILITY : un hôte de T-184 refuserait la clé.
    // T-223 : `pause` (la pause faite de chaque exécuteur) de même, après PAUSE_STATE_CAPABILITY.
    status: () => run({ op: "status", ...(announced.includes(REBUILD_CAPABILITY) ? { marks: true } : {}), ...(announced.includes(CI_STATE_CAPABILITY) ? { ci: true } : {}), ...(announced.includes(PAUSE_STATE_CAPABILITY) ? { pause: true } : {}) }, (r) => {
      const rows = parseExecutors(r.executors);
      // Les capacités : une liste de noms courts, bornée ; une autre forme n'annonce rien.
      announced = Array.isArray(r.capabilities) ? r.capabilities.filter((c): c is string => isStr(c) && c.length <= 64).slice(0, 200) : [];
      return rows;
    }),
    capabilities: () => announced,
    aside: (to, action, reason) => run({ op: "aside", to, action, reason }, (r) => {
      if (!(isStr(r.effect) && ["marked", "redone", "human", "unchanged"].includes(r.effect))) throw new Error("réponse aside invalide");
      return r.effect as AsideEffect;
    }),
    assign: (to, mission) => run({ op: "assign", to, mission }, (r) => {
      if (r.cleared === undefined) return undefined;
      if (!Array.isArray(r.cleared) || !r.cleared.every(isStr)) throw new Error("cleared invalide");
      // Les noms viennent du clone d'un agent : seuls des chemins simples et courts, au plus vingt et un, passent.
      return { cleared: (r.cleared as string[]).filter((n) => /^(?:\.git\/[A-Za-z0-9._@+\/-]{1,200}|\d{1,6} more)$/.test(n)).slice(0, 21) };
    }),
    release: (to, opts) => run({ op: "release", to, ...(opts?.publish && { publish: true }) }, () => undefined),
    stop: async (to, reason) => {
      try {
        return await run({ op: "stop", to, ...(reason !== undefined && { reason }) }, () => ({ released: false }));
      } catch (e) {
        // Un hôte d'avant le verbe : le geste d'avant, qui retire la mission d'un coup.
        if (e instanceof HostError && !(e instanceof HostLost) && /is not a verb of the control container/.test(e.message)) {
          await run({ op: "release", to }, () => undefined);
          return { released: true };
        }
        throw e;
      }
    },
    events: (after) => run({ op: "events", after }, parseEvents),
    stack: (branches) => run({ op: "stack", branches }, (r) => parseStack(r, branches.length)),
    arrived: (repository, base, top, since) => run({ op: "arrived", repository, base, top, since }, parseArrived),
    overlap: (repository, base, top, others) => run({ op: "overlap", repository, base, top, others }, parseOverlap),
    replace: (b) => run({ op: "replace", repository: b.repository, branch: b.branch, base: b.base }, parseReplaced),
    split: (repository, branch, to, onTop) => run({ op: "split", repository, branch, to, onTop }, (r) => {
      if (!exact(r, ["ok", "kept", "tip", "already"]) || !isStr(r.kept) || !isStr(r.tip) || typeof r.already !== "boolean") throw new Error("réponse split invalide");
      return { kept: r.kept, tip: r.tip };
    }),
    compare: (b, before) => run({ op: "compare", repository: b.repository, branch: b.branch, oldBase: before.oldBase, oldTip: before.oldTip, ...(before.byProgram === true && { byProgram: true }) }, (r) => {
      const c = parseStackComparison(r.comparison);
      if (c === null || !exact(r, ["ok", "comparison"])) throw new Error("réponse compare invalide");
      return c;
    }),
    ciResult: async (repository, branch) => {
      try {
        return await run({ op: "ci-result", repository, branch }, parseCiReply);
      } catch (e) {
        // Un dépôt sans réglage, ou un hôte d'avant le verbe : rien ne change. Tout autre échec remonte.
        if (e instanceof HostError && !(e instanceof HostLost)) {
          if (/has no ci setting/.test(e.message)) return "unset";
          if (/is not a verb of the control container/.test(e.message)) return "unsupported";
        }
        throw e;
      }
    },
    ciRun: (to, repository, branch) => run({ op: "ci-run", to, repository, branch }, parseCiReply),
    ciSetting: async (repository) => {
      try {
        return await run({ op: "ci-setting", repository }, (r) => {
          const v = r.setting as Obj | null;
          if (!exact(r, ["ok", "setting"]) || (v !== null && !(exact(v, ["command", "timeoutSeconds"]) && isStr(v.command) && isId(v.timeoutSeconds)))) throw new Error("réponse ci-setting invalide");
          return v === null ? null : { command: v.command as string, timeoutSeconds: v.timeoutSeconds as number };
        });
      } catch (e) {
        if (e instanceof HostError && !(e instanceof HostLost) && /is not a verb of the control container/.test(e.message)) return null;
        throw e;
      }
    },
    align: (repository, branches) => run({ op: "align", repository, branches }, parseAligned),
    // `proof` ne part que vers un hôte qui a annoncé sa capacité à une lecture d'état d'avant : un autre refuserait la clé, ou recevrait une forme qu'il ne connaît pas.
    // `linked` et `pr` de même : seulement vers un hôte qui annonce PR_MERGED_CAPABILITY ; un `pr` qu'il ne peut pas recevoir se retombe sur l'épreuve par l'arbre.
    inBase: (b, opts) => {
      const newer = announced.includes(PR_MERGED_CAPABILITY);
      const pr = newer ? opts?.pr : undefined;
      return run({ op: "replace", repository: b.repository, branch: b.branch, base: b.base, check: true,
        ...(pr !== undefined ? { pr } : opts?.proof === true && announced.includes(MERGED_PROOF_CAPABILITY) ? { proof: true } : {}),
        ...(pr === undefined && newer && opts?.linked === true && opts.proof === true ? { linked: true } : {}) }, parseReplaced);
    },
    refresh: () => run({ op: "refresh" }, parseRefreshed),
    base: async (repository, branch, contains) => {
      const ask = async (withContains: boolean, ids = contains) => run({
        op: "base", repository, ...(branch === undefined ? {} : { branch }), ...(withContains ? { contains: ids } : {}),
      }, (r) => {
        if (!(r.base === null || isStr(r.base)) || typeof r.present !== "boolean") throw new Error("base invalide");
        if (r.fetchedAt !== undefined && r.fetchedAt !== null && typeof r.fetchedAt !== "number") throw new Error("base invalide");
        if (r.pushedAt !== undefined && r.pushedAt !== null && typeof r.pushedAt !== "number") throw new Error("base invalide");
        if (r.contains !== undefined && !(Array.isArray(r.contains) && r.contains.every(isStr))) throw new Error("base invalide");
        if (r.deployKey !== undefined && typeof r.deployKey !== "boolean") throw new Error("base invalide");
        if (r.refreshWithinMs !== undefined && r.refreshWithinMs !== null && typeof r.refreshWithinMs !== "number") throw new Error("base invalide");
        return {
          base: r.base as string | null, present: r.present,
          ...(r.fetchedAt !== undefined && { fetchedAt: r.fetchedAt as number | null }),
          ...(r.pushedAt !== undefined && { pushedAt: r.pushedAt as number | null }),
          ...(r.contains !== undefined && { contains: r.contains as string[] }),
          ...(r.deployKey !== undefined && { deployKey: r.deployKey as boolean }),
          ...(r.refreshWithinMs !== undefined && { refreshWithinMs: r.refreshWithinMs as number | null }),
        };
      });
      if (contains === undefined || contains.length === 0) return ask(false);
      try {
        // Une liste plus longue que la limite de l'hôte se demande par morceaux, les réponses réunies.
        let first: Awaited<ReturnType<typeof ask>> | undefined;
        const held: string[] = [];
        for (let i = 0; i < contains.length; i += BASE_CONTAINS_MAX) {
          const r = await ask(true, contains.slice(i, i + BASE_CONTAINS_MAX));
          first ??= r;
          held.push(...(r.contains ?? []));
        }
        return { ...first!, ...(first!.contains !== undefined && { contains: held }) };
      } catch (e) {
        // Un hôte d'avant T-28 refuse le champ : il répond comme avant, sans `contains`.
        if (e instanceof HostError && /base: unknown field/.test(e.message)) return ask(false);
        throw e;
      }
    },
    seen: (branches) => run({ op: "seen", branches }, (r) => parseSeen(r, branches.length)),
    writeBrief: (set, path, text) => run({ op: "brief-write", set, path, text }, parseWritten),
    writeDraft: (id, title, text) => run({ op: "draft-write", id, title, text }, parseStamp),
    markDraft: (id, state) => run({ op: "draft-mark", id, state }, parseStamp),
    setLinks: (ticket, briefs) => run({ op: "brief-links", ticket, briefs }, parseLinksReply),
    spendOptions: (entries) => run({ op: "brief-options-spent", entries }, (r) => (typeof r.spent === "number" ? r.spent : 0)),
    checkNotebookEntry: (e) => run({ op: "notebook-check", title: e.title, text: e.text, files: e.files }, () => undefined),
    syncBrief: (set, path, text, expect) => run({ op: "brief-sync", set, path, text, expect }, parseSynced),
    syncBriefFile: async (set, path, file, expect) => {
      const at = { op: "brief-file", set, path, expect };
      if (file === null) return run({ ...at, sha256: null, size: null, offset: null, data: null }, parseSynced);
      const size = file.bytes.length;
      let offset = 0;
      for (; offset + BRIEF_FILE_PART < size; offset += BRIEF_FILE_PART) {
        await run({ ...at, sha256: file.sha256, size, offset, data: file.bytes.toString("base64", offset, offset + BRIEF_FILE_PART) }, (r) => {
          if (r.outcome !== "part") throw new Error("réponse brief-file invalide");
        });
      }
      return run({ ...at, sha256: file.sha256, size, offset, data: file.bytes.toString("base64", offset) }, parseSynced);
    },
    notify: (to, what, ticket, subtasks = []) => run({ op: "tell", to, what, ticket, subtasks }, (r) => r.told === true),
    usage: (executor, since) => run({ op: "usage", executor, since }, (r) => parseUsage(r.usage)),
    askPilot: (req) => run({ op: "tell", to: "pilot", what: "pilot-request", ticket: req.ticket, type: req.type, minRestMs: req.minRestMs, ...(req.resetStuck && { resetStuck: true }), ...(req.drain && { drain: true }), subtasks: [] }, parsePilotAsked),
  };
}
