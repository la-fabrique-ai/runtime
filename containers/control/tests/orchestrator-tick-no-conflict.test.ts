// T-190 : pas de conflit de texte, pas de replacement. Machine à états du replacement (règle 3) et geste de l'humain (règle 4) :
// une base qui avance sans conflit ne change rien (dans tout état) ; un conflit de texte replace, livré ou non (T-199) ; le geste demande, ne part pas seul, et la mission lit ce qui est arrivé ; la sortie d'un ticket en replacement « sans conflit ».
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import { finished, turn } from "./orchestrator-tick-helpers.ts";

const BUILT = "1".repeat(40);
const TIP = "2".repeat(40);
const SHARED = { tip: TIP, sharedCount: 2, shared: ["a.txt", "b.txt"], commits: 3 };
const REVIEW = "[forge review] T-2\n\n## Needs your attention\n\nNothing was reported.\n\n## What was done\n\nNothing was reported.\n\n## What was verified\n\nNothing was reported.\n";

const note = (tickets: Connector, text: string, subtask: string | null = null) =>
  tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask, text });
const notes = async (tickets: Connector, start: string) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith(start));
const withPrs = async (tickets: Connector) => {
  for (const [id, n] of [["T-2.1", 1], ["T-2.2", 2]] as const) await tickets.setSubtaskLinks({ id, branch: `agent/${id}`, pr: `https://github.com/o/web/pull/${n}` });
  await note(tickets, "[forge ship] 2 pull requests\n");
};
const lastReview = async (tickets: Connector) => (await notes(tickets, "[forge review]")).at(-1)!.text;

for (const status of ["human-review", "pr-review", "qa"] as const) {
  test(`${status}: the base advances on files in common without a conflict of text: nothing moves, the attention point is written once`, async () => {
    const { tickets, host, cursor } = await finished(status);
    await note(tickets, REVIEW);
    host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
    host.arrivedReply = SHARED;
    const before = (await tickets.listSubtasks({ ticket: "T-2" })).map((s) => [s.id, s.status, s.reason]);
    await turn({ tickets, host, cursor });
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, status);
    assert.deepEqual((await tickets.listSubtasks({ ticket: "T-2" })).map((s) => [s.id, s.status, s.reason]), before);
    assert.deepEqual(host.assigned.filter((a) => a.mission.kind === "rebase"), []);
    assert.ok(!host.calls.some((c) => c.startsWith("replace ")));
    assert.equal((await notes(tickets, "[forge replay]")).length, 0);
    if (status === "human-review" || status === "pr-review") {
      // One attention line, and one point note, for this state of the base: a second turn writes nothing.
      assert.equal((await notes(tickets, "[forge verified]")).length, 1);
      assert.equal((await notes(tickets, "[forge review]")).length, 2);
      assert.equal((await lastReview(tickets)).split("2 files that the stack changes too").length, 2);
    }
  });
}

test("a host that cannot say what arrived changes nothing, however long it stays silent", async () => {
  const c = await finished("human-review");
  c.host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
  c.host.failArrived = new HostError("down");
  const at = Date.now();
  await turn({ ...c, now: () => at });
  await turn({ ...c, now: () => at + 3 * 3600_000 });
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.deepEqual(c.host.replacedBranches, []);
  assert.equal((await notes(c.tickets, "[forge")).length, 0);
});

test("a delivered ticket in conflict of text goes back to QA and is replaced without a gesture, as an undelivered one", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: BUILT, behind: true });
  host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.deepEqual(host.assigned.map((a) => a.mission.kind), ["rebase"]);
  assert.equal((await notes(tickets, "[forge replay] T-2 goes back to QA")).length, 1);
  assert.equal((await notes(tickets, "[forge replay] T-2 waits")).length, 0);
  assert.ok(!(await lastReview(tickets).catch(() => "")).includes("replace gesture"));
});

test("a ticket in review in conflict of text is replaced as before", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: BUILT, behind: true });
  host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.deepEqual(host.assigned.map((a) => a.mission.kind), ["rebase"]);
});

const deps = (tickets: Connector, host: ChannelDeps["host"]): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host });
const replace = (d: ChannelDeps) => handleChannel(d, JSON.stringify({ op: "replace", id: "T-2" }), "human");

test("the human's replace gesture asks, never starts alone: the stack is replaced, then an agent reads what arrived, then the QA", async () => {
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
  host.arrivedReply = SHARED;
  host.replies.set("agent/T-2.1", { kind: "replaced", commits: 1, oldTip: "a".repeat(40), tip: "b".repeat(40), onto: BUILT });
  host.replies.set("agent/T-2.2", { kind: "replaced", commits: 1, oldTip: "c".repeat(40), tip: "d".repeat(40), onto: BUILT });
  const r = await replace(deps(tickets, host)) as { ok: boolean };
  assert.equal(r.ok, true);
  // The gesture only writes the note and the status: nothing is replaced and no mission starts by itself.
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.deepEqual(host.replacedBranches, []);
  assert.deepEqual(host.assigned, []);
  assert.ok((await notes(tickets, "[forge replay] T-2 goes back to QA: the human asked")).at(-1)!.text.includes(`Reread: ${BUILT} ${TIP} origin/main`));
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1", "agent/T-2.2"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  host.stackStates.clear();
  await turn({ tickets, host, cursor });
  const assigned = host.assigned as { mission: { kind: string; subtask: string; instruction: string } }[];
  assert.deepEqual(assigned.map((a) => [a.mission.kind, a.mission.subtask]), [["rebase", "T-2.2"]]);
  const text = assigned[0]!.mission.instruction;
  assert.ok(text.includes(`${BUILT}..${TIP}`) && text.includes("- a.txt"), text);
});

test("the gesture says it when the base has nothing to read: the stack is replaced and the QA runs, with no agent", async () => {
  const { tickets, host } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: false });
  const r = await replace(deps(tickets, host)) as { warnings?: { code: string }[] };
  assert.deepEqual((r.warnings ?? []).map((w) => w.code), ["not-behind"]);
  assert.ok(!(await notes(tickets, "[forge replay]")).at(-1)!.text.includes("Reread:"));
});

// ---- la sortie : un ticket que l'ancienne règle avait mis en replacement sans conflit de texte

const OLD = `[forge replay] T-2 goes back to QA: origin/main advanced to ${TIP.slice(0, 12)} on files of its stack (no conflict in text): the stack is replaced first, then an agent reads it.\nReread: ${BUILT} ${TIP} origin/main\n`;
const OLD_AGENT = `[forge rebase] agent/T-2.2 goes to an agent: origin/main advanced to ${TIP.slice(0, 12)} on files of the stack (no conflict in text), the stack is replaced, the agent reads it, then QA again.\nReread: ${BUILT} ${TIP} origin/main`;

test("exit, a sub-task ready for the agent: it is withdrawn and the ticket goes back to where it was", async () => {
  for (const [shipped, back] of [[false, "human-review"], [true, "pr-review"]] as const) {
    const { tickets, host, cursor } = await finished("qa");
    if (shipped) await withPrs(tickets);
    await note(tickets, OLD);
    await note(tickets, OLD_AGENT, "T-2.2");
    await tickets.setSubtaskStatus({ id: "T-2.2", status: "ready", reason: "rebase" });
    await tickets.setTicketStatus({ id: "T-2", status: "dev" });
    await turn({ tickets, host, cursor });
    const s = (await tickets.listSubtasks({ ticket: "T-2" })).find((x) => x.id === "T-2.2")!;
    assert.deepEqual([s.status, s.reason], ["done", null]);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, back);
    assert.deepEqual(host.assigned, []);
    assert.equal((await notes(tickets, "[forge replay] T-2 leaves the replacement")).length, 1);
    await turn({ tickets, host, cursor });
    assert.equal((await notes(tickets, "[forge replay] T-2 leaves the replacement")).length, 1);
  }
});

test("exit, a rebase mission held: the executor is released, the ticket leaves the replacement", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await note(tickets, OLD);
  await note(tickets, OLD_AGENT, "T-2.2");
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "in-dev", reason: "rebase" });
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  (host.executors[0] as { mission: unknown }).mission = { kind: "rebase", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0]!.session = "working";
  await turn({ tickets, host, cursor });
  assert.equal(host.executors[0]!.mission, null);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.ok(!host.calls.some((c) => c.startsWith("replace ")));
});

test("exit, a ticket in qa whose stack was half replayed and no QA started: back to review", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await note(tickets, OLD);
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.deepEqual(host.assigned, []);
});

test("exit does not undo what is done or asked: a QA started, a resolution settled, a replace of the human, a conflict of text", async () => {
  const cases: [string, (c: Awaited<ReturnType<typeof finished>>) => Promise<void>, string][] = [
    ["qa started", async (c) => { (c.host.executors[0] as { mission: unknown }).mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" }; c.host.executors[0]!.session = "working"; }, "qa"],
    ["resolution settled", async (c) => { await note(c.tickets, OLD_AGENT, "T-2.2"); await note(c.tickets, "[forge resolution] T-2.3 settled: the replacement of T-2.2 is recorded\nOn top: 0\n"); }, "qa"],
    ["the human's replace", async (c) => { await note(c.tickets, "[forge replay] T-2 goes back to QA: the human asked for the stack to be replaced on its base, the stack is replaced first.\n"); }, "qa"],
    ["a conflict of text", async (c) => { c.host.stackStates.set("agent/T-2.1", { current: false, builtOn: BUILT, behind: true }); c.host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "x" }); }, "dev"],
  ];
  for (const [what, arrange, expected] of cases) {
    const c = await finished("qa");
    await note(c.tickets, OLD);
    await arrange(c);
    await turn(c);
    assert.ok(!(await notes(c.tickets, "[forge replay] T-2 leaves")).length, what);
    assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, expected, what);
  }
});

test("after a replacement of a delivered ticket whose QA passed, the ticket comes back to human-review, to ship again (T-199)", async () => {
  const { enterHumanReview } = await import("../src/orchestrator/returns.ts");
  const replayed = "[forge replay] agent/T-2.1 replayed by the program on origin/main (1 commit, aaaaaaaaaaaa to bbbbbbbbbbbb), without an agent, then QA again.\n";
  const standing = "[forge replay] agent/T-2.1 already stands on origin/main (cccccccccccc): nothing to replay, its record is updated, then QA again.\n";
  const agent = "[forge rebase] agent/T-2.2 goes to an agent: a.txt (conflict), on origin/main, then QA again.\n";
  const cases: [string, string[], string, boolean][] = [
    ["replayed by the program after the ship", [replayed], "human-review", true],
    ["sent to an agent after the ship", [agent], "human-review", true],
    ["left as it stands", [standing], "pr-review", false],
    ["a ship newer than the replacement", [replayed, "[forge ship] 2 pull requests\n"], "pr-review", false],
    ["never replaced", [], "pr-review", false],
  ];
  for (const [what, after, back, mark] of cases) {
    const { tickets, host } = await finished("qa");
    await withPrs(tickets);
    for (const n of after) await note(tickets, n);
    await enterHumanReview(tickets, host, "T-2", null, []);
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, back, what);
    assert.equal((await lastReview(tickets)).includes("to ship again: replaced after a conflict with main"), mark, what);
  }
  const { tickets, host } = await finished("qa");
  await enterHumanReview(tickets, host, "T-2", null, []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review", "never shipped");
});

test("between the note 'goes back to QA' and the return of a delivered ticket, it is never the human's turn (T-199)", async () => {
  const { awaitsOf } = await import("../../../shared/src/ticket/waiting.ts");
  const { tickets, host, cursor } = await finished("pr-review");
  await withPrs(tickets);
  host.stackStates.set("agent/T-2.1", { current: false, builtOn: BUILT, behind: true });
  host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  // Each turn: the ticket is in qa or dev, which wait for nobody ("you" needs a review, a merge or an answer).
  for (let i = 0; i < 2; i++) {
    await turn({ tickets, host, cursor });
    const status = (await tickets.getTicket({ id: "T-2" })).status;
    assert.ok(status === "qa" || status === "dev", status);
    assert.equal(awaitsOf(status, 0, false), null);
  }
});

test("exit started: a rebase mission of a real conflict of lines that comes after it is never released by it", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await note(tickets, OLD);
  await note(tickets, "[forge replay] T-2 leaves the replacement: no branch of its stack conflicts in text with its base, and the human did not ask for it: nothing is replaced, no QA runs again. The ticket goes back to human-review.\n");
  await note(tickets, "[forge rebase] agent/T-2.2 goes to an agent: a.txt (conflict), on origin/main, then QA again.\n", "T-2.2");
  await tickets.setSubtaskStatus({ id: "T-2.2", status: "in-dev", reason: "rebase" });
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  (host.executors[0] as { mission: unknown }).mission = { kind: "rebase", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0]!.session = "working";
  await turn({ tickets, host, cursor });
  assert.notEqual(host.executors[0]!.mission, null);
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).find((x) => x.id === "T-2.2")!.reason, "rebase");
});
