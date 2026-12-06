// Adds the console to the human's own Herdr App, next to their layouts and
// mods: the screens, types stripped (mods/console, mods/console-bar), and one
// layout, layouts/console.json, that shows the Console window and tells it how
// to run the engine. Nothing else of the app is touched but the layout it opens
// on. Run as a script (launch.sh runs it before each start), or called by forge init.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { stripTypeScriptTypes } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Inside each mod folder the console writes: what tells its folders from a mod of the same name that is not ours.
export const MARKER = ".forge-console";
export const LAYOUT = "console";
// The console's theme, as CONSOLE_THEME in screen/main.ts (the screen does not load in Node).
const CONSOLE_THEME = "graphite";

// The app's home, as the app reads it: $HERDR_APP_HOME, else ~/.config/herdr-app.
export function herdrAppHome(): string {
  return process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
}

// Installed: the layout is there and the console mod is ours.
export function consoleInstalled(home = herdrAppHome()): boolean {
  return existsSync(join(home, "layouts", `${LAYOUT}.json`)) && ours(join(home, "mods", "console"));
}

const ours = (dir: string): boolean => lstatSync(join(dir, MARKER), { throwIfNoEntry: false })?.isFile() === true;

// One rule: a mods/console or mods/console-bar folder that is not ours, or a
// console layout that does not come with our mod, is someone else's: nothing is written.
export function installScreens(home = herdrAppHome()): void {
  const mod = join(home, "mods", "console");
  const bar = join(home, "mods", "console-bar");
  for (const dir of [mod, bar]) {
    if (existsSync(dir) && !ours(dir)) throw new Error(`${dir} is not the console's (no ${MARKER} file in it): move it away to add the console`);
  }
  if (existsSync(join(home, "layouts", `${LAYOUT}.json`)) && !ours(mod)) {
    throw new Error(`${join(home, "layouts", `${LAYOUT}.json`)} is not the console's: move it away to add the console`);
  }
  const source = join(import.meta.dirname, "screen");
  mkdirSync(mod, { recursive: true });
  writeFileSync(join(mod, MARKER), "");
  mkdirSync(join(home, "layouts"), { recursive: true }); // before the first copy: an install is whole or says why
  writeFileSync(join(mod, "main.js"), stripTypeScriptTypes(readFileSync(join(source, "main.ts"), "utf8")));
  copyFileSync(join(source, "mod.json"), join(mod, "mod.json"));
  // The bar of the window in which the console shows a terminal (Pilot's, the one that delivers).
  mkdirSync(bar, { recursive: true });
  writeFileSync(join(bar, MARKER), "");
  writeFileSync(join(bar, "main.js"), stripTypeScriptTypes(readFileSync(join(source, "bar", "main.ts"), "utf8")));
  copyFileSync(join(source, "bar", "mod.json"), join(bar, "mod.json"));

  // The side menu, the tab strip and the page area, each a copy of the console (`part`). The page area is a stack: the
  // console's page, and Pilot's terminal, added by the console itself when the operator opens Pilot's tab. Keep these
  // ids and props as `consoleLayout()` in screen/main.ts builds them: a copy whose props change starts over.
  const engine = join(import.meta.dirname, "engine.sh");
  const block = (id: string, part: string, size?: number) => ({ id, type: "block", ...(size ? { size: { px: size } } : {}), content: { mod: "console", props: { engine, part } } });
  const layout = {
    id: "root", type: "row", theme: CONSOLE_THEME, background: "#12151D", resizable: false, terminal_padding: [8, 8], children: [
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
  const home = herdrAppHome();
  try {
    installScreens(home);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  console.log(`Console installed in ${home}`);
}
