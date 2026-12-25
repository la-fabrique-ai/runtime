// T-174 : le résumé de forge project dit, pour chaque dépôt sans commande de CI, que les branches d'une pile n'y sont pas vérifiées
// seules ; un hôte qui ne dit pas s'il y a un réglage (pas de capacité project.ci) n'est jamais dit sans réglage.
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
  dir = mkdtempSync(join(tmpdir(), "forge-project-ci-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  saveHost({ name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const GIB = 2 ** 30;
const project = (webCi?: { command: string; timeoutSeconds: number }) => ({
  repositories: { web: { repo: "o/web", deployKey: true, base: null, ...(webCi === undefined ? {} : { ci: webCi }) }, api: { repo: "o/api", deployKey: true, base: null, ci: { command: "make test", timeoutSeconds: 600 } } },
  executors: { count: 1, memory: "4GiB" }, control: { memory: "2GiB" },
});
const rules = (ci: boolean, webCi?: { command: string; timeoutSeconds: number }): ExecRule[] => [
  { match: "'project-read'", stdout: `${JSON.stringify({ version: 1, project: project(webCi), kept: [], host: { memoryBytes: 16 * GIB, cpus: 4, reserveBytes: 640 * 2 ** 20 }, bases: {}, read: { web: true, api: true }, publicKeys: {} })}\n` },
  { match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: ci ? ["project.ci"] : [] } })}\n` },
  { match: "'repo-check'", stdout: `${JSON.stringify({ version: 1, repositories: { web: { readable: true, base: "main", error: null }, api: { readable: true, base: "main", error: null } } })}\n` },
];
const summary = async (r: ExecRule[]) => {
  const ctx = fakeContext({ rules: r, answers: [10] });
  assert.equal(await cmdProject(ctx, { cwd: dir, tty: true }), 0);
  return ctx.out_lines.join("\n");
};

test("a repository without a CI command gets its line at every pass, one with a command gets none", async () => {
  for (let pass = 0; pass < 2; pass++) {
    const out = await summary(rules(true));
    assert.equal(out.match(/CI command: none/g)?.length, 1, out);
  }
  assert.doesNotMatch(await summary(rules(true, { command: "pnpm test", timeoutSeconds: 60 })), /CI command: none/);
});

test("a host that does not say whether there is a setting is never said to lack one", async () => {
  const out = await summary(rules(false));
  assert.match(out, /the host does not say/);
  assert.doesNotMatch(out, /CI command: none/);
});
