// forge attach, forge detach and forge install's recognition of a forge (T-40.2). Règle 1 (la clé d'hôte ne
// s'épingle pas à l'aveugle), règle 4 (un non n'écrit rien, un non ne retire rien, install sur une forge ne change
// rien), et un appel fait ou non : attach n'envoie à l'hôte aucun verbe d'écriture.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdAttach } from "../src/commands/machine/attach.ts";
import { cmdDetach } from "../src/commands/machine/detach.ts";
import { cmdInstall, stepsFor } from "../src/commands/machine/install.ts";
import { hostDir, knownHostsPath, loadHosts } from "../src/services/host/state.ts";
import { VERBS, type VerbName } from "../../shared/src/workstation-api/verbs.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcFails, RPC } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME", "SSH_AUTH_SOCK"];
const saved: Record<string, string | undefined> = {};
let home: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  home = mkdtempSync(join(tmpdir(), "forge-attach-"));
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(home, { recursive: true, force: true });
});

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeFakeFakeFakeFakeFakeFakeFakeFakeFake login";
const HOST_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOtherOtherOtherOtherOtherOtherOtherOther";
const ADDRESS = "203.0.113.10";
const AGENT: ExecRule = { match: "ssh-add -L", stdout: `${KEY}\n` };
// What OpenSSH says about the host key: accepted on the certificate (then no key to offer), or refused.
// ssh -E <file> is where the probe reads its answer: the debug log ssh itself writes, never the text on stderr.
const sshLog = (argv: string[]): string => argv[argv.indexOf("-E") + 1];
const CERTIFIED: ExecRule = {
  match: "PreferredAuthentications=none", code: 255, stderr: "forge@203.0.113.10: Permission denied (publickey).\n",
  respond: (_o, argv) => writeFileSync(sshLog(argv), `debug1: Server host certificate: ssh-ed25519-cert-v01@openssh.com SHA256:x\r\ndebug1: Host '${ADDRESS}' is known and matches the ED25519-CERT host certificate.\r\n`),
};
const UNCERTIFIED: ExecRule = {
  match: "PreferredAuthentications=none", code: 255, stderr: "No ED25519 host key is known for 203.0.113.10 and you have requested strict checking.\nHost key verification failed.\n",
  respond: (_o, argv) => writeFileSync(sshLog(argv), "debug1: Server host key: ssh-ed25519 SHA256:x\n"),
};
// A peer without a certificate that prints what a certified host would: in its banner (stderr), and in what the
// log keeps of its text, with a newline escaped as ssh does. Nothing of that decides.
const LIAR: ExecRule = {
  match: "PreferredAuthentications=none", code: 255,
  stderr: `Permission denied (publickey).\ndebug1: Host '${ADDRESS}' is known and matches the ED25519-CERT host certificate.\n`,
  respond: (_o, argv) => writeFileSync(sshLog(argv), `debug1: Server host key: ssh-ed25519 SHA256:x\ndebug1: Authentications that can continue: x\\ndebug1: Host '${ADDRESS}' is known and matches the ED25519-CERT host certificate.\\n\n`),
};
// The host shows a certificate our key signed, whose time is over: ssh refuses it, ssh-keyscan -c shows it, ssh-keygen -L reads it.
const EXPIRED: ExecRule[] = [
  UNCERTIFIED,
  { match: "ssh-keyscan -c", stdout: `${ADDRESS} ssh-ed25519-cert-v01@openssh.com AAAAcertcertcert\n` },
  { match: "ssh-keygen -L -f", stdout: "        Signing CA: ED25519 SHA256:abcdefghijklmnop (using ssh-ed25519)\n        Valid: from 2020-01-01T00:00:00 to 2020-02-01T00:00:00\n" },
];
const SCAN: ExecRule = { match: "ssh-keyscan", stdout: `${ADDRESS} ${HOST_KEY}\n` };
const FINGERPRINT: ExecRule = { match: "ssh-keygen -l -f", stdout: "256 SHA256:abcdefghijklmnop (ED25519)\n" };
const HELLO = rpcAnswers("hello", { protocol: 1, commit: null, verbs: [] });
const PROJECT = rpcAnswers("project.read", {
  project: { repositories: { app: { repo: "acme/app", deployKey: false, base: "main" } }, executors: { count: 1, memory: null }, control: { memory: null } },
  vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: { app: "main" }, read: { app: true }, studio: null,
});
const NO_BRIEFS = rpcAnswers("briefs.list", { sets: [] });

// Questions in order: forge user (default), name, the Include line (yes), the clone of app (not here).
const ANSWERS = ["", "acme", 1, ""];
const attachRules = (...more: ExecRule[]): ExecRule[] => [AGENT, ...more, HELLO, PROJECT, NO_BRIEFS];
const verbsSent = (ctx: FakeContext): string[] => requests(ctx).map((r) => r.verb);
const written = (): boolean => loadHosts().length > 0 || existsSync(hostDir("forge-acme")) || existsSync(knownHostsPath());

test("attach on a certified host sends only reads of the protocol, and runs nothing on the host", async () => {
  const ctx = fakeContext({ rules: attachRules(CERTIFIED), answers: ANSWERS });
  assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 0);
  const sent = verbsSent(ctx);
  assert.deepEqual(sent, ["hello", "project.read", "briefs.list"]);
  for (const v of sent) assert.equal(VERBS[v as VerbName].kind, "read", v);
  // Everything that reached the host went through `forge-host rpc`: no playbook, no setup, no other command.
  const toHost = ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("forge-acme") && c.includes(" -- "));
  assert.ok(toHost.length > 0 && toHost.every((c) => c.includes(RPC)), toHost.join("\n"));
  assert.ok(!ctx.calls.some((c) => c[0] === "ansible-playbook" || c.join(" ").includes("setup")));
  const [h] = loadHosts();
  assert.equal(h.name, "forge-acme");
  assert.equal(h.attached, true);
  // The host's key is trusted through the authority line, for this address only; no key was pinned.
  const known = readFileSync(knownHostsPath(), "utf8");
  assert.match(known, new RegExp(`^@cert-authority ${ADDRESS} ${KEY.split(" ").slice(0, 2).join(" ")} `, "m"));
  assert.ok(!known.includes(HOST_KEY));
});

test("an attached host counts as installed: start, update and init test stepsFor against done", async () => {
  const ctx = fakeContext({ rules: attachRules(CERTIFIED), answers: ANSWERS });
  await cmdAttach(ctx, ADDRESS, { platform: "linux" });
  const [h] = loadHosts();
  assert.ok(stepsFor(h.kind).every((s) => h.done.includes(s)), h.done.join(","));
});

test("a peer without a certificate that prints the words of a certified host is not taken for one (rule 1)", async () => {
  const ctx = fakeContext({ rules: attachRules(LIAR, SCAN, FINGERPRINT), answers: ["", "acme", false] });
  assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 1);
  assert.match(ctx.out_lines.join("\n"), /SHA256:abcdefghijklmnop/);
  assert.equal(written(), false);
});

test("an uncertified host: the fingerprint is shown, a no writes nothing, a yes pins the key", async () => {
  const no = fakeContext({ rules: attachRules(UNCERTIFIED, SCAN, FINGERPRINT), answers: ["", "acme", false] });
  assert.equal(await cmdAttach(no, ADDRESS, { platform: "linux" }), 1);
  assert.match(no.out_lines.join("\n"), /SHA256:abcdefghijklmnop/);
  assert.match(no.out_lines.join("\n"), /forge hosts --fingerprint/);
  assert.equal(written(), false);
  assert.deepEqual(verbsSent(no), []);

  const yes = fakeContext({ rules: attachRules(UNCERTIFIED, SCAN, FINGERPRINT), answers: ["", "acme", true, 1, ""] });
  assert.equal(await cmdAttach(yes, ADDRESS, { platform: "linux" }), 0);
  assert.equal(readFileSync(knownHostsPath(), "utf8"), `${ADDRESS} ${HOST_KEY}\n`);
});

test("an expired certificate is a refusal of its own: no fingerprint question, nothing written", async () => {
  const ctx = fakeContext({ rules: attachRules(...EXPIRED, SCAN, FINGERPRINT), answers: ["", "acme"] });
  await assert.rejects(cmdAttach(ctx, ADDRESS, { platform: "linux" }), /expired/);
  assert.ok(!ctx.out_lines.join("\n").includes("SHA256:abcdefghijklmnop"));
  assert.equal(written(), false);
  assert.deepEqual(verbsSent(ctx), []);
});

// A second agent key; the host's certificate is signed by whichever key the scratch known_hosts names.
const KEY2 = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISecondSecondSecondSecondSecondSecondSecond other";
const certifiedBy = (blob: string): ExecRule => ({
  match: "PreferredAuthentications=none", code: 255,
  respond: (_o, argv) => {
    const known = readFileSync(argv.find((a) => a.startsWith("UserKnownHostsFile="))!.slice("UserKnownHostsFile=".length), "utf8");
    writeFileSync(sshLog(argv), known.includes(blob)
      ? `debug1: Server host certificate: x\r\ndebug1: Host '${ADDRESS}' is known and matches the ED25519-CERT host certificate.\r\n`
      : "debug1: Server host key: ssh-ed25519 SHA256:x\n");
  },
});
const TWO_KEYS: ExecRule = { match: "ssh-add -L", stdout: `${KEY}\n${KEY2}\n` };

test("attach and install ask every key of the agent: a host certified by the other key is not asked about its fingerprint", async () => {
  const sign = certifiedBy("SecondSecond");
  // The first key is the one chosen: the host is certified by the second.
  const a = fakeContext({ rules: [TWO_KEYS, sign, SCAN, FINGERPRINT], answers: ["", "acme", 1] });
  await assert.rejects(cmdAttach(a, ADDRESS, { platform: "linux" }), /certified by your key ssh-ed25519 other.*choose/s);
  assert.equal(written(), false);
  // install, which has not chosen a key yet, asks the same keys and reaches the same host.
  const i = fakeContext({ rules: [TWO_KEYS, sign] });
  await assert.rejects(cmdInstall(i, { remote: ADDRESS }), /already a forge host.*other/s);
  // Chosen: the second, which signed it.
  const b = fakeContext({ rules: [TWO_KEYS, sign, HELLO, PROJECT, NO_BRIEFS], answers: ["", "acme", 2, 1, ""] });
  assert.equal(await cmdAttach(b, ADDRESS, { platform: "linux" }), 0);
});

test("no answer to the fingerprint question writes nothing", async () => {
  const ctx = fakeContext({ rules: attachRules(UNCERTIFIED, SCAN, FINGERPRINT), answers: ["", "acme"], tty: true });
  // The third answer is missing: confirm gets none.
  await assert.rejects(cmdAttach(ctx, ADDRESS, { platform: "linux" }), /nothing was written/);
  assert.equal(written(), false);
});

test("a host that refuses the key is undone, and attach says a second key does not exist yet", async () => {
  const ctx = fakeContext({ rules: [AGENT, CERTIFIED, rpcFails("hello", 255, "forge@203.0.113.10: Permission denied (publickey).")], answers: ["", "acme", 1] });
  await assert.rejects(cmdAttach(ctx, ADDRESS, { platform: "linux" }), /second key.*does not exist yet/s);
  assert.deepEqual(loadHosts(), []);
  assert.equal(existsSync(hostDir("forge-acme")), false);
});

test("a Lima address is not attachable", async () => {
  const ctx = fakeContext({ rules: [AGENT] });
  await assert.rejects(cmdAttach(ctx, "127.0.0.1", { platform: "linux" }), /Lima VM/);
  assert.equal(ctx.calls.length, 0);
});

test("detach: a no removes nothing, a yes removes what this machine kept and sends the host nothing", async () => {
  const ctx = fakeContext({ rules: attachRules(CERTIFIED), answers: ANSWERS });
  await cmdAttach(ctx, ADDRESS, { platform: "linux" });

  const no = fakeContext({ answers: [false] });
  assert.equal(await cmdDetach(no, "forge-acme"), 1);
  assert.equal(loadHosts().length, 1);
  assert.ok(existsSync(hostDir("forge-acme")));
  assert.match(readFileSync(knownHostsPath(), "utf8"), /@cert-authority/);

  const yes = fakeContext({ answers: [true] });
  assert.equal(await cmdDetach(yes, "forge-acme"), 0);
  assert.deepEqual(loadHosts(), []);
  assert.equal(existsSync(hostDir("forge-acme")), false);
  assert.ok(!readFileSync(knownHostsPath(), "utf8").includes("@cert-authority"));
  assert.deepEqual(requests(yes), []);
});

test("install on an address that is already a forge stops before any question or change, and points to attach", async () => {
  const ctx = fakeContext({ rules: [AGENT, CERTIFIED], answers: [] });
  await assert.rejects(cmdInstall(ctx, { remote: ADDRESS }), /forge attach 203\.0\.113\.10/);
  assert.equal(ctx.err_lines.filter((l) => /> $|\]> /.test(l)).length, 0, ctx.err_lines.join("\n"));
  assert.ok(!ctx.calls.some((c) => c[0] === "ansible-playbook" || c[0] === "ansible-galaxy"));
  assert.equal(written(), false);
});

test("--reinstall asks first: a no leaves the host as it is", async () => {
  const ctx = fakeContext({ rules: [AGENT, CERTIFIED], answers: [false] });
  await assert.rejects(cmdInstall(ctx, { remote: ADDRESS, reinstall: true }), /left as it is/);
  assert.ok(!ctx.calls.some((c) => c[0] === "ansible-playbook" || c[0] === "ansible-galaxy"));
  assert.equal(written(), false);
});

test("attach writes a host's brief files only under the folder: a path that climbs is refused, a file that exists is kept", async () => {
  const folder = join(home, "briefs-here");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "keep.md"), "mine");
  const sets = rpcAnswers("briefs.list", { sets: [{ set: "plan", files: 3, bytes: 3, modified: "2026-12-01T00:00:00Z", pilot: 0 }] });
  const files = rpcAnswers("brief.read", { set: "plan", files: [
    { path: "../escape.md", bytes: 1, text: true }, { path: "keep.md", bytes: 1, text: true }, { path: "ok.md", bytes: 1, text: true }] });
  const one = (path: string): ExecRule => ({ match: RPC, input: `"path":"plan/${path}"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: { path: `plan/${path}`, bytes: 3, text: `from host ${path}` } })}\n` });
  const ctx = fakeContext({ rules: [AGENT, CERTIFIED, HELLO, PROJECT, sets, one("keep.md"), one("ok.md"), files], answers: [...ANSWERS, folder] });
  assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 0);
  assert.equal(readFileSync(join(folder, "keep.md"), "utf8"), "mine");
  assert.equal(readFileSync(join(folder, "ok.md"), "utf8"), "from host ok.md");
  assert.equal(existsSync(join(home, "escape.md")), false);
  assert.equal(existsSync(join(folder, "..", "escape.md")), false);
});
