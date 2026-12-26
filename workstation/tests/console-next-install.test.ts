// The installer and the new console (T-170): it puts a second module and a second layout next to the old ones, changes nothing of what the old
// one installs, and keeps the last console chosen of the two as the one the app opens on (the old one by default, or by the home's setting).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { DEFAULT_LAYOUT_FILE, LAYOUT, MARKER, NEXT_LAYOUT, chooseLayout, installScreens, layoutToOpen, selectConsoleLayout } from "../console/install.ts";

function home(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "console-home-"));
  try { writeFileSync(join(dir, MARKER), ""); fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const shared = (dir: string) => JSON.parse(readFileSync(join(dir, "shared.json"), "utf8")) as Record<string, unknown>;
const list = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort();

test("both modules and both layouts are installed; the old console's files are what they were, the new one has its own module, stamp and icons", () => {
  home((dir) => {
    installScreens(dir);
    assert.deepEqual(list(join(dir, "mods", "console")).filter((f) => !f.startsWith("icons/")), ["code.json", "main.js", "mod.json"]);
    const mod = join(dir, "mods", "console-next");
    const files = list(mod);
    assert.ok(files.includes("main.js") && files.includes("mod.json") && files.includes("code.json"));
    assert.ok(files.some((f) => f.startsWith("icons/") && f.endsWith(".svg")), "its own icons");
    assert.ok(!files.some((f) => f.endsWith(".ts")), "types stripped, no TypeScript left");
    assert.deepEqual(files.filter((f) => f.endsWith(".js")), ["main.js"], "the screen is one assembled file (tests/console-next-assembly.test.ts)");
    assert.equal(typeof JSON.parse(readFileSync(join(mod, "code.json"), "utf8")).stamp, "string");
    assert.deepEqual(list(join(dir, "layouts")), [`${NEXT_LAYOUT}.json`, `${LAYOUT}.json`]);
    // The old layout is the one it was: a rail, a menu, tabs and the page, each a copy of the old module.
    const old = JSON.parse(readFileSync(join(dir, "layouts", `${LAYOUT}.json`), "utf8"));
    assert.deepEqual(old.children.map((c: { id: string }) => c.id), ["console-rail", "console-nav", "console-main"]);
    // The new one is a single block of the new module: nothing in it has a fixed width.
    const next = JSON.parse(readFileSync(join(dir, "layouts", `${NEXT_LAYOUT}.json`), "utf8"));
    assert.equal(next.children.length, 1);
    assert.equal(next.children[0].content.mod, "console-next");
    assert.equal(next.children[0].size, undefined);
  });
});

test("a reload rewrites both modules and leaves the layouts and shared.json alone", () => {
  home((dir) => {
    installScreens(dir, { reload: true });
    assert.ok(list(join(dir, "mods")).some((f) => f.startsWith("console-next/")));
    assert.deepEqual(readdirSync(join(dir, "layouts")), []);
    assert.throws(() => readFileSync(join(dir, "shared.json")));
  });
});

test("a new installation, or a layout that is neither of the two, opens the old console, on its Pilot", () => {
  home((dir) => {
    installScreens(dir);
    assert.deepEqual(shared(dir), { layout: LAYOUT, "console.start": "pilot" });
    writeFileSync(join(dir, "shared.json"), JSON.stringify({ layout: "main", other: 1 }));
    assert.equal(layoutToOpen(dir), LAYOUT);
    installScreens(dir);
    assert.deepEqual(shared(dir), { layout: LAYOUT, other: 1, "console.start": "pilot" });
  });
});

test("the last console chosen is kept: the installer does not replace the new console with the old one, and does not ask it for the Pilot", () => {
  home((dir) => {
    writeFileSync(join(dir, "shared.json"), JSON.stringify({ layout: NEXT_LAYOUT, "next.x": 1, "console.start": "pilot", "console.tab": "pilot" }));
    installScreens(dir);
    // A start left over from the old console would make it jump to the Pilot when it is opened after the new one.
    assert.deepEqual(shared(dir), { layout: NEXT_LAYOUT, "next.x": 1, "console.start": "", "console.tab": "pilot" });
    // Back on the old one, chosen by the switch: it is kept, and its Pilot start is what it always was.
    writeFileSync(join(dir, "shared.json"), JSON.stringify({ layout: LAYOUT }));
    installScreens(dir);
    assert.deepEqual(shared(dir), { layout: LAYOUT, "console.start": "pilot" });
  });
});

test("the home's default-layout file changes what a new installation opens on, and only that", () => {
  home((dir) => {
    writeFileSync(join(dir, DEFAULT_LAYOUT_FILE), `${NEXT_LAYOUT}\n`);
    assert.equal(chooseLayout(dir, {}), NEXT_LAYOUT);
    assert.equal(chooseLayout(dir, { layout: LAYOUT }), LAYOUT, "a layout already chosen is kept");
    assert.equal(chooseLayout(dir, { layout: "main" }), NEXT_LAYOUT);
    writeFileSync(join(dir, DEFAULT_LAYOUT_FILE), "something else");
    assert.equal(chooseLayout(dir, {}), LAYOUT, "an unknown value gives the old console");
    installScreens(dir);
    assert.equal(shared(dir).layout, LAYOUT);
  });
});

test("a shared.json that does not parse is left as it is, and says no layout", () => {
  home((dir) => {
    writeFileSync(join(dir, "shared.json"), "{not json");
    assert.equal(layoutToOpen(dir), null);
    assert.equal(selectConsoleLayout(dir), false);
    assert.equal(readFileSync(join(dir, "shared.json"), "utf8"), "{not json");
  });
});

test("`install.ts --layout` prints the layout the console opens on and installs nothing; it refuses a home without the marker", () => {
  home((dir) => {
    writeFileSync(join(dir, "shared.json"), JSON.stringify({ layout: NEXT_LAYOUT }));
    const run = (home: string) => spawnSync("node", [join(import.meta.dirname, "..", "console", "install.ts"), "--layout"], { encoding: "utf8", input: "", env: { ...process.env, HERDR_APP_HOME: home, NODE_NO_WARNINGS: "1" } });
    const r = run(dir);
    assert.equal(r.stdout.trim(), NEXT_LAYOUT);
    assert.deepEqual(readdirSync(dir).sort(), [MARKER, "shared.json"]);
    const bare = mkdtempSync(join(tmpdir(), "console-bare-"));
    try { mkdirSync(join(bare, "x")); assert.equal(run(bare).status, 1); } finally { rmSync(bare, { recursive: true, force: true }); }
  });
});
