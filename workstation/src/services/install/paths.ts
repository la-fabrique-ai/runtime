// The workstation's paths: what forge reads or writes on the human's machine.
// Each one can be overridden by an environment variable so that tests never
// touch a real home; none has a personal default. The host has its own
// (host/src/services/config/paths.ts): the formulas both read (forgeHome, the config and data
// folders) are copied, each program owning its paths, and a test keeps the two
// copies in agreement (tests/paths.test.ts).
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function forgeHome(): string {
  return process.env.FORGE_HOME ?? homedir();
}

// La commande que herdr tape dans un onglet : le chemin par lequel l'utilisateur
// a lancé forge (exporté par le shim), rendu absolu mais pas résolu — un lien
// symbolique reste stable d'une release à l'autre. Absent (forge lancé sans le
// shim), le shim de ce checkout, jamais un `forge` nu que le PATH pourrait
// résoudre vers un autre forge.
export function forgeCommand(): string {
  return process.env.FORGE_INVOKED_AS ? resolve(process.env.FORGE_INVOKED_AS) : resolve(repoRoot(), "cli", "forge");
}

// workstation/src/services/install/paths.ts → the checkout's root is three levels up. The shim
// resolves symlinks first, so a linked ~/.local/bin/forge lands on the checkout.
export function repoRoot(): string {
  return process.env.FORGE_REPO_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

// Herdr App's directory on the machine of the maintainer: its settings and its
// mods, of which forge installs one (workstation/console/forge-bar).
export function herdrAppDir(): string {
  return join(forgeHome(), ".config", "herdr-app");
}

export function herdrAppModsDir(): string {
  return join(herdrAppDir(), "mods");
}

// An empty XDG_CONFIG_HOME counts as unset, as the XDG spec says. Read on the
// workstation by forge destroy, which tells a host installed on this machine.
export function configPath(): string {
  return join(configDir(), "config.json");
}

function configDir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(forgeHome(), ".config");
  return join(base, "agent-forge");
}

// The laptop-side record of installed hosts lives next to the config.
export function laptopStateDir(): string {
  return configDir();
}

// The agent that runs the forge, chosen once by `forge init` (spec
// 2026-12-14-opencode-first-init-design): <config>/agent.json, a laptop-level
// preference asked before any host exists. Holds no secret.
export function agentChoicePath(): string {
  return join(configDir(), "agent.json");
}

export function laptopDataDir(): string {
  return dataDir();
}

// The directory forge keeps its own SSH files in on the laptop (FORGE_SSH_DIR
// is for tests), and Lima's home (LIMA_HOME is Lima's own variable).
export function sshDir(): string {
  return process.env.FORGE_SSH_DIR ?? join(forgeHome(), ".ssh");
}

export function limaHome(): string {
  return process.env.LIMA_HOME ?? join(forgeHome(), ".lima");
}

// The root of Lima's download cache on Linux (limactl caches downloaded images
// in $XDG_CACHE_HOME/lima). An empty XDG_CACHE_HOME counts as unset, as the
// XDG spec says.
export function limaCacheDir(): string {
  return process.env.XDG_CACHE_HOME || join(forgeHome(), ".cache");
}

// Données de forge. Un XDG_DATA_HOME vide compte comme absent.
function dataDir(): string {
  const base = process.env.XDG_DATA_HOME || join(forgeHome(), ".local", "share");
  return join(base, "agent-forge");
}

// Les miroirs d'un hôte installé sur cette machine : forge destroy les signale.
// FORGE_MIRRORS ne sert qu'aux tests.
export function mirrorsDir(): string {
  return process.env.FORGE_MIRRORS ?? join(dataDir(), "mirrors");
}
