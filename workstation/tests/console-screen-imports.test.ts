// What the installer copies: workstation/console/install.ts writes each screen file into Herdr alone
// (each .ts as a .js at the same place, types stripped). A value import from outside the folder of its mod
// would not exist next to the installed file and the whole console would stop loading; tests read the clone,
// so only this one sees it. Type imports vanish with the types, and Herdr's own modules are provided.
// The mod of a file is `screen/`, or `screen/bar/` for the bar, which is installed as a mod of its own.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const screen = join(dirname(fileURLToPath(import.meta.url)), "..", "console", "screen");
// The new console (T-170) is a mod of its own, installed from its own folder: its files are checked against that folder.
const nextScreen = join(dirname(fileURLToPath(import.meta.url)), "..", "console", "screen-next");
const HERDR = new Set(["herdr", "gpui-kit", "gpui-base"]);

// Value imports (and re-exports, and dynamic imports) of a file whose specifier is neither Herdr's nor a file
// inside `root`, the folder of the file's mod. `dir` is the folder of the file itself.
export function outsideImports(source: string, dir: string = screen, root: string = screen): string[] {
  const found: string[] = [];
  const specifiers = [
    ...[...source.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm)].map((m) => ({ type: !!m[1], spec: m[2]! })),
    ...[...source.matchAll(/\bimport\(\s*["']([^"']+)["']/g)].map((m) => ({ type: false, spec: m[1]! })),
  ];
  for (const { type, spec } of specifiers) {
    if (type || HERDR.has(spec)) continue;
    if (spec.startsWith("./") || spec.startsWith("../")) {
      const inside = relative(root, resolve(dir, spec));
      if (inside !== "" && !inside.startsWith("..") && !inside.startsWith("/")) continue;
    }
    found.push(spec);
  }
  return found;
}

// Every .ts file under the screen folder, the bar's included.
function screenFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? screenFiles(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);
}

const files = [...screenFiles(screen), ...screenFiles(nextScreen)];
// The folder of the mod a file belongs to: the new console's, the bar's, or the screen's.
const modRoot = (file: string): string => !relative(nextScreen, file).startsWith("..") ? nextScreen : relative(join(screen, "bar"), file).startsWith("..") ? screen : join(screen, "bar");

test("the check sees every .ts file of the screen folder, the bar's too", () => {
  assert.ok(files.some((f) => f === join(screen, "main.ts")));
  assert.ok(files.some((f) => f === join(screen, "bar", "main.ts")));
  assert.ok(files.some((f) => f === join(nextScreen, "main.ts")), "the new console's folder too");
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
