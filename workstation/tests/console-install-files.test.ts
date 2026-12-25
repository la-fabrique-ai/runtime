// The installer turns a screen of several files into the same files in .js (types stripped, relative
// imports rewritten) and installs today's one-file screen as it always did: a contract with the app, which
// loads no TypeScript.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installScreenFolder, installScreens, MARKER, rewriteRelativeImports } from "../console/install.ts";

const list = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort();

test("today's screen installs as before: main.js is its types-stripped main.ts, mod.json and icons beside it", () => {
  const home = mkdtempSync(join(tmpdir(), "console-home-"));
  try {
    writeFileSync(join(home, MARKER), "");
    installScreens(home);
    const screen = join(import.meta.dirname, "..", "console", "screen");
    assert.equal(readFileSync(join(home, "mods", "console", "main.js"), "utf8"), stripTypeScriptTypes(readFileSync(join(screen, "main.ts"), "utf8")), "no relative import to rewrite today");
    assert.deepEqual(list(join(home, "mods", "console")).filter((f) => !f.startsWith("icons/")), ["code.json", "main.js", "mod.json"]);
    assert.deepEqual(list(join(home, "mods", "console-bar")), ["main.js", "mod.json"]);
    assert.deepEqual(list(join(home, "mods", "console", "icons")), list(join(screen, "icons")));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a screen of several files installs each .ts as a .js at its place, imports rewritten; bar/ and icons/ are not screen files", () => {
  const dir = mkdtempSync(join(tmpdir(), "console-screen-"));
  try {
    const src = join(dir, "src");
    const out = join(dir, "out");
    mkdirSync(join(src, "cards"), { recursive: true });
    mkdirSync(join(src, "bar"));
    mkdirSync(join(src, "icons"));
    writeFileSync(join(src, "mod.json"), "{}");
    writeFileSync(join(src, "main.ts"), 'import { card } from "./cards/card.ts";\nimport type { T } from "./cards/types.ts";\nexport const x: T = card as T;\nexport { y } from "./y.ts";\n');
    writeFileSync(join(src, "y.ts"), "export const y = 1;\n");
    writeFileSync(join(src, "cards", "card.ts"), 'import { y } from "../y.ts";\nexport const card = (n: number): number => n + y;\n');
    writeFileSync(join(src, "cards", "types.ts"), "export type T = number;\n");
    writeFileSync(join(src, "bar", "main.ts"), "export const bar = 1;\n");
    writeFileSync(join(src, "icons", "a.svg"), "<svg/>");
    mkdirSync(out);
    installScreenFolder(src, out);
    assert.deepEqual(list(out), ["cards/card.js", "cards/types.js", "main.js", "mod.json", "y.js"]);
    assert.match(readFileSync(join(out, "cards", "card.js"), "utf8"), /^import \{ y \} from "\.\.\/y\.js";\nexport const card = \(n\s*\)\s*=> n \+ y;\n$/); // the type is blanked, not moved
    assert.match(readFileSync(join(out, "main.js"), "utf8"), /^import \{ card \} from "\.\/cards\/card\.js";$/m);
    assert.match(readFileSync(join(out, "main.js"), "utf8"), /^export \{ y \} from "\.\/y\.js";$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only relative specifiers change extension", () => {
  assert.equal(rewriteRelativeImports('import a from "herdr";\nimport b from "./b.ts";\nimport "./c.ts";\nconst s = "./d.ts";'), 'import a from "herdr";\nimport b from "./b.js";\nimport "./c.js";\nconst s = "./d.ts";');
});
