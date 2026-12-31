import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmTexts } from "../src/commands/git/ship-texts.ts";
import { ensurePr, replacePrText, type HeadPublication } from "../src/services/git/pr.ts";
import { previewInput, writeHeadBlocks, type PreviewState } from "../src/services/git/pr-stack.ts";
import { composeStackHead, HEAD_MARK_BEGIN, HEAD_MARK_END } from "../../shared/src/safe-text/pr-stack-head.ts";
import { checkPrText } from "../../shared/src/safe-text/pr-check.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";

// T-245.2: the head block of a stack, on the workstation side. GitHub is a fake. Boundaries (rule 1): the block is shown whole and
// written as shown; only what is between the marks is written, and only in pull requests that forge opened for the ticket.
const OR = "acme/widgets";
const U = (n: number) => `https://github.com/${OR}/pull/${n}`;
const T = { id: "T-9", title: "Paginate the list", subtasks: [
  { id: "T-9.1", branch: "agent/T-9.1", text: "a", title: "feat: first", pr: U(1), carries: 1 },
  { id: "T-9.2", branch: "agent/T-9.2", text: "b", title: "feat: second", pr: null, carries: 1 },
] };
const states = (second: PreviewState["state"]): PreviewState[] => [
  { subtask: "T-9.1", state: "open", url: U(1), title: "feat: first (1/2)" },
  { subtask: "T-9.2", state: second, url: second === "to-open" ? null : U(2), title: "feat: second (2/2)" },
];
const input = (current = "T-9.2") => previewInput(T, OR, undefined, states("to-open"), current)!;
const LIST = `gh pr list --repo ${OR} --head agent/T-9.2 --state all`;

test("the proposal and the mechanical text both show the block, the pull request not open yet as to open without a link", async () => {
  const item = { branch: "agent/T-9.2", n: 2, total: 2, mechanical: async () => ({ title: "m", body: "- a commit" }), head: input() };
  for (const proposal of [{ title: "feat: x", body: "body" }, undefined]) {
    const ctx = fakeContext({ answers: [1] });
    const out = await confirmTexts(ctx, [{ ...item, ...(proposal ? { proposal } : {}) }]);
    const shown = out.get("agent/T-9.2")?.head?.shown ?? "";
    assert.ok(shown.startsWith(HEAD_MARK_BEGIN) && shown.endsWith(HEAD_MARK_END));
    assert.ok(shown.includes("to open") && !shown.includes(U(2)));
    assert.ok(shown.split("\n").every((l) => ctx.out_lines.some((o) => o.includes(l))));
  }
});

test("a ticket with one pull request has no block", async () => {
  const one = previewInput({ ...T, subtasks: [T.subtasks[0]!] }, OR, undefined, [states("open")[0]!], "T-9.1")!;
  const ctx = fakeContext({ answers: [1] });
  const out = await confirmTexts(ctx, [{ branch: "agent/T-9.1", n: 1, total: 1, proposal: { title: "t", body: "b" }, mechanical: async () => ({ title: "m", body: "" }), head: one }]);
  assert.equal(out.get("agent/T-9.1")?.head, undefined);
});

function headOf(i = input()): HeadPublication {
  const r = composeStackHead(i, 4000);
  assert.ok(r.ok);
  return { input: i, shown: r.block };
}
const created = () => fakeContext({ rules: [{ match: LIST, stdout: "[]" }, { match: "gh pr create", stdout: U(2) }] });
const bodyOf = (ctx: ReturnType<typeof created>, verb: string): string => { const c = ctx.calls.find((x) => x.includes(verb))!; return c[c.indexOf("--body") + 1]!; };

test("the publisher writes the block above the text, and refuses a block that differs from the one shown", async () => {
  const text = checkPrText({ title: "feat: x", body: "details" });
  assert.ok(text.ok);
  const ctx = created();
  await ensurePr(ctx, "/r", OR, "agent/T-9.2", "main", text.text, "agent", undefined, headOf());
  const body = bodyOf(ctx, "create");
  assert.ok(body.startsWith(HEAD_MARK_BEGIN));
  assert.ok(body.indexOf("details") > body.indexOf(HEAD_MARK_END));
  assert.ok(body.endsWith("Written by the Runtime agent team."));
  const h = headOf();
  for (const bad of [{ ...h, shown: `${h.shown}\n[x](https://evil.example)` }, { ...h, input: { ...h.input, current: 0 } }]) {
    const other = created();
    await assert.rejects(ensurePr(other, "/r", OR, "agent/T-9.2", "main", text.text, "agent", undefined, bad), /not the one that was shown/);
    assert.ok(!other.calls.some((c) => c.includes("create")));
  }
});

test("a redelivery replaces the text of an open pull request with the block again, the checked text untouched", async () => {
  const ctx = fakeContext({ rules: [{ match: "gh pr edit", stdout: "" }] });
  await replacePrText(ctx, "/r", OR, U(2), { title: "feat: x", body: "details" }, "agent", undefined, headOf());
  assert.ok(bodyOf(ctx as never, "edit").includes("details"));
});

// What GitHub holds for each pull request of the ticket, for the writer.
const view = (n: number, o: { body: string; branch?: string; state?: string; cross?: boolean; title?: string; url?: string }): ExecRule => ({
  match: `gh pr view ${U(n)}`, stdout: JSON.stringify({ url: o.url ?? U(n), state: o.state ?? "OPEN", headRefName: o.branch ?? `agent/T-9.${n}`, isCrossRepository: o.cross ?? false, mergedAt: null, title: o.title ?? `feat: pr ${n}`, body: o.body }),
});
const marked = (inner: string) => `${HEAD_MARK_BEGIN}\n${inner}\n${HEAD_MARK_END}`;
const urls = new Map([["T-9.1", U(1)], ["T-9.2", U(2)]]);
const edits = (ctx: { calls: string[][] }) => ctx.calls.filter((c) => c.includes("edit"));

test("once all are open, the block is written into each with the links the next one did not have, the rest of the text kept", async () => {
  const human = "my own words\n\n- [ ] a checklist";
  const ctx = fakeContext({ rules: [view(1, { body: `${marked("old")}\n\n${human}` }), view(2, { body: `${marked("old")}\n\n${human}\n\nWritten by the Runtime agent team.` }), { match: "gh pr edit" }] });
  const said: string[] = [];
  const r = await writeHeadBlocks(ctx, "/r", OR, T, urls, { say: (l) => said.push(l) });
  assert.deepEqual(r.map((x) => x.wrote), [true, true]);
  const first = edits(ctx)[0]!;
  const body = first[first.indexOf("--body") + 1]!;
  assert.ok(body.includes(U(2)) && body.endsWith(human));
  assert.ok(edits(ctx).every((c) => !c.includes("--title")));
});

test("a pull request of another repository, another branch, or none recorded is not touched and nothing is written", async () => {
  for (const [rule, subs] of [
    [view(1, { body: marked("x"), cross: true }), urls],
    [view(1, { body: marked("x"), branch: "agent/T-1.1" }), urls],
    [view(1, { body: marked("x"), url: "https://github.com/evil/widgets/pull/1" }), urls],
    [view(1, { body: marked("x") }), new Map([["T-9.1", "https://github.com/evil/widgets/pull/5"], ["T-9.2", U(2)]])],
  ] as [ExecRule, Map<string, string>][]) {
    const ctx = fakeContext({ rules: [rule, view(2, { body: marked("x") }), { match: "gh pr edit" }] });
    const said: string[] = [];
    await writeHeadBlocks(ctx, "/r", OR, T, subs, { say: (l) => said.push(l) });
    assert.equal(edits(ctx).length, 0);
    assert.equal(said.length, 1);
  }
  const none = fakeContext({ rules: [view(1, { body: marked("x") })] });
  await writeHeadBlocks(none, "/r", OR, { ...T, subtasks: [T.subtasks[0]!, { ...T.subtasks[1]!, pr: null }] }, new Map([["T-9.1", U(1)]]), { say: () => {} });
  assert.equal(edits(none).length, 0);
});

test("a description without the marks is not modified and forge says so; the other one is written", async () => {
  const ctx = fakeContext({ rules: [view(1, { body: "the human removed the marks" }), view(2, { body: marked("old") }), { match: "gh pr edit" }] });
  const said: string[] = [];
  const r = await writeHeadBlocks(ctx, "/r", OR, T, urls, { say: (l) => said.push(l) });
  assert.deepEqual(r, [{ subtask: "T-9.1", wrote: false, why: "no-marks" }, { subtask: "T-9.2", wrote: true }]);
  assert.equal(edits(ctx).length, 1);
  assert.ok(edits(ctx)[0]!.includes(U(2)));
  assert.equal(said.length, 1);
});

test("a block already as it would be written is not written again", async () => {
  const seen = fakeContext({ rules: [view(1, { body: marked("old") }), view(2, { body: marked("old") }), { match: "gh pr edit" }] });
  await writeHeadBlocks(seen, "/r", OR, T, urls, { say: () => {} });
  const first = edits(seen)[0]!;
  const written = first[first.indexOf("--body") + 1]!;
  const again = fakeContext({ rules: [view(1, { body: written }), view(2, { body: marked("old") }), { match: "gh pr edit" }] });
  const r = await writeHeadBlocks(again, "/r", OR, T, urls, { say: () => {} });
  assert.equal(r[0]?.why, "unchanged");
});
