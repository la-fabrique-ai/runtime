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

test("a conflict of lines and a base that touched files give the same kind of mission", async () => {
  const conflict = await finished("human-review");
  conflict.host.stackStates.set("agent/T-2.1", { current: false, builtOn: BUILT, behind: true });
  conflict.host.replies.set("agent/T-2.1", { kind: "needs-agent", reason: "conflict", detail: "a.txt" });
  await turn(conflict);
  await turn(conflict);
  assert.deepEqual(conflict.host.assigned.map((a) => a.mission.kind), ["rebase"]);
});

test("a recheck mission held at the update is released, its notes stay, and nothing else moves", async () => {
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
  // T-190 : sans conflit de texte, le ticket reste en revue : la mission libérée ne rouvre rien.
  assert.equal((await c.tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.deepEqual(c.host.replacedBranches, []);
});
