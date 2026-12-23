import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrText } from "../src/safe-text/pr-check.ts";
import { AUTHOR_LINE, GITHUB_BODY_MAX, PR_BODY_MAX, PR_TITLE_MAX } from "../src/safe-text/pr-text.ts";

// T-140, rule 1 (a secret or a value of the host in a text is published): a text with one is refused, never
// masked, and the reason names the kind, not the value.
const refused = (body: string, hostValues: string[] = [], title = "feat: x"): string[] => {
  const r = checkPrText({ title, body }, { hostValues });
  assert.equal(r.ok, false, body);
  return r.ok ? [] : r.problems;
};

test("a secret in the body or in the title refuses the text, and its value is in no reason", () => {
  const ghp = "ghp_" + "a1B2c3D4e5".repeat(4);
  const secrets = [
    ghp, "AKIA" + "ABCDEFGHIJKLMNOP", "sk-ant-" + "x1".repeat(15), "xoxb-1234567890-abcdef", "-----BEGIN RSA PRIVATE KEY-----",
    "eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl", "https://user:hunter2pw@host.example/x", "password = correct-horse-battery",
  ];
  for (const s of secrets) {
    for (const body of [`it is ${s} here`, `<!-- ${s} -->`, `[x](https://a.example "${s}")`, s.replace(/[_-]/g, (c) => `&#${c.charCodeAt(0)};`)]) {
      const problems = refused(body);
      assert.equal(problems.length > 0 && problems.every((p) => !p.includes(s) && !p.includes(s.slice(4, 14))), true, `${body} -> ${problems}`);
    }
    assert.equal(refused("ok", [], `fix ${s}`).length > 0, true);
  }
});

test("a value of the host (what forge handed out) refuses the text, as written or as GitHub displays it", () => {
  const value = "tok-Zq81-secret";
  for (const body of [`uses ${value}`, `uses tok&#45;Zq81-secret`, `uses <!-- x -->${value}`]) {
    const problems = refused(body, [value]);
    assert.equal(problems.some((p) => p.includes(value)), false);
  }
  assert.equal(checkPrText({ title: "t", body: "plain" }, { hostValues: [value, ""] }).ok, true);
});

test("the body is bound at GitHub's, less the author line forge adds, and an address shown in clear counts", () => {
  assert.equal(PR_BODY_MAX, GITHUB_BODY_MAX - [..."\n\n" + AUTHOR_LINE].length);
  assert.equal(checkPrText({ title: "t", body: "x".repeat(PR_BODY_MAX) }).ok, true);
  assert.equal(refused("x".repeat(PR_BODY_MAX + 1)).length, 1);
  // a body that carries the author line is measured without it
  assert.equal(checkPrText({ title: "t", body: `${"x".repeat(PR_BODY_MAX)}\n\n${AUTHOR_LINE}` }).ok, true);
  // in code points, not UTF-16 units
  assert.equal(checkPrText({ title: "t", body: "\u{1F600}".repeat(PR_BODY_MAX) }).ok, true);
  // the links shown in clear make the text longer: the text that is published is the one that is measured
  const links = "[a](https://example.org/path) ".repeat(Math.floor(PR_BODY_MAX / 30));
  assert.equal(links.length <= PR_BODY_MAX, true);
  assert.equal(checkPrText({ title: "t", body: links }).ok, false);
  assert.equal(refused("b", [], "t".repeat(PR_TITLE_MAX + 1)).length, 1);
});

test("the text returned is cleaned and inert, and is the same when given back", () => {
  const r = checkPrText({ title: "feat:​ x", body: "a\u001bb [c](https://evil.example) @bob closes #1" });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.text.title, "feat: x");
  assert.doesNotMatch(r.text.body, /\]\(|@bob\b(?!<)|closes #1/);
  assert.deepEqual(checkPrText(r.text), r);
  // the title only meets the secret check and the bounds: a mention in a title is left as written
  assert.equal(checkPrText({ title: "fix @bob", body: "b" }).ok && true, true);
});
