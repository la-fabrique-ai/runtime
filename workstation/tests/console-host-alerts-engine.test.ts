// T-225.2: where the engine reads the host's alerts (the old console's yellow notes, through `issues.list` and `missions.list`):
// in `status` when the host announces `status.host-alerts`, at most every 30 seconds, each line once; in the list's `problems` otherwise.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALERTS_UNREAD, forgetHostAlerts } from "../console/engine/forge.ts";
import { runtime } from "./console-fixture.ts";

const ALERT = "memory: the host uses 92% of its memory";
const UNREAD = "host monitoring: not read for 7 minutes (is the host service running?); the alerts below are its last result";
const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const status = (lines: string[]) => ({ members: [], problems: null, tickets: null, hostAlerts: { lines, computedAt: "2026-12-29T10:00:00Z" } });

function host(t: Parameters<typeof runtime>[0], { capabilities, listed }: { capabilities: string[]; listed: string[] }) {
  const r = runtime(t);
  r.put("hello", hello(capabilities));
  r.put("tickets.list", { tickets: [], problems: ["control: a ticket cannot be read", ...listed] });
  return r;
}
const reads = (r: ReturnType<typeof runtime>, verb: string) => r.calls().filter((c) => c.verb === verb).length;

test("a host that announces the capability gives its alerts through `status`, after the control's", async (t) => {
  const r = host(t, { capabilities: ["status.host-alerts"], listed: [] });
  r.put("status", status([ALERT, UNREAD]));
  const { problems } = await r.actionKeeping("issues.list", {});
  assert.deepEqual(problems, ["forge-dev: control: a ticket cannot be read", `forge-dev: ${ALERT}`, `forge-dev: ${UNREAD}`]);
});

test("a host without the capability keeps the list's alerts, and the host's `status` alerts are not used", async (t) => {
  const r = host(t, { capabilities: [], listed: [ALERT] });
  r.put("status", status(["never shown"]));
  const { problems } = await r.actionKeeping("issues.list", {});
  assert.deepEqual(problems, ["forge-dev: control: a ticket cannot be read", `forge-dev: ${ALERT}`]);
});

test("the alerts add no `status` read to the one each command makes already, and the lists stay a single read", async (t) => {
  const r = host(t, { capabilities: ["status.host-alerts"], listed: [ALERT] });
  r.put("status", status([ALERT]));
  await r.actionKeeping("issues.list", {});
  await r.actionKeeping("missions.list", {});
  await r.actionKeeping("issues.list", { all: true });
  assert.equal(reads(r, "status"), 3, "one per command, the commands' own");
  assert.equal(reads(r, "tickets.list"), 3);
});

test("a `status` that cannot be read on a host that announces the capability shows a line saying so, not nothing", async (t) => {
  const r = host(t, { capabilities: ["status.host-alerts"], listed: [] });
  forgetHostAlerts(); // `actionKeeping` keeps what an earlier test's read left
  r.put("status", { members: [], problems: null, tickets: null, hostAlerts: "malformed" });
  const { problems } = await r.actionKeeping("issues.list", {});
  assert.deepEqual(problems, ["forge-dev: control: a ticket cannot be read", `forge-dev: ${ALERTS_UNREAD}`]);
});
