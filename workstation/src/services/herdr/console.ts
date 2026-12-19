// La console (docs/console.md) sur la machine de l'humain : une installation
// séparée de Herdr App (`~/.mc1`, ou `$CONSOLE_INSTALL`), qui ne touche jamais
// celle de l'humain. forge init la prépare après un oui : une copie de
// Herdr App (le bundle Herdr.app sur macOS, le binaire herdr-app sur Linux),
// un env.sh qui nomme son home (HERDR_APP_HOME), le repère .mission-control,
// puis les écrans (workstation/console/install.ts), le layout console
// présélectionné ; et l'ouvre par workstation/console/launch.sh.
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, openSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { forgeHome, repoRoot } from "../install/paths.ts";
import { installScreens, isConsoleHome, MARKER } from "../../../console/install.ts";

// Les systèmes où la console est supportée : Herdr App existe sur macOS et Linux.
export const CONSOLE_PLATFORMS: readonly NodeJS.Platform[] = ["darwin", "linux"];
export const consoleSupported = (platform: NodeJS.Platform): boolean => CONSOLE_PLATFORMS.includes(platform);

// Un écran : sur Linux, Herdr App a besoin d'une session graphique (DISPLAY
// ou WAYLAND_DISPLAY), que launch.sh vérifie aussi avant de démarrer l'app ;
// ailleurs la console s'ouvre dans la session de l'humain.
export const hasScreen = (platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): boolean =>
  platform !== "linux" || (env.DISPLAY ?? "") !== "" || (env.WAYLAND_DISPLAY ?? "") !== "";

export const consoleDir = (): string => process.env.CONSOLE_INSTALL ?? join(forgeHome(), ".mc1");
const homeIn = (dir: string) => join(dir, "home");

// Le binaire de l'installation séparée : le Herdr.app copié sur macOS, le
// binaire herdr-app copié sur Linux.
export function appBinaryIn(dir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" ? join(dir, "Herdr.app", "Contents", "MacOS", "Herdr") : join(dir, "herdr-app");
}

// Faite quand elle a son binaire Herdr App, son env.sh et son home marqué.
export function consoleReady(dir = consoleDir(), platform: NodeJS.Platform = process.platform): boolean {
  return existsSync(appBinaryIn(dir, platform)) && existsSync(join(dir, "env.sh")) && isConsoleHome(homeIn(dir));
}

// Où forge dit de trouver Herdr App quand il n'est pas installé.
export function herdrAppHint(platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin"
    ? "Herdr App in /Applications or ~/Applications"
    : "the herdr-app command in ~/.local/bin or on your PATH";
}

// Un binaire herdr-app valable : un fichier ordinaire exécutable (un lien est
// suivi ; un dossier, un spécial ne passent pas).
const isExecutableFile = (path: string): boolean => {
  const st = statSync(path, { throwIfNoEntry: false });
  if (st === undefined || !st.isFile()) return false;
  try { accessSync(path, constants.X_OK); return true; } catch { return false; }
};

// Le Herdr App de l'humain, d'où la copie part : sur macOS l'installeur de
// herdr.dev met le bundle dans ~/Applications, un glisser-déposer dans
// /Applications ; sur Linux il met le binaire dans ~/.local/bin, ou ailleurs
// sur le PATH.
export function herdrAppSource(platform: NodeJS.Platform = process.platform): string | null {
  if (platform === "darwin") {
    return ["/Applications/Herdr.app", join(forgeHome(), "Applications", "Herdr.app")]
      .find((p) => existsSync(join(p, "Contents", "MacOS", "Herdr"))) ?? null;
  }
  if (platform === "linux") {
    const local = join(forgeHome(), ".local", "bin", "herdr-app");
    if (isExecutableFile(local)) return local;
    for (const dir of (process.env.PATH ?? "").split(":")) {
      // Une entrée relative ("." comprise, et l'entrée vide qui désigne le dossier
      // courant) n'est pas un dossier fiable : ignorée.
      if (!isAbsolute(dir)) continue;
      const candidate = join(dir, "herdr-app");
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

// Entre guillemets simples pour le shell qui source env.sh : un $ ou un accent
// grave dans le chemin ne s'évalue pas (les ' internes deviennent '\'' ).
const shQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

// Ce qui manque seulement : un binaire déjà copié n'est pas recopié (il se
// met à jour seul), un env.sh déjà écrit n'est pas réécrit.
export async function setUpConsole(ctx: Context, source: string, dir = consoleDir(), platform: NodeJS.Platform = process.platform): Promise<void> {
  mkdirSync(homeIn(dir), { recursive: true });
  const dest = appBinaryIn(dir, platform);
  if (!existsSync(dest)) {
    if (platform === "darwin") {
      // ditto garde la signature et les liens du bundle, que cp -R peut casser.
      const r = await ctx.exec(["ditto", source, join(dir, "Herdr.app")]);
      if (r.code !== 0) throw new Error(`copying ${source} to ${join(dir, "Herdr.app")} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
    } else {
      // Linux : un binaire seul, copié avec ses droits. statSync suit les liens :
      // seul un dossier (ou un fichier spécial) est refusé ici — herdrAppSource
      // ne renvoie de toute façon que des fichiers ordinaires exécutables.
      if (!statSync(source, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`${source} is not a plain file: Herdr App on Linux must be one standalone binary`);
      }
      const r = await ctx.exec(["cp", source, dest]);
      if (r.code !== 0) throw new Error(`copying ${source} to ${dest} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
      const c = await ctx.exec(["chmod", "755", dest]);
      if (c.code !== 0) throw new Error(`chmod 755 ${dest} failed: ${c.stderr.trim() || `exit code ${c.code}`}`);
    }
  }
  if (!existsSync(join(dir, "env.sh"))) writeFileSync(join(dir, "env.sh"), `export HERDR_APP_HOME=${shQuote(homeIn(dir))}\n`);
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
