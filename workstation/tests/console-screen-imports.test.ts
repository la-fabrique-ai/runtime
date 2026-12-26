// What the installer copies: workstation/console/install.ts writes each screen file into Herdr alone
// (each .ts as a .js at the same place, types stripped). A value import from outside the folder of its mod
// would not exist next to the installed file and the whole console would stop loading; tests read the clone,
// so only this one sees it. Type imports vanish with the types, and Herdr's own modules are provided.
// The mod of a file is `screen/`, or `screen/bar/` for the bar, which is installed as a mod of its own.
// The new console (screen-next/) is assembled, not copied: it follows another rule (console/import-rule.ts), checked below.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isRelative, parsePackageList, refuseFile, refuseSpecifier } from "../console/import-rule.ts";

const screen = join(dirname(fileURLToPath(import.meta.url)), "..", "console", "screen");
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const nextScreen = join(dirname(fileURLToPath(import.meta.url)), "..", "console", "screen-next");
const HERDR = new Set(["herdr", "gpui-kit", "gpui-base"]);

// Value imports (and re-exports, and dynamic imports) of a file whose specifier is neither Herdr's nor a file
// inside `root`, the folder of the file's mod. `dir` is the folder of the file itself.
export function outsideImports(source: string, dir: string = screen, root: string = screen): string[] {
  const found: string[] = [];
  for (const spec of valueSpecifiers(source)) {
    if (HERDR.has(spec)) continue;
    if (spec.startsWith("./") || spec.startsWith("../")) {
      const inside = relative(root, resolve(dir, spec));
      if (inside !== "" && !inside.startsWith("..") && !inside.startsWith("/")) continue;
    }
    found.push(spec);
  }
  return found;
}

// The specifiers of a file's value imports (type imports vanish with the types), re-exports and dynamic imports.
export function valueSpecifiers(source: string): string[] {
  return [
    ...[...source.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm)].filter((m) => !m[1]).map((m) => m[2]!),
    ...[...source.matchAll(/\bimport\(\s*["']([^"']+)["']/g)].map((m) => m[1]!),
  ];
}

// Every .ts file under the screen folder, the bar's included.
function screenFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? screenFiles(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);
}

const files = screenFiles(screen);
// The folder of the mod a file belongs to: the bar's, or the screen's.
const modRoot = (file: string): string => relative(join(screen, "bar"), file).startsWith("..") ? screen : join(screen, "bar");

test("the check sees every .ts file of the screen folder, the bar's too", () => {
  assert.ok(files.some((f) => f === join(screen, "main.ts")));
  assert.ok(files.some((f) => f === join(screen, "bar", "main.ts")));
});

for (const file of files) {
  test(`${relative(join(screen, ".."), file)} imports no value from outside its mod's folder`, () => {
    assert.deepEqual(outsideImports(readFileSync(file, "utf8"), dirname(file), modRoot(file)), []);
  });
}

test("the check sees a value import out of the folder, and lets type imports, Herdr and files of the folder through", () => {
  assert.deepEqual(outsideImports('import { a } from "../../../shared/x.ts";\nimport type { B } from "../engine/c.ts";\nimport { v } from "herdr";'), ["../../../shared/x.ts"]);
  assert.deepEqual(outsideImports('import { a } from "./cards/card.ts";\nexport { b } from "./b.ts";'), []);
});

test("the check refuses a path that goes down then up out of the folder, and a dynamic import", () => {
  assert.deepEqual(outsideImports('import { a } from "./cards/../../x.ts";\nconst m = await import("../y.ts");'), ["./cards/../../x.ts", "../y.ts"]);
  // The bar is a mod of its own: a file of the screen is out of its folder.
  assert.deepEqual(outsideImports('import { a } from "../main.ts";', join(screen, "bar"), join(screen, "bar")), ["../main.ts"]);
});

// The new console: its folder, shared/, the packages of the closed list (screen-packages.txt) and the app's modules; never engine/, node:* or another project.
// Every file it reaches in shared/ is read too: what it imports is judged by the same rule. (The assembly refuses the same at install time.)
const packages = parsePackageList(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "console", "screen-packages.txt"), "utf8"));
const roots = { screen: nextScreen, shared: join(repoRoot, "shared"), engine: join(repoRoot, "workstation", "console", "engine"), nodeModules: [] as string[] };

/** What the new console's rule refuses in a file's value imports (a message each), `list` being the closed list of packages. */
export function refusedImports(source: string, dir: string, list = packages): string[] {
  return valueSpecifiers(source).flatMap((spec) => {
    const why = refuseSpecifier(spec, list) ?? (isRelative(spec) ? refuseFile(resolve(dir, spec), roots) : null);
    return why === null ? [] : [`${spec}: ${why}`];
  });
}

// The files of shared/ the new console reaches, with the chain of files that leads to each (for a message).
function reached(): Map<string, string> {
  const from = new Map<string, string>();
  const queue = screenFiles(nextScreen);
  for (const f of queue) from.set(f, relative(repoRoot, f));
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i]!;
    for (const spec of valueSpecifiers(readFileSync(file, "utf8")).filter(isRelative)) {
      const target = resolve(dirname(file), spec);
      if (!existsSync(target) || from.has(target) || refuseFile(target, roots) !== null) continue;
      from.set(target, `${from.get(file)} → ${relative(repoRoot, target)}`);
      queue.push(target);
    }
  }
  return from;
}

test("the new console imports only its folder, shared/, the listed packages and the app's modules, in its own files and in the shared/ files it reaches", () => {
  const all = reached();
  assert.ok([...all.keys()].some((f) => f === join(nextScreen, "main.ts")));
  const refused = [...all].flatMap(([file, chain]) => refusedImports(readFileSync(file, "utf8"), dirname(file)).map((why) => `${chain}: ${why}`));
  assert.deepEqual(refused, []);
});

test("the new console's rule refuses node:*, engine/, another project and a package that is not listed, and lets a listed package through", () => {
  const dir = nextScreen;
  assert.equal(refusedImports('import { readFileSync } from "node:fs";\nimport path from "path";', dir).length, 2);
  assert.equal(refusedImports('import { x } from "../../engine/spool.ts";', join(nextScreen, "store")).length, 1);
  assert.equal(refusedImports('import { x } from "../../../src/ui/clack-prompt.ts";', join(nextScreen, "store")).length, 1);
  assert.equal(refusedImports('import { z } from "zod";\nimport { x } from "lodash/fp";', dir).length, 2);
  assert.deepEqual(refusedImports('import { z } from "trial-package";\nimport { y } from "trial-package/sub";', dir, parsePackageList("trial-package: a trial")), []);
  // Shared/ and the screen's own folder, the app's modules and type imports are let through.
  assert.deepEqual(refusedImports('import { a } from "../../../shared/src/ticket/model.ts";\nimport { b } from "./store/x.ts";\nimport { v } from "herdr";\nimport type { N } from "node:fs";', dir), []);
});
