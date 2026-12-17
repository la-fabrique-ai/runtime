import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { allPrerequisites, checkPrerequisites } from "../src/services/install/prereqs.ts";

const GOOD: ExecRule[] = [
  { match: "limactl --version", stdout: "limactl version 2.1.2\n" },
  { match: "ansible-playbook --version", stdout: "ansible-playbook [core 2.20.1]\n  config file = None\n" },
  { match: "ansible-galaxy --version", stdout: "ansible-galaxy [core 2.20.1]\n" },
  { match: "herdr --version", stdout: "herdr 0.5.0\n" },
  { match: "git --version", stdout: "git version 2.50.0\n" },
  { match: "ssh -V", stderr: "OpenSSH_10.0p2, OpenSSL 3.5.0\n" },
];

// Remplace la règle de `match` (les règles sont à première correspondance).
const with_ = (match: string, over: Omit<ExecRule, "match">): ExecRule[] =>
  GOOD.map((r) => (r.match === match ? { match, ...over } : r));

async function problem(rules: ExecRule[], kind: "lima" | "remote" | "cloud", platform: string): Promise<string> {
  const ctx = fakeContext({ rules });
  try {
    await checkPrerequisites(ctx, kind, platform as NodeJS.Platform);
  } catch (e) {
    assert.ok(e instanceof ForgeError);
    return e.message;
  }
  assert.fail("expected a ForgeError");
}

test("all prerequisites present resolves", async () => {
  await checkPrerequisites(fakeContext({ rules: GOOD }), "lima", "darwin");
});

test("an old limactl names the version found and the floor", async () => {
  const msg = await problem(with_("limactl --version", { stdout: "limactl version 2.0.3\n" }), "lima", "darwin");
  assert.match(msg, /2\.0\.3/);
  assert.match(msg, /2\.1\.2/);
});

test("versions compare numerically per component", async () => {
  await checkPrerequisites(fakeContext({ rules: with_("limactl --version", { stdout: "limactl version 2.10.0\n" }) }), "lima", "darwin");
});

test("ansible core 2.19.1 is too old", async () => {
  const msg = await problem(with_("ansible-playbook --version", { stdout: "ansible-playbook [core 2.19.1]\n" }), "remote", "darwin");
  assert.match(msg, /2\.19\.1/);
  assert.match(msg, /2\.20/);
});

// herdr is a cloud host's prerequisite only: forge cloud start opens its agent in it.
test("missing herdr for a cloud host on darwin suggests brew install herdr", async () => {
  const msg = await problem(CLOUD.map((r) => (r.match === "herdr --version" ? { match: r.match, code: 127 } : r)), "cloud", "darwin");
  assert.match(msg, /brew install herdr/);
  assert.doesNotMatch(msg, /brew install .*(lima|ansible)/);
});

test("the remote kind never runs limactl", async () => {
  const ctx = fakeContext({ rules: GOOD });
  await checkPrerequisites(ctx, "remote", "darwin");
  assert.ok(!ctx.calls.some((c) => c[0] === "limactl"));
});

test("a missing git is reported without an install line", async () => {
  const msg = await problem(with_("git --version", { code: 127 }), "remote", "darwin");
  assert.match(msg, /git/);
});

test("two problems are both listed", async () => {
  const rules = with_("git --version", { code: 127 }).map((r) =>
    r.match === "ssh -V" ? { match: r.match, code: 127 } : r);
  const msg = await problem(rules, "remote", "darwin");
  assert.match(msg, /git/);
  assert.match(msg, /ssh/);
});

const CLOUD: ExecRule[] = [
  ...GOOD,
  { match: "tofu version", stdout: "OpenTofu v1.13.9\non darwin_arm64\n" },
  { match: "aws --version", stdout: "aws-cli/2.27.3 Python/3.13 Darwin/25 exe/arm64\n" },
];

test("the cloud kind asks for tofu and aws, never limactl", async () => {
  const ctx = fakeContext({ rules: CLOUD });
  await checkPrerequisites(ctx, "cloud", "darwin");
  assert.ok(ctx.calls.some((c) => c[0] === "tofu"));
  assert.ok(ctx.calls.some((c) => c[0] === "aws"));
  assert.ok(!ctx.calls.some((c) => c[0] === "limactl"));
});

test("cloud: a missing tofu and aws share the darwin brew line", async () => {
  const rules = CLOUD.map((r) => (r.match === "tofu version" || r.match === "aws --version" ? { match: r.match, code: 127 } : r));
  const msg = await problem(rules, "cloud", "darwin");
  assert.match(msg, /brew install opentofu awscli/);
});

test("cloud: tofu older than 1.10.0 and aws-cli v1 are refused", async () => {
  const old = CLOUD.map((r) => (r.match === "tofu version" ? { match: r.match, stdout: "OpenTofu v1.9.2\n" } : r));
  assert.match(await problem(old, "cloud", "linux"), /1\.9\.2[^]*1\.10\.0/);
  const v1 = CLOUD.map((r) => (r.match === "aws --version" ? { match: r.match, stdout: "aws-cli/1.32.0 Python/3.9\n" } : r));
  assert.match(await problem(v1, "cloud", "linux"), /AWS CLI/);
});

// The terminal interface left the laptop (decision 59): herdr is no prerequisite.
test("a machine without herdr passes the prerequisites", async () => {
  await checkPrerequisites(fakeContext({ rules: with_("herdr --version", { code: 127 }) }), "lima", "darwin");
});

// forge install keeps its own list: neither gh nor claude stops it.
test("checkPrerequisites runs neither gh nor claude", async () => {
  const ctx = fakeContext({ rules: GOOD });
  await checkPrerequisites(ctx, "lima", "darwin");
  assert.ok(!ctx.calls.some((c) => c[0] === "gh" || c[0] === "claude" || c[0] === "hc"), JSON.stringify(ctx.calls));
});

// Every prerequisite of a first install, listed at once (decision 54).
const ALL: ExecRule[] = [
  ...GOOD,
  { match: "ssh -G github.com", stdout: "hostname github.com\n" },
  { match: "ssh-add -L", stdout: "ssh-ed25519 AAAA key@laptop\n" },
  { match: "hc --version", stdout: "hc 0.1.30\n" },
  { match: "gh --version", stdout: "gh version 2.80.0 (2026-10-01)\n" },
  { match: "gh auth status", stdout: "" },
  { match: "gh stack --help", code: 127 },
  { match: "claude --version", stdout: "2.1.0 (Claude Code)\n" },
  { match: "codex --version", stdout: "codex 0.58.0\n" },
  { match: "opencode --version", stdout: "opencode 1.0.0\n" },
];

test("allPrerequisites lists every tool with its state, gh-stack not required", async () => {
  const list = await allPrerequisites(fakeContext({ rules: ALL }), "lima", "darwin");
  const ids = list.map((p) => p.id);
  for (const id of ["git", "ssh", "ssh-key", "lima", "ansible-playbook", "ansible-galaxy", "hc", "gh", "gh-auth", "gh-stack", "claude", "codex", "opencode"]) {
    assert.ok(ids.includes(id), id);
  }
  const stack = list.find((p) => p.id === "gh-stack")!;
  assert.equal(stack.state, "missing");
  assert.equal(stack.required, false);
  // The default agent is claude: required; the other two CLIs are optional.
  assert.ok(list.filter((p) => !["gh-stack", "codex", "opencode"].includes(p.id)).every((p) => p.state === "present" && p.required), JSON.stringify(list));
  assert.equal(list.find((p) => p.id === "claude")!.required, true);
  assert.equal(list.find((p) => p.id === "codex")!.required, false);
  assert.equal(list.find((p) => p.id === "opencode")!.required, false);
  assert.equal(list.find((p) => p.id === "lima")!.found, "2.1.2");
  assert.equal(list.find((p) => p.id === "lima")!.needs, "2.1.2");
});

// The agent chosen by forge init drives which CLI is required (spec
// 2026-12-14-opencode-first-init-design, §6.2).
test("with agent=opencode, opencode is required and claude and codex optional", async () => {
  const list = await allPrerequisites(fakeContext({ rules: ALL }), "lima", "darwin", "opencode");
  assert.equal(list.find((p) => p.id === "opencode")!.required, true);
  assert.equal(list.find((p) => p.id === "opencode")!.state, "present");
  assert.equal(list.find((p) => p.id === "claude")!.required, false);
  assert.equal(list.find((p) => p.id === "codex")!.required, false);
  assert.equal(list.find((p) => p.id === "opencode")!.manual, "OpenCode: https://opencode.ai");
});

test("with agent=codex, the codex binary is required: the install offers codex login --with-api-key, which needs it", async () => {
  const list = await allPrerequisites(fakeContext({ rules: ALL }), "lima", "darwin", "codex");
  assert.equal(list.find((p) => p.id === "codex")!.required, true);
  assert.equal(list.find((p) => p.id === "codex")!.state, "present");
  assert.equal(list.find((p) => p.id === "claude")!.required, false);
  assert.equal(list.find((p) => p.id === "opencode")!.required, false);
  // A missing codex binary then stops the tools step.
  const missing = await allPrerequisites(fakeContext({ rules: [{ match: "codex --version", code: 127 }, ...ALL] }), "lima", "darwin", "codex");
  assert.equal(missing.find((p) => p.id === "codex")!.state, "missing");
  assert.equal(missing.find((p) => p.id === "codex")!.required, true);
});

test("a missing required agent CLI stops forge init's tools; a missing optional one does not", async () => {
  const noOpencode = ALL.map((r) => (r.match === "opencode --version" ? { match: r.match, code: 127 } : r));
  const list = await allPrerequisites(fakeContext({ rules: noOpencode }), "lima", "darwin", "opencode");
  const opencode = list.find((p) => p.id === "opencode")!;
  assert.equal(opencode.state, "missing");
  assert.equal(opencode.required, true);
  const claude = list.find((p) => p.id === "claude")!;
  assert.equal(claude.required, false);
});

test("allPrerequisites: an empty agent, an old hc and a gh not logged in", async () => {
  const rules: ExecRule[] = [
    { match: "ssh-add -L", code: 1 },
    { match: "hc --version", stdout: "hc 0.1.2\n" },
    { match: "gh auth status", code: 1 },
    ...ALL,
  ];
  const list = await allPrerequisites(fakeContext({ rules }), "remote", "linux");
  assert.equal(list.find((p) => p.id === "ssh-key")!.state, "missing");
  assert.equal(list.find((p) => p.id === "hc")!.state, "old");
  assert.equal(list.find((p) => p.id === "gh-auth")!.state, "missing");
  assert.ok(!list.some((p) => p.id === "lima"));
});

// Checking the key opens no connection to GitHub (each one is a key touch).
test("allPrerequisites never connects to GitHub", async () => {
  const ctx = fakeContext({ rules: ALL });
  await allPrerequisites(ctx, "lima", "darwin");
  assert.ok(!ctx.calls.some((c) => c[0] === "ssh" && c.some((a) => /git@github\.com/.test(a))), JSON.stringify(ctx.calls));
});

// forge needs its dependencies on the dev machine: pnpm installs them (host RPC, part 0).
test("allPrerequisites: a machine without pnpm is missing it, brew can install it", async () => {
  const list = await allPrerequisites(fakeContext({ rules: [{ match: "pnpm --version", code: 127 }, ...ALL] }), "lima", "darwin");
  const pnpm = list.find((p) => p.id === "pnpm");
  assert.ok(pnpm, JSON.stringify(list.map((p) => p.id)));
  assert.equal(pnpm.state, "missing");
  assert.equal(pnpm.required, true);
  assert.equal(pnpm.brew, "pnpm");
});
