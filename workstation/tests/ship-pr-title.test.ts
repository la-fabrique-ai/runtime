import { test } from "node:test";
import assert from "node:assert/strict";
import type { Context } from "../../shared/src/system/context.ts";
import { textItems } from "../src/commands/git/ship.ts";
import { readPrHead } from "../src/services/git/pr-head.ts";
import { confirmTexts } from "../src/commands/git/ship-texts.ts";
import type { TicketStack } from "../src/services/host/stack.ts";

// A stub that answers `git log` for the mechanical text; nothing else is called (no GitHub).
const ctx = { exec: async () => ({ code: 0, stdout: "feat: commit subject\x1f\x1e", stderr: "" }) } as unknown as Context;
const sub = (i: number) => ({ id: `T-1.${i}`, branch: `agent/T-1.${i}`, text: "x", title: `step ${i} words`, pr: null, carries: 1 });
const stack = (n: number, extra: Partial<TicketStack> = {}) => ({
  id: "T-1", title: "A ticket about pull request titles in a stack", subtasks: Array.from({ length: n }, (_, i) => sub(i + 1)),
  tour: null, proposals: Array.from({ length: n }, (_, i) => ({ subtask: `T-1.${i + 1}`, title: `feat: step ${i + 1}`, body: "body" })), ...extra,
}) as unknown as TicketStack;
const steps = (t: TicketStack, from = 0) => t.subtasks.slice(from).map((s, i) => ({
  plan: { task: s.id, commits: ["c"], rewrite: false, shipped: false, limit: "l", tip: "t" }, merged: false, subtask: s, n: from + i + 1,
})) as never;

test("every title of a ticket carries the same topic, the right place; merged ones are counted", async () => {
  const t = stack(3);
  // The first is merged (not among the steps): the others stay 2/3 and 3/3.
  const items = await textItems(ctx, "/r", "o/r", t, steps(t, 1), false, "My topic");
  assert.deepEqual(items.map((i) => i.proposal?.title), ["feat: My topic - step 2 (2/3)", "feat: My topic - step 3 (3/3)"]);
});
test("the mechanical text has the same form", async () => {
  const t = stack(2, { proposals: [] });
  const [item] = await textItems(ctx, "/r", "o/r", t, steps(t), false, "My topic");
  assert.equal((await item.mechanical()).title, "My topic - step 1 words (1/2)");
});
test("a ticket with one pull request keeps its title", async () => {
  const t = stack(1);
  const [item] = await textItems(ctx, "/r", "o/r", t, steps(t), false, "My topic");
  assert.equal(item.proposal?.title, "feat: step 1");
  assert.equal((await item.mechanical()).title, "step 1 words");
});

test("a title the human edits is not touched: it is published as written", async () => {
  const t = stack(2);
  const [item] = await textItems(ctx, "/r", "o/r", t, steps(t), false, "My topic");
  const out: string[] = [];
  const prompt = { pick: async (_q: string, o: string[]) => (o.includes("Edit it") && out.length === 0 ? (out.push("e"), o.indexOf("Edit it") + 1) : 1),
    edit: async () => "My own title\n\nmy body\n" };
  const got = await confirmTexts({ out: () => {}, prompt } as unknown as Context, [item]);
  const c = got.get(item.branch);
  assert.equal(c?.by, "human");
  assert.equal(c?.text.title, "My own title");
});

test("the QA's topic is read only from a host that announces the capability; one that does not says none", async () => {
  const head = { prGoal: "A plain goal.", prTopic: "QA topic" };
  assert.deepEqual(await readPrHead(head, async () => false), { refused: [] });
  assert.deepEqual(await readPrHead(head, async () => true), { goal: "A plain goal.", topic: "QA topic", refused: [] });
});
test("a topic or goal that the checks refuse is left out and named; the other field stays", async () => {
  const r = await readPrHead({ prGoal: "Plain goal.", prTopic: "see https://example.com" }, async () => true);
  assert.equal(r.topic, undefined);
  assert.equal(r.goal, "Plain goal.");
  assert.equal(r.refused.length, 1);
});
