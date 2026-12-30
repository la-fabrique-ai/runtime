// T-232 : « the screens » de forge project : offert seulement par un hôte qui dit `project.screens`, écrit le réglage validé en entier
// (règle 1 : une faute n'est jamais écrite), une réponse vide retire le réglage, une annulation n'écrit rien.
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
  dir = mkdtempSync(join(tmpdir(), "forge-project-screens-"));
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
const run = async (answers: (number | string)[], caps: string[] = ['project.screens']) => {
  const written: any[] = [];
  const rules: ExecRule[] = [
    { match: "'project-read'", stdout: `${JSON.stringify({ version: 1, project, kept: [], host: { memoryBytes: 16 * GIB, cpus: 4, reserveBytes: 640 * 2 ** 20 }, bases: {}, read: { web: true }, publicKeys: {} })}\n` },
    { match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: ["project.ci", ...caps] } })}\n` },
    { match: "'repo-check'", stdout: `${JSON.stringify({ version: 1, repositories: { web: { readable: true, base: "main", error: null } } })}\n` },
    { match: "'project-write'", stdout: `${JSON.stringify({ version: 1, written: true, publicKeys: {} })}\n`, respond: (o) => { written.push(JSON.parse(o?.input ?? "null")); } },
  ];
  const ctx = fakeContext({ rules, answers });
  assert.equal(await cmdProject(ctx, { cwd: dir, tty: true }), 0);
  return written;
};
// The menu with the screens item: the CI command is 8, the screens 9, contributor 10, nothing 11 (10 of 10 without the item).
const SCREENS = ["workstation/console/shot.sh", "1440 960", "app/screen app/pages"];
test("the screens are written whole, with the widths as numbers and the folders as a list", async () => {
  const written = await run([9, ...SCREENS, 1, 11]);
  assert.equal(written.length, 1);
  assert.deepEqual(written[0].repositories.web.screens, { widths: [1440, 960], command: "workstation/console/shot.sh", dirs: ["app/screen", "app/pages"] });
});

test("a malformed answer is asked again and nothing wrong is written; a cancel writes nothing", async () => {
  const again = await run([9, "sh shot.sh", "10", "app/screen", "sh shot.sh", "1440", "../x", "sh shot.sh", "1440", "app/screen", 1, 11]);
  assert.deepEqual(again[0].repositories.web.screens, { widths: [1440], command: "sh shot.sh", dirs: ["app/screen"] });
  assert.deepEqual(await run([9, 11]), []);
});

test("a host that does not say project.screens is not offered the item: the menu is the one of before", async () => {
  // Without the item the 9th entry is contributor mode and the 10th is nothing.
  assert.deepEqual(await run([10], ["project.ci"]), []);
});
