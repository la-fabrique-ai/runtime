// The loop's wait after a gesture that hands the ticket over (the maintainer's point 2 on the loop): it reads the
// ticket until what it waits for from the human, or its status, changes; a key stops it; it has a bound.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handsOver, waitForChange, WAIT_READS } from "../src/commands/guide/wait.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC, requests } from "../../tests/lib/fake-rpc.ts";

const HOST: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [],
};
const read = (status: string, awaits: string | null) => ({
  ticket: { id: "T-1", title: "Export", description: "", status, priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null, awaits, briefs: [], subtasks: [], requests: [], comments: [], problems: [], mission: { spec: null, answers: null, split: null }, actions: [],
});
// ticket.read answers each of `reads` in turn, the last one repeated.
function reads(...answers: object[]): ExecRule {
  let n = 0;
  return { match: RPC, input: '"verb":"ticket.read"', get stdout() { return `${JSON.stringify({ v: 1, ok: true, data: answers[Math.min(n++, answers.length - 1)] })}\n`; } };
}
const count = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb === "ticket.read").length;

test("the wait ends when what the ticket waits for changes", async () => {
  const ctx = fakeContext({ rules: [reads(read("spec", null), read("spec", null), read("spec", null), read("spec", "spec-approval"))] });
  await waitForChange(ctx, HOST, "T-1", "ticket.prepare", {});
  assert.equal(count(ctx), 4);
});

test("the wait ends when the status changes", async () => {
  const ctx = fakeContext({ rules: [reads(read("todo", null), read("spec", null))] });
  await waitForChange(ctx, HOST, "T-1", "ticket.prepare", {});
  assert.equal(count(ctx), 2);
});

test("the loop waits only where the next step comes back to the human within minutes", () => {
  for (const [verb, params] of [["ticket.prepare", {}], ["request.answer", { request: 2, revision: 1 }],
    ["ticket.approve", { file: "spec", revision: 2 }], ["ticket.request-change", { file: "split", revision: 1 }]] as const) {
    assert.equal(handsOver(verb, params), true, verb);
  }
  // Approving the split creates nothing (launching is another gesture); asking for the spec (T-165: an old host may still offer it) hands nothing over; an executor's request answered and a retry give the work back to the orchestrator.
  for (const [verb, params] of [["ticket.approve", { file: "split", revision: 2 }], ["request.answer", { request: 5 }], ["ticket.retry", {}], ["ticket.spec-request", {}]] as const) {
    assert.equal(handsOver(verb, params), false, verb);
  }
});

test("the wait stops at its bound", async () => {
  const ctx = fakeContext({ rules: [reads(read("spec", null))] });
  await waitForChange(ctx, HOST, "T-1", "ticket.prepare", {});
  assert.equal(count(ctx), 1 + WAIT_READS);
});

test("nothing is waited for when the ticket already waits for the human, and a key stops the wait", async () => {
  const already = fakeContext({ rules: [reads(read("spec", "question"))] });
  await waitForChange(already, HOST, "T-1", "request.answer", { revision: 1 });
  assert.equal(count(already), 1);
  const key = fakeContext({ rules: [reads(read("spec", null))], answers: ["key"] });
  await waitForChange(key, HOST, "T-1", "ticket.prepare", {});
  assert.equal(count(key), 1);
});

test("approving the spec of a ticket that has started does not wait for the Pilot; before the launch it does", () => {
  assert.equal(handsOver("ticket.approve", { file: "spec", revision: 2 }, true), false);
  assert.equal(handsOver("ticket.approve", { file: "spec", revision: 2 }, false), true);
});
