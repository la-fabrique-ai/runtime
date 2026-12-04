// Copies the screens into the Herdr App home of the separate installation:
// types stripped, one layout that shows the Console window and tells
// it how to run the engine.
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

// One rule: the screens are written only into a home that holds our marker,
// a plain file named .mission-control. Every other home is someone's own Herdr App.
const home = process.env.HERDR_APP_HOME;
if (!home || !lstatSync(join(home, ".mission-control"), { throwIfNoEntry: false })?.isFile()) {
  console.error("HERDR_APP_HOME must name the separate installation (the home that holds a .mission-control file). Source its env.sh first.");
  process.exit(1);
}

const source = join(import.meta.dirname, "screen");
const mod = join(home, "mods", "console");
mkdirSync(mod, { recursive: true });
mkdirSync(join(home, "layouts"), { recursive: true }); // before the first copy: an install is whole or says why
writeFileSync(join(mod, "main.js"), stripTypeScriptTypes(readFileSync(join(source, "main.ts"), "utf8")));
copyFileSync(join(source, "mod.json"), join(mod, "mod.json"));
// The bar of the window in which the console shows a terminal (Pilot's, the one that delivers).
const bar = join(home, "mods", "console-bar");
mkdirSync(bar, { recursive: true });
writeFileSync(join(bar, "main.js"), stripTypeScriptTypes(readFileSync(join(source, "bar", "main.ts"), "utf8")));
copyFileSync(join(source, "bar", "mod.json"), join(bar, "mod.json"));

// The side menu, the tab strip and the page area, each a copy of the console (`part`). The page area is a stack: the
// console's page, and Pilot's terminal, added by the console itself when the operator opens Pilot's tab. Keep these
// ids and props as `consoleLayout()` in screen/main.ts builds them: a copy whose props change starts over.
const engine = join(import.meta.dirname, "engine.sh");
const block = (id: string, part: string, size?: number) => ({ id, type: "block", ...(size ? { size: { px: size } } : {}), content: { mod: "console", props: { engine, part } } });
const layout = {
  id: "root", type: "row", background: "#12151D", resizable: false, terminal_padding: [8, 8], children: [
    block("console-nav", "nav", 248),
    { id: "console-main", type: "column", resizable: false, children: [
      block("console-tabs", "tabs", 44),
      { id: "console-page", type: "stack", active: "console-content", children: [block("console-content", "page")] },
    ] },
  ],
};
writeFileSync(join(home, "layouts", "console.json"), JSON.stringify(layout, null, 2) + "\n");
console.log(`Screens installed in ${home}`);
