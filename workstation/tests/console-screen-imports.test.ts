// What the installer copies: workstation/console/install.ts writes each screen file into Herdr alone
// (`main.ts` as `main.js`, types stripped). A value import from outside the screen's folder would not
// exist next to the installed file and the whole console would stop loading; tests read the clone, so
// only this one sees it. Type imports vanish with the types, and Herdr's own modules are provided.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const screen = join(dirname(fileURLToPath(import.meta.url)), "..", "console", "screen");
const HERDR = new Set(["herdr", "gpui-kit", "gpui-base"]);

// Value imports (and re-exports) of a file whose specifier is neither Herdr's nor inside the screen folder's own files.
export function outsideImports(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
    if (m[1] || HERDR.has(m[2]!)) continue;
    if (m[2]!.startsWith("./") && !m[2]!.startsWith("../")) continue;
    found.push(m[2]!);
  }
  return found;
}

for (const file of ["main.ts", "bar/main.ts"]) {
  test(`screen/${file} imports no value from outside the screen's folder`, () => {
    assert.deepEqual(outsideImports(readFileSync(join(screen, file), "utf8")), []);
  });
}

test("the check sees a value import out of the folder, and lets type imports and Herdr through", () => {
  assert.deepEqual(outsideImports('import { a } from "../../../shared/x.ts";\nimport type { B } from "../engine/c.ts";\nimport { v } from "herdr";'), ["../../../shared/x.ts"]);
});
