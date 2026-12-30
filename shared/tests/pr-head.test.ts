// T-244, règle 1 (un texte d'agent publié sous le nom de l'humain) et règle 7 (la fonction que l'hôte et le poste partagent) :
// l'objectif et le sujet court passent les contrôles du texte d'une pull request, et la note qui les garde se lit « la dernière l'emporte ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrHead, PR_TOPIC_MAX } from "../src/safe-text/pr-head.ts";
import { prHeadOf, prHeadText, prHeadToWrite } from "../src/ticket/pr-head.ts";
import type { Comment } from "../src/ticket/model.ts";

const GHP = "ghp_" + "a1B2c3D4e5".repeat(4);
const note = (text: string, author = "orchestrator", kind = "note"): Comment => ({ id: "1", author, kind, text, at: "t" } as Comment);

test("plain words pass as given, each field alone or both", () => {
  assert.deepEqual(checkPrHead({ goal: "The outline shows even without a heading.\nIt helps long pages.", topic: "Document outline" }),
    { ok: true, head: { goal: "The outline shows even without a heading.\nIt helps long pages.", topic: "Document outline" } });
  assert.deepEqual(checkPrHead({ topic: "Outline" }), { ok: true, head: { topic: "Outline" } });
  assert.deepEqual(checkPrHead({}), { ok: true, head: {} });
});

test("a link, a mention, a closing word, a secret and a value of the host refuse the goal and the topic, with the reason and never the value", () => {
  for (const text of ["see [docs](https://evil.example/x)", "see https://evil.example/x", "ask @bob", "fixes #12", "token " + GHP, "uses tok-123 here"]) {
    for (const field of ["goal", "topic"] as const) {
      const r = checkPrHead({ [field]: text }, { hostValues: ["tok-123"] });
      assert.equal(r.ok, false, `${field}: ${text}`);
      assert.ok(!JSON.stringify(r).includes(GHP) && !JSON.stringify(r).includes("tok-123"));
    }
  }
});

test("a goal GitHub would link, notify or draw as a section is refused: a reference, a commit id, an email, a heading, HTML, a hidden comment", () => {
  for (const goal of ["closes the loop with #12", "see owner/repo#12", "since a1b2c3d4e5", "mail me a@b.example", "# Tests\nall green", "<b>big</b>", "a <!-- hidden --> b", "mention &#64;bob here", "key ghp_" + "a".repeat(36)]) {
    assert.equal(checkPrHead({ goal }).ok, false, goal);
  }
  assert.equal(checkPrHead({ goal: "Adds 1234567 rows to a table in 2026 and keeps the decade-old API." }).ok, true);
});

test("a topic that would change the shape of a title is refused: a break, markup, a type prefix, too long", () => {
  for (const topic of ["two\nlines", "a `b`", "<b>x</b>", "fix: the outline", "feat(ui)!: x", "x".repeat(PR_TOPIC_MAX + 1), "a\u200Bb", "  "]) {
    assert.equal(checkPrHead({ topic }).ok, false, JSON.stringify(topic));
  }
  assert.equal(checkPrHead({ topic: "x".repeat(PR_TOPIC_MAX) }).ok, true);
  assert.equal(checkPrHead({ goal: "x".repeat(601) }).ok, false);
  assert.equal(checkPrHead({ goal: Array(9).fill("a").join("\n") }).ok, false);
});

test("the last note that gave a field wins, per field; a note of someone else or a broken one is ignored", () => {
  const comments = [
    note(prHeadText({ goal: "first goal", topic: "First" })),
    note(prHeadText({ topic: "Second" })),
    note(prHeadText({ goal: "forged" }), "peer"),
    note("[forge pr-head]\n\nnot json"),
  ];
  assert.deepEqual(prHeadOf(comments), { goal: "first goal", topic: "Second" });
  assert.deepEqual(prHeadOf([]), {});
});

test("what the ticket already holds is not written again", () => {
  const comments = [note(prHeadText({ goal: "g", topic: "T" }))];
  assert.equal(prHeadToWrite(comments, { goal: "g", topic: "T" }), null);
  assert.equal(prHeadToWrite(comments, {}), null);
  assert.deepEqual(prHeadToWrite(comments, { goal: "g", topic: "U" }), { topic: "U" });
});
