// T-174 : forge ship dit, avant ses questions, les branches que l'hôte ne tient pas pour vertes sur leur pointe, sans rien refuser ;
// la lecture de pile rend l'état avec sa raison ; un hôte d'avant (sans le champ) ne change rien.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cmdShip } from "../src/commands/git/ship.ts";
import { fetchAgents } from "../src/commands/git/fetch.ts";
import { parseTicket } from "../src/services/host/stack.ts";
import { saveHost } from "../src/services/host/state.ts";
import type { ExecRule, FakeContext } from "../../tests/lib/fake-context.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

const T = "web";
const OR = "acme/widgets";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ship-ci-"));
  process.env.FORGE_HOME = tmp;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
  layout = createLayout(T, OR);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const teamRules = (rules: ExecRule[]): ExecRule[] => [
  { match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" }, { match: "'forge-host' 'team' 'task-base'", stdout: "" }, ...rules,
  { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: OR, deployKey: false, base: "main" }] })}\n` },
];
const sub = (n: number) => ({ id: `T-1.${n}`, branch: `agent/T-1.${n}`, text: `Task ${n}`, pr: null });
const ticket = (ci?: unknown): ExecRule => ({
  match: "'forge-host' 'team' 'ticket' 'T-1'",
  stdout: JSON.stringify({
    id: "T-1", title: "Paginate", status: "human-review",
    stacks: [{ repository: T, base: "origin/main", specDir: null, subtasks: [sub(1), sub(2)], previewed: null }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null, ...(ci === undefined ? {} : { ci }),
  }),
});
const pr = (n: number): ExecRule => ({
  match: `gh pr create --repo ${OR} --base ${n === 1 ? "main" : "agent/T-1.1"} --head agent/T-1.${n} --title`,
  stdout: `https://github.com/${OR}/pull/${n}\n`,
});
const SHIPPED = "'forge-host' 'team' 'shipped' 'T-1'";

async function shipWith(ci: unknown): Promise<{ ctx: FakeContext; code: number; tips: string[] }> {
  git(layout.container, "branch", "agent/T-1.1", "main");
  layout.commit(layout.container, "agent/T-1.1", "a.txt");
  git(layout.container, "branch", "agent/T-1.2", "agent/T-1.1");
  layout.commit(layout.container, "agent/T-1.2", "b.txt");
  await fetchAgents(hybridContext({ rules: teamRules([]) }), { cwd: layout.clone });
  const tips = [1, 2].map((n) => git(layout.clone, "rev-parse", `refs/remotes/forge-web/agent/T-1.${n}`));
  const ctx = hybridContext({ rules: teamRules([ticket(typeof ci === "function" ? (ci as (t: string[]) => unknown)(tips) : ci), pr(1), pr(2)]), answers: [1, 1, 1, 1, 1, 1] });
  const pick = ctx.prompt.pick.bind(ctx.prompt);
  ctx.prompt.pick = (label, items, initial) => (label.startsWith("Text of ") ? Promise.resolve(1) : pick(label, items, initial));
  const code = await cmdShip(ctx, "T-1", { cwd: layout.clone, sign: false });
  return { ctx, code, tips };
}
const shipped = (ctx: FakeContext) => ctx.calls.some((c) => c.join(" ").includes(SHIPPED));

test("a stack with a branch not verified: the reading gives its reason, forge ship says it and still ships on a yes", async () => {
  const { ctx, code } = await shipWith((tips: string[]) => [
    { branch: "agent/T-1.1", state: "green", tip: tips[0], reason: null },
    { branch: "agent/T-1.2", state: "unverified", tip: tips[1], reason: "timeout" },
  ]);
  assert.equal(code, 0);
  const said = ctx.out_lines.join("\n");
  assert.match(said, /agent\/T-1\.2/);
  assert.doesNotMatch(said, /agent\/T-1\.1 —/);
  assert.ok(shipped(ctx));
  // The reading: the state and its reason, as the host said them.
  const raw = JSON.parse(ticket([{ branch: "agent/T-1.2", state: "unverified", tip: "a".repeat(40), reason: "no-setting" }]).stdout!);
  assert.deepEqual(parseTicket(raw, T, "h").ci, [{ branch: "agent/T-1.2", state: "unverified", tip: "a".repeat(40), reason: "no-setting" }]);
});

test("a green result for another commit than the tip is not verified on the current tip, and any red branch is named", async () => {
  const { ctx, code } = await shipWith((tips: string[]) => [
    { branch: "agent/T-1.1", state: "green", tip: "b".repeat(40), reason: null },
    { branch: "agent/T-1.2", state: "red", tip: tips[1], reason: "red" },
  ]);
  assert.equal(code, 0);
  const said = ctx.out_lines.join("\n");
  assert.match(said, /agent\/T-1\.1 — not verified on the current tip/);
  assert.match(said, /agent\/T-1\.2 — red/);
});

test("branches with the same reason share one line", async () => {
  const { ctx } = await shipWith([
    { branch: "agent/T-1.1", state: "unverified", tip: null, reason: "no-setting" },
    { branch: "agent/T-1.2", state: "unverified", tip: null, reason: "no-setting" },
  ]);
  assert.equal(ctx.out_lines.filter((l) => l.includes("agent/T-1.1") && l.includes("agent/T-1.2")).length, 1, ctx.out_lines.join("\n"));
});

test("a host from before (no field) or an unreadable one: forge ship says nothing more and ships", async () => {
  for (const ci of [undefined, "many", [{ branch: 3 }]]) {
    layout.cleanup();
    layout = createLayout(T, OR);
    const { ctx, code } = await shipWith(ci);
    assert.equal(code, 0);
    assert.ok(!ctx.out_lines.some((l) => /checked alone|not verified/.test(l)), ctx.out_lines.join("\n"));
    assert.ok(shipped(ctx));
  }
});
