// Copies the screens into the Herdr App home of the separate installation:
// the old console's types stripped file by file, the new console assembled into one file (assemble-screen.ts), a layout for each of the console's two screens (the old one, `console`, and the new one, `console-next`)
// that tells it how to run the engine. The layout the app opens on is the last one chosen of the two (see `chooseLayout`).
// Run as a script (launch.sh runs it before each start), or called by forge init.
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assemblyKey } from "./assemble-key.ts";
import { cloneRoot, codeStamp } from "./engine/code-stamp.ts";

export const MARKER = ".mission-control";
/** The closed list of packages the new console's screen may import (one `<name>: <reason>` per line): a critical file. */
export const PACKAGES_FILE = join(import.meta.dirname, "screen-packages.txt");
/** The file of the new console's module that holds what its assembly was made from (assemble-key.ts). */
const ASSEMBLY_KEY_FILE = ".assembled";
export const LAYOUT = "console";
/** The new console (screen-next/): its module and its layout carry this name, which is neither of the old console's. */
export const NEXT_LAYOUT = "console-next";
export const NEXT_MOD = "console-next";
export const LAYOUTS: readonly string[] = [LAYOUT, NEXT_LAYOUT];
/** The setting that changes the layout a new installation opens on: a file of the home that holds one layout name. Absent or unknown: the old console. */
export const DEFAULT_LAYOUT_FILE = "default-layout";
// The console's theme, as CONSOLE_THEME in screen/main.ts (the screen does not load in Node).
const CONSOLE_THEME = "graphite";

function readText(file: string): string | null {
  try { return readFileSync(file, "utf8"); } catch { return null; }
}

// One rule: the screens are written only into a home that holds our marker,
// a plain file named .mission-control. Every other home is someone's own Herdr App.
export function isConsoleHome(home: string | undefined): home is string {
  return !!home && lstatSync(join(home, MARKER), { throwIfNoEntry: false })?.isFile() === true;
}

// A relative specifier written `./x.ts` in the source (Node and tsc resolve it so) is `./x.js` once installed:
// the app loads no TypeScript. Only relative specifiers change; types are stripped before, and keep no path.
export function rewriteRelativeImports(js: string): string {
  return js.replace(/((?:^|\n)\s*(?:import|export)\s+(?:[^;'"]*?\sfrom\s+)?)(["'])(\.{1,2}\/[^"']*)\.ts\2/g, "$1$2$3.js$2");
}

// Installs a screen folder as one mod: every .ts under it becomes a .js at the same relative place, types
// stripped and relative imports rewritten; the other files (mod.json) are copied as they are. `bar/` (a mod of its
// own) and `icons/` (copied whole by the caller) are not screen files.
// `scripts: false`: the .ts files are left out (the new console's are assembled into one file instead), and so is every file but mod.json.
export function installScreenFolder(source: string, mod: string, options: { scripts?: boolean } = {}): void {
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(join(source, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (rel === "" && (entry.name === "bar" || entry.name === "icons")) continue;
      if (entry.isDirectory()) { if (options.scripts !== false) mkdirSync(join(mod, path), { recursive: true }); walk(path, path); continue; }
      if (!entry.isFile()) continue;
      if (entry.name.endsWith(".ts")) { if (options.scripts !== false) writeFileSync(join(mod, path.replace(/\.ts$/, ".js")), rewriteRelativeImports(stripTypeScriptTypes(readFileSync(join(source, path), "utf8")))); }
      // The new console's folder (`scripts: false`) gives its module only mod.json: any other file (a raw main.js, say) would skip the assembly and the import rule.
      else if (options.scripts === false && path !== "mod.json") continue;
      else { mkdirSync(dirname(join(mod, path)), { recursive: true }); copyFileSync(join(source, path), join(mod, path)); }
    }
  };
  walk("", "");
}

/**
 * The new console's screen as the one module Herdr App loads: `source` is the folder of its entry (main.ts). The assembly runs in a
 * process of its own (assemble-cli.ts: this file is loaded by the CLI too, which does not need rolldown); a refusal or a broken import
 * comes back as an Error that names the source file, the line and the import. `packages`: the list of packages (a trial one in a test).
 */
export function assembleNextScreen(source: string, options: { packages?: string; repoRoot?: string } = {}): string {
  const run = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "assemble-cli.ts"), join(source, "main.ts"), options.repoRoot ?? join(import.meta.dirname, "..", ".."), options.packages ?? PACKAGES_FILE], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  if (run.status !== 0) throw new Error(`the new console could not be assembled: ${run.stderr.trim() || `exit ${run.status ?? run.signal}`}`);
  return run.stdout;
}

/**
 * `reload` (T-167, the console's "Relancer la console"): the screens only, for the running app to reload them. The layout the app
 * opens on and `console.start` are left as they are: the app is open, and a started app writes shared.json over what is written here.
 * `source`: a screen folder other than the clone's own (the module check's tests); the layout and the stamp stay the clone's.
 * `nextSource`, `packages`, `repoRoot`: the new console's folder, its list of packages and the repository root, other than the clone's own (the tests of the assembly).
 * `engine`: the script the layout names as the engine (the `engine` property of each part); the test console gives sample/sample.sh.
 */
export function installScreens(home: string, options: { reload?: boolean; source?: string; engine?: string; nextSource?: string; packages?: string; repoRoot?: string } = {}): void {
  const source = options.source ?? join(import.meta.dirname, "screen");
  const engine = options.engine ?? join(import.meta.dirname, "engine.sh");
  if (!isConsoleHome(home)) throw new Error(`${home} holds no ${MARKER} file: it is not the console's separate installation`);
  const next = options.nextSource ?? join(import.meta.dirname, "screen-next");
  // The new console's module is assembled again only when what it is made of changed (assemble-key.ts): its key is kept beside it.
  const nextMod = join(home, "mods", NEXT_MOD);
  const repoRoot = options.repoRoot ?? join(import.meta.dirname, "..", "..");
  const packages = options.packages ?? PACKAGES_FILE;
  const key = assemblyKey({ screen: next, repoRoot, packages, consoleDir: import.meta.dirname });
  const kept = lstatSync(join(nextMod, "main.js"), { throwIfNoEntry: false })?.isFile() === true && readText(join(nextMod, ASSEMBLY_KEY_FILE)) === key;
  const assembled = kept ? null : assembleNextScreen(next, { packages, repoRoot }); // before the first write: an install is whole or says why
  const mod = join(home, "mods", "console");
  mkdirSync(mod, { recursive: true });
  mkdirSync(join(home, "layouts"), { recursive: true }); // before the first copy: an install is whole or says why
  installScreenFolder(source, mod);
  // The code these screens were made from: the screen compares it with the clone's, which the engine reads (code-stamp.ts).
  writeFileSync(join(mod, "code.json"), JSON.stringify({ stamp: codeStamp(cloneRoot(join(import.meta.dirname, "engine"))) }) + "\n");
  cpSync(join(source, "icons"), join(mod, "icons"), { recursive: true }); // the side menu's pictos
  // The new console: a module of its own (its code, its stamp, its icons), beside the old one and sharing nothing with it but the engine.
  mkdirSync(nextMod, { recursive: true });
  installScreenFolder(next, nextMod, { scripts: false }); // mod.json; the code is the one file below
  if (assembled !== null) {
    writeFileSync(join(nextMod, "main.js"), assembled);
    writeFileSync(join(nextMod, ASSEMBLY_KEY_FILE), key); // hidden: the app does not reload the module for it
  }
  writeFileSync(join(nextMod, "code.json"), JSON.stringify({ stamp: codeStamp(cloneRoot(join(import.meta.dirname, "engine"))) }) + "\n");
  cpSync(join(next, "icons"), join(nextMod, "icons"), { recursive: true });
  // The bar of the window in which the console shows a terminal (Pilot's, the one that delivers).
  const bar = join(home, "mods", "console-bar");
  mkdirSync(bar, { recursive: true });
  installScreenFolder(join(source, "bar"), bar);

  // The servers' rail, the side menu, the tab strip and the page area, each a copy of the console (`part`). The page area is a stack: the
  // console's page, and Pilot's terminal, added by the console itself when the operator opens Pilot's tab. Keep these
  // ids and props as `consoleLayout()` in screen/main.ts builds them: a copy whose props change starts over.
  if (options.reload === true) return; // the running app keeps its layout; only the screens above were rewritten
  const block = (id: string, part: string, size?: number) => ({ id, type: "block", ...(size ? { size: { px: size } } : {}), content: { mod: "console", props: { engine, part } } });
  const layout = {
    id: "root", type: "row", theme: CONSOLE_THEME, background: "#0F1115", resizable: false, terminal_padding: [8, 8], children: [
      block("console-rail", "rail", 64),
      block("console-nav", "nav", 248),
      { id: "console-main", type: "column", resizable: false, children: [
        block("console-tabs", "tabs", 44),
        { id: "console-page", type: "stack", active: "console-content", children: [block("console-content", "page")] },
      ] },
    ],
  };
  writeFileSync(join(home, "layouts", `${LAYOUT}.json`), JSON.stringify(layout, null, 2) + "\n");
  // The new console is one block: the width of the window decides what the page draws (no fixed-width part).
  const nextLayout = {
    id: "root", type: "row", theme: CONSOLE_THEME, background: "#0F1115", resizable: false, children: [
      { id: "console-next-page", type: "block", content: { mod: NEXT_MOD, props: { engine } } },
    ],
  };
  writeFileSync(join(home, "layouts", `${NEXT_LAYOUT}.json`), JSON.stringify(nextLayout, null, 2) + "\n");
  selectConsoleLayout(home);
}

// The layout the console opens on: the last one chosen of its two (the `layout` Herdr keeps in shared.json, whichever way it was
// chosen: the switch of either console, or by hand); a new installation, or a value that is neither, gets the default: the old console,
// unless the home's `default-layout` file names the other.
export function chooseLayout(home: string, shared: Record<string, unknown>): string {
  if (typeof shared.layout === "string" && LAYOUTS.includes(shared.layout)) return shared.layout;
  try {
    const named = readFileSync(join(home, DEFAULT_LAYOUT_FILE), "utf8").trim();
    if (LAYOUTS.includes(named)) return named;
  } catch { /* no setting: the old console */ }
  return LAYOUT;
}

function readShared(home: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(home, "shared.json"), "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : null;
  }
}

/** The layout the console opens on for this home (nothing is written); null when shared.json does not parse. */
export function layoutToOpen(home: string): string | null {
  const shared = readShared(home);
  return shared === null ? null : chooseLayout(home, shared);
}

// The layout shown is shared("layout"), which Herdr keeps in shared.json and
// reads at its start: written while the app is closed, the app opens on the
// chosen layout, and for the old console `console.start` asks it to open on Pilot's page (the
// page clears it once done). The new console is not asked for it: a start left set would make the old console jump to Pilot
// when it is opened after the new one, so it is cleared. The other keys (the mods' state) are kept; a
// shared.json that does not parse is left as it is, for Herdr to set aside (it
// keeps it as shared.json.corrupt-<time>), and the console is then chosen by hand.
export function selectConsoleLayout(home: string): boolean {
  const shared = readShared(home);
  if (shared === null) return false;
  const layout = chooseLayout(home, shared);
  writeFileSync(join(home, "shared.json"), JSON.stringify({ ...shared, layout, ...(layout === LAYOUT ? { "console.start": "pilot" } : shared["console.start"] === "pilot" ? { "console.start": "" } : {}) }));
  return true;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const home = process.env.HERDR_APP_HOME;
  if (!isConsoleHome(home)) {
    console.error(`HERDR_APP_HOME must name the separate installation (the home that holds a ${MARKER} file). Source its env.sh first.`);
    process.exit(1);
  }
  // `--layout`: the name of the layout the console opens on, for launch.sh (nothing is installed).
  if (process.argv.includes("--layout")) {
    const name = layoutToOpen(home);
    if (name === null) process.exit(1);
    console.log(name);
    process.exit(0);
  }
  const given = process.argv.slice(2).find((a) => !a.startsWith("--"));
  try {
    installScreens(home, { reload: process.argv.includes("--reload"), source: given === undefined ? undefined : resolve(given) });
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  console.log(`Screens installed in ${home}`);
}
