// T-223 : le contrôle rend lui-même la pause d'un exécuteur dans l'état du ticket (règle 3 : les transitions ; règle 2 : le fait de forme fermée).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { PAUSE_STATE_CAPABILITY } from "../../../shared/src/container-api/pause-state.ts";
import { FakeHost, setup } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; [k: string]: unknown };
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req), "pilot")) as Reply;
const channelOn = (tickets: ChannelDeps["tickets"], host: FakeHost | null): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);
const SINCE = "2026-12-29T10:00:00.000Z";
const held = (ticket: string, subtask: string) => ({ kind: "dev" as const, ticket, subtask, repository: "web", branch: `agent/${subtask}`, base: "main" });
const lineOf = async (d: ChannelDeps, id: string) => ((await pilot(d, { op: "tickets" })).tickets as Record<string, unknown>[]).find((t) => t.id === id)!;

test("a ticket whose mission is held by a paused executor waits for it; lifting the pause or freeing the executor gives the earlier state back", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["agent-executor-1"]);
  const d = channelOn(tickets, host);
  host.executors[0]!.mission = held("T-2", "T-2.1");
  host.executors[0]!.session = "working";
  const before = await lineOf(d, "T-2");
  assert.notEqual(before.state === "waiting" && (before.stateReason as { code: string }).code, "executor-paused");
  assert.equal(before.paused, undefined);

  host.executors[0]!.pause = { by: "human", since: SINCE };
  const paused = await lineOf(d, "T-2");
  assert.equal(paused.state, "waiting");
  assert.deepEqual(paused.stateReason, { code: "executor-paused", id: "agent-executor-1" });
  assert.deepEqual(paused.paused, [{ executor: "agent-executor-1", subtask: "T-2.1", by: "human", since: SINCE }]);
  // La lecture d'un ticket dit la même pause.
  assert.deepEqual((await pilot(d, { op: "ticket", id: "T-2" })).paused, paused.paused);

  delete host.executors[0]!.pause;
  const lifted = await lineOf(d, "T-2");
  assert.deepEqual([lifted.state, lifted.stateReason], [before.state, before.stateReason]);

  host.executors[0]!.pause = { by: "preview", since: SINCE };
  host.executors[0]!.mission = null;
  const freed = await lineOf(d, "T-2");
  assert.equal(freed.paused, undefined);
  // Libéré, il ne tient plus de mission : le ticket n'attend plus l'exécuteur en pause.
  assert.notEqual((freed.stateReason as { code: string } | null)?.code, "executor-paused");
});

test("a pause of an executor holding another ticket's mission does not touch this ticket", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["agent-executor-1"]);
  host.executors[0]!.mission = held("T-1", "T-1.1");
  host.executors[0]!.pause = { by: "human", since: SINCE };
  const d = channelOn(tickets, host);
  assert.equal((await lineOf(d, "T-2")).paused, undefined);
  assert.equal(((await lineOf(d, "T-1")).paused as unknown[]).length, 1);
  assert.equal((await pilot(d, { op: "ticket", id: "T-2" })).paused, undefined);
});

test("a host that does not answer, or has no host at all, means no pause", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["agent-executor-1"]);
  host.executors[0]!.mission = held("T-2", "T-2.1");
  host.executors[0]!.pause = { by: "human", since: SINCE };
  host.failStatus = new Error("down");
  assert.equal((await lineOf(channelOn(tickets, host), "T-2")).paused, undefined);
  assert.equal((await pilot(channelOn(tickets, host), { op: "ticket", id: "T-2" })).paused, undefined);
  assert.equal((await lineOf(channelOn(tickets, null), "T-2")).paused, undefined);
});

async function hostReplying(replies: Record<string, unknown>[]) {
  const dir = mkdtempSync(join(tmpdir(), "forge-pause-state-"));
  const path = join(dir, "host.sock");
  const asked: Record<string, unknown>[] = [];
  const sockets: Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    s.on("data", (b) => { asked.push(JSON.parse(String(b))); s.write(JSON.stringify(replies[Math.min(asked.length, replies.length) - 1]) + "\n"); });
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  return { host: socketHost(path), asked, close: async () => { sockets.forEach((s) => s.destroy()); await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); } };
}
const row = (over: Record<string, unknown> = {}) => ({ name: "agent-executor-1", mission: null, session: "none", ...over });

test("`pause` is asked only once the host announced the capability, and read in its closed form", async () => {
  const w = await hostReplying([
    { ok: true, executors: [row()], capabilities: [] },
    { ok: true, executors: [row()], capabilities: [PAUSE_STATE_CAPABILITY] },
    { ok: true, executors: [row({ pause: { by: "human", since: SINCE } })], capabilities: [PAUSE_STATE_CAPABILITY] },
  ]);
  try {
    await w.host.status();
    await w.host.status();
    const rows = await w.host.status();
    assert.deepEqual(w.asked, [{ op: "status" }, { op: "status" }, { op: "status", pause: true }]);
    assert.deepEqual(rows[0]!.pause, { by: "human", since: SINCE });
  } finally { await w.close(); }
});

test("a `pause` without the closed form is a refused read", async () => {
  for (const pause of [{ by: "human" }, { by: "someone", since: SINCE }, { by: "human", since: "yesterday" }, { by: "human", since: SINCE, note: "x" }, "paused", null]) {
    const w = await hostReplying([{ ok: true, executors: [row({ pause })] }]);
    try { await assert.rejects(w.host.status(), HostError); } finally { await w.close(); }
  }
});
