import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTHOR_LINE, cleanPrText, closedIssues, prTextProblems, withAuthorLine, PR_BODY_MAX, PR_TITLE_MAX } from "../src/services/git/pr-text.ts";

const problems = (title: string, body = "") => prTextProblems(cleanPrText({ title, body }));

// Rule 7 (T-85): the text is published as the human saw it. What forge used to neutralize or refuse passes as written.
test("angle brackets, a mention, a reference to another repository, HTML, a backslash and a link pass as written", () => {
  const body = [
    "Edits <file> and cc @octocat, see other/repo#4 and https://github.com/other/repo/pull/9.",
    "<b>bold</b> match src/\\(a\\) &#64;x `never closed",
    "[a link](https://example.com) $x$",
    "    indented",
  ].join("\n");
  const t = cleanPrText({ title: "fix: <name> for @octocat", body });
  assert.deepEqual(prTextProblems(t), []);
  assert.deepEqual(t, { title: "fix: <name> for @octocat", body });
});

// The boundary (rule 1): a secret from a container is still refused.
test("a secret is refused", () => {
  assert.equal(problems("fix", `token ghp_${"a".repeat(36)}`).length, 1);
  assert.equal(problems("fix", "-----BEGIN OPENSSH PRIVATE KEY-----").length, 1);
  assert.equal(problems("fix", "password: hunter2hunter2").length, 1);
  assert.equal(problems(`ghp_${"a".repeat(36)}`).length, 1);
});
// Rule 1: the secret check also reads the text as GitHub displays it; what is published stays as written.
test("a token written with a reference, an escape or a comment is refused; the same text without a token passes as written", () => {
  const tok = "gh" + "p_" + "a".repeat(36);
  const dressed = (core: string) => `see &#45; and \\_ and <!-- note --> then ${core}`;
  const withToken = [
    tok.slice(0, 10) + "&#x61;" + tok.slice(11),
    "github" + "\\_pat_" + "a".repeat(20) + "\\_" + "a".repeat(20),
    tok.slice(0, 20) + "<!-- x -->" + tok.slice(20),
    "sk" + "&#45;" + "a".repeat(24),
    "pass" + "word&equals;" + "x".repeat(10),
  ];
  for (const core of withToken) assert.equal(problems("fix", dressed(core)).length, 1, core);
  const clean = cleanPrText({ title: "fix", body: dressed("plain words &amp; a\\*b <!-- c --> done") });
  assert.deepEqual(prTextProblems(clean), []);
  assert.equal(clean.body, dressed("plain words &amp; a\\*b <!-- c --> done"));
  assert.equal(problems("fix", tok).length, 1);
});
test("a title or body out of bounds is refused, empty title and a title on two lines too", () => {
  assert.equal(problems("x".repeat(PR_TITLE_MAX + 1)).length, 1);
  assert.equal(problems("fix", "x".repeat(PR_BODY_MAX + 1)).length, 1);
  assert.equal(problems("").length, 1);
  assert.equal(prTextProblems({ title: "a\nb", body: "" }).length, 1);
});
test("an invisible character does not hide a secret from the check", () => {
  const t = cleanPrText({ title: "fix", body: `pass\u200Bword: hunter2hunter2 \x1b[2J` });
  assert.doesNotMatch(t.body, /[\x00-\x08\x1b\u200B]/);
  assert.equal(prTextProblems(t).length, 1);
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
    const t = cleanPrText({ title: `a${c}b`, body: `x${c}y` });
    assert.equal(t.title, "ab", what);
    assert.equal(t.body, "xy", what);
  }
});
test("legitimate characters stay: accents, emoji, a joiner or a variation selector inside an emoji", () => {
  const ok = "café déjà 🚀 👩\u200D💻 ❤\uFE0F";
  assert.equal(cleanPrText({ title: ok, body: ok }).body, ok);
  // Outside an emoji they are removed.
  assert.equal(cleanPrText({ title: "a\u200D\uFE0Fb", body: "" }).title, "ab");
});


// Rule 2 (T-85): a line a program writes and GitHub receives, once, whatever the number of deliveries.
test("the author line closes the body once, a redelivery does not double it, and it is not part of the bound", () => {
  const once = withAuthorLine({ title: "t", body: "Why." });
  assert.equal(once.body, `Why.\n\n${AUTHOR_LINE}`);
  assert.deepEqual(withAuthorLine(once), once);
  assert.equal(withAuthorLine({ title: "t", body: "" }).body, AUTHOR_LINE);
  assert.equal(withAuthorLine({ title: "t", body: `Why.\n\n${AUTHOR_LINE}\n` }).body, `Why.\n\n${AUTHOR_LINE}`);
  // Recognized by its last line only: quoted in the middle of the text, it is added.
  assert.equal(withAuthorLine({ title: "t", body: `${AUTHOR_LINE}\nmore` }).body, `${AUTHOR_LINE}\nmore\n\n${AUTHOR_LINE}`);
  const full = { title: "t", body: "x".repeat(PR_BODY_MAX) };
  assert.deepEqual(prTextProblems(full), []);
  assert.ok(withAuthorLine(full).body.length > PR_BODY_MAX);
  // What ensurePr re-checks is the stored text, line included: the bound stays the agent's.
  assert.deepEqual(prTextProblems(withAuthorLine(full)), []);
});

test("a closing keyword is announced as written, in the title or the body", () => {
  assert.deepEqual(closedIssues({ title: "t", body: "Fixes #12 and closes acme/widgets#13" }), ["#12", "acme/widgets#13"]);
  assert.deepEqual(closedIssues({ title: "Resolves #5", body: "" }), ["#5"]);
  assert.deepEqual(closedIssues({ title: "t", body: "Fixes other/repo#5" }), ["other/repo#5"]);
  assert.deepEqual(closedIssues({ title: "t", body: "see #12" }), []);
});
test("Fixes GH-12 and the address of an issue are announced", () => {
  assert.deepEqual(closedIssues({ title: "t", body: "Fixes GH-12" }), ["GH-12"]);
  assert.deepEqual(closedIssues({ title: "t", body: "closes: gh-3 and see GH-4" }), ["gh-3"]);
  assert.deepEqual(closedIssues({ title: "t", body: "Fixes https://github.com/acme/widgets/issues/12" }), ["https://github.com/acme/widgets/issues/12"]);
});
