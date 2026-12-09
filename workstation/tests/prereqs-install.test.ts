import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { installMissing, printPrerequisites } from "../src/services/install/prereqs-install.ts";
import { allPrerequisites } from "../src/services/install/prereqs.ts";

const PRESENT: ExecRule[] = [
  { match: "limactl --version", stdout: "limactl version 2.1.2\n" },
  { match: "ansible-playbook --version", stdout: "ansible-playbook [core 2.20.1]\n" },
  { match: "ansible-galaxy --version", stdout: "ansible-galaxy [core 2.20.1]\n" },
  { match: "git --version", stdout: "git version 2.50.0\n" },
  { match: "ssh -V", stderr: "OpenSSH_10.0p2\n" },
  { match: "ssh -G github.com", stdout: "hostname github.com\n" },
  { match: "ssh-add -L", stdout: "ssh-ed25519 AAAA key@laptop\n" },
  { match: "hc --version", stdout: "hc 0.1.30\n" },
  { match: "gh --version", stdout: "gh version 2.80.0\n" },
  { match: "gh auth status", stdout: "" },
  { match: "gh stack --help", stdout: "" },
  { match: "claude --version", stdout: "2.1.0 (Claude Code)\n" },
];
const missing = (...m: string[]): ExecRule[] => [...m.map((match) => ({ match, code: 127 })), ...PRESENT];
// A question asked through the fake prompt: its label then `> [a | b]`.
const questions = (lines: string[]) => lines.filter((l) => /> \[.*\]$/.test(l));

test("the table has a line per tool, its state and versions", async () => {
  const ctx = fakeContext({ rules: missing("limactl --version") });
  printPrerequisites(ctx, await allPrerequisites(ctx, "lima", "darwin"));
  const text = ctx.err_lines.join("\n");
  assert.match(text, /limactl[^\n]*missing[^\n]*2\.1\.2/);
  assert.match(text, /git[^\n]*present[^\n]*2\.50\.0/);
  assert.match(text, /gh-stack[^\n]*optional/);
});

test("with Homebrew, two missing formulae are one question showing the command; no runs nothing", async () => {
  const ctx = fakeContext({
    rules: [{ match: "brew --version", stdout: "Homebrew 4.6.0\n" }, ...missing("limactl --version", "gh --version", "gh auth status")],
    answers: [2, 2],
  });
  await installMissing(ctx, await allPrerequisites(ctx, "lima", "darwin"), "lima", "darwin");
  const asked = questions(ctx.err_lines).filter((l) => /brew install/.test(l));
  assert.equal(asked.length, 1, ctx.err_lines.join("\n"));
  assert.match(asked[0], /brew install lima gh/);
  assert.ok(!ctx.calls.some((c) => c[0] === "brew" && c[1] === "install"));
});

test("a missing terminal-browser is offered through Homebrew", async () => {
  const ctx = fakeContext({ rules: [{ match: "brew --version", stdout: "Homebrew 4.6.0\n" }, ...missing("command -v terminal-browser")], answers: [2] });
  await installMissing(ctx, await allPrerequisites(ctx, "lima", "darwin"), "lima", "darwin");
  assert.match(questions(ctx.err_lines).join("\n"), /brew install terminal-browser/);
});

test("a yes runs brew install with the formulae, then checks again", async () => {
  let installed = false;
  const rules: ExecRule[] = [
    { match: "brew --version", stdout: "Homebrew 4.6.0\n" },
    { match: "limactl --version", get code() { return installed ? 0 : 127; }, get stdout() { return installed ? "limactl version 2.1.2\n" : ""; } } as ExecRule,
    ...PRESENT,
  ];
  const ctx = fakeContext({ rules, answers: [1] });
  const attach = ctx.attach;
  ctx.attach = async (argv, o) => { if (argv[0] === "brew") installed = true; return attach(argv, o); };
  const end = await installMissing(ctx, await allPrerequisites(ctx, "lima", "darwin"), "lima", "darwin");
  assert.ok(ctx.calls.some((c) => c.join(" ") === "brew install lima"), JSON.stringify(ctx.calls));
  assert.equal(end.find((p) => p.id === "lima")!.state, "present");
});

test("a gh not logged in gives its manual text and is checked again after check again", async () => {
  let logged = false;
  const rules: ExecRule[] = [
    { match: "brew --version", code: 127 },
    { match: "gh auth status", get code() { return logged ? 0 : 1; } } as ExecRule,
    ...PRESENT,
  ];
  const ctx = fakeContext({ rules, answers: [1] });
  const pick = ctx.prompt.pick;
  ctx.prompt.pick = async (label, items) => { logged = true; return pick(label, items); };
  const end = await installMissing(ctx, await allPrerequisites(ctx, "remote", "darwin"), "remote", "darwin");
  const text = ctx.err_lines.join("\n");
  assert.match(text, /gh auth login/);
  assert.match(text, /check again \| stop/);
  assert.equal(end.find((p) => p.id === "gh-auth")!.state, "present");
  assert.equal(ctx.calls.filter((c) => c.join(" ").startsWith("gh auth status")).length, 2);
});

test("stop returns the list as it is", async () => {
  const ctx = fakeContext({ rules: [{ match: "brew --version", code: 127 }, ...missing("claude --version")], answers: [2] });
  const end = await installMissing(ctx, await allPrerequisites(ctx, "remote", "darwin"), "remote", "darwin");
  assert.equal(end.find((p) => p.id === "claude")!.state, "missing");
});

test("without Homebrew nothing is run and the commands are printed", async () => {
  const ctx = fakeContext({ rules: [{ match: "brew --version", code: 127 }, ...missing("limactl --version", "ansible-playbook --version")], answers: [2] });
  await installMissing(ctx, await allPrerequisites(ctx, "lima", "linux"), "lima", "linux");
  const text = ctx.err_lines.join("\n");
  assert.match(text, /pipx install ansible-core/);
  assert.match(text, /lima-vm\/lima\/releases/);
  assert.equal(ctx.attachCalls.length, 0);
});

test("without a terminal nothing is asked and nothing is run", async () => {
  const ctx = fakeContext({ tty: false, rules: [{ match: "brew --version", stdout: "Homebrew 4.6.0\n" }, ...missing("limactl --version")] });
  const end = await installMissing(ctx, await allPrerequisites(ctx, "lima", "darwin"), "lima", "darwin");
  assert.equal(ctx.attachCalls.length, 0);
  assert.equal(end.find((p) => p.id === "lima")!.state, "missing");
});

test("a missing optional gh-stack alone asks nothing", async () => {
  const ctx = fakeContext({ rules: [{ match: "brew --version", stdout: "Homebrew\n" }, ...missing("gh stack --help")] });
  await installMissing(ctx, await allPrerequisites(ctx, "lima", "darwin"), "lima", "darwin");
  assert.equal(questions(ctx.err_lines).length, 0, ctx.err_lines.join("\n"));
  assert.match(ctx.err_lines.join("\n"), /gh extension install github\/gh-stack/);
});
