// A document is read whole: no line, paragraph or block of what the screen draws is cut without saying so (T-194.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocument } from "../console/screen-next/ticket/document.ts";
import { planSource, docModel } from "../console/screen-next/ticket/tab-documents.ts";
import { detail } from "./console-next-fixture.ts";

const END = "FIN-DE-LIGNE";
const text = (blocks: ReturnType<typeof parseDocument>) => JSON.stringify(blocks);

test("a line of 5,000 characters is whole, its end included", () => {
  const blocks = parseDocument(`${"x ".repeat(2_450)}${END}`);
  assert.equal(blocks.length, 1);
  const b = blocks[0]!;
  assert.ok(b.kind === "paragraph" && b.text.endsWith(END) && b.text.length === 2_450 * 2 + END.length);
});

test("the plan's own path, a sub-task's text written on one line, is whole", () => {
  const change = `${"mot ".repeat(1_200)}${END}`;
  const plan = { found: [], testMinutes: 0, validationMinutes: 0, advice: "", team: ["claude"], launched: true, tickets: [{ id: "T-1.1", key: "T-1.1", status: "ready", kind: "implementation", title: "T", change, how: "", covers: [], after: [], minutes: 0, sensitive: false, parallel: { dev: 1, step: 1 } }] };
  assert.ok(text(parseDocument(planSource(plan as any))).includes(END));
  const m = docModel("plan", detail("T-1", { plan: plan as any }), { selected: () => null, revision: () => undefined });
  assert.ok(text(m.blocks ?? []).includes(END));
});

test("a link in the middle of a long line keeps its words and loses its address", () => {
  const blocks = parseDocument(`${"a ".repeat(2_000)}[le texte](https://evil.example/x) ${"b ".repeat(1_000)}${END}`);
  const all = text(blocks);
  assert.ok(all.includes("le texte") && all.includes(END));
  assert.doesNotMatch(all, /evil\.example|https/);
});

test("a paragraph of several lines of 2,000 characters is whole; so are a list item, a quote, a heading and a table cell", () => {
  const line = (n: number) => `${"y".repeat(1_990)}L${n}`;
  const paragraph = parseDocument([line(1), line(2), line(3), line(4), `${line(5)}${END}`].join("\n"));
  assert.ok(text(paragraph).includes(`L4`) && text(paragraph).includes(END));
  const long = `${"z ".repeat(2_000)}${END}`;
  for (const source of [`- ${long}`, `> ${long}`, `# ${long}`, `| a | b |\n|---|---|\n| ${long} | 2 |`]) assert.ok(text(parseDocument(source)).includes(END), source.slice(0, 6));
  assert.ok(text(parseDocument(`\`\`\`\n${long}\n\`\`\``)).includes(END));
});

test("more than 600 blocks: the last block says how many lines are not shown", () => {
  const blocks = parseDocument(Array.from({ length: 1_000 }, (_, i) => `## s${i}`).join("\n"));
  assert.equal(blocks.length, 601);
  const last = blocks.at(-1)!;
  assert.ok(last.kind === "cut" && last.text.includes("400"));
});

test("a heading made of a long run of # is read fast, its end present", () => {
  const t0 = Date.now();
  const blocks = parseDocument(`# ${"#".repeat(80_000)}x`);
  assert.ok(Date.now() - t0 < 1_000);
  assert.ok(text(blocks).includes("x"));
  assert.equal(parseDocument("## Titre ##").map((b) => (b as any).text)[0], "Titre");
});
