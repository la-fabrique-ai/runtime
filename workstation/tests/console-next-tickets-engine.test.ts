// The engine's side of the page « Tickets »: `issues.list` with `all` asks the host for every status (the done and the cancelled too), without it the call is the one
// every other screen makes; and the list's own `updatedAt` and `prs` are carried as a date and a count, nothing else is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";
import { TICKET_STATUSES } from "../../shared/src/ticket/model.ts";

const line = (id: string, status: string, more: object = {}) => ({ id, title: "Ticket " + id, status, priority: 0, waiting: 0, held: false, lastQa: null, prs: [], problems: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 }, ...more });

test("`all` asks the host for every status; without it the host's own default (neither done nor cancelled) stays", async (t) => {
  const r = runtime(t);
  r.put("tickets", { problems: [], tickets: [line("T-1", "done")] });
  await r.action("issues.list", {});
  await r.action("issues.list", { all: true });
  const asked = r.calls().filter((c) => c.verb === "tickets.list").map((c) => c.params);
  assert.deepEqual(asked[0], {});
  assert.deepEqual([...(asked[1] as { statuses: string[] }).statuses].sort(), [...TICKET_STATUSES].sort());
});

test("the list's last change and pull requests reach the screen as a date and a count; a bad date or a missing list is nothing", async (t) => {
  const r = runtime(t);
  r.put("tickets", { problems: [], tickets: [
    line("T-1", "done", { updatedAt: "2026-12-23T10:00:00.000Z", prs: ["a#1", "a#2"] }), line("T-2", "done", { updatedAt: "yesterday" }), { ...line("T-3", "done"), prs: undefined },
  ] });
  const { data } = await r.action("issues.list", { all: true });
  const by = new Map(data.map((i: any) => [i.key, i]));
  assert.deepEqual([(by.get("T-1") as any).updatedAt, (by.get("T-1") as any).pullRequests], ["2026-12-23T10:00:00.000Z", 2]);
  assert.deepEqual([(by.get("T-2") as any).updatedAt, (by.get("T-2") as any).pullRequests], [undefined, 0]);
  assert.equal((by.get("T-3") as any).pullRequests, undefined);
});
