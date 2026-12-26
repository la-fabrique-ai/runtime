// The assembly's check of import(): decided on the syntax tree, so no spelling hides an import() whose argument is not a lone string.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { assembleScreen } from "../console/assemble-screen.ts";
import { parsePackageList } from "../console/import-rule.ts";

const root = mkdtempSync(join(tmpdir(), "console-dynamic-"));
after(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string): string => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); return join(root, file); };
put("shared/src/words.ts", 'export const WORDS = ["a"] as const;\n');
let n = 0;
const assemble = (body: string, file = "main.ts") => {
  const dir = `screens/s${++n}`;
  const entry = put(`${dir}/${file}`, `import { View } from "herdr";\n${body}\nexport default class Screen extends View {}\n`);
  return assembleScreen({ entry, repoRoot: root, packages: parsePackageList("") });
};
const refused = /refused: a module chosen while the screen runs/;

test("import(name), a module chosen at run time, is refused with its file and line", async () => {
  await assert.rejects(assemble("export const m = (name: string) => import(name);"), (e: Error) => {
    assert.match(e.message, /screens\/s\d+\/main\.ts:2: "import\(name\)" refused/);
    return true;
  });
});

test('import("node:" + n), an argument that is not a lone string, is refused', async () => {
  await assert.rejects(assemble('export const e = (n: string) => import("node:" + n);'), refused);
});

test("import/**/(n), a comment between import and the parenthesis, is refused", async () => {
  await assert.rejects(assemble("export const e = (n: string) => import/**/(n);"), refused);
  await assert.rejects(assemble("export const e = (n: string) => import\n  // c\n  (n);"), refused);
});

test("a second argument or a template with a substitution is refused", async () => {
  await assert.rejects(assemble('export const e = () => import("../../shared/src/words.ts", { with: { type: "x" } });'), refused);
  await assert.rejects(assemble("export const e = (n: string) => import(`../../shared/src/${n}.ts`);"), refused);
});

test("an import() of a lone string literal of a permitted file is accepted, and the words import( in a text or a comment do not fail", async () => {
  const code = await assemble('// import(x) in a comment\nexport const t = "import(name)";\nexport const d = () => import("../../shared/src/words.ts");');
  assert.match(code, /WORDS/);
});

test("a file the parser cannot read fails the assembly", async () => {
  await assert.rejects(assemble("export const = ;"), /cannot read this file/);
});

test("a template without substitution goes through the import rule like a string, and a phased import() is refused", async () => {
  await assert.rejects(assemble("export const d = () => import(`node:fs`);"), /import "node:fs" refused/);
  await assert.rejects(assemble('export const d = () => import.source("../../shared/src/words.ts");'), /refused/);
});
