// T-154.1 : une seule mission de replacement pour deux cas (règle 3 : la machine à états du replacement), et la fin de `recheck`.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { HostLost } from "../src/orchestrator/host-client.ts";
import { tick } from "../src/orchestrator/tick.ts";
import { FakeHost, finished, turn } from "./orchestrator-tick-helpers.ts";

const BUILT = "1".repeat(40);
const TIP = "2".repeat(40);
const SHARED = { tip: TIP, sharedCount: 2, shared: ["a.txt", "b.txt"], commits: 3 };

const replacedByProgram = (host: FakeHost) => {
  host.replies.set("agent/T-2.1", { kind: "replaced", commits: 1, oldTip: "a".repeat(40), tip: "b".repeat(40), onto: BUILT });
  host.replies.set("agent/T-2.2", { kind: "replaced", commits: 1, oldTip: "c".repeat(40), tip: "d".repeat(40), onto: BUILT });
};
const notes = async (tickets: Connector, start: string) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith(start));

test("no conflict and no file in common: no agent, no replacement", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
  host.arrivedReply = { tip: TIP, sharedCount: 0, shared: [] };
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.assigned, []);
  assert.deepEqual(host.replacedBranches, []);
});

test("files in common without a conflict: the stack is replaced by the program, then the top goes to an agent as a rebase mission, never a recheck", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
  host.arrivedReply = SHARED;
  replacedByProgram(host);
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.replacedBranches, ["agent/T-2.1", "agent/T-2.2"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.equal((await notes(tickets, "[forge recheck]")).length, 0);
  host.stackStates.clear();
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.assigned.map((a) => [a.mission.kind, a.mission.subtask, a.mission.branch]), [["rebase", "T-2.2", "agent/T-2.2"]]);
  // The mission names the case, the range of the base's commits and the files: data from the host.
  const text = host.assigned[0]!.mission.instruction;
  assert.ok(text.includes(`${BUILT}..${TIP}`), text);
  assert.ok(text.includes("- a.txt") && text.includes("- b.txt"), text);
  // Not doubled by the following turns.
  await turn({ tickets, host, cursor });
  assert.equal(host.assigned.length, 1);
});

test("a turn that stops between the replacement and the agent sends the agent at the next turn", async () => {
  const { tickets, host, cursor } = await finished("human-review");
  host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
  host.arrivedReply = SHARED;
  replacedByProgram(host);
  // The note and the status are written, the replacement is not done: the host did not answer.
  host.failReplace = new HostLost("no answer");
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(host.assigned.length, 0);
  host.failReplace = null;
  await turn({ tickets, host, cursor });
  host.stackStates.clear();
  await turn({ tickets, host, cursor });
  assert.deepEqual(host.assigned.map((a) => a.mission.kind), ["rebase"]);
});

test("a conflict of lines and a base that touched files give the same kind of mission", async () => {
  const conflict = await finished("human-review");
  conflict.host.stackStates.set("agent/T-2.1", { current: false, builtOn: BUILT, behind: true });
  conflict.host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn(conflict);
  await turn(conflict);
  assert.deepEqual(conflict.host.assigned.map((a) => a.mission.kind), ["rebase"]);
});

test("a recheck mission held at the update is released, its notes stay, and the ticket goes on through the single mission", async () => {
  const c = await finished("human-review");
  await c.tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: `[forge recheck] started\nPoint: origin/main ${TIP} built-on ${BUILT}\nSince: ${BUILT}\n` });
  c.host.executors[0]!.mission = { kind: "recheck", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  c.host.executors[0]!.session = "working";
  c.host.stackStates.set("agent/T-2.1", { current: true, builtOn: BUILT, behind: true });
  c.host.arrivedReply = SHARED;
  replacedByProgram(c.host);
  await tick({ ...c, now: () => Date.now() });
  assert.equal(c.host.executors[0]!.mission, null);
  assert.equal((await notes(c.tickets, "[forge recheck] started")).length, 1);
  assert.equal((await notes(c.tickets, "[forge recheck] result")).length, 0);
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "dev");
});
