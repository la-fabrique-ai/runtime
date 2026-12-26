// The proof of a move of declarations (tests/prove-declarations.ts) : a contract the human reads the output
// of, and what lets a move of code go unread. One test per way a move can silently change the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prove } from "./prove-declarations.ts";

const BEFORE = `import { used } from "./x.ts";

// the doc of f
export function f(n: number): number {
  const a = n + 1;
  const b = a * 2;
  return used(b);
}

function g(): string {
  return "g";
}

const K = 3;
`;

const refusals = (before: string, after: Record<string, string>, literals = {}): string[] =>
  prove({ "a.ts": before }, after, literals).refused;

test("a declaration moved whole, its comment included, is accepted", () => {
  const p = prove({ "a.ts": BEFORE }, {
    "a.ts": `import { used } from "./x.ts";\nexport { g } from "./b.ts";\n\n// the doc of f\nexport function f(n: number): number {\n  const a = n + 1;\n  const b = a * 2;\n  return used(b);\n}\n\nconst K = 3;\n`,
    "b.ts": `export function g(): string {\n  return "g";\n}\n`,
  });
  assert.deepEqual(p.refused, []);
  assert.equal(p.moved.length, 1);
  assert.equal(p.moved[0]!.to.file, "b.ts");
  assert.equal(p.stayed, 2);
});

test("two lines swapped inside a function are refused", () => {
  const swapped = BEFORE.replace("  const a = n + 1;\n  const b = a * 2;\n", "  const b = a * 2;\n  const a = n + 1;\n");
  assert.ok(refusals(BEFORE, { "a.ts": swapped }).some((r) => r.includes("a.ts:3")));
});

test("a line passed from one function to another is refused", () => {
  const passed = BEFORE.replace("  return used(b);\n", "").replace('  return "g";\n', '  return used(b);\n  return "g";\n');
  const r = refusals(BEFORE, { "a.ts": passed });
  assert.ok(r.some((x) => x.includes("a.ts:3")) && r.some((x) => x.includes("a.ts:10")));
});

test("a line that differs by spaces only is refused", () => {
  assert.ok(refusals(BEFORE, { "a.ts": BEFORE.replace("  const b = a * 2;", "  const b = a * 2; ") }).length > 0);
  assert.ok(refusals(BEFORE, { "a.ts": BEFORE.replace("  const b = a * 2;", "    const b = a * 2;") }).length > 0);
});

test("a declaration found twice is refused", () => {
  const r = refusals(BEFORE, { "a.ts": BEFORE, "b.ts": 'function g(): string {\n  return "g";\n}\n' });
  assert.ok(r.some((x) => x.includes("found 2 time")));
});

test("a declaration cut in two places is refused", () => {
  const cut = {
    "a.ts": 'import { used } from "./x.ts";\n// the doc of f\nexport function f(n: number): number {\n  const a = n + 1;\n  return used(a);\n}\nfunction g(): string {\n  return "g";\n}\nconst K = 3;\n',
    "b.ts": "function f2(): number {\n  const b = 2;\n}\n",
  };
  assert.ok(refusals(BEFORE, cut).some((x) => x.includes("a.ts:3")));
});

test("an unlisted changed line is refused, a listed one is accepted once", () => {
  const changed = BEFORE.replace("const K = 3;", "const K = 4;");
  assert.ok(refusals(BEFORE, { "a.ts": changed }).length > 0);
  const lit = { "a.ts": { removed: ["const K = 3;"], added: ["const K = 4;"] } };
  assert.deepEqual(refusals(BEFORE, { "a.ts": changed }, lit), []);
  assert.ok(refusals(BEFORE, { "a.ts": BEFORE }, lit).some((x) => x.includes("listed but not used")));
});

test("an import nothing uses is refused", () => {
  assert.ok(refusals(BEFORE, { "a.ts": `import { other } from "./y.ts";\n${BEFORE}` }).some((x) => x.includes("import other is not used")));
});

test("a name the file exported must stay exported", () => {
  assert.ok(refusals(BEFORE, { "a.ts": BEFORE.replace("export function f", "function f") }).some((x) => x.includes("no longer exports f")));
});

test("a declaration added that was not there is refused", () => {
  assert.ok(refusals(BEFORE, { "a.ts": `${BEFORE}\nconst NEW = 1;\n` }).some((x) => x.includes("new after")));
});
