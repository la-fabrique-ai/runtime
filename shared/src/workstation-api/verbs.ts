// La table des verbes d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md, §4) :
// pour chacun, lecture ou écriture, son budget, le schéma de ses paramètres (stricts :
// un champ inconnu est `usage`), celui de son résultat, et les codes qu'il peut rendre.
// Le canal réservé revérifie chaque geste : ces schémas ne disent que la forme.
import { z } from "zod";
import type { ErrorCode } from "./envelope.ts";
import * as r from "./results.ts";
import { launchSchema } from "./launch.ts";
import { previewEnvSchema, repositoryName } from "./preview-env.ts";
import { OPTION_NAMES, TICKET_TITLE_MAX } from "../ticket/model.ts";
import * as c from "./contributor.ts";
import * as d from "./drafts.ts";
import { isBriefPath, isSetName } from "../ticket/brief-links.ts";
import { columnValuesProblem } from "../ticket/studio-columns.ts";
import { BRIEF_BOUNDS } from "./briefs-archive.ts";
import { captureId } from "./captures.ts";
import { BRIEF_REQUEST_NOTE_RAW_MAX } from "./brief-request.ts";

// Les motifs d'isTicketId et d'isGesture (shared/src/ticket/model.ts), recopiés ; la borne d'un titre
// (TICKET_TITLE_MAX) en est importée : une seule valeur pour le canal, l'hôte et ce schéma.
const ticketId = z.string().regex(/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/, "a ticket id such as T-12");
const gesture = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/, "1 to 64 characters of A-Z, a-z, 0-9, ., _ and -");
// Un exécuteur, une branche de sous-tâche et une pointe (le sha d'un objet git) : executor.branch et executor.abandon.
const executor = z.string().regex(/^agent-executor-[1-9][0-9]*$/, "an executor such as agent-executor-1");
const subtaskBranch = z.string().regex(/^agent\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "a branch such as agent/T-1.1").refine((b) => !b.includes("..") && !b.endsWith(".lock") && !b.endsWith("."), "a branch name git accepts");
const sha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/, "a commit id");
const seq = z.number().int().min(1).max(999_999_999);
// CHANNEL_TEXT_MAX (containers/control/src/orchestrator/channel.ts) ; le canal compte en octets et refuse au-delà.
const text = z.string().min(1).max(65_536);
const file = z.enum(["spec", "split"]);
// Un nom de jeu et un brief (la racine d'un jeu : jamais un chemin plus profond) : les fonctions des commandes de l'hôte ; l'hôte les revérifie.
const setName = z.string().refine(isSetName, "a brief set name (lower-case words and dashes, such as checkout-v2)");
const briefName = z.string().refine((b) => isBriefPath(b) && !b.includes("/"), "a brief at the root of a set");
// Un fichier que le poste a écrit (briefs.sent) : son chemin dans le jeu et le sha256 de son contenu.
const sentFile = z.strictObject({ path: z.string().refine(isBriefPath, "a path inside a brief set"), hash: z.string().regex(/^[0-9a-f]{64}$/, "a sha256") });
const TICKET_STATUSES = ["todo", "spec", "dev", "qa", "human-review", "pr-review", "done", "cancelled"] as const;

const BASE: readonly ErrorCode[] = ["usage", "timeout", "internal"];
const CONTROL: readonly ErrorCode[] = [...BASE, "control-unreachable"];
const READ: readonly ErrorCode[] = [...CONTROL, "not-found", "refused", "connector"];
const GESTURE: readonly ErrorCode[] = [...CONTROL, "phase", "stale", "not-found", "refused", "connector"];
const PILOT_SEND: readonly ErrorCode[] = [
  ...CONTROL, "pilot-message-empty", "pilot-message-too-long", "pilot-message-control", "pilot-message-command",
  "pilot-message-reserved", "pilot-message-markup", "pilot-conversation-changed", "pilot-conversation-invalid",
  "pilot-busy", "pilot-lock-error", "pilot-send-timeout", "pilot-session-absent", "pilot-session-blocked",
  "pilot-session-unavailable",
];
// Le Pilote qui ne reçoit pas l'avis d'un brief ou d'un ticket : la session absente,
// devant un dialogue, ou injoignable.
const PILOT_NOTICE: readonly ErrorCode[] = ["pilot-session-absent", "pilot-session-blocked", "pilot-session-unavailable"];
// La session du Pilote qui ne peut pas démarrer, avant rien de lancé.
const PILOT_AGENT: readonly ErrorCode[] = ["pilot-agent-credential", "agent-settings"];
// Une cible des réglages des agents : un rôle, un ticket, ou le rôle d'un ticket (parseTarget).
const agentProfile = z.strictObject({
  agent: z.enum(["claude", "codex", "opencode"]), model: z.string().min(1).max(100).nullable(), effort: z.string().min(1).max(20).nullable(),
  // Le petit modèle des sous-agents du kit (T-121) : optionnel, un poste d'avant ne l'envoie pas.
  smallModel: z.string().min(1).max(100).nullable().optional(),
});
// L'id d'une conversation du Pilote, celui d'isConversationId (containers/control/src/pilot-transcript.ts) :
// un UUID (Claude Code, Codex) ou une session OpenCode.
const conversation = z.string().regex(/^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|ses_[\dA-Za-z]{26})$/i, "a session UUID, or an OpenCode session such as ses_…");

export type VerbSpec = {
  kind: "read" | "write";
  budgetMs: number;
  params: z.ZodType;
  result: z.ZodType;
  errors: readonly ErrorCode[];
  // Le laptop lance ce verbe avec l'agent SSH transmis.
  forwardAgent?: true;
};

const read = <P extends z.ZodType, R extends z.ZodType>(budgetMs: number, params: P, result: R, errors: readonly ErrorCode[]) =>
  ({ kind: "read" as const, budgetMs, params, result, errors });
const write = <P extends z.ZodType, R extends z.ZodType>(budgetMs: number, params: P, result: R, errors: readonly ErrorCode[]) =>
  ({ kind: "write" as const, budgetMs, params, result, errors });

// Une commande de CI telle que l'écran l'envoie ou l'a lue : l'hôte en vérifie les bornes, pas le schéma.
const ciInput = z.strictObject({ command: z.string().max(4000), timeoutSeconds: z.number().max(1e6).optional() });

export const VERBS = {
  "hello": read(5_000, z.strictObject({}), r.helloResult, BASE),
  "status": read(30_000, z.strictObject({}), r.statusResult, CONTROL),
  "tickets.list": read(30_000, z.strictObject({ statuses: z.array(z.enum(TICKET_STATUSES)).optional() }), r.ticketsListResult, READ),
  "ticket.read": read(30_000, z.strictObject({ id: ticketId }), r.ticketReadResult, READ),
  // T-181.2 (capacité `ticket.captures`) : UNE image du dernier dossier de la QA, par l'identifiant que `ticket.read` donne dans `captures`
  // (une forme fermée : jamais un chemin). Le canal de l'humain seul ; aucun agent ne la lit ni ne la dépose par là.
  "capture.read": read(30_000, z.strictObject({ id: ticketId, capture: captureId }), r.captureReadResult, [...READ, "capture-unknown", "capture-too-large", "capture-erased"]),
  "ticket.revision": read(30_000, z.strictObject({ id: ticketId, file, revision: seq }), r.ticketRevisionResult, READ),
  // Un jeu, ou `<jeu>/<chemin>` ; le magasin des briefs est sur l'hôte, pas dans le contrôle.
  "brief.read": read(30_000, z.strictObject({ path: z.string().min(1).max(4096) }), r.briefReadResult, [...BASE, "not-found"]),
  // Les jeux de briefs de l'hôte, et le projet avec la taille de la forge : deux lectures de ce que l'hôte sait,
  // sans l'agent SSH, sans rien écrire. `project.read` répond aussi sans projet (`project: null`).
  "briefs.list": read(30_000, z.strictObject({}), r.briefsListResult, BASE),
  // T-215.1 (capacité `briefs.citations`) : les entrées d'un jeu que d'autres entrées du même jeu citent par leur nom de fichier. Une lecture :
  // rien n'est gardé ni écrit, la réponse ne porte que des noms d'entrées du jeu, jamais un texte de brief.
  "briefs.citations": read(30_000, z.strictObject({ set: setName }), r.briefsCitationsResult, [...BASE, "not-found"]),
  // Les valeurs de colonne d'un brief rangé dans une base du Studio (capacité `briefs.columns`), par le canal réservé.
  "briefs.columns": write(30_000, z.strictObject({
    set: setName, path: z.string().refine(isBriefPath, "a path inside a brief set"),
    values: z.record(z.string(), z.unknown()).refine((v) => columnValuesProblem(v) === null, "a JSON object of 1 to 200 columns"),
    // La révision des valeurs que l'humain a lue (`studio-properties-revision`) ; une autre au Studio refuse.
    expect: z.string().min(1).max(100).optional(),
  }), r.briefsColumnsResult, [...CONTROL, "not-found", "refused", "connector"]),
  // T-160 : retirer un brief ou un jeu (`forge team briefs-remove`), accuser réception des fichiers du Pilote rapatriés (`briefs-sent`) et
  // lire les numéros et les hashes d'un jeu (`briefs-versions`), par le protocole, sans l'agent SSH. L'envoi et la réception d'un jeu
  // (`briefs-push`, `briefs-send`) restent sur leur chemin : une requête du protocole tient 2 Mio, l'archive d'un jeu jusqu'à 200 Mio.
  // Le retrait refuse le jeu du Studio, un jeu dont vient un ticket en cours (ou dont l'état ne se lit pas) : `refused`.
  "briefs.remove": write(30_000, z.strictObject({ set: setName, brief: briefName.optional() }), r.briefsRemoveResult, [...BASE, "not-found", "refused"]),
  "briefs.sent": write(30_000, z.strictObject({ set: setName, files: z.array(sentFile).max(BRIEF_BOUNDS.files) }), r.briefsSentResult, [...BASE, "not-found"]),
  // T-214 (capacité `briefs.requests`) : « Créer les tickets » d'un brief déposé sans ticket. `request-tickets` met dans la file des lignes du Pilote
  // la ligne fixe que l'hôte écrit (le brief nommé par son jeu et son nom, le mot de l'humain à part, aucun texte de brief) et garde un petit
  // enregistrement ; `requests` en lit l'état ; `request-withdraw` retire une demande dont la ligne n'est pas encore tapée (`stale` : déjà
  // commencée) ; `options-set` pose les options (liste fermée) sur un brief sans ticket, liées à son texte. Le canal de l'humain seul.
  // Un brief qui a des tickets, une demande en file ou en cours : `refused`.
  "briefs.request-tickets": write(30_000, z.strictObject({ set: setName, entry: briefName, note: z.string().max(BRIEF_REQUEST_NOTE_RAW_MAX).optional() }),
    r.briefsRequestTicketsResult, [...CONTROL, "not-found", "refused"]),
  "briefs.requests": read(30_000, z.strictObject({}), r.briefsRequestsResult, BASE),
  "briefs.request-withdraw": write(30_000, z.strictObject({ set: setName, entry: briefName }), r.briefsRequestWithdrawResult, [...BASE, "not-found", "stale"]),
  "briefs.options-set": write(30_000, z.strictObject({ set: setName, entry: briefName, options: z.array(z.enum(OPTION_NAMES)).max(OPTION_NAMES.length).refine((o) => new Set(o).size === o.length, "each option once") }),
    r.briefsOptionsSetResult, [...CONTROL, "not-found", "refused"]),
  // T-262.3 (capacité `briefs.drafts`) : le brouillon d'un brief écrit avec le Pilote. Le canal de l'humain seul : le Pilote n'écrit que par ses
  // verbes à lui, et aucun agent n'atteint ceux-ci. `deposit` porte la révision lue (`outcome: "stale"` rend la version à montrer, rien n'est
  // écrit ; `refused` : une entrée du même nom existe) ; `delete` se fait en deux temps (sans `confirm`, une lecture de ce qui part).
  "drafts.list": read(30_000, z.strictObject({}), d.draftsListResult, [...BASE, "refused"]),
  "drafts.read": read(30_000, z.strictObject({ id: d.draftId }), d.draftsReadResult, [...BASE, "not-found", "refused"]),
  "drafts.deposit": write(30_000, z.strictObject({ id: d.draftId, revision: z.number().int().min(1), set: d.draftSet.optional() }), d.draftsDepositResult, [...BASE, "not-found", "refused"]),
  "drafts.delete": write(30_000, z.strictObject({ id: d.draftId, confirm: z.literal(true).optional() }), d.draftsDeleteResult, [...BASE, "not-found", "refused"]),
  "briefs.versions": read(30_000, z.strictObject({ set: setName }), r.briefsVersionsResult, BASE),
  "project.read": read(30_000, z.strictObject({}), r.projectReadResult, BASE),
  // La CI d'UN dépôt du projet, posée ou retirée (T-206.1, capacité `project.ci-write`) : le chemin d'écriture de `forge-host team
  // project-write`, `ci` seul (ni clé de déploiement, ni dépôt, ni exécuteurs). `ci: null` la retire ; `from` est la CI que l'écran a lue
  // (null : aucune) et l'hôte refuse (`stale`) sans rien écrire si elle a changé. Les bornes (`isCiCommand`, `isCiTimeout`) sont celles de
  // l'hôte, vérifiées là (`usage`) : le schéma ne borne que la taille de la requête. Le canal de l'humain seul : aucun container, ni le Pilote,
  // ni l'orchestrateur ne l'atteint. Un dépôt que l'hôte ne déclare pas : `not-found`.
  "project.ci-write": write(30_000, z.strictObject({ repository: repositoryName, ci: ciInput.nullable(), from: ciInput.nullable() }),
    r.projectCiWriteResult, [...BASE, "not-found", "stale"]),
  // La branche du clone d'un exécuteur (ce qu'un refus d'attribution « has commits that … and the reverse » nomme), et
  // le geste qui l'abandonne : executor.abandon ne fait que ce que `tip` (lu par executor.branch) dit, jamais sur une
  // branche qui a bougé (`stale`). Irréversible : l'écran demande d'abord.
  "executor.branch": read(60_000, z.strictObject({ executor, repository: z.string().min(1).max(100), branch: subtaskBranch }),
    r.executorBranchResult, [...BASE, "not-found", "refused"]),
  // La sortie entière du script de préparation d'un exécuteur (T-169, capacité `project.prepare`) : nettoyée, bornée à 1 Mio, une donnée.
  "executor.prepare-output": read(30_000, z.strictObject({ executor }), r.executorPrepareOutputResult, [...BASE, "not-found"]),
  "executor.abandon": write(90_000, z.strictObject({ executor, repository: z.string().min(1).max(100), branch: subtaskBranch, tip: sha }),
    r.executorAbandonResult, [...BASE, "not-found", "stale", "refused"]),
  "ticket.new": write(30_000, z.strictObject({
    title: z.string().min(1).max(TICKET_TITLE_MAX), text, gesture, repository: z.string().min(1).optional(), base: z.string().min(1).optional(),
  }), r.gestureResult, GESTURE),
  // Il rafraîchit les clones du Pilote (60 s aujourd'hui).
  "ticket.prepare": write(90_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  "ticket.note": write(30_000, z.strictObject({ id: ticketId, text, gesture }), r.gestureResult, GESTURE),
  "ticket.tell": write(30_000, z.strictObject({ id: ticketId, text, gesture }), r.gestureResult, GESTURE),
  // Le commentaire de l'humain à toute étape (T-145, capacité `ticket.comment`) : il remplace note et tell, qui restent reçus.
  "ticket.comment": write(30_000, z.strictObject({ id: ticketId, text, gesture }), r.gestureResult, GESTURE),
  // La pause d'un ticket et sa reprise (T-151, capacité `ticket.pause`) : le chemin de `forge-host team pause-ticket` et `resume-ticket`,
  // par le canal de l'humain. Rejoués, ils ne posent rien de plus (`already`). La pause est refusée pour un ticket fini ou annulé (`phase`).
  "ticket.pause": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  "ticket.resume": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  // Enchaîner, faire passer, fermer un ticket fusionné (T-160, capacités `ticket.chain`, `ticket.pass`, `ticket.merged`) : le chemin de
  // `forge-host team chain-ticket`, `pass-ticket` et `merge-ticket`, par le canal de l'humain, en deux temps : sans `confirm`, une lecture
  // qui dit ce que le geste ferait et ne change rien ; avec `confirm`, il le fait. `on` : poser (vrai) ou retirer (faux). Aucun texte du
  // poste n'y devient une commande. Fermer relit chaque branche dans le dépôt de l'hôte (jamais sur la parole du poste) : son budget
  // dépasse les 100 s que le canal lui laisse (`phase` hors d'un état où du code vit, `refused` quand une branche n'est pas dans le socle).
  "ticket.chain": write(30_000, z.strictObject({ id: ticketId, on: z.boolean(), confirm: z.literal(true).optional() }), r.chainResult, GESTURE),
  "ticket.pass": write(30_000, z.strictObject({ id: ticketId, on: z.boolean(), confirm: z.literal(true).optional() }), r.passResult, GESTURE),
  "ticket.merged": write(110_000, z.strictObject({ id: ticketId, confirm: z.literal(true).optional(), word: z.literal(true).optional() }), r.mergedResult, GESTURE),
  // Retiré (T-165) : plus offert dans `actions`, et sans effet ni erreur (le canal répond « déjà » sans rien écrire) pour un poste
  // ancien qui l'envoie encore ; canal de l'humain seulement. À retirer pour de bon quand aucun poste connu ne l'envoie plus.
  "ticket.spec-request": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  "ticket.request-change": write(30_000, z.strictObject({ id: ticketId, file, revision: seq, text, gesture }), r.gestureResult, GESTURE),
  // Retirer la demande de changement d'un ticket parti (T-146, capacité `ticket.change`) : les transitions du ticket reprennent.
  "ticket.withdraw-change": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  // Reprendre un ticket annulé (T-146, capacité `ticket.resume-cancelled`) : un nouveau ticket relié, parti des branches de l'ancien, dont la spec
  // et le plan sont à approuver. `id` est le ticket annulé ; `gesture` rend le geste rejouable (le même geste ne crée pas deux tickets).
  "ticket.resume-cancelled": write(30_000, z.strictObject({ id: ticketId, gesture }), r.gestureResult, GESTURE),
  // La décision de l'humain sur un brief changé (T-146, capacité `ticket.brief-change`) : `continue` (le changement est sans effet, les
  // transitions reprennent), `change` (une nouvelle version de la spec ou du plan : `file`, `revision`, `text` et `gesture`, comme
  // `ticket.request-change`) ou `cancel` (le ticket est annulé).
  "ticket.decide-brief": write(30_000, z.strictObject({
    id: ticketId, decision: z.enum(["continue", "change", "cancel"]), file: file.optional(), revision: seq.optional(), text: text.optional(), gesture: gesture.optional(),
  }), r.gestureResult, GESTURE),
  // `discard` et `confirm` (T-146, capacité `ticket.plan-fates`) : après le départ, les sous-tâches à refaire qui repartent de leur base, et le oui qu'elles demandent.
  "ticket.approve": write(30_000, z.strictObject({
    id: ticketId, file, revision: seq,
    discard: z.array(z.string().regex(/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}\.[A-Za-z0-9.-]{1,30}$/, "a sub-task such as T-12.3")).max(50).optional(),
    confirm: z.literal(true).optional(),
  }), r.gestureResult, GESTURE),
  // Lancer : crée les sous-tâches du plan approuvé et fait partir le ticket (T-133). Approuver le plan ne le fait pas.
  "ticket.launch": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  // Cocher ou décocher une option du ticket (T-133) : approuver la spec, approuver le plan, lancer. Seul l'humain le fait.
  "ticket.option": write(30_000, z.strictObject({ id: ticketId, option: z.enum(OPTION_NAMES), on: z.boolean() }), r.gestureResult, GESTURE),
  "ticket.cancel": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  // Une sous-tâche annulée avec sa raison (T-48) ; `confirm` : l'écran a montré celles qui sont posées dessus.
  "ticket.cancel-subtask": write(30_000, z.strictObject({
    id: ticketId, subtask: z.string().regex(/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}\.[A-Za-z0-9.-]{1,30}$/, "a sub-task such as T-12.3"), reason: text, confirm: z.literal(true).optional(),
  }), r.gestureResult, GESTURE),
  // Un ticket attendu de plus ou de moins (T-12), tant que `id` n'est pas lancé.
  "ticket.depends-add": write(30_000, z.strictObject({ id: ticketId, on: ticketId }), r.gestureResult, GESTURE),
  "ticket.depends-remove": write(30_000, z.strictObject({ id: ticketId, on: ticketId }), r.gestureResult, GESTURE),
  // La priorité d'un ticket, de 0 (aucune) à 4 (1 la plus urgente) ; refusée si l'adaptateur du gestionnaire ne la change pas.
  "ticket.priority": write(30_000, z.strictObject({ id: ticketId, priority: z.number().int().min(0).max(4) }), r.gestureResult, GESTURE),
  // Le carnet (T-113) : les entrées déposées par les QA et la revue de l'humain, urgentes d'abord puis les plus récentes ; lu par
  // T-212.1 : `offset` et `limit` (la suite des observations) sont optionnels, annoncés par la capacité `notebook.read-page` ; sans eux, la première page.
  // le canal de l'humain seulement, annoncé par la capacité `notebook.read`. Aucun verbe d'écriture : rien de ce que contient le carnet
  // ne devient du travail par ce protocole.
  "notebook.read": read(30_000, z.strictObject({ offset: z.number().int().min(0).max(100_000).optional(), limit: z.number().int().min(1).max(100).optional() }), r.notebookReadResult, CONTROL),
  // T-128.3 : « Consolider maintenant », annoncé par la capacité `notebook.consolidate` : la consolidation du carnet prend le premier
  // exécuteur libre, devant tous les rangs ; refusé sans observation en attente. Rien du carnet ne devient du travail par là.
  "notebook.consolidate": write(30_000, z.strictObject({}), r.notebookConsolidateResult, [...CONTROL, "refused"]),
  "ticket.retry": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  // T-56 : l'humain demande le replacement d'un ticket relu que forge a laissé où il était (replacement, puis QA) ; refusé hors revue (`phase`).
  "ticket.replace": write(30_000, z.strictObject({ id: ticketId }), r.gestureResult, GESTURE),
  // Une demande d'un développeur (`text`), ou une question du Pilote (`revision`, et
  // `accept` ou `text`) : les deux formes d'une réponse en un verbe.
  "request.answer": write(30_000, z.strictObject({
    id: ticketId, request: seq, text: text.optional(), accept: z.literal(true).optional(), revision: z.number().int().min(0).optional(),
  }), r.gestureResult, GESTURE),
  "pilot.messages": read(30_000, z.strictObject({}), r.pilotMessagesResult, [...CONTROL, "pilot-session-unverified"]),
  "pilot.send": write(300_000, z.strictObject({
    text: z.string().refine((s) => { const n = [...s].length; return n >= 1 && n <= 4096; }, "1 to 4096 characters"),
    conversation: conversation.optional(),
  }), r.pilotSendResult, [...PILOT_SEND, "pilot-send-unconfirmed"]),
  // `fresh` : une session neuve même quand une tourne (le « Relancer le Pilote » de la console : un « clear »).
  // Quand le Pilote travaille, l'hôte ne coupe rien et répond `working` ; `cut` : l'humain a dit oui.
  "pilot.start": write(180_000, z.strictObject({ brief: z.string().min(1).max(4096).optional(), fresh: z.boolean().optional(), cut: z.boolean().optional() }), r.pilotStartResult,
    [...CONTROL, ...PILOT_NOTICE, ...PILOT_AGENT, "pilot-start-unconfirmed"]),
  // T-167 : « ne pas relancer » : retire la note « à relancer » du Pilote (il garde ses anciennes consignes) ; annoncé par la capacité
  // `pilot.restart-note`. Le canal de l'humain seul le porte : aucun verbe du contrôle ni d'un exécuteur n'écrit cette note.
  "pilot.restart-drop": write(30_000, z.strictObject({}), r.pilotRestartDropResult, BASE),
  "pilot.open": {
    ...write(180_000, z.strictObject({ id: ticketId, fresh: z.boolean().optional(), cut: z.boolean().optional() }), r.pilotOpenResult,
      [...CONTROL, "not-found", "refused", "connector", ...PILOT_NOTICE, ...PILOT_AGENT, "pilot-open-unconfirmed"]),
    forwardAgent: true as const,
  },
  // Les réglages des agents (la page Paramètres et le panneau de Suivi de la console) : l'outil, le modèle et l'effort
  // de chaque rôle et ticket. Un réglage s'applique à la session suivante.
  "agents.read": read(30_000, z.strictObject({ models: z.boolean().optional() }), r.agentsResult, [...CONTROL, "agent-settings"]),
  "agents.write": write(30_000, z.strictObject({ target: z.string().min(1).max(40), profile: agentProfile.nullable() }), r.agentsResult,
    [...BASE, "agent-settings"]),
  // Ce qui lance un dépôt du projet dans le container d'aperçu de l'hôte (forge-host team preview run) : une liste par
  // dépôt déclaré (T-46) ; null l'efface. Une liste illisible sur l'hôte est internal, un dépôt que le projet ne déclare
  // pas not-found. Sans `repository`, un hôte neuf refuse (usage) : une console d'avant n'écrit jamais la liste d'un autre.
  "launch.read": read(30_000, z.strictObject({ repository: repositoryName }), r.launchResult, [...BASE, "not-found"]),
  "launch.write": write(30_000, z.strictObject({ repository: repositoryName, launch: launchSchema.nullable() }), r.launchResult,
    [...BASE, "not-found"]),
  // Les variables d'environnement de la prévisualisation d'un dépôt déclaré du projet (T-46) : des valeurs de test,
  // gardées sur l'hôte, jamais lues par un container ; null les efface. `not-found` : un dépôt que le projet ne déclare pas.
  "preview-env.read": read(30_000, z.strictObject({ repository: repositoryName }), r.previewEnvResult, [...BASE, "not-found"]),
  "preview-env.write": write(30_000, z.strictObject({ repository: repositoryName, env: previewEnvSchema.nullable() }), r.previewEnvResult,
    [...BASE, "not-found"]),
  // Le parcours du mode contributeur (T-81), une capacité par verbe (host/src/services/relay/relay.capabilities.ts) : où il en
  // est, le lien de création de l'App, la clé (seul verbe qui la porte, dans ses paramètres, jamais dans une réponse), « prêt ? »,
  // le réglage d'un dépôt et le retrait (qui efface la clé : `confirm: true` ou rien). `refused` : le conteneur relais manque ou
  // est incomplet (le message dit quoi faire) ; `not-found` : un dépôt que le projet ne déclare pas.
  "contributor.state": read(60_000, z.strictObject({}), c.stateResult, [...BASE, "refused"]),
  "contributor.link": read(5_000, c.linkParams, c.linkResult, BASE),
  "contributor.key": write(60_000, c.keyParams, c.keyResult, [...BASE, "refused"]),
  "contributor.check": read(150_000, c.checkParams, c.checkResult, [...BASE, "refused"]),
  "contributor.set": write(180_000, c.setParams, c.setResult, [...BASE, "refused", "not-found"]),
  "contributor.remove": write(60_000, c.removeParams, c.removeResult, [...BASE, "refused"]),
  // Les variables gardées pour un dépôt que le projet ne déclare plus (T-66) : `orphans` les nomme (comptes, jamais une
  // valeur), `forget` retire celles d'un dépôt qui n'est plus dans le projet, et lui seul : un dépôt déclaré est `refused`
  // (ses variables s'effacent par preview-env.write, null), un dépôt sans variables gardées `not-found`.
  "preview-env.orphans": read(30_000, z.strictObject({}), r.previewEnvOrphansResult, BASE),
  "preview-env.forget": write(30_000, z.strictObject({ repository: repositoryName }), r.previewEnvForgetResult,
    [...BASE, "not-found", "refused"]),
} satisfies Record<string, VerbSpec>;

export type VerbName = keyof typeof VERBS;
export type Params<V extends VerbName> = z.infer<(typeof VERBS)[V]["params"]>;
export type Result<V extends VerbName> = z.infer<(typeof VERBS)[V]["result"]>;
export const isVerb = (v: string): v is VerbName => Object.hasOwn(VERBS, v);
