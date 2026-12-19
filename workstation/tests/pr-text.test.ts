import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPrText, closedIssues, decodeBasicEntities, neutralizePrText, prTextProblems, PR_BODY_MAX, PR_TITLE_MAX } from "../src/services/git/pr-text.ts";

const OR = "acme/widgets";
// The text as forge publishes it: neutralized, then checked (a refusal of the neutralization is a problem too).
const published = (title: string, body = "") => neutralizePrText(cleanPrText({ title, body }));
const problems = (title: string, body = "") => {
  const n = published(title, body);
  return n.refusal ? [n.refusal] : prTextProblems(n.text, OR);
};

// The boundary (rule 1): a text from a container, published under the human's name. One case per way in.
test("a plain text passes, and a reference to the repository itself", () => {
  assert.deepEqual(problems("feat: paginate", "Fixes acme/widgets#12 and #13.\nmail me at a@b.example"), []);
});
test("a mention is refused, in the title or the body, also glued to other text", () => {
  assert.equal(problems("fix: thanks @octocat").length, 1);
  assert.equal(problems("fix", "cc @acme/core-team").length, 1);
  assert.equal(problems("fix", "(@octocat)").length, 1);
  assert.equal(problems("fix", "`@octocat").length, 1);
});
test("a mention after an underscore is refused, an e-mail address is not", () => {
  assert.equal(problems("fix", "_@octocat_").length, 1);
  assert.deepEqual(problems("fix", "mail a@b.example"), []);
});
test("a reference after an underscore is refused", () => {
  assert.equal(problems("fix", "_other/repo#4").length, 1);
});
test("a reference to another repository is refused, as an issue, a commit or a URL", () => {
  assert.equal(problems("fix", "see other/repo#4").length, 1);
  assert.equal(problems("fix", "see other/repo@0123456789abcdef").length, 1);
  assert.equal(problems("fix", "see https://github.com/other/repo/pull/9").length, 1);
  assert.equal(problems("fix", "see GitHub.com/Other/Repo/issues/9").length, 1);
});
test("a secret is refused", () => {
  assert.equal(problems("fix", `token ghp_${"a".repeat(36)}`).length, 1);
  assert.equal(problems("fix", "-----BEGIN OPENSSH PRIVATE KEY-----").length, 1);
  assert.equal(problems("fix", "password: hunter2hunter2").length, 1);
});
test("a title or body out of bounds is refused, empty title too", () => {
  assert.equal(problems("x".repeat(PR_TITLE_MAX + 1)).length, 1);
  assert.equal(problems("fix", "x".repeat(PR_BODY_MAX + 1)).length, 1);
  assert.equal(problems("").length, 1);
});
test("control and invisible characters do not hide a mention from the checks", () => {
  const t = cleanPrText({ title: "fix", body: "hi @​octocat \x1b[2J and other/‮repo#1" });
  assert.doesNotMatch(t.body, /[\x00-\x08\x1b​‮]/);
  assert.equal(prTextProblems(t, OR).length, 2);
});
// Rule 1, one case per category: each invisible character is removed, so the checks read what GitHub reads.
test("invisible characters of every category are removed, in the title as in the body", () => {
  const cases: Record<string, string> = {
    "format (zero-width space)": "\u200B",
    "format (soft hyphen)": "\u00AD",
    "format (Arabic letter mark)": "\u061C",
    "format (Mongolian vowel separator)": "\u180E",
    "format (tag character)": "\u{E0040}",
    "unassigned (U+2065)": "\u2065",
    "private use": "\uE000",
    "combining grapheme joiner": "\u034F",
    "variation selector": "\uFE00",
    "variation selector (supplement)": "\u{E0100}",
    "hangul filler": "\u3164",
    "hangul choseong filler": "\u115F",
    "halfwidth hangul filler": "\uFFA0",
  };
  for (const [what, c] of Object.entries(cases)) {
    const t = cleanPrText({ title: `a${c}b @${c}octocat`, body: `x${c}y @${c}octocat` });
    assert.equal(t.title, "ab @octocat", what);
    assert.equal(t.body, "xy @octocat", what);
    assert.equal(prTextProblems(t, OR).length, 1, what);
  }
});
test("legitimate characters stay: accents, emoji, a joiner or a variation selector inside an emoji", () => {
  const ok = "café déjà 🚀 👩\u200D💻 ❤\uFE0F";
  assert.equal(cleanPrText({ title: ok, body: ok }).body, ok);
  // Outside an emoji they are removed.
  assert.equal(cleanPrText({ title: "a\u200D\uFE0Fb", body: "" }).title, "ab");
});


test("the basic entities of a proposal are decoded once: what is previewed is what is checked and published", () => {
  const t = cleanPrText(decodeBasicEntities({ title: "a &lt;file&gt;", body: "x &amp; y &#39;z&#39; &quot;w&quot;\u001b[2J" }));
  assert.deepEqual(t, { title: "a <file>", body: "x & y 'z' \"w\"[2J" });
  assert.deepEqual(prTextProblems(t, "o/r"), []);
  // a second layer is not decoded again: it is refused as a disguised character
  const hidden = cleanPrText(decodeBasicEntities({ title: "t", body: "&amp;commat;login" }));
  assert.equal(hidden.body, "&commat;login");
  assert.ok(prTextProblems(hidden, "o/r").length > 0);
  // a numeric reference to a control character is never decoded
  assert.equal(decodeBasicEntities({ title: "t", body: "&#27;" }).body, "&#27;");
});

// Forge neutralizes what GitHub would decode (rules 1 and 4): the text that is published is checked and shown.
// One test per way in; each reads the published text and refuses a mention or a reference that hides in the escape.
const body = (b: string, title = "fix") => published(title, b).text.body;

test("a backslash before punctuation outside code is doubled, so GitHub shows it; inside code it is left alone", () => {
  assert.equal(body("match src/\\(a|b\\)/*.ts"), "match src/\\\\(a|b\\\\)/*.ts");
  assert.equal(body("match `src/\\(a|b\\)/*.ts` files"), "match `src/\\(a|b\\)/*.ts` files");
  assert.equal(published("fix", "a \\( b `\\(` \\)").count, 2);
  assert.deepEqual(problems("fix", "a \\( b"), []);
  // a backslash before a letter is not an escape
  assert.equal(body("C:\\dir"), "C:\\dir");
});
test("a mention or a reference behind a backslash is still refused, on the published text", () => {
  assert.ok(problems("fix", "cc \\@octocat").some((p) => p.includes("mentions")));
  // the doubled backslash is shown, and breaks the reference: it is not one
  assert.deepEqual(problems("fix", "see other/repo\\#4"), []);
  assert.ok(problems("fix", "see https://github.com/other/repo/pull/9 and \\(").length > 0);
});
test("a character reference outside code is written as the entity of its ampersand: numeric, hexadecimal, named", () => {
  assert.equal(body("cc &#64;octocat"), "cc &amp;#64;octocat");
  assert.equal(body("cc &#x40;octocat"), "cc &amp;#x40;octocat");
  assert.equal(body("cc &commat;octocat and &sol;"), "cc &amp;commat;octocat and &amp;sol;");
  // nothing is decoded by GitHub any more: no mention, no reference
  assert.deepEqual(problems("fix", "cc &#64;octocat and other&sol;repo&#35;4"), []);
  assert.equal(body("`&#64;x`"), "`&#64;x`");
});
test("a numeric reference too long, or without its semicolon, or a name without it, is neutralized all the same", () => {
  assert.equal(body("a &#00000064;octocat b"), "a &amp;#00000064;octocat b");
  assert.equal(body("a &#64octocat b"), "a &amp;#64octocat b");
  assert.equal(body("a &#x40octocat b"), "a &amp;#x40octocat b");
  assert.equal(body("a &commat octocat b"), "a &amp;commat octocat b");
  // a reference that decodes to another one shows as written, and a bare ampersand is untouched
  assert.equal(body("&amp;commat;octocat and a & b && c"), "&amp;amp;commat;octocat and a & b && c");
});
test("a backtick never closed on its line is refused with the fragment, whatever follows", () => {
  const n = published("fix", "see `src/\\(a|b\\)/*.ts and more");
  assert.ok(n.refusal?.includes("never closed") && n.refusal.includes("src/"));
  assert.deepEqual(n.text.body, "see `src/\\(a|b\\)/*.ts and more");
  assert.ok(published("fix", "a `` b ` c ``  d \\( ` e").refusal?.includes("never closed"));
});
test("a fenced block is left alone; a block never closed, raw HTML and a backslash before a backtick are refused", () => {
  assert.equal(body("```sh\nls src/\\(a\\) &#64;x\n```\nafter \\("), "```sh\nls src/\\(a\\) &#64;x\n```\nafter \\\\(");
  assert.equal(body("~~~\n\\(\n```\n~~~"), "~~~\n\\(\n```\n~~~");
  assert.ok(published("fix", "```\nls \\(").refusal?.includes("never closed"));
  assert.ok(published("fix", "use <file> here").refusal?.includes("raw HTML"));
  assert.ok(published("fix", "<!-- x -->").refusal?.includes("raw HTML"));
  assert.ok(published("fix", "a \\` b").refusal);
  assert.equal(published("fix", "a < b and a<-b").refusal, null);
  // a block forge cannot delimit like GitHub: in a quote, deep in a list; a pipe inside code (table cell)
  assert.ok(published("fix", "> ```\nghp\n```").refusal?.includes("cannot tell"));
  assert.ok(published("fix", "- ```\nghp&UnderBar;x\n```").refusal?.includes("cannot tell"));
  assert.ok(published("fix", "    - ```\nx\n```").refusal?.includes("cannot tell"));
  assert.ok(published("fix", "| `a|b` |").refusal?.includes("pipe"));
});
test("the title is not markdown: it is checked as written and never changed", () => {
  const n = published("fix: match src/\\(a\\) &amp; `x`", "ok");
  assert.deepEqual([n.text.title, n.count, n.refusal], ["fix: match src/\\(a\\) &amp; `x`", 0, null]);
  assert.ok(problems("cc \\@octocat").some((p) => p.includes("mentions")));
});
test("a character reference for an invisible character is shown as written, so it hides nothing", () => {
  assert.equal(body("a &#x202E; b"), "a &amp;#x202E; b");
});
test("an issue closed behind an entity closes nothing once neutralized, and one written plainly is announced", () => {
  assert.deepEqual(closedIssues(published("t", "Fixes &#35;12").text), []);
  assert.deepEqual(closedIssues(published("t", "Fixes #12").text), ["#12"]);
});

// Code is recognized under two forms only (rule 1: a text GitHub reads otherwise must not be published as if it were shown as written).
test("accepted code: a block fenced in column 0 and a span on one line without link syntax keep what they hold", () => {
  assert.equal(published("fix", "```\nsrc/\\(a\\) &#64;x\n```").text.body, "```\nsrc/\\(a\\) &#64;x\n```");
  assert.equal(published("fix", "~~~sh\n\\(\n~~~").text.body, "~~~sh\n\\(\n~~~");
  assert.equal(published("fix", "a `src/\\(a\\)` b \\(").text.body, "a `src/\\(a\\)` b \\\\(");
});
test("refused code: a fence indented 1 to 3 spaces under a list item, in a quote or a list, a closing fence indented", () => {
  for (const body of ["- item\n  ```\n  x\n  ```\n&#64;octocat", "- a\n   ```\nx\n   ```", "a\n ```\nx\n```", "> ```\n> x\n> ```", "1. ```\nx\n```"]) {
    const n = published("fix", body);
    assert.ok(n.refusal?.includes("cannot tell") && n.refusal.includes("```"), body);
  }
  const closing = published("fix", "```\nx\n  ```\n<b>x</b> and &#64;octocat");
  assert.ok(closing.refusal?.includes("closing fence") && closing.refusal.includes("```"));
});
test("refused code: a backtick on a line that holds a link, an image or a reference definition, or that a link left open", () => {
  for (const body of [
    "[a](http://x/`y) and `\\(`",
    "![i](u \"t`\") \\(`",
    "[a][r] `x`",
    "[r]: http://x \"`t\" \\(",
    "[a](http://x\n`y` &#64;octocat `)",
    "[r]: http://x \"t\n`u` \"",
    // a title that holds a closing parenthesis and goes on, a parenthesis in the destination, two links on the line
    "[a](/u \"t )\nx`y\")<b>\\*`",
    "[a](/u(v \"t\n`y\")<b>\\*`",
    "[a](/u) [b](/v \"t )\nx`y\")<b>\\*`",
  ]) {
    const n = published("fix", body);
    assert.ok(n.refusal?.includes("link") && n.refusal.includes("`"), body);
  }
  // a link without a backtick, and a span after the paragraph of an open link, pass
  assert.equal(published("fix", "[a](http://x) \\(").refusal, null);
  assert.equal(published("fix", "[a](http://x\n\n`y`").refusal, null);
  assert.equal(published("fix", "[a](http://x)\n\nx `y` \\(").refusal, null);
  assert.equal(published("fix", "x `y` \\(\n[a](http://x)").refusal, null);
});
test("refused: the info string of a block that holds a character GitHub may decode, and a $ next to a change", () => {
  assert.ok(published("fix", "```a&#64;b\nx\n```").refusal?.includes("info string"));
  assert.ok(published("fix", "costs $5 and \\(").refusal?.includes("$"));
});
test("refused code: an indented block and a span the line does not close", () => {
  assert.ok(published("fix", "a\n    &#64;x").refusal?.includes("indented"));
  assert.ok(published("fix", "a `b\nc` \\(").refusal?.includes("never closed"));
});

// The checks read the decoded text too (a second reading): an invisible character decoded is a break, an issue behind a reference is announced.
test("a decoded invisible character in front of an at sign is read as a break: the mention is refused", () => {
  const body = "`x&#x200B;&#64;octocat`";
  assert.ok(prTextProblems({ title: "t", body }, OR).some((p) => p.includes("mentions")));
});
test("an issue closed through a character reference inside code is announced", () => {
  assert.deepEqual(closedIssues({ title: "t", body: "`Fixes &#35;12`" }), ["#12"]);
});

// T-68 (security review of T-60): four forms the checks did not read. See docs/superpowers/spikes/2026-12-18-pr-text-github-readings.md.
test("a reference behind a slash is another repository's, and is refused; one behind a letter is not read as a reference", () => {
  for (const b of ["x/octocat/Hello-World#1", "/octocat/Hello-World#1", "a/octocat/Hello-World@1234567"]) {
    assert.ok(problems("fix", b).some((p) => p.includes("another repository") && p.includes("octocat/Hello-World")), b);
  }
  assert.deepEqual(problems("fix", "see src/acme/widgets#1"), []);
});
test("user@sha is refused unless the user owns this repository; github.com blob, tree and compare addresses likewise", () => {
  for (const b of ["octocat@1234567", "see (octocat@abcdef1234567890)", "https://github.com/octocat/Hello-World/blob/main/a.ts", "github.com/octocat/Hello-World/tree/main", "https://github.com/octocat/Hello-World/compare/a...b"]) {
    assert.ok(problems("fix", b).some((p) => p.includes("another repository")), b);
  }
  for (const b of ["acme@1234567", "https://github.com/acme/widgets/blob/main/a.ts", "https://github.com/acme/widgets/compare/a...b", "mail a@b.example, fix@work", "acme@123456"]) {
    assert.deepEqual(problems("fix", b), [], b);
  }
});
test("Fixes GH-12 is announced as closing issue 12", () => {
  assert.deepEqual(closedIssues({ title: "t", body: "Fixes GH-12" }), ["#12"]);
  assert.deepEqual(closedIssues({ title: "t", body: "closes: gh-3 and see GH-4" }), ["#3"]);
});
test("&#9; and &#10; are read like the other character references for the announcement and the checks, and published as written", () => {
  assert.deepEqual(closedIssues(published("t", "`Fixes&#9;#12`").text), ["#12"]);
  assert.deepEqual(closedIssues(published("t", "`Fixes&#x9;#12`").text), ["#12"]);
  assert.deepEqual(closedIssues(published("t", "Fixes&#9;#12").text), []);
  assert.ok(problems("fix", "`x&#10;octocat/Hello-World#1`").some((p) => p.includes("another repository")));
  assert.equal(published("t", "Fixes&#9;#12").text.body, "Fixes&amp;#9;#12");
});
