// The console's engine and a host that waits for the human (T-130): a signature was asked of the SSH agent and not
// given, so no background read asks again; a gesture of the human aimed at THAT host lifts the wait and makes one request.
// Not tested, on purpose: the sentences, the button's label, the look of the screen (an aspect, not a contract).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

// The wait is a file next to the sockets (human-wait.ts); the engine runs with FORGE_HOME = the test's home.
const wait = (r: ReturnType<typeof runtime>, host: string) => r.path(".ssh", "forge-cm", `${host}.waiting`);
const waits = (r: ReturnType<typeof runtime>, host: string) => {
  mkdirSync(r.path(".ssh", "forge-cm"), { recursive: true });
  writeFileSync(wait(r, host), JSON.stringify({ since: 1, why: "refused" }));
};

test("a host that waits for the human is said so, and a background read of it launches no ssh", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  waits(r, "forge-dev");
  const projects = (await r.action("projects.list", {})).data as { host: string; connection?: string }[];
  assert.deepEqual(projects.map((p) => [p.host, p.connection]), [["forge-dev", "awaiting-human"], ["forge-local", "connected"]]);
  const read = (await r.action("issues.list", { host: "forge-dev" })).error;
  assert.equal(read.code, "awaiting_human");
  assert.deepEqual(r.calls().filter((c) => c.host === "forge-dev"), []); // no request, so no ssh, for the host that waits
  assert.ok(existsSync(wait(r, "forge-dev"))); // reading never lifts it
});

test("a host that does not answer is unreachable, not a wait", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  writeFileSync(r.path("forge-dev", "offline"), "");
  const projects = (await r.action("projects.list", {})).data as { host: string; connection?: string }[];
  assert.deepEqual(projects.map((p) => [p.host, p.connection]), [["forge-dev", "unreachable"], ["forge-local", "connected"]]);
});

test("a gesture of the human lifts the wait of its own host and makes one request; a gesture aimed at another host does not", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  waits(r, "forge-dev");
  await r.action("tickets.retry", { host: "forge-local", issueKey: "T-3" });
  assert.ok(existsSync(wait(r, "forge-dev")), "a gesture on forge-local leaves forge-dev waiting");
  await r.action("tickets.retry", { host: "forge-dev", issueKey: "T-3" });
  assert.ok(!existsSync(wait(r, "forge-dev")));
  assert.deepEqual(r.calls().filter((c) => c.host === "forge-dev").map((c) => c.verb), ["ticket.retry"]);
});

test("the button lifts the wait and reconnects the host; another host's wait stays", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  waits(r, "forge-dev");
  waits(r, "forge-local");
  const reply = await r.action("host.reconnect", { host: "forge-dev" });
  assert.deepEqual(reply.data, { connection: "connected" });
  assert.ok(!existsSync(wait(r, "forge-dev")));
  assert.ok(existsSync(wait(r, "forge-local")));
});
