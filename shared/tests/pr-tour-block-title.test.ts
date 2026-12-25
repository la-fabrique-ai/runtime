import { test } from "node:test";
import assert from "node:assert/strict";
import { tourBlockPreview, TOUR_BLOCK_MAX, TOUR_HEADING } from "../src/safe-text/pr-tour-block.ts";
import { inertStepTitle, literalSpan } from "../src/safe-text/inert-title.ts";

// T-166, rule 1 (a boundary: what an agent's text may do on GitHub without a click): a step title leaves as a literal text,
// whole, in one code span, by a general rule. One case per way in; what is checked is the shape of the line, not a list of forms.
const block = (title: string): string =>
  tourBlockPreview({ ticket: "T-9", ownerRepo: "acme/widgets", testedCommit: "a".repeat(40), complete: true,
    steps: [{ title, sensitivity: "normal", files: [] }] }, TOUR_BLOCK_MAX);
// The line of the step: after the fixed prefix, nothing but one code span.
const stepLine = (title: string): string => {
  const lines = block(title).split("\n").filter((l) => l.startsWith("- **"));
  assert.equal(lines.length, 1);
  return lines[0]!;
};
// The text of a code span the way a renderer reads it: delimiter run, content, the same run, one guard space off each side.
const spanText = (line: string): string => {
  const m = /^- \*\*normal\*\* — (`+)(.*)\1$/.exec(line);
  assert.ok(m, line);
  const c = m[2]!;
  return c.length > 2 && c.startsWith(" ") && c.endsWith(" ") && c.trim() !== "" ? c.slice(1, -1) : c;
};

const ways: Record<string, string> = {
  "a scheme": "see https://evil.example/x or javascript:alert(1) or data:text/html,x or ftp://h/p or mailto:a@b.example",
  "a www address": "see www.evil.example now",
  "a Markdown link and image": "[here](https://evil.example/x) ![i](https://evil.example/p.png) [r]: https://evil.example",
  "an HTML tag": "<a href=\"https://evil.example\">z</a> <img src=x onerror=y> <!-- c --> <script>x</script>",
  "a code tag written out": "<code>https://evil.example/x</code> and <code>@octocat</code>",
  "a reference": "fixes #12 closes acme/widgets#7 resolves https://github.com/acme/widgets/pull/3 GH-9",
  "a mention": "cc @octocat and @acme/team",
  "a character reference": "&#64;octocat &commat;x &lt;b&gt;",
};

for (const [way, title] of Object.entries(ways)) {
  test(`a title with ${way} comes out as one literal code span on one line, without a link or a structure`, () => {
    const line = stepLine(title);
    assert.equal(spanText(line), title);
    assert.ok(!line.includes("\n"));
    // Outside the span the line is the fixed prefix and nothing else: no link, no tag, no mention, no reference.
    assert.equal(line.replace(/`+.*`+$/, ""), "- **normal** — ");
    assert.ok(!block(title).replace(/(`+).*?\1/g, "").includes("]("));
  });
}

test("a title with backticks is held by a longer delimiter, and a guard space when it starts or ends with one", () => {
  for (const title of ["a `b` c", "x ``y`` z", "`start", "end`", "`", "``", "a ```` b `c"]) {
    const line = stepLine(title);
    assert.equal(spanText(line), title);
    // No run of the title can end the span: the delimiter is longer than every run inside.
    const fence = /— (`+)/.exec(line)![1]!;
    for (const run of title.match(/`+/g) ?? []) assert.ok(fence.length > run.length);
  }
});

test("a title on several lines or with separators is one line, and a title the checks refuse or an empty one is not shown", () => {
  assert.equal(spanText(stepLine("one\ntwo\r\nthree\u2028four")), "one two three four");
  assert.equal(inertStepTitle("   "), "(no title)");
  assert.equal(inertStepTitle("password: ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"), "(no title)");
});

test("a block with these titles keeps its heading and every line a step or a file", () => {
  const text = block(Object.values(ways).join(" "));
  assert.ok(text.startsWith(TOUR_HEADING));
  assert.deepEqual(text.split("\n").filter((l) => l.startsWith("- ")).length, 1);
});

test("a code span for a text is made of its delimiter, the text and the same delimiter", () => {
  assert.equal(literalSpan("a"), "`a`");
  assert.equal(literalSpan("a`b"), "``a`b``");
  assert.equal(literalSpan("`a"), "`` `a ``");
});
