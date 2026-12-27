// T-200.2: the « Session » part of the Pilot's column (what the host gives, what it leaves out), and the queue as the list of tickets of the frame carries it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionColumn, CONTROL_CONTAINER } from "../console/screen-next/pilot/session-column.ts";
import { queueModel } from "../console/screen-next/pilot/queue.ts";

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const running = { [CONTROL_CONTAINER]: { agent: "codex" as const, model: null, effort: null }, "agent-dev-1": { agent: "claude" as const, model: null, effort: null } };

test("the session column gives only what the host gives, and never an hour or a tool it does not list", () => {
  const full = sessionColumn({ pilotRestart: { last: "2026-12-27T09:00:00.000Z" } }, running, true, NOW);
  assert.deepEqual(full, { since: "3 h", tool: "codex", instructions: "current" });
  assert.deepEqual(sessionColumn({}, null, true, NOW), { since: null, tool: null, instructions: "current" });
  assert.deepEqual(sessionColumn(null, {}, true, NOW), { since: null, tool: null, instructions: null });
  assert.equal(sessionColumn({ pilotRestart: { last: "not a date" } }, running, true, NOW).since, null);
  assert.equal(sessionColumn({}, { "agent-dev-1": running["agent-dev-1"] }, true, NOW).tool, null, "only the control's profile says the Pilot's tool");
});

test("outdated instructions: pilotStale or a restart owed", () => {
  assert.equal(sessionColumn({ pilotStale: true }, null, true, NOW).instructions, "stale");
  assert.equal(sessionColumn({ pilotRestart: { pending: { reason: "instructions-changed", at: null } } }, null, true, NOW).instructions, "stale");
});

test("with no session the column says nothing of one", () => {
  assert.deepEqual(sessionColumn({ pilotStale: true, pilotRestart: { last: "2026-12-27T09:00:00.000Z" } }, running, false, NOW), { since: null, tool: null, instructions: null });
});

test("the queue of the frame's list: queued tickets in rank order; finished, cancelled or paused ones carry no `queued`", () => {
  const p = (queued: boolean | undefined, rank?: number) => ({ state: "waiting", on: "spec", since: "2026-12-27T08:00:00.000Z", ...(queued === undefined ? {} : { queued, rank }) });
  const issues: any[] = [
    { key: "T-3", title: "c", status: "x", pilot: p(true, 2) },
    { key: "T-1", title: "a", status: "x", pilot: p(true, 1) },
    { key: "T-2", title: "paused", status: "x", pilot: p(false) },
    { key: "T-4", title: "done", status: "x", pilot: p(undefined) },
  ];
  const q = queueModel(issues);
  assert.equal(q.kind, "ready");
  assert.deepEqual(q.kind === "ready" ? q.lines.map((l) => l.key) : null, ["T-1", "T-3"]);
});
