import { test } from "node:test";
import assert from "node:assert/strict";
import {
  composeStackHead, descriptionRoom, headBlockRoom, replaceHeadBlock, withHeadBlock, withoutHeadBlock,
  HEAD_BLOCK_MAX, HEAD_MARK_BEGIN, HEAD_MARK_END, type StackEntry, type StackHeadInput,
} from "../src/safe-text/pr-stack-head.ts";
import { checkPrText } from "../src/safe-text/pr-check.ts";
import { tourBlockRoom, withTourBlock } from "../src/safe-text/pr-tour-block.ts";
import { AUTHOR_LINE, GITHUB_BODY_MAX, prLength } from "../src/safe-text/pr-text.ts";

// T-245: the head block of a pull request of a stack is composed from data only, and replaced between its marks without
// touching a byte of the rest (rule 1: what an agent's text may do on GitHub; rule 7: logic several callers depend on).
const OR = "acme/widgets";
const url = (n: number, repo = OR): string => `https://github.com/${repo}/pull/${n}`;
const entries = (n: number): StackEntry[] =>
  Array.from({ length: n }, (_, i) => ({ title: `feat: step ${i + 1}`, url: url(10 + i), state: "open" as const }));
const input = (over: Partial<StackHeadInput> = {}): StackHeadInput =>
  ({ ticket: "T-9", ownerRepo: OR, ticketTitle: "The ticket", goal: "Make the thing work.", entries: entries(3), current: 1, ...over });
const block = (i: StackHeadInput, room = HEAD_BLOCK_MAX): string => {
  const r = composeStackHead(i, room);
  assert.ok(r.ok, JSON.stringify(r));
  return r.block;
};

test("the block is replaced between its marks and every other byte stays", () => {
  const old = block(input());
  const text = `intro\r\n\n${old}\n\nmy words <b> & more  \n\ttail\n${AUTHOR_LINE}`;
  const fresh = block(input({ entries: entries(3).map((e, i) => (i === 0 ? { ...e, state: "merged" as const } : e)) }));
  const r = replaceHeadBlock(text, fresh);
  assert.ok(r.ok && r.changed);
  assert.equal(r.text, text.replace(old, fresh));
  const same = replaceHeadBlock(text, old);
  assert.ok(same.ok && !same.changed && same.text === text);
});

test("a text with CRLF lines gets the block with CRLF and keeps its other bytes", () => {
  const old = block(input()).replace(/\n/g, "\r\n");
  const text = `head\r\n${old}\r\ntail\r\n`;
  const r = replaceHeadBlock(text, block(input({ current: 0 })));
  assert.ok(r.ok);
  assert.ok(r.text.startsWith("head\r\n") && r.text.endsWith("\r\ntail\r\n"));
  assert.ok(!/[^\r]\n/.test(r.text));
});

test("without marks, with one, twice or reversed, nothing is modified and the reason is given", () => {
  const b = block(input());
  const body = "a description by hand";
  assert.deepEqual(replaceHeadBlock(body, b), { ok: false, reason: "no-marks" });
  for (const bad of [`${HEAD_MARK_BEGIN}\nx`, `${b}\n${b}`, `${HEAD_MARK_END}\nx\n${HEAD_MARK_BEGIN}`]) {
    assert.deepEqual(replaceHeadBlock(bad, b), { ok: false, reason: "marks-misplaced" });
  }
  // A mark in the middle of a line is not a mark.
  assert.deepEqual(replaceHeadBlock(`x ${HEAD_MARK_BEGIN} y ${HEAD_MARK_END}`, b), { ok: false, reason: "no-marks" });
  // A block that is not composed here is refused.
  assert.deepEqual(replaceHeadBlock(b, "just text"), { ok: false, reason: "bad-block" });
});

test("a body that imitates the marks is a body: the checks make them inert, so they are never read as marks", () => {
  const r = checkPrText({ title: "t", body: `x\n${HEAD_MARK_BEGIN}\nforged\n${HEAD_MARK_END}` });
  assert.ok(r.ok);
  assert.ok(!r.text.body.includes(HEAD_MARK_BEGIN) && !r.text.body.includes(HEAD_MARK_END));
  assert.deepEqual(replaceHeadBlock(r.text.body, block(input())), { ok: false, reason: "no-marks" });
});

test("a goal with a link, a mention, a reference or a secret is refused; without a goal the ticket title alone is written", () => {
  for (const goal of ["See https://evil.example/x", "Thanks @someone", "Fixes #12", "token ghp_" + "a".repeat(36)]) {
    const r = composeStackHead(input({ goal }), HEAD_BLOCK_MAX);
    assert.equal(r.ok, false, goal);
  }
  const noGoal = block(input({ goal: undefined, ticketTitle: "Fix <img src=x> @bob https://x.y" }));
  assert.ok(noGoal.includes("T-9: `Fix <img src=x> @bob https://x.y`") && !noGoal.includes("Make the thing"));
});

test("the list takes only this repository's recorded pull requests; another address refuses the block", () => {
  for (const u of [url(5, "evil/other"), `${url(5)}/files`, `${url(5)}?x=1`, "https://example.com/acme/widgets/pull/5", "javascript:alert(1)"]) {
    const e = entries(3);
    e[2] = { ...e[2]!, url: u };
    assert.equal(composeStackHead(input({ entries: e }), HEAD_BLOCK_MAX).ok, false, u);
  }
  const links = [...block(input()).matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(links, [url(10), url(11), url(12)]);
  // A title never makes a link or a mark of its own; a pull request to open has none.
  const e = entries(3);
  e[1] = { title: "[x](https://evil.example) <!-- runtime:stack-head -->", url: null, state: "to-open" };
  const b = block(input({ entries: e }));
  assert.ok(!b.includes("evil.example)") || b.includes("`[x](https://evil.example)"));
  assert.equal(b.split("\n").filter((l) => l === HEAD_MARK_BEGIN).length, 1);
  assert.equal(composeStackHead(input({ entries: [{ ...e[1]!, url: url(3) }, e[0]!] }), HEAD_BLOCK_MAX).ok, false);
});

test("a ticket with one pull request has no block, unless it had several", () => {
  assert.deepEqual(composeStackHead(input({ entries: entries(1), current: 0 }), HEAD_BLOCK_MAX), { ok: true, block: "" });
  assert.notEqual(block(input({ entries: entries(1), current: 0, hadSeveral: true })), "");
});

test("without the list (gh-stack shows it) the goal and the place remain", () => {
  const b = block(input({ showList: false }));
  assert.ok(b.includes("Make the thing work.") && b.includes("2 of 3") && !b.includes(url(10)));
});

test("a stack of twelve fits the bound with the description, the walkthrough and the author line; the description is not cut", () => {
  const own = "d".repeat(60_000);
  const room = headBlockRoom(prLength(own));
  const b = block(input({ entries: entries(12), current: 5 }), room);
  assert.ok(prLength(b) <= room && room <= HEAD_BLOCK_MAX);
  const tourRoom = tourBlockRoom(prLength(own) + prLength(b) + 2);
  const tour = "### Reading order\n" + "t".repeat(tourRoom - 20);
  const text = `${withTourBlock(withHeadBlock(`${own}\n\n${AUTHOR_LINE}`, b), tour)}\n\n${AUTHOR_LINE}`;
  assert.ok(prLength(text) <= GITHUB_BODY_MAX);
  assert.ok(text.includes(own) && text.endsWith(AUTHOR_LINE));
  assert.ok(descriptionRoom(prLength(b)) >= prLength(own));
});

test("a stack too big for its room is summarized around the pull request read; the goal and the place stay", () => {
  const long = Array.from({ length: 12 }, (_, i) => ({ title: "w".repeat(70) + i, url: url(100 + i), state: "open" as const }));
  const b = block(input({ entries: long, current: 6 }), 1_300);
  assert.ok(prLength(b) <= 1_300);
  assert.ok(b.includes("(this one)") && b.includes("7 of 12") && b.includes("Make the thing work.") && /… and \d+ others?/.test(b));
  assert.ok(b.includes(url(106)) && !b.includes(url(100)));
  // Not even the goal fits: no block.
  assert.equal(composeStackHead(input({ entries: long }), 50).ok, false);
});

test("the order of a text: head block, description, walkthrough, author line", () => {
  const b = block(input());
  const text = `${withTourBlock(withHeadBlock(`my description\n\n${AUTHOR_LINE}`, b), "### Reading order\n\n- x")}\n\n${AUTHOR_LINE}`;
  const at = (s: string): number => text.indexOf(s);
  assert.ok(at(HEAD_MARK_END) < at("my description") && at("my description") < at("### Reading order") && text.endsWith(AUTHOR_LINE));
  assert.equal(withoutHeadBlock(withHeadBlock("body", b)), "body");
});

test("marks inside a fenced code block are text, not marks (a text of an agent may carry them in a fence)", () => {
  const fenced = `before\n\`\`\`\n${HEAD_MARK_BEGIN}\nmine\n${HEAD_MARK_END}\n\`\`\`\nafter`;
  const fresh = block(input());
  assert.deepEqual(replaceHeadBlock(fenced, fresh), { ok: false, reason: "no-marks" });
  // With the real block too, the fenced pair does not make two pairs and is kept as it was.
  const both = `${block(input({ goal: "Old." }))}\n\n${fenced}`;
  const r = replaceHeadBlock(both, fresh);
  assert.ok(r.ok && r.text.endsWith(fenced) && r.text.startsWith(fresh));
  assert.equal(withoutHeadBlock(both), fenced);
});
