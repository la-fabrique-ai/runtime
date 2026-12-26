// T-181.3 : forge fetch <ticket> apporte les captures de la QA au poste, dans son cache, avec le ticket ; une capture qui ne vient pas, ou
// un hôte qui ne les lit pas, ne l'arrête pas.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdFetch } from "../src/commands/git/fetch.ts";
import { saveHost } from "../src/services/host/state.ts";
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import { createLayout, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";
import { idOf, PNG, readsImages, readsTicket, type Shot } from "./captures-fixture.ts";

const T = "web";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-fetch-captures-"));
  process.env.FORGE_HOME = tmp;
  layout = createLayout(T);
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
  layout.commit(layout.container, "agent/T-3.1", "a.txt");
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const rules = (...more: ExecRule[]): ExecRule[] => [
  { match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" }, { match: "'forge-host' 'team' 'task-base'", stdout: "" },
  { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: "acme/widgets", deployKey: false, base: "main" }] })}\n` },
  {
    match: "'forge-host' 'team' 'ticket' 'T-3'",
    stdout: JSON.stringify({ id: "T-3", title: "Paginate", status: "human-review", stacks: [{ repository: T, base: "origin/main", specDir: null, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }], fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null }),
  },
  ...more,
];
const SHOTS: Shot[] = [{ n: 1, caption: "One", subtask: "T-3.1" }, { n: 2, caption: "Two", subtask: null }];
const cached = () => {
  try { return readdirSync(join(tmp, ".local", "share", "agent-forge", "captures", "forge-local", "T-3")).sort(); } catch { return []; }
};

test("forge fetch brings the captures into the cache of this machine, under the host's identifiers, byte for byte", async () => {
  const ctx = hybridContext({ rules: rules(readsTicket("T-3", SHOTS), readsImages()) });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }), 0);
  assert.deepEqual(cached(), [`${idOf(1)}.png`, `${idOf(2)}.png`]);
  assert.deepEqual(readFileSync(join(tmp, ".local", "share", "agent-forge", "captures", "forge-local", "T-3", `${idOf(1)}.png`)), PNG);
  assert.ok(ctx.out_lines.some((l) => l.startsWith("QA captures: 2 of 2")), ctx.out_lines.join("\n"));
});

test("a capture that does not come stops nothing: forge fetch says how many are missing and exits 0", async () => {
  const ctx = hybridContext({ rules: rules(readsTicket("T-3", SHOTS), readsImages([2])) });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }), 0);
  assert.deepEqual(cached(), [`${idOf(1)}.png`]);
  assert.ok(ctx.out_lines.some((l) => l.includes("QA captures: 1 of 2") && l.includes("1 did not come")), ctx.out_lines.join("\n"));
});

test("a host that does not read the captures is said, and forge fetch goes on", async () => {
  const ctx = hybridContext({ rules: rules(readsTicket("T-3", undefined)) });
  assert.equal(await cmdFetch(ctx, { cwd: layout.clone, ticket: "T-3" }), 0);
  assert.deepEqual(cached(), []);
  assert.ok(ctx.out_lines.some((l) => l.startsWith("QA captures: not read")), ctx.out_lines.join("\n"));
});
