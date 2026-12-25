// Copies the screens into the Herdr App home of the separate installation:
// types stripped, one layout that shows the Console window and tells
// it how to run the engine. The layout is then the one the app opens on.
// Run as a script (launch.sh runs it before each start), or called by forge init.
import { copyFileSync, cpSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cloneRoot, codeStamp } from "./engine/code-stamp.ts";

export const MARKER = ".mission-control";
export const LAYOUT = "console";
// The console's theme, as CONSOLE_THEME in screen/main.ts (the screen does not load in Node).
const CONSOLE_THEME = "graphite";

// One rule: the screens are written only into a home that holds our marker,
// a plain file named .mission-control. Every other home is someone's own Herdr App.
export function isConsoleHome(home: string | undefined): home is string {
  return !!home && lstatSync(join(home, MARKER), { throwIfNoEntry: false })?.isFile() === true;
}

/**
 * `reload` (T-167, the console's "Relancer la console"): the screens only, for the running app to reload them. The layout the app
 * opens on and `console.start` are left as they are: the app is open, and a started app writes shared.json over what is written here.
 */
export function installScreens(home: string, options: { reload?: boolean } = {}): void {
  if (!isConsoleHome(home)) throw new Error(`${home} holds no ${MARKER} file: it is not the console's separate installation`);
  const source = join(import.meta.dirname, "screen");
  const mod = join(home, "mods", "console");
  mkdirSync(mod, { recursive: true });
  mkdirSync(join(home, "layouts"), { recursive: true }); // before the first copy: an install is whole or says why
  writeFileSync(join(mod, "main.js"), stripTypeScriptTypes(readFileSync(join(source, "main.ts"), "utf8")));
  copyFileSync(join(source, "mod.json"), join(mod, "mod.json"));
  // The code these screens were made from: the screen compares it with the clone's, which the engine reads (code-stamp.ts).
  writeFileSync(join(mod, "code.json"), JSON.stringify({ stamp: codeStamp(cloneRoot(join(import.meta.dirname, "engine"))) }) + "\n");
  cpSync(join(source, "icons"), join(mod, "icons"), { recursive: true }); // the side menu's pictos
  // The bar of the window in which the console shows a terminal (Pilot's, the one that delivers).
  const bar = join(home, "mods", "console-bar");
  mkdirSync(bar, { recursive: true });
  writeFileSync(join(bar, "main.js"), stripTypeScriptTypes(readFileSync(join(source, "bar", "main.ts"), "utf8")));
  copyFileSync(join(source, "bar", "mod.json"), join(bar, "mod.json"));

  // The servers' rail, the side menu, the tab strip and the page area, each a copy of the console (`part`). The page area is a stack: the
  // console's page, and Pilot's terminal, added by the console itself when the operator opens Pilot's tab. Keep these
  // ids and props as `consoleLayout()` in screen/main.ts builds them: a copy whose props change starts over.
  if (options.reload === true) return; // the running app keeps its layout; only the screens above were rewritten
  const engine = join(import.meta.dirname, "engine.sh");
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
  selectConsoleLayout(home);
}

// The layout shown is shared("layout"), which Herdr keeps in shared.json and
// reads at its start: written while the app is closed, the app opens on the
// console, and `console.start` asks the console to open on Pilot's page (the
// page clears it once done). The other keys (the mods' state) are kept; a
// shared.json that does not parse is left as it is, for Herdr to set aside (it
// keeps it as shared.json.corrupt-<time>), and the console is then chosen by hand.
export function selectConsoleLayout(home: string): boolean {
  const file = join(home, "shared.json");
  let shared: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    shared = parsed as Record<string, unknown>;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return false;
  }
  writeFileSync(file, JSON.stringify({ ...shared, layout: LAYOUT, "console.start": "pilot" }));
  return true;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const home = process.env.HERDR_APP_HOME;
  if (!isConsoleHome(home)) {
    console.error(`HERDR_APP_HOME must name the separate installation (the home that holds a ${MARKER} file). Source its env.sh first.`);
    process.exit(1);
  }
  installScreens(home, { reload: process.argv.includes("--reload") });
  console.log(`Screens installed in ${home}`);
}
