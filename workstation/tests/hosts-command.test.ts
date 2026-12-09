// `forge hosts [--json]` (#240, lot 2) : les hôtes de cette machine et leur
// projet, lus dans hosts.json seulement, sans connexion.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdHosts } from "../src/commands/machine/hosts.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-hosts-"));
  process.env.FORGE_HOME = tmp;
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const base: LaptopHost = {
  name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "forge",
  adminKey: "/keys/lima", exposure: "local", done: [],
};

test("forge hosts --json: each host with its project's name, null before forge project; no connection", async () => {
  saveHost({ ...base, project: { repositories: ["web", "api"] } });
  saveHost({ ...base, name: "forge-lab", kind: "remote", address: "203.0.113.10", port: 22 });
  const ctx = fakeContext({});
  assert.equal(await cmdHosts(ctx, { json: true }), 0);
  assert.deepEqual(ctx.out_lines.map((l) => JSON.parse(l)), [{ version: 1, hosts: [
    { host: "forge-local", projectName: "web", repositories: ["web", "api"] },
    { host: "forge-lab", projectName: null, repositories: [] },
  ] }]);
  assert.deepEqual(ctx.calls, []);
});

test("forge hosts: a line per host; none installed says how to install one", async () => {
  const none = fakeContext({});
  assert.equal(await cmdHosts(none, {}), 0);
  assert.deepEqual(none.out_lines, ["no forge host on this machine: forge init"]);
  saveHost({ ...base, project: { repositories: ["web"] } });
  const one = fakeContext({});
  assert.equal(await cmdHosts(one, {}), 0);
  assert.match(one.out_lines.join("\n"), /forge-local\s+web/);
});
