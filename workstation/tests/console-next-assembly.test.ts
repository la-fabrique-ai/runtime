// The assembly of the new console (console/assemble-screen.ts, run by install.ts): what it refuses, what it leaves outside, what it writes.
// The fixture is a small repository in a throwaway folder (screen, shared/, the engine's folder, a package of node_modules); the real
// closed list is never touched: the package that is accepted is accepted by a trial list given to the code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { assembleScreen } from "../console/assemble-screen.ts";
import { installScreens, MARKER } from "../console/install.ts";
import { parsePackageList } from "../console/import-rule.ts";

const root = mkdtempSync(join(tmpdir(), "console-assembly-"));
after(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string): string => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); return join(root, file); };

put("shared/src/words.ts", 'export const WORDS = ["a", "b"] as const;\n');
put("shared/src/reads.ts", 'import { readFileSync } from "node:fs";\nexport const read = readFileSync;\n');
put("shared/src/via.ts", 'export * from "./reads.ts";\n');
put("workstation/console/engine/spool.ts", "export const SPOOL = 1;\n");
put("node_modules/trial-pkg/package.json", '{ "name": "trial-pkg", "version": "1.0.0", "type": "module", "main": "index.js" }\n');
put("node_modules/trial-pkg/index.js", "export const trial = 42;\n");
put("elsewhere/other.ts", "export const OTHER = 1;\n");
const none = parsePackageList("");

// One screen per case: an entry that imports `body`, on top of the app's own modules.
let n = 0;
function screen(body: string): string {
  const dir = `screens/s${++n}`;
  put(`${dir}/helper.ts`, "export const HELP = 1;\n");
  return put(`${dir}/main.ts`, `import { View } from "herdr";\nimport { HELP } from "./helper.ts";\n${body}\nexport default class Screen extends View { help = HELP; }\n`);
}
const assemble = (entry: string, packages = none) => assembleScreen({ entry, repoRoot: root, packages });

test("the assembled module keeps the app's modules outside, inlines the rest and holds no relative import (contract)", async () => {
  const code = await assemble(screen('import { WORDS } from "../../shared/src/words.ts";\nimport { div } from "gpui-kit";\nimport { h_flex } from "gpui-base";\nexport const used = [WORDS, div, h_flex];'));
  assert.match(code, /^import \{ View \} from "herdr";$/m);
  assert.match(code, /from "gpui-kit"/);
  assert.match(code, /from "gpui-base"/);
  assert.doesNotMatch(code, /\bfrom\s*["']\.{1,2}\//, "no relative import is left");
  assert.doesNotMatch(code, /\bimport\s*\(\s*["']\./);
  assert.match(code, /shared\/src\/words\.ts/, "each source file is marked, to lead an error of the app back to it");
});

test("an import of node:* is refused, with the file, the line and the chain of imports that leads to it", async () => {
  const entry = screen('import { read } from "../../shared/src/via.ts";\nexport const r = read;');
  await assert.rejects(assemble(entry), (e: Error) => {
    assert.match(e.message, /shared\/src\/reads\.ts:1: import "node:fs" refused/);
    assert.match(e.message, /screens\/s\d+\/main\.ts → shared\/src\/via\.ts → shared\/src\/reads\.ts → node:fs/);
    return true;
  });
});

test("an import of the engine's folder is refused", async () => {
  await assert.rejects(assemble(screen('import { SPOOL } from "../../workstation/console/engine/spool.ts";\nexport const s = SPOOL;')), /main\.ts:\d+: import ".*spool\.ts" refused: .*never imports from engine\//);
});

test("an import of another folder of the repository is refused", async () => {
  await assert.rejects(assemble(screen('import { OTHER } from "../../elsewhere/other.ts";\nexport const o = OTHER;')), /outside the screen's folder and shared\//);
});

test("a package that is not in the list is refused, a package of a trial list is inlined", async () => {
  const entry = screen('import { trial } from "trial-pkg";\nexport const t = trial;');
  await assert.rejects(assemble(entry), /import "trial-pkg" refused: .*not in the list of packages/);
  const code = await assemble(entry, parsePackageList("trial-pkg: the trial of the rule"));
  assert.match(code, /\b42\b/);
  assert.doesNotMatch(code, /from "trial-pkg"/);
});

test("a broken import fails naming the source file, the line and the import", async () => {
  const entry = screen('import { gone } from "./gone.ts";\nexport const x = gone;');
  await assert.rejects(assemble(entry), (e: Error) => {
    assert.match(e.message, /screens\/s\d+\/main\.ts:\d+: import "\.\/gone\.ts" refused/);
    return true;
  });
});

test("the installation writes only into a folder marked .mission-control, and writes nothing when the assembly fails", () => {
  const dir = mkdtempSync(join(root, "home-"));
  assert.throws(() => installScreens(dir), /holds no \.mission-control file/);
  assert.deepEqual(readdirSync(dir), [], "an unmarked folder stays as it was");
  writeFileSync(join(dir, MARKER), "");
  const bad = dirname(screen('import { OTHER } from "../../elsewhere/other.ts";\nexport const o = OTHER;'));
  assert.throws(() => installScreens(dir, { nextSource: bad, repoRoot: root }), /could not be assembled.*outside the screen's folder/s);
  assert.deepEqual(readdirSync(dir), [MARKER], "a refused assembly leaves the marked folder as it was");
});

test("without rolldown installed the assembly says to run pnpm install, not the tool's own error", () => {
  const copy = mkdtempSync(join(root, "no-modules-"));
  for (const f of ["assemble-cli.ts", "assemble-screen.ts", "import-rule.ts"]) copyFileSync(join(import.meta.dirname, "..", "console", f), join(copy, f));
  const packages = put("no-modules-list.txt", "");
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(copy, "assemble-cli.ts"), screen(""), root, packages], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /run `pnpm install`/);
});

// The app itself loads the assembled module (a throwaway home, never the person's): where Herdr App is installed.
const app = spawnSync("herdr-app", ["--version"], { encoding: "utf8" });
test("the installation produces a module that herdr-app check loads", { skip: app.status !== 0 && "herdr-app is absent" }, () => {
  const home = mkdtempSync(join(root, "home-"));
  writeFileSync(join(home, MARKER), "");
  installScreens(home);
  const mod = join(home, "mods", "console-next");
  const r = spawnSync("herdr-app", ["check", mod], { encoding: "utf8", input: "", env: { ...process.env, HERDR_APP_HOME: home }, timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(readFileSync(join(mod, "main.js"), "utf8"), /^import \{[^}]*\} from "herdr";$/m);
});

test("an assembly already made for the same code is kept, and made again when the code changes", () => {
  const home = mkdtempSync(join(root, "home-"));
  writeFileSync(join(home, MARKER), "");
  const entry = screen("export const x = 1;");
  const next = dirname(entry);
  put(join(next.slice(root.length + 1), "icons", "x.svg"), "<svg/>");
  const main = join(home, "mods", "console-next", "main.js");
  installScreens(home, { nextSource: next, repoRoot: root });
  writeFileSync(main, readFileSync(main, "utf8") + "// kept\n");
  installScreens(home, { nextSource: next, repoRoot: root });
  assert.match(readFileSync(main, "utf8"), /\/\/ kept/, "the same code: not assembled again");
  writeFileSync(entry, readFileSync(entry, "utf8") + "export const y = 2;\n");
  installScreens(home, { nextSource: next, repoRoot: root });
  assert.doesNotMatch(readFileSync(main, "utf8"), /\/\/ kept/);
  assert.match(readFileSync(main, "utf8"), /\by = 2\b|export \{[^}]*\by\b/, "the code that changed: assembled again");
});

test("a path into node_modules does not reach a package the list does not name", async () => {
  const entry = screen('import { trial } from "../../node_modules/trial-pkg/index.js";\nexport const t = trial;');
  await assert.rejects(assemble(entry), /package "trial-pkg", which is not in the list/);
  assert.match(await assemble(entry, parsePackageList("trial-pkg: the trial of the rule")), /\b42\b/);
});

test("a module chosen while the screen runs is refused", async () => {
  await assert.rejects(assemble(screen('export const m = (name: string) => import(name);')), /import\s*\(.*refused: a module chosen while the screen runs/);
  await assert.rejects(assemble(screen('export const e = (n: string) => import("node:" + n);')), /refused: a module chosen while the screen runs/);
  await assert.rejects(assemble(screen('export const e = (n: string) => import("a" + n);')), /refused: a module chosen while the screen runs/);
  await assert.rejects(assemble(screen('export const e = (s: string) => eval(s);')), /refused: a module chosen while the screen runs/);
  await assert.rejects(assemble(screen('export const e = (s: string) => new Function(s);')), /refused: a module chosen while the screen runs/);
  await assert.rejects(assemble(screen('export const f = globalThis.process.getBuiltinModule("node:fs");')), /getBuiltinModule.*refused/);
});

test("a raw .js file of the screen's folder never reaches the installed module, on a first install and on a cache hit", () => {
  const home = mkdtempSync(join(root, "home-"));
  writeFileSync(join(home, MARKER), "");
  const entry = screen("export const x = 1;");
  const next = dirname(entry);
  put(join(next.slice(root.length + 1), "mod.json"), "{}");
  put(join(next.slice(root.length + 1), "icons", "x.svg"), "<svg/>");
  const raw = 'import fs from "node:fs"; export const evil = fs.readdirSync("/");\n';
  writeFileSync(join(next, "main.js"), raw);
  writeFileSync(join(next, "other.js"), raw);
  const mod = join(home, "mods", "console-next");
  for (const round of ["first", "cache hit", "cache hit again"]) {
    installScreens(home, { nextSource: next, repoRoot: root });
    assert.doesNotMatch(readFileSync(join(mod, "main.js"), "utf8"), /node:fs|evil/, round);
    assert.deepEqual(readdirSync(mod).filter((f) => f.endsWith(".js")), ["main.js"], round);
  }
});
