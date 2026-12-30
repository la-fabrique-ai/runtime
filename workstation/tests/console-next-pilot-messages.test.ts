// T-257.1: a message of the Pilot read by the documents' parser. Protects: the agent's text is never HTML, a link, an image or a gesture (only a known `T-<n>`
// opens a ticket); the human's and the forge's messages are not read; a long message is bounded.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BLOCKS, parseDocument, spansOf, type Block, type Span } from "../console/screen-next/ticket/document.ts";
import { pilotPanelModel } from "../console/screen-next/ticket/pilot-model.ts";

const conv = (messages: { who: string; text: string }[]) => ({ host: "a", session: "idle", conversation: "11111111-1111-1111-1111-111111111111", accepts: true, truncated: false, messages: messages.map((m) => ({ at: "t", shown: m.text, ...m })) }) as any;
const view = (who: string, text: string, tickets: string[] = []) => pilotPanelModel(null, conv([{ who, text }]), false, false, false, tickets).messages[0]!;
const spans = (blocks: Block[] | null): Span[] => (blocks ?? []).flatMap((b) => b.kind === "paragraph" || b.kind === "heading" || b.kind === "quote" ? b.spans : b.kind === "list" ? b.items.flatMap((i) => i.spans) : []);

test("a message of the Pilot with a title, a list and code becomes the documents' blocks", () => {
  const b = view("pilot", "**Titre**\n\n- un `code`\n- *deux*\n\n```\nlong\n```", []).blocks!;
  assert.deepEqual(b.map((x) => x.kind), ["paragraph", "list", "code"]);
  assert.deepEqual((b[0] as any).spans, [{ text: "Titre", mark: "strong" }]);
  assert.deepEqual((b[1] as any).items.map((i: any) => i.spans.map((s: Span) => s.mark)), [["plain", "code"], ["em"]]);
  assert.deepEqual(b, parseDocument("**Titre**\n\n- un `code`\n- *deux*\n\n```\nlong\n```", { addresses: true }), "the same parser as a document");
});

test("the human's and the forge's messages are not read: their marks stay as typed", () => {
  for (const who of ["human", "forge"]) assert.equal(view(who, "**gras** et - liste", ["T-1"]).blocks, null, who);
  assert.equal(view("human", "**gras**").shown, "**gras**");
});

test("a tag or an address in a Pilot message stays text: no tag, no link, no image", () => {
  const text = "<script>x()</script> <a href=\"https://evil.test\">go</a> ![](https://evil.test/i.png) [clic](https://evil.test/x) https://evil.test/T-1 **[ Valider ]**";
  const all = spans(view("pilot", text, ["T-1"]).blocks);
  assert.ok(all.every((s) => s.mark !== "ticket"), "no ticket from an address");
  const joined = all.map((s) => s.text).join("");
  assert.match(joined, /<script>x\(\)<\/script> <a href="https:\/\/evil\.test">go<\/a>/);
  assert.match(joined, /https:\/\/evil\.test\/i\.png/);
  assert.match(joined, /clic \(https:\/\/evil\.test\/x\)/);
  assert.equal(all.find((s) => s.text === "[ Valider ]")?.mark, "strong", "a bold button-like word is text");
  assert.deepEqual(parseDocument("![a](https://x.test/i.png)").flatMap((b) => (b as any).spans.map((s: Span) => s.text)), ["a"], "a document still drops the address");
});

test("only a whole, known T-<n> is a ticket link", () => {
  const known = ["T-12", "T-250"];
  const keys = (text: string) => spans(view("pilot", text, known).blocks).filter((s) => s.mark === "ticket").map((s) => (s as any).key);
  assert.deepEqual(keys("voir T-250, puis (T-12)."), ["T-250", "T-12"]);
  assert.deepEqual(keys("**T-12** et *T-250*"), ["T-12", "T-250"]);
  for (const t of ["T-9999", "T-12.3", "agent/T-12", "agent/T-12.1", "https://x.test/T-12", "T-12x", "T-1250", "XT-12", "`T-12`", "t-12", "docs/T-12.md"]) assert.deepEqual(keys(t), [], t);
  assert.deepEqual(keys("T-12 T-9999 T-12").length, 2);
  assert.deepEqual(spansOf("T-12", { tickets: new Set() }).map((s) => s.mark), ["plain"], "no known ticket, no link");
  assert.deepEqual(spansOf("T-12").map((s) => s.mark), ["plain"], "a document has no ticket link");
});

test("a very long message and a wide code block give bounded blocks", () => {
  const long = Array.from({ length: 5000 }, (_, i) => `ligne ${i}`).join("\n\n");
  const b = view("pilot", long).blocks!;
  assert.ok(b.length <= MAX_BLOCKS + 1);
  assert.equal(b.at(-1)?.kind, "cut");
  const wide = view("pilot", `\`\`\`\n${"x".repeat(20000)}\n\`\`\``).blocks!;
  assert.deepEqual(wide.map((x) => x.kind), ["code"]);
  const word = view("pilot", "y".repeat(5000)).blocks!;
  assert.equal(word.length, 1);
  assert.equal((word[0] as any).text.length, 5000);
});
