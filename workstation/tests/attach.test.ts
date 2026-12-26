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
import { cmdInstall, INSTALL_STEPS } from "../src/commands/machine/install.ts";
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
const SCAN: ExecRule = { match: "ssh-keyscan", stdout: `${ADDRESS} ${HOST_KEY}\n` };
const FINGERPRINT: ExecRule = { match: "ssh-keygen -l -f", stdout: "256 SHA256:abcdefghijklmnop (ED25519)\n" };
// What the host shows and what forge reads of it: the certificate (ssh-keyscan -c), its fields (ssh-keygen -L, in the
// shape ssh-keygen prints, Key ID unescaped), and ssh's own refusal when the host does not hold the certified key.
// A decision rests on the certificate alone, never on ssh's log or on text the peer sends.
const listing = (o: { ca?: string; type?: string; principal?: string; valid?: string; keyId?: string } = {}): string =>
  `        Type: ssh-ed25519-cert-v01@openssh.com ${o.type ?? "host"} certificate\n        Public key: ED25519-CERT SHA256:x\n` +
  `        Signing CA: ED25519 ${o.ca ?? "SHA256:abcdefghijklmnop"} (using ssh-ed25519)\n        Key ID: "${o.keyId ?? "host"}"\n        Serial: 0\n` +
  `        Valid: ${o.valid ?? "forever"}\n        Principals: \n                ${o.principal ?? ADDRESS}\n        Critical Options: (none)\n`;
// OpenSSH 10 prints the certificate with no host column, after a "# host:port banner" comment line.
const CERT_LINE = "ssh-ed25519-cert-v01@openssh.com AAAAcertcertcert";
const showing = (o?: Parameters<typeof listing>[0], ssh: Partial<ExecRule> = { code: 255, stderr: "forge@203.0.113.10: Permission denied (publickey).\n" }): ExecRule[] => [
  FINGERPRINT,
  { match: "ssh-keyscan -c", stdout: `# ${ADDRESS}:22 SSH-2.0-OpenSSH_10.2p1\n${CERT_LINE}\n` },
  { match: "ssh-keygen -L -f", stdout: listing(o) },
  { match: "PreferredAuthentications=none", ...ssh },
];
const CERTIFIED = showing();
// Older ssh-keyscan puts the host first; both forms are read.
const CERTIFIED_WITH_HOST_COLUMN = [CERTIFIED[0]!, { ...CERTIFIED[1]!, stdout: `${ADDRESS} ${CERT_LINE}\n` }, ...CERTIFIED.slice(2)];
const UNCERTIFIED: ExecRule = { match: "ssh-keyscan -c", stdout: "" };
// A certificate of another authority whose Key ID carries lines that look like ssh's own, the proof included.
const OTHER_AUTHORITY = showing({
  ca: "SHA256:someoneelse", keyId: `x\n        Signing CA: ED25519 SHA256:abcdefghijklmnop (using ssh-ed25519)\n        Valid: forever\n        Principals:\n                ${ADDRESS}`,
});
const OTHER_HOST = showing({ principal: "198.51.100.7" });
const NOT_A_HOST_CERT = showing({ type: "user" });
// The host shows a certificate our key signed for this address, whose time is over.
const EXPIRED = showing({ valid: "from 2020-01-01T00:00:00 to 2020-02-01T00:00:00" });
// A certificate that is valid but shown by a peer that does not hold its key: ssh refuses the host itself.
const REPLAYED = showing(undefined, { code: 255, stderr: "No ED25519 host key is known for 203.0.113.10 and you have requested strict checking.\nHost key verification failed.\n" });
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

test("a certificate shown with a leading host column (older ssh-keyscan) is read too", async () => {
  const ctx = fakeContext({ rules: attachRules(...CERTIFIED_WITH_HOST_COLUMN), answers: ANSWERS });
  assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 0);
  assert.match(readFileSync(knownHostsPath(), "utf8"), /^@cert-authority /m);
});

test("attach on a certified host sends only reads of the protocol, and runs nothing on the host", async () => {
  const ctx = fakeContext({ rules: attachRules(...CERTIFIED), answers: ANSWERS });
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

test("a host with no project yet: attach ends cleanly and never asks briefs.list, which the host refuses without a project", async () => {
  const NO_PROJECT = rpcAnswers("project.read", { project: { repositories: {}, executors: { count: 1, memory: null }, control: { memory: null } }, vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: {}, read: {}, studio: null });
  const ctx = fakeContext({ rules: [AGENT, ...CERTIFIED, HELLO, NO_PROJECT], answers: ["", "acme", 1] });
  assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 0);
  assert.deepEqual(verbsSent(ctx), ["hello", "project.read"]);
  assert.equal(loadHosts()[0].name, "forge-acme");
});

test("an attached host counts as installed: start, update and init test INSTALL_STEPS against done", async () => {
  const ctx = fakeContext({ rules: attachRules(...CERTIFIED), answers: ANSWERS });
  await cmdAttach(ctx, ADDRESS, { platform: "linux" });
  const [h] = loadHosts();
  assert.ok(INSTALL_STEPS.every((s) => h.done.includes(s)), h.done.join(","));
});

// Règle 1 : un test par voie de refus. Aucune ne mène au oui de l'empreinte sans la question, aucune n'écrit.
for (const [name, rules] of [
  ["a certificate of another authority, whose Key ID carries the lines of a good one", OTHER_AUTHORITY],
  ["a certificate for another host (principal)", OTHER_HOST],
  ["a certificate that is not a host certificate", NOT_A_HOST_CERT],
  ["a valid certificate shown by a peer that does not hold its key", REPLAYED],
  ["a valid certificate whose host drops the second connection", showing(undefined, { code: 255, stderr: "Connection closed by 203.0.113.10 port 22\n" })],
] as const) {
  test(`${name} is not taken for ours (rule 1)`, async () => {
    const ctx = fakeContext({ rules: attachRules(...rules, SCAN), answers: ["", "acme", false] });
    assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 1);
    assert.match(ctx.out_lines.join("\n"), /SHA256:abcdefghijklmnop/);
    assert.equal(written(), false);
  });
}

test("an uncertified host: the fingerprint is shown, a no writes nothing, a yes pins the key", async () => {
  const no = fakeContext({ rules: attachRules(UNCERTIFIED, FINGERPRINT, SCAN), answers: ["", "acme", false] });
  assert.equal(await cmdAttach(no, ADDRESS, { platform: "linux" }), 1);
  assert.match(no.out_lines.join("\n"), /SHA256:abcdefghijklmnop/);
  assert.match(no.out_lines.join("\n"), /forge hosts --fingerprint/);
  assert.equal(written(), false);
  assert.deepEqual(verbsSent(no), []);

  const yes = fakeContext({ rules: attachRules(UNCERTIFIED, FINGERPRINT, SCAN), answers: ["", "acme", true, 1, ""] });
  assert.equal(await cmdAttach(yes, ADDRESS, { platform: "linux" }), 0);
  assert.equal(readFileSync(knownHostsPath(), "utf8"), `${ADDRESS} ${HOST_KEY}\n`);
});

test("an expired certificate is a refusal of its own: no fingerprint question, nothing written", async () => {
  const ctx = fakeContext({ rules: attachRules(...EXPIRED, SCAN), answers: ["", "acme"] });
  await assert.rejects(cmdAttach(ctx, ADDRESS, { platform: "linux" }), /expired/);
  assert.ok(!ctx.out_lines.join("\n").includes("SHA256:abcdefghijklmnop"));
  assert.equal(written(), false);
  assert.deepEqual(verbsSent(ctx), []);
});

// A second agent key; the host's certificate is signed by it, so the fingerprint of the authority is its own.
const KEY2 = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISecondSecondSecondSecondSecondSecondSecond other";
const TWO_KEYS: ExecRule = { match: "ssh-add -L", stdout: `${KEY}\n${KEY2}\n` };
const bySecond = (rules: ExecRule[]): FakeContext => {
  const ctx = fakeContext({ rules, answers: [] });
  const inner = ctx.exec;
  ctx.exec = async (argv, o) => {
    if (argv[0] === "ssh-keygen" && argv[1] === "-l" && argv[2] === "-f") {
      const second = readFileSync(argv[3], "utf8").includes("SecondSecond");
      return { code: 0, stdout: `256 ${second ? "SHA256:second" : "SHA256:abcdefghijklmnop"} (ED25519)\n`, stderr: "" };
    }
    return inner(argv, o);
  };
  return ctx;
};
const signedBySecond = (): ExecRule[] => [TWO_KEYS, ...showing({ ca: "SHA256:second" }).slice(1), SCAN, FINGERPRINT];

test("attach and install ask every key of the agent: a host certified by the other key is not asked about its fingerprint", async () => {
  // The first key is the one chosen: the host is certified by the second.
  const a = bySecond(signedBySecond()); a.prompt = fakeContext({ answers: ["", "acme", 1] }).prompt;
  await assert.rejects(cmdAttach(a, ADDRESS, { platform: "linux" }), /certified by your key ssh-ed25519 other.*choose/s);
  assert.equal(written(), false);
  // install, which has not chosen a key yet, asks the same keys and reaches the same host.
  const i = bySecond(signedBySecond());
  await assert.rejects(cmdInstall(i, { remote: ADDRESS }), /already a forge host.*other/s);
  // Chosen: the second, which signed it.
  const b = bySecond([...signedBySecond(), HELLO, PROJECT, NO_BRIEFS]); b.prompt = fakeContext({ answers: ["", "acme", 2, 1, ""] }).prompt;
  assert.equal(await cmdAttach(b, ADDRESS, { platform: "linux" }), 0);
});

test("no answer to the fingerprint question writes nothing", async () => {
  const ctx = fakeContext({ rules: attachRules(UNCERTIFIED, FINGERPRINT, SCAN), answers: ["", "acme"], tty: true });
  // The third answer is missing: confirm gets none.
  await assert.rejects(cmdAttach(ctx, ADDRESS, { platform: "linux" }), /nothing was written/);
  assert.equal(written(), false);
});

test("a host that refuses the key is undone, and attach says a second key does not exist yet", async () => {
  const ctx = fakeContext({ rules: [AGENT, ...CERTIFIED, rpcFails("hello", 255, "forge@203.0.113.10: Permission denied (publickey).")], answers: ["", "acme", 1] });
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
  const ctx = fakeContext({ rules: attachRules(...CERTIFIED), answers: ANSWERS });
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
  const ctx = fakeContext({ rules: [AGENT, ...CERTIFIED], answers: [] });
  await assert.rejects(cmdInstall(ctx, { remote: ADDRESS }), /forge attach 203\.0\.113\.10/);
  assert.equal(ctx.err_lines.filter((l) => /> $|\]> /.test(l)).length, 0, ctx.err_lines.join("\n"));
  assert.ok(!ctx.calls.some((c) => c[0] === "ansible-playbook" || c[0] === "ansible-galaxy"));
  assert.equal(written(), false);
});

test("--reinstall asks first: a no leaves the host as it is", async () => {
  const ctx = fakeContext({ rules: [AGENT, ...CERTIFIED], answers: [false] });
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
  const ctx = fakeContext({ rules: [AGENT, ...CERTIFIED, HELLO, PROJECT, sets, one("keep.md"), one("ok.md"), files], answers: [...ANSWERS, folder] });
  assert.equal(await cmdAttach(ctx, ADDRESS, { platform: "linux" }), 0);
  assert.equal(readFileSync(join(folder, "keep.md"), "utf8"), "mine");
  assert.equal(readFileSync(join(folder, "ok.md"), "utf8"), "from host ok.md");
  assert.equal(existsSync(join(home, "escape.md")), false);
  assert.equal(existsSync(join(folder, "..", "escape.md")), false);
});
