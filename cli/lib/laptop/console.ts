// La console (docs/console.md) sur la machine de l'humain : un layout de son
// propre Herdr App (`console`, à côté de ses autres layouts), avec ses deux
// mods, `console` et `console-bar`. forge init l'ajoute après un oui
// (herdr/console/install.ts, qui n'écrit que ses propres dossiers et le layout
// que l'app ouvre) ; launch.sh l'ouvre. Aucune copie de l'app, aucun autre home.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { forgeHome, laptopDataDir, repoRoot } from "../paths.ts";
import { consoleInstalled, herdrAppHome, installScreens } from "../../../herdr/console/install.ts";

export { herdrAppHome };

// Le Herdr.app de l'humain : l'installeur de herdr.dev le met dans
// ~/Applications, un glisser-déposer dans /Applications.
export function herdrApp(): string | null {
  return ["/Applications/Herdr.app", join(forgeHome(), "Applications", "Herdr.app")].find((p) => existsSync(join(p, "Contents", "MacOS", "Herdr"))) ?? null;
}

// Prête quand Herdr App est là et que le layout console y est installé.
export function consoleReady(): boolean {
  return herdrApp() !== null && consoleInstalled();
}

export function setUpConsole(): void {
  installScreens();
}

// launch.sh réinstalle les écrans, choisit le layout et ouvre l'app (ou la
// fait passer sur la console si elle est ouverte), détaché de forge. Sa sortie
// va dans console.log, avec les données de forge sur cette machine.
export function openConsole(): string {
  mkdirSync(laptopDataDir(), { recursive: true });
  const log = join(laptopDataDir(), "console.log");
  const out = openSync(log, "a");
  const child = spawn(join(repoRoot(), "herdr", "console", "launch.sh"), [], { detached: true, stdio: ["ignore", out, out] });
  child.unref();
  return log;
}
