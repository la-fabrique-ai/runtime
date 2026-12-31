// Ce que rend chaque verbe, écrit d'après docs/reading.md et ce que les fonctions de
// l'hôte écrivent aujourd'hui, sans `version`. Jamais strict : un client ignore un
// champ qu'il ne connaît pas, et ces schémas le gardent (looseObject).
import { z } from "zod";
import type { AgentKind, AgentProfile, AgentSettings, Effort } from "../config/agent.ts";
import type { HeldMission, SessionState } from "../container-api/missions.ts";
import { isCiCommand, type ProjectMember } from "../config/project-config.ts";
import { launchSchema } from "./launch.ts";
import { captureReadResult as captureRead } from "./captures.ts";
import { previewEnvSchema, repositoryName } from "./preview-env.ts";
import { CONSOLIDATION_BLOCKS } from "../ticket/subjects.ts";
import type { PrepareState } from "./prepare-script.ts";

const warnings = z.array(z.looseObject({ code: z.string(), message: z.string() })).optional();
const str = z.string();
const strOrNull = z.string().nullable();
const loose = z.looseObject({});

// `commit` est passé à git (merge-base, diff, fetch) et imprimé par le poste : seul un identifiant hexadécimal de
// commit (le motif de `sha` dans verbs.ts) passe, toute autre chaîne vaut « sans commit » (null).
// `capabilities` (noms courts et stables) et `commitDate` (ISO 8601) : absents d'un hôte plus ancien, que le
// poste traite comme n'ayant aucune capacité. La liste décrit, elle n'autorise rien.
const commitId = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
export const helloResult = z.looseObject({
  protocol: z.literal(1),
  commit: strOrNull.transform((c) => (c !== null && commitId.test(c) ? c : null)),
  verbs: z.array(str),
  capabilities: z.array(str).optional(), commitDate: str.optional(),
});

// Celui de `forge team status --json --quick` (ProjectStatus, plus bas).
export const statusResult = z.looseObject({
  members: z.array(loose),
  problems: z.array(str).nullable(),
  tickets: z.array(loose).nullable(),
  // Le Pilote tourne avec d'anciennes instructions (le marqueur de converge) : absent sinon, et d'un hôte plus ancien.
  pilotStale: z.literal(true).optional(),
  // T-167 : l'état de la relance du Pilote, optionnel (capacité `pilot.restart-note`) ; `pilotStale: true` reste lu tel quel d'un poste ancien.
  // `pending` : la note (une raison d'un mot fixe, sa date, null d'un hôte d'avant ; `since` passé le délai) ; `last` : le dernier démarrage frais.
  pilotRestart: z.looseObject({
    pending: z.looseObject({ reason: str, at: str.nullable(), since: str.optional() }).optional(),
    last: str.optional(),
  }).optional(),
  // T-241.2 (capacité `host.update-lock`) : une mise à jour ou une installation est en cours depuis ce poste (texte d'un poste, jamais une clé ni un chemin) ;
  // absent sans verrou, et d'un hôte plus ancien.
  updateLock: z.looseObject({ station: str, kind: z.enum(["update", "install"]), since: str, until: str }).optional(),
  // T-225.1 : les alertes de l'hôte gardées par sa surveillance (capacité `status.host-alerts`) : les lignes, la ligne de non-lecture
  // comprise (jamais une liste vide à sa place), et l'instant du calcul (`null` sans résultat lisible). Absent d'un hôte plus ancien.
  hostAlerts: z.looseObject({ lines: z.array(str), computedAt: str.nullable() }).optional(),
});

export const ticketsListResult = z.looseObject({
  // `briefs` : les chemins `<dossier>/<fichier>` des briefs du ticket ; absent d'un hôte plus ancien.
  tickets: z.array(z.looseObject({ id: str, title: str, status: str, briefs: z.array(str).optional(), screenUnseen: z.literal(true).optional() })),
  // T-134 : le nombre de tickets de la liste qui attendent la revue de l'humain ; absent d'un hôte plus ancien.
  awaitingReview: z.number().int().nonnegative().optional(),
  problems: z.array(str),
});

// Les jeux de briefs de l'hôte : des valeurs (octets, date ISO), pas des phrases. `pilot` : les fichiers
// que le Pilote y a écrits et qui n'ont pas été rapatriés.
export const briefsListResult = z.looseObject({
  // `actions` (T-160, facultatif) : les gestes que l'hôte offre sur le jeu (le retrait, sauf pour le jeu du Studio).
  sets: z.array(z.looseObject({ set: str, files: z.number(), bytes: z.number(), modified: str, pilot: z.number(), actions: z.array(z.looseObject({ verb: str, params: z.record(str, z.unknown()) })).optional() })),
});

// Les colonnes que le Studio a prises ; `ignored` : celles qu'il calcule ; `reread` : les valeurs avaient changé depuis la
// dernière lecture ; `replaced` : les colonnes dont une valeur est partie, avec cette valeur.
export const briefsColumnsResult = z.looseObject({
  set: str, path: str, columns: z.array(str), ignored: z.array(str), reread: z.boolean(),
  replaced: z.array(z.looseObject({ column: str, value: str })),
});
// T-160. Le retrait : ce que dit la ligne de `forge team briefs-remove` (`brief` absent : le jeu entier ; `tickets` : ceux dont un lien mène là,
// finis ou annulés). L'accusé : combien de fichiers ont été reçus. Les versions : le numéro et le hash des fichiers de chaque brief.
export const briefsRemoveResult = z.looseObject({ set: str, brief: str.optional(), removed: z.literal(true), tickets: z.array(str) });
export const briefsSentResult = z.looseObject({ set: str, files: z.number().int().nonnegative() });
// T-214. Les demandes « Créer les tickets » d'un brief : l'état de chacune (`queued` : sa ligne attend dans la file des lignes, `rank` 1 est la
// prochaine ; `running` : la ligne est tapée, `told` dit quand ; `done` : le Pilote est revenu au repos). `waits` : ce qu'une demande en file
// attend (`ticket` : la préparation d'un ticket devant elle, nommé ; `notices` : d'autres lignes devant elle ; `pilot` : le Pilote occupé).
export const briefRequestState = z.enum(["queued", "running", "done"]);
export const briefsRequestTicketsResult = z.looseObject({ set: str, entry: str, state: z.literal("queued"), rank: z.number().int().min(1) });
export const briefsRequestsResult = z.looseObject({
  requests: z.array(z.looseObject({
    set: str, entry: str, at: str, note: str, state: briefRequestState,
    rank: z.number().int().min(1).optional(), waits: z.enum(["ticket", "notices", "pilot"]).optional(), ticket: str.optional(), told: str.optional(),
  })),
});
export const briefsRequestWithdrawResult = z.looseObject({ set: str, entry: str, withdrawn: z.literal(true) });
export const briefsOptionsSetResult = z.looseObject({ set: str, entry: str, options: z.array(str) });
// T-215.1. Les citations d'un jeu : les entrées (un fichier de la racine, ou un dossier avec sa barre finale) que d'autres entrées du même
// jeu citent par leur nom, avec les noms de celles qui les citent (`by`, au plus 50 ; `count` en dit le nombre). Jamais un texte de brief.
// `computed: false` : une borne dure a été passée, rien n'est rendu. `skipped` : les fichiers trop gros, non lus.
export const briefsCitationsResult = z.union([
  z.looseObject({
    set: str, computed: z.literal(true), skipped: z.number().int().nonnegative(),
    cited: z.array(z.looseObject({ entry: str, by: z.array(str).max(50), count: z.number().int().min(1) })),
  }),
  z.looseObject({ set: str, computed: z.literal(false), reason: z.enum(["entries", "files", "bytes", "work"]) }),
]);
export const briefsVersionsResult = z.looseObject({
  entries: z.record(str, z.looseObject({ version: z.number().int().nonnegative(), files: z.record(str, str) })),
});

// Le projet et la taille de la forge : ce que `forge team project-read` rend, sans `version`, sans `kept`
// (des clés de config) ni `publicKeys` (la moitié publique des clés de déploiement : la console n'en a pas
// l'usage). `deployKey` dit seulement qu'une clé est déclarée. Aucun jeton, aucun chemin de clé.
// La commande de CI : une ligne sans caractère de contrôle, 1000 octets au plus (`isCiCommand`, shared/src/config/project-config.ts).
const projectCiCommand = z.string().refine((v) => isCiCommand(v), "a one-line command of at most 1000 bytes");
// Ce que rend project.ci-write : la CI du dépôt relue dans la config de l'hôte (null : aucune), jamais autre chose.
export const projectCiWriteResult = z.looseObject({
  repository: repositoryName,
  ci: z.looseObject({ command: projectCiCommand, timeoutSeconds: z.number().int().min(1).max(7200) }).nullable(),
});
export const projectReadResult = z.looseObject({
  project: z.looseObject({
    repositories: z.record(str, z.looseObject({
      repo: str, deployKey: z.boolean(), base: strOrNull, contributor: z.boolean().optional(),
      // Capacité `project.ci`, absent d'un hôte d'avant ou d'un dépôt sans CI : une ligne, 1000 octets, un délai de 1 à 7200 s.
      ci: z.looseObject({ command: projectCiCommand, timeoutSeconds: z.number().int().min(1).max(7200).optional() }).optional(),
    })),
    executors: z.looseObject({ count: z.number(), memory: strOrNull }),
    control: z.looseObject({ memory: strOrNull }),
  }).nullable(),
  vm: z.boolean(),
  host: z.looseObject({ memoryBytes: z.number(), cpus: z.number(), reserveBytes: z.number(), rootDisk: str.optional() }),
  bases: z.record(str, strOrNull),
  read: z.record(str, z.boolean()),
  studio: z.looseObject({ origin: str, backlog: str, epic: str, repository: str, organisation: str.optional() }).nullable(),
  // T-205.1, absent d'un hôte d'avant (capacité `project.settings`) : les réglages du projet que la page Projet montre, nommés un à un.
  // Jamais un jeton, une clé, un chemin de clé ou de connecteur, ni la liste des exceptions de sortie (leur nombre seulement).
  settings: z.looseObject({
    repositories: z.record(str, z.looseObject({ lfs: z.boolean(), specDir: z.string().max(200).nullable() })),
    executors: z.looseObject({ strict: z.boolean(), egressExceptions: z.number().int().min(0).max(200) }),
    tickets: z.looseObject({
      connector: z.enum(["markdown", "studio", "adapter"]), prefix: z.string().min(1).max(100),
      gitIdentity: z.looseObject({ name: z.string().max(500), email: z.string().max(500) }).nullable(),
    }),
    briefs: z.looseObject({ dir: z.string().max(4096), studio: z.looseObject({ folder: z.string().max(1000), set: z.string().max(200) }).optional() }),
  }).optional(),
});

export const ticketReadResult = z.looseObject({
  ticket: z.looseObject({ id: str, title: str, status: str }),
  subtasks: z.array(loose),
  requests: z.array(loose),
  comments: z.array(loose),
  preparation: loose.nullable().optional(),
  // T-131, absents d'un hôte d'avant : l'étape et l'état du ticket, le même calcul que la ligne de `tickets.list` ; le poste valide leur forme.
  stage: str.optional(), state: strOrNull.optional(), stateReason: loose.nullable().optional(), stateSince: strOrNull.optional(),
  // T-147, absent d'un hôte d'avant : le dossier de la QA (les pièces dans l'ordre des lectures), ou null.
  dossier: loose.nullable().optional(),
  // T-156, absent d'un hôte d'avant : la visite guidée (les étapes, leur sensibilité, la marque « pas complète »), ou null.
  tour: loose.nullable().optional(),
  // T-166, absent d'un hôte d'avant : la visite que l'hôte n'a pas pu contrôler (`unchecked`) ou qu'aucune QA n'a rendue (`none`), avec sa cause d'une liste fermée ; null sinon.
  tourState: loose.nullable().optional(),
  // T-148, absent d'un hôte d'avant : le relevé cumulé de ce que la QA a vérifié (lignes avec commit et marque, et « à revérifier »), ou null.
  record: loose.nullable().optional(),
  // T-173, absent d'un hôte d'avant : ce que reproche le dernier tour de QA d'un ticket retenu, les tours d'avant à part ; null sinon.
  lastRound: loose.nullable().optional(),
  // T-181.2, absent d'un hôte d'avant (capacité `ticket.captures`) : les captures du dernier dossier de la QA, ou null (aucun tour n'en a rendu) ;
  // le poste valide sa forme (`capturesField`, captures.ts) et lit ce qui n'y est pas comme « non lu ».
  captures: loose.nullable().optional(),
  // T-232, absent d'un hôte d'avant (capacité `ticket.screens`) : vrai quand le ticket change un écran et que la QA ne l'a pas regardé (`no-tool` ou
  // `failed`) ; posé par l'hôte sur le diff et ce que la QA a déclaré, jamais par un texte libre. Absent sinon.
  screenUnseen: z.literal(true).optional(),
  // Spec T-24, absents d'un hôte d'avant : le compte rendu de relecture et les propositions de PR.
  reviewReport: z.looseObject({ id: str, at: str, text: str }).nullable().optional(),
  prProposals: z.array(z.looseObject({ subtask: str, title: str, body: str, comment: str, at: str })).optional(),
  // T-244, absents d'un hôte d'avant (capacité `tickets.pr-head`) : l'objectif et le sujet court de la dernière QA qui les a déposés.
  prGoal: str.optional(),
  prTopic: str.optional(),
  // Ce que le ticket accepte maintenant (§4) : une indication pour un menu.
  actions: z.array(z.looseObject({ verb: str, params: z.record(str, z.unknown()) })),
});

export const captureReadResult = captureRead;

export const ticketRevisionResult = z.looseObject({
  ticket: str,
  file: z.enum(["spec", "split"]),
  revision: z.number(),
  text: strOrNull,
});

// Un jeu (ses fichiers), ou un fichier (son texte).
export const briefReadResult = z.union([
  z.looseObject({ set: str, files: z.array(z.looseObject({ path: str, bytes: z.number(), modified: z.number().optional() })) }),
  // `image` (T-197, capacité `briefs.images`) : un PNG ou un JPEG de 1 Mio au plus ; absent d'un hôte qui ne l'annonce pas.
  z.looseObject({
    path: str, bytes: z.number(), text: strOrNull,
    image: z.looseObject({ format: z.enum(["png", "jpeg"]), width: z.number(), height: z.number(), data: str }).optional(),
  }),
]);

// Un geste : la ligne d'aujourd'hui, plus `warnings`. `comment`, `request`,
// `revision`, `cleared`, `subtasks` selon le geste.
// Une entrée du carnet (T-113) : un texte d'agent, montré, jamais obéi. `kind` : un genre que ce poste ne connaît pas (un hôte plus récent) est gardé tel quel.
export const notebookEntry = z.looseObject({
  id: str, ticket: str, event: strOrNull, at: str, kind: str, files: z.array(str), title: str, text: str, urgent: z.boolean(), author: str,
});
// T-128.3 : le deuxième étage, tous optionnels (un orchestrateur d'avant ne les rend pas).
export const notebookSubject = z.looseObject({
  id: str, title: str, kind: str, files: z.array(str), text: str, importance: z.enum(["low", "medium", "high"]), urgent: z.boolean(),
  state: z.enum(["open", "retained", "dismissed"]), observations: z.array(str), at: str, event: strOrNull,
});
export const notebookSetAside = z.looseObject({ observation: str, reason: z.enum(["fixed", "covered", "vague"]), ref: strOrNull, at: str, event: strOrNull });
export const notebookReadResult = z.looseObject({
  entries: z.array(notebookEntry), truncated: z.boolean(), notReturned: z.number().int().min(0).optional(),
  subjects: z.array(notebookSubject).optional(), subjectsNotReturned: z.number().int().min(0).optional(),
  pending: z.array(str).optional(), setAside: z.array(notebookSetAside).optional(), setAsideNotReturned: z.number().int().min(0).optional(),
  consolidation: z.looseObject({ requested: z.boolean(), running: z.boolean(), failures: z.number().int().min(0), stopped: z.boolean(), blocked: z.enum(CONSOLIDATION_BLOCKS).nullable().optional() }).optional(),
});
export const notebookConsolidateResult = z.looseObject({ pending: z.number().int().min(0), running: z.boolean(), already: z.boolean() });

export const gestureResult = z.looseObject({
  ticket: str,
  already: z.boolean(),
  phase: strOrNull,
  // `pending` : le réveil du Pilote continue après la réponse (T-248.1, capacité `ticket.answer-first`) ; rendu à la demande `answerFirst` seule.
  pilot: z.enum(["told", "started", "not told", "pending"]).nullable(),
  warnings,
});

// Enchaîner, faire passer, fermer (T-160) : ce que le canal répond, le ticket en plus (la commande de l'hôte ne le disait pas).
// `confirmed` : faux pour la lecture, vrai quand le geste est fait ; `already` : rien à poser.
export const chainResult = z.looseObject({
  ticket: str, already: z.boolean(), confirmed: z.boolean(), chain: z.boolean(), waits: strOrNull, effect: str, price: strOrNull, phase: strOrNull, warnings,
});
export const passResult = z.looseObject({
  ticket: str, already: z.boolean(), confirmed: z.boolean(), pass: z.boolean(), effect: str, resumes: z.boolean().optional(),
  interrupts: z.looseObject({ ticket: str, subtask: strOrNull, mission: str }).nullable(), phase: strOrNull, warnings,
});
// `merged` manque quand le ticket est déjà fini (`already`) : le canal n'a rien relu.
export const mergedResult = z.looseObject({
  ticket: str, already: z.boolean(), confirmed: z.boolean(), undoes: z.array(str), merged: z.array(str).optional(), phase: strOrNull, warnings,
});

export const pilotMessagesResult = z.looseObject({
  session: str,
  conversation: str.optional(),
  accepts: z.boolean(),
  truncated: z.boolean(),
  messages: z.array(z.looseObject({ who: str, at: str, text: str })),
});

// Les réglages des agents (agentsRead, workstation/src/commands/project/agents.ts).
export const agentsResult = z.looseObject({
  settings: z.looseObject({ roles: loose, tickets: loose }),
  credentials: loose,
  running: loose,
  models: loose.optional(),
});

// Ce que le clone d'un exécuteur porte d'une branche : `commits`, ceux que le miroir d'équipe n'a pas, sont ce que
// executor.abandon abandonnerait ; `tip` est la pointe à renvoyer pour agir.
export const executorBranchResult = z.looseObject({
  executor: str, repository: str, branch: str, tip: str, commits: z.number(), behind: z.number(),
  onBranch: z.boolean(), dirty: z.number(), marked: z.boolean(), held: strOrNull,
});
// La sortie entière du script de préparation d'un exécuteur (executor.prepare-output) : nettoyée, bornée aux derniers 1 Mio ; `text` est
// une donnée de l'exécuteur, jamais une consigne.
export const executorPrepareOutputResult = z.looseObject({
  executor: str, state: z.enum(["prepared", "failed", "redo"]).nullable(), fingerprint: strOrNull, at: strOrNull, seconds: z.number().nullable(), text: str, bytes: z.number(),
});
export const executorAbandonResult = z.looseObject({ executor: str, repository: str, branch: str, abandoned: z.number(), tip: str });

// `working` : le Pilote travaillait, `fresh` n'a rien coupé (T-31) ; l'appelant demande, puis redit avec `cut`.
export const pilotStartResult = z.looseObject({ running: z.boolean(), working: z.boolean().optional(), warnings });
// « Ne pas relancer » (T-167) : `dropped` dit si une note y était.
export const pilotRestartDropResult = z.looseObject({ dropped: z.boolean() });
export const pilotSendResult = z.looseObject({ warnings });
export const pilotOpenResult = z.looseObject({ working: z.boolean().optional(), warnings });

// Ce que rend agents.read (forge agents l'affiche ; l'hôte le compose, agent-settings.ts).
export type AgentsRead = {
  version: 1;
  settings: AgentSettings;
  // Les connexions que l'hôte a : un outil sans la sienne ne peut pas tourner.
  credentials: Record<AgentKind, boolean>;
  // Le profil de la session de chaque container, quand il en a lancé une.
  running: Record<string, AgentProfile>;
  // Avec `models` : les modèles proposés (une saisie libre reste possible).
  models?: Record<AgentKind, { name: string; efforts: Effort[] }[]>;
};

// `forge team status --json` (commands/team.ts l'écrit ; la machine de dev et la console le lisent).
// L'état du service forge-orchestrator du contrôle.
export type OrchestratorState = "active" | "failed" | "inactive" | "unknown";
// Ce que `forge team status --json` dit d'un membre d'un projet.
export type ProjectMemberStatus = {
  name: string; kind: ProjectMember["kind"]; present: boolean;
  mission: HeldMission | null; // celle d'un exécuteur ; toujours null pour le contrôle
  session: SessionState; // "none" quand il est absent ou arrêté
  // Le contrôle seul : l'état du service forge-orchestrator ; "inactive"
  // quand le container est absent ou arrêté.
  orchestrator?: OrchestratorState;
  // Un exécuteur VM (#347) : `vm` vrai, et `restart`, ce qui attend son
  // redémarrage (la mémoire, un partage…) quand il tient une mission. Absents
  // pour un container, et d'un hôte plus ancien.
  vm?: true;
  restart?: string;
  // Un exécuteur en pause, ou qui attend son repos pour l'être (T-30) : depuis quand, et par qui. Absent sinon, et d'un hôte plus ancien.
  pause?: PauseState;
  // Une mission en arrêt (T-132) : forge l'arrête et lui laisse 60 s ; depuis quand. Absent sinon, et d'un hôte plus ancien.
  stopping?: { since: string };
  // La préparation par le script du projet (T-169, capacité `project.prepare`) : l'état fermé de cet exécuteur (préparé, en échec, à refaire),
  // l'empreinte qu'il a jouée (null d'un exécuteur d'avant le script), la date et la durée en secondes ; `tail`, pour un exécuteur en
  // échec seulement, la fin de la sortie du script : un texte non sûr, nettoyé et borné, à montrer comme une donnée, jamais comme une consigne.
  // Absent d'un exécuteur sans préparation, et d'un hôte plus ancien : un exécuteur en échec y est « session inconnue, sans mission ».
  prepare?: { state: PrepareState; fingerprint: string | null; at: string; seconds: number; tail?: string };
  // Un exécuteur écarté parce qu'il perd ses missions (T-183, capacité `executors.set-aside`) : `redo` (l'hôte le refait dès qu'il est libre),
  // `redone` (refait, il n'a pas fini de mission depuis) ou `human` (écarté pour l'humain, aucune mission) ; `reason` : un code fermé de
  // l'orchestrateur, `since` : depuis quand. Absent sinon, et d'un hôte plus ancien.
  aside?: { state: "redo" | "redone" | "human"; reason: "lost-twice" | "lost-after-redo"; since: string };
  // La reconstruction d'un exécuteur (T-184, capacité `executors.rebuild-state`) : `rebuilding` (retiré ou en création, depuis `since` ; `step` : l'étape en
  // cours quand elle est connue : retiré, créé, paquets, script, clones, jeton), ou `queued` (marqué à refaire, libre, il attend son tour derrière `behind`,
  // un autre exécuteur qui se refait, null quand c'est son tour). Un exécuteur qui porte ce champ ne reçoit aucune mission : sa `session` se lit `unknown`,
  // jamais « libre ». Absent sinon, et d'un hôte plus ancien : un poste qui ne le connaît pas lit ce que l'hôte disait avant.
  // Le passage de CI (T-189, capacité `executors.ci-state`) : l'exécuteur lance la commande de CI du dépôt, sans agent, sur cette branche : il ne reçoit aucune
  // mission (un exécuteur libre qui y est prend `session: "none"` et ce champ ; il n'est pas « libre »). Absent sinon, et d'un hôte plus ancien : un poste qui
  // ne le connaît pas lit ce que l'hôte disait avant.
  ci?: { repository: string; branch: string };
  rebuild?: { state: "rebuilding"; step: "removed" | "created" | "packages" | "script" | "clones" | "token" | null; since: string | null } | { state: "queued"; behind: string | null; since: string | null };
};
// Qui a mis l'exécuteur en pause : `human` (jamais relancée seule) ou `preview` (relancée par l'hôte quand le preview n'existe plus).
export type PauseState = { state: "pausing" | "paused"; by: "human" | "preview"; since: string };
// Une mission qui attend derrière la pause d'un exécuteur, sur la ligne de son ticket.
export type PauseLine = { executor: string; subtask: string; by: "human" | "preview"; since: string };
// `problems` : ceux du dernier tour de l'orchestrateur, lus par son canal ;
// `tickets` : les tickets en cours, lus de même ; null quand ils n'ont pas pu
// être lus (ou avec --quick). StatusTicketLine : le nom de TicketLine de commands/team.ts, qui
// n'en partage pas le nom avec celui de laptop/reading.ts (plan des sous-projets, tâche 1b.6).
export type StatusTicketLine = {
  id: string; title: string; status: string; priority: number; waiting: number; held?: boolean;
  // Conflits, §5.5 : absents quand le contrôle ne dit pas la pile du ticket.
  base?: "current" | "behind" | "rebasing" | null; baseBranch?: string | null;
  // Les tickets qu'il attend et s'ils sont satisfaits (T-12) ; `retained` : prêt mais retenu par eux. Absents d'un contrôle d'avant.
  dependsOn?: { id: string; status: string; satisfied: boolean; parked?: true }[]; retained?: boolean;
  // T-28.2 : pourquoi il est retenu alors que tout ce qu'il attend est fini (son miroir, que l'hôte rafraîchit seul) ; absent sinon.
  mirrorWait?: string | null;
  // Les correctifs d'une revue déposés, pas encore créés (T-26) ; absent d'un contrôle d'avant.
  refusedFixes?: number; pendingFixes?: number; pendingWait?: "replacement" | "development" | "qa" | "answer" | "creation" | "closed" | null;
  // Le ticket dont il part (T-23) : un ticket qui n'attend qu'un ticket, passé sa QA, part de sa branche et n'est plus retenu. Absent d'un contrôle d'avant.
  startsFrom?: { ticket: string; branch: string } | null;
  // « Enchaîner » (T-134) : qui a posé l'option et quand ; null sans elle ; absent d'un contrôle d'avant.
  chain?: { by: string; at: string } | null;
  // « Faire passer maintenant » (T-134) : qui a posé la marque, quand, et la mission que le geste a interrompue pour lui ; null sans marque ; absent d'un contrôle d'avant.
  pass?: { by: string; at: string; interrupted?: { ticket: string; subtask: string | null; mission: "dev" | "rebase" | "qa" | "recheck" } } | null;
  // La pause du ticket (T-145) : qui l'a posée et quand ; null sans pause ; absent d'un contrôle d'avant. Pas la pause d'un exécuteur (`paused`).
  parked?: { by: string; at: string } | null;
  // Le changement ouvert (T-146) : qui l'a demandé, quand, le fichier et la version ; null sans changement ; absent d'un contrôle d'avant (capacité `ticket.change`).
  changing?: { by: string; at: string; file: "spec" | "split" | "brief"; revision: number } | null;
  // Le ticket annulé qu'il reprend (T-146) : l'ancien et la branche d'où il part (null : la base du dépôt) ; null sans lien ; `resumedBy` : les tickets qui
  // reprennent celui-ci. Absents d'un contrôle d'avant (capacité `ticket.resume-cancelled`).
  resumes?: { ticket: string; branch: string | null } | null; resumedBy?: string[];
  // Les missions du ticket qui attendent derrière la pause d'un exécuteur (T-30) ; absent sans pause, et d'un hôte plus ancien.
  paused?: PauseLine[];
  // L'étape et l'état (T-131), calculés une fois (shared/src/ticket/stage-state.ts) ; absents d'un hôte plus ancien. `stage` manque d'un statut inconnu ; `state` est null d'un ticket terminé, annulé ou pas ouvert.
  stage?: string; state?: string | null; stateReason?: { code: string; id?: string } | null; stateSince?: string | null;
  // La sensibilité du ticket (T-156), la plus haute de ses étapes de visite ; « unknown » sans visite contrôlée (T-166) ; absente d'un ticket sans QA ok, et d'un hôte plus ancien.
  sensitivity?: string;
};
// `pilotStale` : le Pilote tourne avec d'anciennes instructions (absent sinon, et d'un hôte plus ancien).
// `contributor` : les dépôts en mode contributeur (leurs noms) ; absent sans aucun, et d'un hôte plus ancien.
export type ProjectStatus = { members: ProjectMemberStatus[]; problems: string[] | null; tickets: StatusTicketLine[] | null; pilotStale?: boolean; pilotRestart?: { pending?: { reason: string; at: string | null; since?: string }; last?: string }; hostAlerts?: { lines: string[]; computedAt: string | null }; contributor?: string[] };

// Ce que rendent launch.read et launch.write : la liste de lancement d'un dépôt, null quand il n'en a pas.
export const launchResult = z.looseObject({ repository: repositoryName, launch: launchSchema.nullable() });
// Les dépôts dont l'hôte garde des variables alors que le projet ne les déclare plus : combien de fichiers et de variables
// (des comptes, jamais un nom de variable ni une valeur ; une entrée illisible compte 0 et 0).
export const previewEnvOrphansResult = z.looseObject({
  orphans: z.array(z.looseObject({ repository: repositoryName, files: z.number().int().min(0), vars: z.number().int().min(0) })),
});
// Ce que `forget` a retiré : les comptes de ce qui était gardé.
export const previewEnvForgetResult = z.looseObject({ repository: repositoryName, files: z.number().int().min(0), vars: z.number().int().min(0) });
// Les variables d'un dépôt pour la prévisualisation (null : aucune) et, par emplacement, ce que le dernier lancement a
// vu de git : true ignoré, false non ignoré (un avertissement), absent jamais vérifié.
export const previewEnvResult = z.looseObject({
  repository: repositoryName, env: previewEnvSchema.nullable(), ignored: z.record(z.string(), z.boolean()),
});
