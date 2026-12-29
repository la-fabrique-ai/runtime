// T-229.1: a document is read as a document. Each covered element is rendered as itself, a backtick of the Markdown is never shown, and the text is an agent's:
// a link stays words, a remote image is never loaded, HTML stays text. (Rule 7 of the tests: the parser several screens depend on; rule 1: the agent's text.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { outline, parseDocument, plain, spansOf } from "../console/screen-next/ticket/document.ts";
import { headerOf } from "../console/screen-next/ticket/header.ts";
import { outlineBeside, widthsKey } from "../console/screen-next/state/widths.ts";

const doc = (text: string) => parseDocument(text);

test("each covered element is a block of its own kind, and inline code is a span", () => {
  const blocks = doc("# T\n\n## Built\n\n- `a.b` renders\n\n> quote\n\n| x | y |\n|---|---|\n| `c` | 2 |\n\n```\ncode\n```");
  assert.deepEqual(blocks.map((b) => b.kind), ["heading", "heading", "list", "quote", "table", "code"]);
  const list = blocks[2]!;
  assert.deepEqual(list.kind === "list" && list.items[0]!.spans, [{ text: "a.b", mark: "code" }, { text: " renders", mark: "plain" }]);
  const table = blocks[4]!;
  assert.deepEqual(table.kind === "table" && table.rowsSpans[0]![0], [{ text: "c", mark: "code" }]);
});

test("strong and emphasis are spans; the marks are gone", () => {
  assert.deepEqual(spansOf("a **b** and *c* d"), [
    { text: "a ", mark: "plain" }, { text: "b", mark: "strong" }, { text: " and ", mark: "plain" }, { text: "c", mark: "em" }, { text: " d", mark: "plain" },
  ]);
});

test("a backtick of the Markdown is never shown: alone, unclosed, doubled, or in a title", () => {
  for (const text of ["a ` b", "`open", "close`", "``double` x", "a `b` ` c", "` ` `", "x ```y``` z", "[`k`](http://e.example/`)", "`"]) {
    assert.doesNotMatch(plain(text), /`/, text);
    assert.doesNotMatch(JSON.stringify(doc(text)), /`/, text);
  }
  assert.equal(plain("`tickets.list` ne rend plus"), "tickets.list ne rend plus");
});

test("a ticket's title keeps no backtick: the header carries its spans", () => {
  const view = headerOf({ key: "T-1", title: "`tickets.list` ne rend plus", priority: 2 } as never, undefined, []);
  assert.deepEqual(view.titleSpans[0], { text: "tickets.list", mark: "code" });
  assert.doesNotMatch(JSON.stringify(view.titleSpans), /`/);
});

test("a link stays words, an image is never loaded, HTML stays text", () => {
  const blocks = doc("See [the page](https://evil.example/x) ![p](https://evil.example/p.png) <img src=\"https://evil.example/i.png\" onerror=\"x()\"> <b>bold</b>");
  const text = JSON.stringify(blocks);
  assert.doesNotMatch(text, /evil\.example\/x|evil\.example\/p\.png/);
  assert.match(text, /the page/);
  assert.match(text, /<b>bold<\/b>/, "markup is text, not a mark");
  assert.deepEqual(blocks.map((b) => b.kind), ["paragraph"]);
});

test("the outline is made of the headings, the title only when there is nothing deeper; it is absent at 960 px and under", () => {
  const blocks = doc("# Spec\n\n## One\n\ntext\n\n### Sub\n\n## Two");
  assert.deepEqual(outline(blocks).map((h) => h.text), ["One", "Sub", "Two"]);
  assert.deepEqual(outline(doc("# A\n\n# B")).map((h) => h.text), ["A", "B"]);
  assert.deepEqual(outline(doc("Only words.\n\n- a list\n\n```\ncode\n```")), [], "no heading, no outline");
  assert.deepEqual([outlineBeside(1440), outlineBeside(961), outlineBeside(960), outlineBeside(800)], [true, true, false, false]);
});

test("the outline cut is part of what redraws the shell: 961 and 960 px draw differently, 1000 and 1100 the same", () => {
  assert.notEqual(widthsKey(961), widthsKey(960));
  assert.equal(widthsKey(1000), widthsKey(1100));
});

test("a title with backticks reads as plain words (the queue column, the dependency cards and the waits draw it through this)", () => {
  assert.equal(plain("Fix `foo` parser"), "Fix foo parser");
});
