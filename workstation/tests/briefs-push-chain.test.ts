// `forge briefs push --chain` (T-136, règle 1) : l'option « enchaîner » part comme une clé de l'argument `options=` de
// l'envoi, jamais comme une ligne d'un brief ; un hôte qui ne la connaît pas ne reçoit rien (l'option n'est jamais perdue
// en silence), et un envoi sans `--chain` reste ce qu'il était.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { cmdBriefs } from "../src/commands/briefs/index.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-briefs-chain-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  const h: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] };
  saveHost(h);
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const hello = (capabilities: string[]): ExecRule => ({
  match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n`,
});
const pushed: ExecRule = { match: "'briefs-push' 'specs'", stdout: `${JSON.stringify({ added: ["a.md"], changed: [], removed: [], entries: { "a.md": { version: 1, outcome: "pushed" } } })}\n` };
const folder = (): string => {
  const dir = join(tmp, "Specs");
  mkdirSync(dir);
  writeFileSync(join(dir, "a.md"), "chain: true\n");
  return dir;
};

test("briefs push --chain sends chain as a key of the options, next to the others", async () => {
  const ctx = fakeContext({ rules: [hello(["briefs.options", "briefs.chain"]), pushed] });
  assert.equal(await cmdBriefs(ctx, ["push", folder()], { host: "forge-local", launch: true, chain: true }), 0);
  const ssh = ctx.calls.find((c) => c.join(" ").includes("'briefs-push'"))!.join(" ");
  assert.match(ssh, /options=\{"by":"human","options":\["launch"\],"chain":true\}/);
});

test("a push without --chain sends no chain key, and --chain to a host without the capability sends nothing", async () => {
  const dir = folder();
  const plain = fakeContext({ rules: [pushed] });
  assert.equal(await cmdBriefs(plain, ["push", dir], { host: "forge-local" }), 0);
  assert.ok(!plain.calls.map((c) => c.join(" ")).join("\n").includes("\"chain\""));
  writeFileSync(join(dir, "b.md"), "b");
  const old = fakeContext({ rules: [hello(["briefs.options"])] });
  await assert.rejects(() => cmdBriefs(old, ["push", dir], { host: "forge-local", chain: true }), /forge update --host/);
  assert.ok(!old.calls.some((c) => c.join(" ").includes("'briefs-push'")));
});
