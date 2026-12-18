import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPrText, closedIssues, decodeBasicEntities, escapeFragments, onlyEscapesRefuse, prTextProblems, PR_BODY_MAX, PR_TITLE_MAX } from "../src/services/git/pr-text.ts";

const OR = "acme/widgets";
const problems = (title: string, body = "") => prTextProblems(cleanPrText({ title, body }), OR);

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
test("an escaped or entity-encoded @ or # is refused", () => {
  assert.equal(problems("fix", "see other/repo\\#4").length, 1);
  assert.ok(problems("fix", "cc \\@octocat").some((p) => p.includes("escape")));
  assert.equal(problems("fix", "cc &#64;octocat").length, 1);
  assert.equal(problems("fix", "cc &#x40;octocat").length, 1);
  assert.equal(problems("fix", "see other/repo&#35;4").length, 1);
  assert.equal(problems("fix", "see other/repo&#x23;4").length, 1);
});
test("a mention whose first letter is a character reference is refused, in the title and in the body", () => {
  assert.equal(problems("fix", "cc @&#111;ctocat").length, 1); // not a mention to the regex
  assert.equal(problems("fix", "cc &#x6f;ctocat and &commat;x").length, 1);
  assert.equal(problems("fix &#64;octocat").length, 1);
});
test("a disguised slash, digit or dot of a reference is refused, in the body", () => {
  assert.equal(problems("fix", "see other&sol;repo#4").length, 1);
  assert.equal(problems("fix", "see other&#47;repo#4").length, 1);
  assert.equal(problems("fix", "see other/repo#&#52;").length, 1);
  assert.equal(problems("fix", "see other\\/repo#4").length, 1);
});
test("a disguised github.com address is refused, as text, link destination or href", () => {
  assert.equal(problems("fix", "see https://github&period;com/other/repo/pull/9").length, 1);
  assert.equal(problems("fix", "see [x](https://github&#46;com/other/repo/pull/9)").length, 1);
  assert.equal(problems("fix", 'see <a href="https://github&#x2e;com/other/repo/pull/9">x</a>').length, 1);
  assert.equal(problems("fix", "see https://github\\.com/other/repo/pull/9").length, 1);
  assert.equal(problems("fix", "see [x](https://github\\.com/other/repo/pull/9)").length, 1);
});
test("a disguised reference or address is refused in the title", () => {
  assert.equal(problems("see other&sol;repo#4").length, 1);
  assert.equal(problems("see other/repo#&#52;").length, 1);
  assert.equal(problems("see https://github&#46;com/other/repo/pull/9").length, 1);
  assert.equal(problems("see https://github\\.com/other/repo/pull/9").length, 1);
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

// The human may let a text with escaped characters pass (rule 1, rule 4): only that refusal, and only when what
// the escapes hide is nothing. One case per thing that never gets a yes.
const allowed = (title: string, body = "") => prTextProblems(cleanPrText({ title, body }), OR, { allowEscapes: true });
test("a glob behind a backslash can be let through, and the fragment shows what GitHub shows", () => {
  const t = cleanPrText({ title: "fix: glob", body: "- match src/\\(a|b\\)/*.ts files" });
  assert.equal(onlyEscapesRefuse(t, OR), true);
  assert.deepEqual(allowed("fix: glob", t.body), []);
  const [f] = escapeFragments(t);
  assert.deepEqual([f.where, f.shown.includes("src/(a"), f.written.includes("src/\\(a")], ["body line 1", true, true]);
});
test("what an escape hides is still refused with a yes: a mention, a reference, a secret", () => {
  for (const body of ["cc &#64;octocat", "cc \\@octocat", "see other/repo&#35;4", "&commat;octocat"]) {
    assert.equal(onlyEscapesRefuse(cleanPrText({ title: "fix", body }), OR), false, body);
    assert.ok(allowed("fix", body).length > 0, body);
  }
  assert.ok(allowed("fix", "ghp_" + "a".repeat(36) + " and \\(").some((p) => p.includes("secret")));
});
test("an entity forge cannot read, or too many escapes, have no yes", () => {
  assert.ok(allowed("fix", "a &hearts; b").some((p) => p.includes("cannot read")));
  assert.ok(allowed("fix", "&#1;").length > 0);
  assert.ok(allowed("fix", "\\(".repeat(11)).length > 0);
  assert.deepEqual(allowed("fix", "\\(".repeat(10)), []);
});
test("a reference that decodes to another reference is shown as it is, not decoded twice", () => {
  assert.deepEqual(allowed("fix", "&amp;commat;octocat"), []);
});
test("without the yes the escapes are refused as before", () => {
  assert.ok(problems("fix", "a \\( b").some((p) => p.includes("escape")));
});
test("an entity for an invisible or direction-control character has no yes", () => {
  for (const e of ["&#x202E;", "&#8203;", "&#x2028;"]) assert.ok(allowed("fix", `a ${e} b`).some((p) => p.includes("cannot read")), e);
});

// A numeric reference is decoded like CommonMark does: 1-7 decimal or 1-6 hexadecimal digits, with the semicolon.
// Any other form stays literal on GitHub, so forge cannot show it and there is no yes. One test per form.
test("a numeric reference too long to be one for GitHub has no yes", () => {
  assert.ok(allowed("fix", "a &#00000064;octocat b").some((p) => p.includes("cannot read")));
  assert.ok(allowed("fix", "a &#x0000040;octocat b").some((p) => p.includes("cannot read")));
});
test("a numeric reference without its semicolon has no yes", () => {
  assert.ok(allowed("fix", "a &#64octocat b").some((p) => p.includes("cannot read")));
  assert.ok(allowed("fix", "a &#x40octocat b").some((p) => p.includes("cannot read")));
  assert.equal(onlyEscapesRefuse(cleanPrText({ title: "fix", body: "a &#64 b" }), OR), false);
});
test("the longest numeric references GitHub decodes are read, and refused for what they hide", () => {
  assert.ok(allowed("fix", "&#0000064;octocat").some((p) => p.includes("mentions")));
  assert.ok(allowed("fix", "&#x000040;octocat").some((p) => p.includes("mentions")));
  assert.deepEqual(allowed("fix", "a &#x2A; b"), []);
});
test("a closing keyword behind an entity is read on the text as GitHub shows it", () => {
  assert.deepEqual(closedIssues(cleanPrText({ title: "t", body: "Fixes &#35;12" })), ["#12"]);
});
