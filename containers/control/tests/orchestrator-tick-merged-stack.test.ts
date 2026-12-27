// T-126 : une pile fusionnée une pull request après l'autre. Entre deux fusions rien n'est relancé, un refus de
// l'hôte (la branche du dessous pas encore prouvée fusionnée) n'ouvre pas de mission, et un ticket dont tout le
// code est prouvé dans sa base se ferme, où qu'il en soit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_NOT_MERGED, HostError } from "../src/orchestrator/host-client.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { finished, turn } from "./orchestrator-tick-helpers.ts";

const withPrs = async (tickets: Connector) => {
  for (const [id, n] of [["T-2.1", 1], ["T-2.2", 2]] as const) await tickets.setSubtaskLinks({ id, branch: `agent/${id}`, pr: `https://github.com/o/web/pull/${n}` });
};
const noteBottomMerged = (tickets: Connector) =>
  tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: "[forge pr] merged: T-2.1\n" });
const merged = { kind: "no-object", onto: "a".repeat(40), commits: 1 } as const;
const later = () => Date.now() + 10 * 60_000;

test("pr-review: right after the bottom merge the rest of the stack is not sent back to QA nor replaced; after the delay a conflict is replaced without a gesture", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  await noteBottomMerged(tickets);
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: true });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  assert.ok(!host.calls.some((c) => c.startsWith("replace ")));
  assert.deepEqual(host.assigned, []);
  // Le conflit demeure une fois le délai passé : le ticket livré suit le chemin d'un ticket non livré (T-199).
  host.replies.set("agent/T-2.2", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn({ tickets, host, cursor, now: later });
  assert.ok(host.calls.some((c) => c === "replace agent/T-2.2"));
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
});

test("a replacement the host refuses because the bottom is not proven merged opens no mission and is asked again next turn", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await withPrs(tickets);
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostError("replace agent/T-2.1: its base is agent/T-2.0, not origin/main", BASE_NOT_MERGED);
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.equal(host.calls.filter((c) => c === "replace agent/T-2.1").length, 2);
  assert.deepEqual(host.assigned, []);
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).find((s) => s.id === "T-2.1")!.status, "done");
  assert.ok(!(await tickets.listComments({ ticket: "T-2" })).comments.some((c) => c.text.includes("goes to an agent")));
});

test("any other refusal of the host still sends the branch to an agent", async () => {
  const { tickets, host, cursor } = await finished("qa");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.failReplace = new HostError("replace agent/T-2.1: its base is agent/T-2.0, not origin/main");
  await turn({ tickets, host, cursor });
  assert.ok((await tickets.listComments({ ticket: "T-2" })).comments.some((c) => c.text.includes("goes to an agent")));
});

for (const status of ["dev", "qa", "human-review", "pr-review"] as const) {
  test(`${status}: every live sub-task proven merged by the host closes the ticket, its open request closed`, async () => {
    const { tickets, host, cursor } = await finished("qa");
    await withPrs(tickets);
    await tickets.setTicketStatus({ id: "T-2", status });
    const asked = await tickets.openRequest({ ticket: "T-2", subtask: "T-2.2", text: "Nothing left to replay: what now?\n" });
    for (const id of ["T-2.1", "T-2.2"]) host.inBaseReplies.set(`agent/${id}`, merged);
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
    const r = (await tickets.listRequests({ ticket: "T-2" })).find((x) => x.id === asked.id)!;
    assert.ok(r.answer !== null && r.answer.includes("merged"));
  });
}

test("one branch the host cannot prove merged: the ticket stays as it is, nothing is written", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  await withPrs(tickets);
  host.inBaseReplies.set("agent/T-2.1", merged);
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.ok(!(await tickets.listComments({ ticket: "T-2" })).comments.some((c) => c.text.startsWith("[forge pr] merged:")));
});

test("a host that cannot answer the proof leaves the ticket as it is", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  host.inBase = async () => { throw new HostError("down"); };
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
});

test("a sub-task without a pull request is never read as merged by the turn", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  for (const id of ["T-2.1", "T-2.2"]) host.inBaseReplies.set(`agent/${id}`, merged);
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.ok(!host.calls.some((c) => c.startsWith("in-base ")));
});


test("a merged note the poste wrote does not replace the host's proof: noted but not proven, the ticket stays", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await withPrs(tickets);
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: "[forge pr] merged: T-2.1 T-2.2\n" });
  await turn({ tickets, host, cursor });
  assert.notEqual((await tickets.getTicket({ id: "T-2" })).status, "done");
});

test("pr-review: a branch whose pull request is merged is noted merged and never replaced; only the one above it is", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: "old", behind: true });
  host.stackStates.set("agent/T-2.2", { current: false, builtOn: "old", behind: true });
  host.inBaseReplies.set("agent/T-2.1", merged);
  host.replies.set("agent/T-2.2", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn({ tickets, host, cursor, now: later });
  await turn({ tickets, host, cursor, now: later });
  assert.ok(!host.calls.includes("replace agent/T-2.1"));
  assert.ok((await tickets.listComments({ ticket: "T-2" })).comments.some((c) => c.text.startsWith("[forge pr] merged: T-2.1")));
  assert.ok(host.calls.includes("replace agent/T-2.2"));
});
