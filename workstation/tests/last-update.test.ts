import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdUpdate } from "../src/commands/machine/update.ts";
import { HC_MIN_VERSION } from "../src/services/herdr/hc.ts";
import {
  clearRedo, lastUpdatePath, readLastUpdate, writeLastUpdate, LINE_CHARS, OUTPUT_LINES,
} from "../src/services/host/last-update.ts";
import { hostDir, saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-last-update-"));
  process.env.FORGE_HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const NAME = "forge-local";
const CHECKOUT = "/src/agent-forge";
const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";
const NOW = new Date("2026-12-01T12:00:00Z");

function host(): LaptopHost {
  const h: LaptopHost = {
    name: NAME, kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "alice", adminKey: "/keys/lima",
    exposure: "local", done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"],
    deployed: OLD, playbookAt: NOW.toISOString(),
  };
  saveHost(h);
  return h;
}

const rules = (rows: unknown[]): ExecRule[] => [
  { match: "'incus' 'query' '/1.0'", stdout: JSON.stringify({ environment: { server_version: "7.0.2" } }) },
  { match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: null, verbs: [] } })}\n` },
  { match: `git -C ${CHECKOUT} rev-parse HEAD`, stdout: `${NEW}\n` },
  { match: "merge-base --is-ancestor", code: 0 },
  { match: "hc --version", stdout: `hc ${HC_MIN_VERSION}\n` },
  { match: "'forge-host' 'team' 'status' '--json'", stdout: JSON.stringify({ members: rows }) },
  { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) },
  { match: "'forge-host' 'image' 'commit'", stdout: `${OLD}\n` },
  { match: "log -1 --format=%H -- host/ansible/image.yml", stdout: `${OLD}\n` },
  { match: "diff --name-status", stdout: "M\thost/ansible/roles/forge_proxy/tasks/main.yml\n" },
];
const run = (ctx: ReturnType<typeof fakeContext>) => cmdUpdate(ctx, { checkout: CHECKOUT, now: () => NOW });

test("a finished update writes last-update.json: commits, the list to redo, the VM left, its output, mode 0600", async () => {
  host();
  const ctx = fakeContext({ rules: rules([{ name: "agent-control", present: true }, { name: "agent-vm-1", present: true, restart: "memory" }]) });
  assert.equal(await run(ctx), 0);
  const kept = readLastUpdate(NAME)!;
  assert.equal(kept.from, OLD); // hello gave no commit: what this computer deployed
  assert.equal(kept.to, NEW);
  assert.equal(kept.at, NOW.toISOString());
  assert.ok(kept.redo.some((r) => r.command === `forge install --host ${NAME}` && r.canWait === true));
  assert.deepEqual(kept.left, [{ name: "agent-vm-1", reason: "waits for a restart (memory)" }]);
  assert.ok(kept.output.some((l) => l.startsWith(`${NAME}: forge`)));
  assert.equal(statSync(lastUpdatePath(NAME)).mode & 0o777, 0o600);
  assert.equal(existsSync(`${lastUpdatePath(NAME)}.forge-tmp`), false);
});

test("an update that stops before its end writes nothing: the old file stays", async () => {
  host();
  writeLastUpdate(NAME, { at: new Date("2026-11-01T00:00:00Z"), redo: [], left: [], output: ["old"] });
  const ctx = fakeContext({ rules: [{ match: "'incus' 'query' '/1.0'", code: 1, stderr: "denied" }, ...rules([])] });
  await assert.rejects(cmdUpdate(ctx, { checkout: CHECKOUT, now: () => NOW }), /could not be read/);
  assert.deepEqual(readLastUpdate(NAME)?.output, ["old"]);
});

test("the file is bounded and cleaned, on writing and again on reading", () => {
  mkdirSync(hostDir(NAME), { recursive: true });
  const many = Array.from({ length: OUTPUT_LINES + 50 }, (_, i) => `line ${i} ${"x".repeat(LINE_CHARS * 2)}`);
  const written = writeLastUpdate(NAME, {
    at: NOW, from: "not a commit", to: NEW,
    redo: [{ todo: "do\x1b[31m it\x07", command: "forge install --host forge-a\x1b]0;title\x07", why: ["a\u0000b"], canWait: true }],
    left: [{ name: "vm\x1b[2J", reason: "token ghp_" + "a".repeat(36) }],
    output: [...many, "key sk-" + "b".repeat(30)],
  });
  assert.equal(written.from, undefined);
  assert.equal(written.output.length, OUTPUT_LINES);
  assert.ok(written.output.every((l) => l.length <= LINE_CHARS));
  assert.ok(!written.output.join("\n").includes("sk-bbbb"));
  assert.ok(!JSON.stringify(written).includes("ghp_"));
  assert.equal(written.redo[0].todo, "do it");
  assert.equal(written.redo[0].command, "forge install --host forge-a");
  assert.equal(written.left[0].name, "vm");
  // A file edited by hand (or by a hostile host) is cleaned when read.
  const raw = JSON.parse(readFileSync(lastUpdatePath(NAME), "utf8"));
  raw.output = ["\x1b[2Jhidden\x1b[0m", ...Array(500).fill("y")];
  raw.redo = Array(100).fill({ todo: "t", command: "c" });
  writeFileSync(lastUpdatePath(NAME), JSON.stringify(raw));
  const read = readLastUpdate(NAME)!;
  assert.equal(read.output.length, OUTPUT_LINES);
  assert.equal(read.redo.length, 20);
  assert.equal(readLastUpdate("forge-absent"), null);
});

test("forge install empties the list to redo and keeps the rest", () => {
  mkdirSync(hostDir(NAME), { recursive: true });
  writeLastUpdate(NAME, {
    at: NOW, to: NEW, redo: [{ todo: "run", command: `forge install --host ${NAME}`, why: ["why"] }],
    left: [{ name: "agent-vm-1", reason: "waits" }], output: ["kept"],
  });
  clearRedo(NAME);
  const kept = readLastUpdate(NAME)!;
  assert.deepEqual(kept.redo, []);
  assert.deepEqual(kept.left, [{ name: "agent-vm-1", reason: "waits" }]);
  assert.deepEqual(kept.output, ["kept"]);
  // No file: nothing is created.
  clearRedo("forge-none");
  assert.equal(existsSync(lastUpdatePath("forge-none")), false);
});
