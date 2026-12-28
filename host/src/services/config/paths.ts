// Host paths forge reads or writes. Each one can be overridden by an
// environment variable so that tests never touch a real home; none has a
// personal default. The workstation has its own (workstation/src/services/install/paths.ts): the
// formulas both read are copied, and tests/paths.test.ts keeps them in agreement.
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function forgeHome(): string {
  return process.env.FORGE_HOME ?? homedir();
}

// La commande que herdr tape dans un onglet : le chemin par lequel l'utilisateur
// a lancé forge (exporté par le shim), rendu absolu mais pas résolu — un lien
// symbolique reste stable d'une release à l'autre. Absent (forge lancé sans le
// shim), le shim de ce checkout ou de cette release, jamais un `forge` nu que le
// PATH pourrait résoudre vers un autre forge.
export function forgeCommand(): string {
  return process.env.FORGE_INVOKED_AS ? resolve(process.env.FORGE_INVOKED_AS) : resolve(repoRoot(), "host", "forge-host");
}

// host/src/services/config/paths.ts → the repository (or release) root is two levels up. The
// shim resolves symlinks first, so an installed /usr/local/bin/forge lands on
// the release directory, where COMMIT lives.
export function repoRoot(): string {
  return process.env.FORGE_REPO_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

export function workspacesDir(): string {
  return process.env.FORGE_WORKSPACES ?? join(forgeHome(), "workspaces");
}

// Les mémoires (auto memory de Claude Code) des membres de référence qui en ont
// une : un dossier par membre, monté dans son container.
export function memoriesDir(): string {
  return process.env.FORGE_MEMORIES ?? join(forgeHome(), "memories");
}

// An empty XDG_CONFIG_HOME counts as unset, as the XDG spec says.
export function configPath(): string {
  return join(configDir(), "config.json");
}

// The egress allowlist sits next to the config.
export function allowlistPath(): string {
  return join(configDir(), "egress-allowlist");
}

// Le script de préparation des exécuteurs (T-169) : un dossier à côté de config.json, 0700, fichiers 0600, que le seul
// compte de forge lit. Jamais sous le dossier des briefs (monté, lisible de tous), jamais monté : le dossier de
// configuration est interdit au montage. `config.json` ne le nomme pas : sa présence est le réglage.
export function prepareDir(): string {
  return join(configDir(), "prepare");
}

function configDir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(forgeHome(), ".config");
  return join(base, "agent-forge");
}

// La config herdr de l'utilisateur forge : HERDR_CONFIG_PATH, sinon
// $XDG_CONFIG_HOME/herdr/config.toml (herdr 0.9.5 honore XDG_CONFIG_HOME),
// sinon <home forge>/.config/herdr/config.toml. Une valeur vide compte comme absente.
// Seul `forge setup` la lit encore, pour retirer les raccourcis d'avant les équipes.
export function herdrConfigPath(): string {
  return process.env.HERDR_CONFIG_PATH ||
    join(process.env.XDG_CONFIG_HOME || join(forgeHome(), ".config"), "herdr", "config.toml");
}

// Données de forge (miroirs git). Un XDG_DATA_HOME vide compte comme absent.
function dataDir(): string {
  const base = process.env.XDG_DATA_HOME || join(forgeHome(), ".local", "share");
  return join(base, "agent-forge");
}

// L'état de l'orchestrateur de chaque projet (son curseur), un dossier par
// projet Incus, monté dans le contrôle : il survit à la recréation du container.
export function orchestratorDataDir(): string {
  return join(dataDir(), "orchestrator");
}

// Les sockets du conteneur de l'orchestrateur côté hôte (T-75) : un dossier par projet
// Incus, 0700 à l'utilisateur forge, que Incus remplit (device `proxy` en `bind=host`).
// Un dossier à part : ni l'état (`orchestratorDataDir()/<projet>`) ni aucun autre ne
// le contient, aucun device ne le monte, donc le conteneur ne peut ni remplacer ni
// déplacer ce qui y est. Sur disque, pas sous /run : Incus démarre les conteneurs
// avant tout service de l'utilisateur, et un dossier absent les empêche de démarrer.
export function orchestratorSocketsRoot(): string {
  return join(dataDir(), "orchestrator-run");
}

// La trace de durée de `tickets.list` (T-208.2) : les lignes que l'hôte y ajoute, et le fichier dont la présence la force.
export function ticketsListTracePath(): string {
  return join(dataDir(), "tickets-list-trace.log");
}
export function ticketsListTraceForcePath(): string {
  return join(dataDir(), "tickets-list-trace.force");
}

// L'aperçu qui tourne : son processus et les ports qu'il relaie, que lit forge-host team preview pipe.
export function previewStatePath(): string {
  return join(dataDir(), "preview.json");
}

// Le verrou de l'aperçu : un seul forge-host team preview run à la fois sur l'hôte.
export function previewLockPath(): string {
  return join(dataDir(), "preview.lock");
}

// La dernière activité d'une connexion relayée (sa date de modification) : l'aperçu muet s'arrête seul.
export function previewActivityPath(): string {
  return join(dataDir(), "preview.activity");
}

// La sortie du script de préparation de chaque exécuteur (T-169), un fichier par exécuteur, que seul le compte de
// forge lit. Un dossier à côté des autres états de l'hôte : aucun device ne le monte, aucune clé d'instance n'en porte le texte.
export function prepareOutputDir(): string {
  return join(dataDir(), "prepare-output");
}

// Les exécuteurs refaits parce qu'ils perdaient leurs missions (T-183), un fichier par exécuteur : l'instance recréée ne garde pas
// cette mémoire, l'hôte oui. Un dossier à côté des autres états de l'hôte, qu'aucun device ne monte.
export function executorAsideDir(): string {
  return join(dataDir(), "executor-aside");
}

// Les exécuteurs en reconstruction (T-184), un fichier par exécuteur : entre son retrait et sa recréation l'instance n'existe plus, et c'est
// le seul endroit où « retiré, pas encore recréé » et l'étape se gardent, d'un processus de l'hôte à l'autre.
export function executorRebuildDir(): string {
  return join(dataDir(), "executor-rebuild");
}

// Le journal de l'API, les fiches des branches et le verrou des missions y vivent.
export function apiDataDir(): string {
  return join(dataDir(), "api");
}

// Les sockets de l'API sur l'hôte : un chemin court (une socket Unix tient en
// 107 octets), dans un dossier que seul l'utilisateur forge peut lire.
// FORGE_API_RUNTIME ne sert qu'aux tests.
export function apiRuntimeDir(): string {
  return process.env.FORGE_API_RUNTIME ?? `/run/user/${process.getuid!()}/forge-api`;
}

// FORGE_MIRRORS ne sert qu'aux tests.
export function mirrorsDir(): string {
  return process.env.FORGE_MIRRORS ?? join(dataDir(), "mirrors");
}

export function mirrorPath(container: string): string {
  return join(mirrorsDir(), `${container}.git`);
}
