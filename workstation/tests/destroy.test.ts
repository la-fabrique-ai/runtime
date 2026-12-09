// forge destroy (first install, §6.2, decision 64), with temporary folders.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdDestroy } from "../src/commands/machine/destroy.ts";
import { forgeSshConfigPath, removeInclude, renderForgeSshConfig, writeForgeSshConfig } from "../src/services/install/ssh-config.ts";
import { forgeKeyPath, hostDir, knownHostsPath, saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { rpcAnswers, rpcFails } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let home: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  home = mkdtempSync(join(tmpdir(), "forge-destroy-"));
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(home, { recursive: true, force: true });
});

const CHECKOUT = "/src/agent-forge";
const ACME: LaptopHost = {
  name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"],
};
const HUMAN = "Host *\n  ServerAliveInterval 60\n";
const MINE = "Host github.com\n  User git\n";

// What forge install leaves on a computer, around the human's own ~/.ssh/config.
function installedForge(o: { link?: string } = {}): void {
  saveHost(ACME);
  mkdirSync(hostDir(ACME.name), { recursive: true });
  writeFileSync(forgeKeyPath(ACME.name), "ssh-ed25519 AAAA key\n");
  writeForgeSshConfig(renderForgeSshConfig([ACME], { knownHosts: knownHostsPath(), keyPath: forgeKeyPath }));
  writeFileSync(knownHostsPath(), "forge-acme ssh-ed25519 AAAA\n");
  writeFileSync(join(home, ".ssh/config"), `${HUMAN}Include config.d/agent-forge.config\n${MINE}`);
  mkdirSync(join(home, ".local/share/agent-forge/collections"), { recursive: true });
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  symlinkSync(o.link ?? `${CHECKOUT}/cli/forge`, join(home, ".local/bin/forge"));
  mkdirSync(join(home, ".config/herdr-app/mods/forge"), { recursive: true });
  writeFileSync(join(home, ".config/herdr-app/mods/forge/mod.json"), "{}\n");
  mkdirSync(join(home, ".config/herdr-app/mods/other"), { recursive: true });
}

const NO_WORK: ExecRule = rpcAnswers("tickets.list", { tickets: [], problems: [] });
const NO_MACHINES: ExecRule = { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) };
const TOOLS: ExecRule[] = [{ match: "limactl --version", code: 127 }, { match: "gh --version", code: 127 }];
const run = (ctx: FakeContext, force = false) => cmdDestroy(ctx, { checkout: CHECKOUT, force });
const asked = (ctx: FakeContext) => ctx.err_lines.filter((l) => / \[y\/N\]> $/.test(l)).map((l) => l.replace(/ \[y\/N\]> $/, ""));
test("after yes to everything, what forge put on this computer is gone and ~/.ssh/config keeps the human's lines", async () => {
  installedForge();
  const ctx = fakeContext({ rules: [NO_WORK, NO_MACHINES, ...TOOLS], answers: [true, true] });
  assert.equal(await run(ctx), 0);
  assert.deepEqual(asked(ctx), ["Remove forge-acme from this machine?", "Remove all of this from this computer?"]);
  for (const p of [".config/agent-forge", ".local/share/agent-forge", ".ssh/config.d/agent-forge.config", ".config/herdr-app/mods/forge"]) {
    assert.equal(existsSync(join(home, p)), false, p);
  }
  assert.throws(() => lstatSync(join(home, ".local/bin/forge")));
  assert.equal(existsSync(join(home, ".config/herdr-app/mods/other")), true);
  assert.equal(readFileSync(join(home, ".ssh/config"), "utf8"), `${HUMAN}${MINE}`);
  assert.equal(ctx.out_lines.at(-1), `Not removed: the tools (ansible) and this checkout (${CHECKOUT}).`);
});

test("a no to the last question deletes nothing of forge's own", async () => {
  installedForge();
  const ctx = fakeContext({ rules: [NO_WORK, NO_MACHINES, ...TOOLS], answers: [true, false] });
  assert.equal(await run(ctx), 1);
  assert.equal(existsSync(join(home, ".local/share/agent-forge")), true);
  assert.equal(existsSync(forgeSshConfigPath()), true);
  assert.equal(existsSync(join(home, ".config/herdr-app/mods/forge")), true);
  assert.match(readFileSync(join(home, ".ssh/config"), "utf8"), /Include config\.d\/agent-forge\.config/);
});

test("a machine kept stops before the last question", async () => {
  installedForge();
  const ctx = fakeContext({ rules: [NO_WORK, NO_MACHINES, ...TOOLS], answers: [false] });
  assert.equal(await run(ctx), 1);
  assert.deepEqual(asked(ctx), ["Remove forge-acme from this machine?"]);
  assert.ok(ctx.out_lines.includes("kept forge-acme: nothing else was removed"), ctx.out_lines.join("\n"));
  assert.equal(existsSync(join(home, ".config/agent-forge/hosts.json")), true);
});

test("a link to another checkout is left", async () => {
  installedForge({ link: "/elsewhere/agent-forge/cli/forge" });
  const ctx = fakeContext({ rules: [NO_WORK, NO_MACHINES, ...TOOLS], answers: [true, true] });
  assert.equal(await run(ctx), 0);
  assert.ok(!ctx.out_lines.some((l) => l.includes(".local/bin/forge")), ctx.out_lines.join("\n"));
  assert.equal(readlinkSync(join(home, ".local/bin/forge")), "/elsewhere/agent-forge/cli/forge");
});

test("without a terminal nothing is deleted", async () => {
  installedForge();
  const ctx = fakeContext({ rules: [NO_WORK, NO_MACHINES, ...TOOLS], tty: false });
  await assert.rejects(run(ctx), /Usage: forge destroy/);
  assert.equal(existsSync(join(home, ".config/agent-forge/hosts.json")), true);
  assert.equal(existsSync(join(home, ".local/share/agent-forge")), true);
});

test("removeInclude takes forge's line only", () => {
  const path = join(home, "config");
  writeFileSync(path, `${HUMAN}Include config.d/agent-forge.config\n${MINE}`);
  assert.equal(removeInclude(path), "removed");
  assert.equal(readFileSync(path, "utf8"), `${HUMAN}${MINE}`);
  assert.equal(removeInclude(path), "absent");
  assert.equal(removeInclude(join(home, "missing")), "absent");
});

// A machine that runs forge setup without Ansible is no laptop: its config and
// data folders hold a project, which forge destroy never deletes.
test("a computer that holds a forge host's data is refused before anything is deleted", async () => {
  installedForge();
  writeFileSync(join(home, ".config/agent-forge/config.json"), "{}\n");
  const ctx = fakeContext({ rules: [NO_WORK, NO_MACHINES, ...TOOLS], answers: [true, true] });
  await assert.rejects(run(ctx), /config\.json/);
  assert.deepEqual(asked(ctx), []);
  assert.equal(existsSync(join(home, ".config/agent-forge/hosts.json")), true);
});
