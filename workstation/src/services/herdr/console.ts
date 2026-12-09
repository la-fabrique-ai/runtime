// La console (docs/console.md) sur la machine de l'humain : une installation
// séparée de Herdr App (`~/.mc1`, ou `$CONSOLE_INSTALL`), qui ne touche jamais
// celle de l'humain. forge init la prépare après un oui : une copie de
// Herdr.app, un env.sh qui nomme son home (HERDR_APP_HOME), le repère
// .mission-control, puis les écrans (workstation/console/install.ts), le layout
// console présélectionné ; et l'ouvre par workstation/console/launch.sh.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { forgeHome, repoRoot } from "../install/paths.ts";
import { installScreens, isConsoleHome, MARKER } from "../../../console/install.ts";

export const consoleDir = (): string => process.env.CONSOLE_INSTALL ?? join(forgeHome(), ".mc1");
const appIn = (dir: string) => join(dir, "Herdr.app");
const homeIn = (dir: string) => join(dir, "home");

// Faite quand elle a son Herdr.app, son env.sh et son home marqué.
export function consoleReady(dir = consoleDir()): boolean {
  return existsSync(join(appIn(dir), "Contents", "MacOS", "Herdr")) && existsSync(join(dir, "env.sh")) && isConsoleHome(homeIn(dir));
}

// Le Herdr.app de l'humain, d'où la copie part : l'installeur de herdr.dev le
// met dans ~/Applications, un glisser-déposer dans /Applications.
export function herdrAppSource(): string | null {
  return ["/Applications/Herdr.app", join(forgeHome(), "Applications", "Herdr.app")].find((p) => existsSync(join(p, "Contents", "MacOS", "Herdr"))) ?? null;
}

// Ce qui manque seulement : un Herdr.app déjà copié n'est pas recopié (il se
// met à jour seul), un env.sh déjà écrit n'est pas réécrit.
export async function setUpConsole(ctx: Context, source: string, dir = consoleDir()): Promise<void> {
  mkdirSync(homeIn(dir), { recursive: true });
  if (!existsSync(appIn(dir))) {
    // ditto garde la signature et les liens du bundle, que cp -R peut casser.
    const r = await ctx.exec(["ditto", source, appIn(dir)]);
    if (r.code !== 0) throw new Error(`copying ${source} to ${appIn(dir)} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
  if (!existsSync(join(dir, "env.sh"))) writeFileSync(join(dir, "env.sh"), `export HERDR_APP_HOME=${JSON.stringify(homeIn(dir))}\n`);
  if (!isConsoleHome(homeIn(dir))) writeFileSync(join(homeIn(dir), MARKER), "");
  installScreens(homeIn(dir));
}

// launch.sh réinstalle les écrans, présélectionne le layout et ouvre l'app,
// détachée de forge : elle reste ouverte après forge init. Sa sortie va dans
// console.log de l'installation.
export function openConsole(dir = consoleDir()): string {
  const log = join(dir, "console.log");
  const out = openSync(log, "a");
  const child = spawn(join(repoRoot(), "workstation", "console", "launch.sh"), [], {
    detached: true, stdio: ["ignore", out, out], env: { ...process.env, CONSOLE_INSTALL: dir },
  });
  child.unref();
  return log;
}
