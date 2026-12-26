// Un exécuteur à refaire, ou en reconstruction (T-184) : ce que l'orchestrateur et l'hôte se disent, à un seul endroit.
//
// - `marked` : l'hôte le tient pour « à refaire » (le script du projet a changé, ou l'orchestrateur l'a demandé, T-183) : une seule
//   règle, quelle qu'en soit la raison. Il ne reçoit aucune mission ; libre, l'hôte le refait tout de suite ;
// - `rebuilding` : il est retiré ou en création, de son retrait à la fin de sa préparation (jeton, consignes et clones compris) : il ne
//   reçoit aucune mission, et sa session se lit `unknown`.
// Aucun verbe ne pose ces états : ils se lisent de l'instance et d'un fichier de l'hôte (rebuild-state.ts). Ce que l'orchestrateur en lit,
// il le demande (`marks` de la lecture d'état) à un hôte qui annonce REBUILD_CAPABILITY, jamais en devinant son âge : un orchestrateur plus
// ancien ne reçoit aucun champ de plus (sa lecture est stricte).
export const REDO_STATES = ["marked", "rebuilding"] as const;
export type RedoState = (typeof REDO_STATES)[number];
export const isRedoState = (v: unknown): v is RedoState => (REDO_STATES as readonly unknown[]).includes(v);

// Les étapes de la reconstruction, dans l'ordre où l'hôte les fait : retiré (pas encore recréé), créé, paquets, script du projet, clones,
// puis le jeton, l'identité git et les consignes. L'ordre de la préparation ne change pas : le script avant le jeton, les consignes et les clones de forge.
export const REBUILD_STEPS = ["removed", "created", "packages", "script", "clones", "token"] as const;
export type RebuildStep = (typeof REBUILD_STEPS)[number];
export const isRebuildStep = (v: unknown): v is RebuildStep => (REBUILD_STEPS as readonly unknown[]).includes(v);

// La capacité que l'hôte annonce (host/src/services/project/executor-rebuild.capabilities.ts) : le champ `rebuild` de l'état d'un membre
// (workstation-api) et, pour l'orchestrateur, `marks` de la lecture d'état et le champ `redo` de chaque exécuteur.
export const REBUILD_CAPABILITY = "executors.rebuild-state";

// Un refus d'assignation parce que l'exécuteur n'est pas prêt (à refaire, ou en reconstruction) : un code que l'orchestrateur reconnaît sans
// lire la phrase. Ce n'est pas un refus de la sous-tâche : elle va à un autre exécuteur, sans délai ni problème.
export const NOT_READY_CODE = "executor-not-ready";
export const isNotReadyRefusal = (code: unknown): boolean => code === NOT_READY_CODE;
