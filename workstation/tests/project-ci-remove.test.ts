// T-186.2 : « the CI command » de forge project, la boucle de changement : une réponse vide retire le réglage
// (docs/project.md), une annulation (null) n'écrit rien. Le vrai prompt rend null pour une réponse vide aussi
// par ask(), d'où askRaw : le faux le suit.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { cmdProject } from "../src/commands/project/project.ts";
import { saveHost } from "../src/services/host/state.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-project-ci-remove-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  saveHost({ name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const GIB = 2 ** 30;
const project = {
  repositories: { web: { repo: "o/web", deployKey: true, base: null, ci: { command: "pnpm test", timeoutSeconds: 60 } } },
  executors: { count: 1, memory: "4GiB" }, control: { memory: "2GiB" },
};
const run = async (answers: (number | string)[]) => {
  const written: any[] = [];
  const rules: ExecRule[] = [
    { match: "'project-read'", stdout: `${JSON.stringify({ version: 1, project, kept: [], host: { memoryBytes: 16 * GIB, cpus: 4, reserveBytes: 640 * 2 ** 20 }, bases: {}, read: { web: true }, publicKeys: {} })}\n` },
    { match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: ["project.ci"] } })}\n` },
    { match: "'repo-check'", stdout: `${JSON.stringify({ version: 1, repositories: { web: { readable: true, base: "main", error: null } } })}\n` },
    { match: "'project-write'", stdout: `${JSON.stringify({ version: 1, written: true, publicKeys: {} })}\n`, respond: (o) => { written.push(JSON.parse(o?.input ?? "null")); } },
  ];
  const ctx = fakeContext({ rules, answers });
  assert.equal(await cmdProject(ctx, { cwd: dir, tty: true }), 0);
  return written;
};
// The menu: the CI command is the item before "contributor mode" and "nothing" (8 of 10).
test("an empty answer to the CI command removes the setting", async () => {
  const written = await run([8, "", 1, 10]);
  assert.equal(written.length, 1);
  assert.equal(written[0].repositories.web.ci, null);
});

test("a cancelled CI question writes nothing", async () => {
  assert.deepEqual(await run([8, 10]), []);
});
