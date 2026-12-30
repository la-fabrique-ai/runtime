// T-241.1 : forge update annonce ses étapes à un programme (--steps-file) et prend des réponses d'avance (--answer).
// Un hôte faux et une commande fausse : aucune vraie mise à jour, aucun délai.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdUpdate } from "../src/commands/machine/update.ts";
import { HC_MIN_VERSION } from "../src/services/herdr/hc.ts";
import { INSTALL_STEPS } from "../src/commands/machine/install.ts";
import { loadHosts, saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { INSTALL_STEP_IDS, readSteps, convergeMark } from "../../shared/src/steps/steps-file.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-update-steps-"));
  process.env.FORGE_HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const CHECKOUT = "/src/agent-forge";
const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const NOW = new Date("2026-12-01T12:00:00Z");

function host(): LaptopHost {
  const h: LaptopHost = {
    name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "alice",
    adminKey: "/keys/lima", exposure: "local", done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"],
    deployed: OLD, playbookAt: new Date(NOW.getTime() - 3 * 86_400_000).toISOString(),
  };
  saveHost(h);
  return h;
}

const ROWS = JSON.stringify({ members: [{ name: "agent-control", present: true }] });
const HELLO: ExecRule = { match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: null, verbs: [] } })}\n` };
// ancestor 1: the host's commit is an ancestor of this checkout (a normal update); 0: the checkout is older.
const rules = (ancestor = 1): ExecRule[] => [
  { match: "'incus' 'query' '/1.0'", stdout: JSON.stringify({ environment: { server_version: "7.0.2" } }) },
  HELLO,
  { match: `git -C ${CHECKOUT} rev-parse HEAD`, stdout: `${NEW}\n` },
  { match: `merge-base --is-ancestor ${OLD} ${NEW}`, code: ancestor === 0 ? 1 : 0 },
  { match: `merge-base --is-ancestor ${NEW} ${OLD}`, code: ancestor },
  { match: "hc --version", stdout: `hc ${HC_MIN_VERSION}\n` },
  { match: "'forge-host' 'team' 'status' '--json'", stdout: ROWS },
  { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) },
  { match: "'forge-host' 'image' 'commit'", stdout: `${OLD}\n` },
  { match: "log -1 --format=%H -- host/ansible/image.yml", stdout: `${OLD}\n` },
];
// What the host's converge prints when it is asked to announce its phases.
const PHASES = ["orchestrator-control", "executors", "pilot"]
  .flatMap((p) => [convergeMark("begin", p as "pilot"), convergeMark("end", p as "pilot")]).join("\n");
const CONVERGE: ExecRule = { match: "'team' 'converge'", stdout: `Updating agent-control...\n${PHASES}\nStarted the Pilot's session.\n` };
const run = (ctx: FakeContext, o: { stepsFile?: string; force?: boolean; answers?: string[] } = {}) =>
  cmdUpdate(ctx, { checkout: CHECKOUT, now: () => NOW, ...o });
const converges = (ctx: FakeContext) => ctx.attachCalls.filter((a) => a.argv.join(" ").includes("'team' 'converge'"));
const stepsOf = (file: string) => readSteps(readFileSync(file, "utf8"), "update");

test("a finished update announces its five steps, and the host's phases come from its announced lines only", async () => {
  host();
  const file = join(home, "steps.log");
  const ctx = fakeContext({ rules: rules(), attachRules: [CONVERGE] });
  assert.equal(await run(ctx, { stepsFile: file }), 0);
  const r = stepsOf(file);
  assert.deepEqual(r.steps.map((s) => s.status), ["done", "done", "done", "done", "done"]);
  assert.equal(r.rejected, 0);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(converges(ctx)[0].argv.join(" ").endsWith("'forge-host' 'team' 'converge' '--announce-steps'"));
  // The announcements are taken out of what the human reads: the terminal says what it said.
  assert.ok(!ctx.out_lines.some((l) => l.startsWith("@@forge-step")), ctx.out_lines.join("\n"));
  assert.ok(ctx.out_lines.includes("Updating agent-control..."));
});

test("without the option the call and the output are what they were: no flag, no pipe, no file", async () => {
  host();
  const plain = fakeContext({ rules: rules(), attachRules: [CONVERGE] });
  assert.equal(await run(plain), 0);
  assert.equal(converges(plain)[0].argv.join(" ").includes("announce"), false);
  assert.equal(converges(plain)[0].opts, undefined);
  assert.deepEqual(plain.err_lines, []);
  // The same run with the option says the same to the human, line for line.
  host();
  const withFile = fakeContext({ rules: rules(), attachRules: [CONVERGE] });
  assert.equal(await run(withFile, { stepsFile: join(home, "steps.log") }), 0);
  const human = (c: FakeContext) => c.out_lines.filter((l) => !l.startsWith("@@forge-step"));
  assert.deepEqual(human(withFile), human(plain));
  assert.deepEqual(withFile.err_lines, plain.err_lines);
});

test("a deploy that fails is the step that failed; the ones after it are not announced", async () => {
  host();
  const file = join(home, "steps.log");
  const ctx = fakeContext({ rules: rules(), attachRules: [{ match: "ansible-playbook", code: 2 }] });
  await assert.rejects(run(ctx, { stepsFile: file }), Error);
  assert.deepEqual(stepsOf(file).steps.map((s) => s.status), ["done", "failed", "pending", "pending", "pending"]);
});

test("a converge that stops in its executors phase fails that phase and leaves the Pilot pending", async () => {
  host();
  const file = join(home, "steps.log");
  const lines = [convergeMark("begin", "orchestrator-control"), convergeMark("end", "orchestrator-control"), convergeMark("begin", "executors"), convergeMark("fail", "executors")];
  const ctx = fakeContext({ rules: rules(), attachRules: [{ match: "'team' 'converge'", stdout: `${lines.join("\n")}\n`, code: 1 }] });
  assert.equal(await run(ctx, { stepsFile: file }), 1);
  assert.deepEqual(stepsOf(file).steps.map((s) => s.status), ["done", "done", "done", "failed", "pending"]);
});

test("a refusal in the check is the verify step that failed, with nothing deployed", async () => {
  host();
  const file = join(home, "steps.log");
  const ctx = fakeContext({ rules: rules(0) });
  assert.equal(await run(ctx, { stepsFile: file }), 1);
  assert.deepEqual(stepsOf(file).steps.map((s) => s.status), ["failed", "pending", "pending", "pending", "pending"]);
  assert.deepEqual(ctx.attachCalls, []);
});

test("a steps file that is not an absolute path, or is a directory, is refused before anything runs", async () => {
  host();
  for (const bad of ["steps.log", home]) {
    const ctx = fakeContext({ rules: rules() });
    await assert.rejects(run(ctx, { stepsFile: bad }), /--steps-file/);
    assert.deepEqual(ctx.calls, []);
  }
});

// The answers given in advance: a closed list, one question each, never --force blind.
test("an answer given in advance for the question that is asked deploys without --force and without asking", async () => {
  host();
  const ctx = fakeContext({ rules: rules(0), tty: false });
  assert.equal(await run(ctx, { answers: ["go-back-or-diverge"] }), 0);
  assert.ok(ctx.attachCalls.some((a) => a.argv[0] === "ansible-playbook"));
  assert.equal(ctx.err_lines.some((l) => l.includes("[y/N]")), false, "nothing was asked");
  assert.equal(loadHosts()[0].deployed, NEW);
});

test("an answer for another question does not open this one: the checkout older than the host is refused", async () => {
  host();
  const ctx = fakeContext({ rules: rules(0), tty: false });
  assert.equal(await run(ctx, { answers: ["deploy-without-version"] }), 1);
  assert.deepEqual(ctx.attachCalls, []);
});

test("a value outside the list is refused before anything runs", async () => {
  host();
  const ctx = fakeContext({ rules: rules(0), tty: false });
  await assert.rejects(run(ctx, { answers: ["yes"] }), /--answer takes one of/);
  assert.deepEqual(ctx.calls, []);
});

test("--force without a terminal and without an answer gets no answer to its question, and refuses", async () => {
  host();
  const ctx = fakeContext({ rules: rules(0), tty: false });
  assert.equal(await run(ctx, { force: true }), 1);
  assert.deepEqual(ctx.attachCalls, []);
  assert.ok(ctx.out_lines.some((l) => l.includes("Nothing was deployed")));
});

// The list of the steps a program may read is the command's own list: a step added to one and not the other would never be announced.
test("the install steps a file announces are the install steps of the command", () => {
  assert.deepEqual([...INSTALL_STEP_IDS], INSTALL_STEPS);
});
