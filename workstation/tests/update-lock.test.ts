// T-241.2 : forge update et forge install prennent le verrou de l'hôte quand il l'offre, le rendent à la fin (réussite ou
// échec), refusent quand un autre poste le tient, et se comportent comme avant sans la capacité. Hôte faux, aucun délai.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdUpdate } from "../src/commands/machine/update.ts";
import { stationName, takeHostLock } from "../src/services/host/update-lock.ts";
import { INSTALL_STEPS } from "../src/commands/machine/install.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-update-lock-"));
  process.env.FORGE_HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const CHECKOUT = "/src/agent-forge";
const TOKEN = "a".repeat(32);
const host = (): LaptopHost => {
  const h: LaptopHost = {
    name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "alice",
    adminKey: "/keys/lima", exposure: "local", done: [...INSTALL_STEPS], deployed: "1".repeat(40),
  };
  saveHost(h);
  return h;
};
const hello = (capabilities: string[]): ExecRule => ({
  match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: null, verbs: [], capabilities } })}\n`,
});
const answer = (verb: string, reply: object): ExecRule => ({ match: `'update-lock' '${verb}'`, stdout: `${JSON.stringify({ version: 1, ...reply })}\n` });
const HELD = { station: "laptop-b", kind: "update", since: "2026-12-30T09:00:00.000Z", until: "2026-12-30T11:00:00.000Z" };
const lockCalls = (ctx: FakeContext) => ctx.calls.filter((c) => c.join(" ").includes("'update-lock'")).map((c) => c.at(-1));
const run = (ctx: FakeContext) => cmdUpdate(ctx, { checkout: CHECKOUT, now: () => new Date("2026-12-30T10:00:00Z") });

test("a second poste is refused before anything is done on the host, and told who and since when", async () => {
  host();
  const ctx = fakeContext({ rules: [hello(["host.update-lock"]), answer("take", { taken: false, held: HELD })] });
  await assert.rejects(run(ctx), (e: Error) => /laptop-b/.test(e.message) && /2026-12-30T09:00/.test(e.message) && /nothing was changed/.test(e.message));
  assert.deepEqual(lockCalls(ctx), ["'take'"].map((s) => ctx.calls.find((c) => c.join(" ").includes("'update-lock' " + s))!.at(-1)));
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("'incus'")), "nothing else ran on the host");
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("'release'")), "a lock that was not taken is not released");
});

test("the lock is given back after a failure", async () => {
  host();
  // The host's Incus is too old: the update refuses after the lock was taken.
  const rules = [
    hello(["host.update-lock"]), answer("take", { taken: true, token: TOKEN, lock: HELD }), answer("release", { released: true }),
    { match: "'incus' 'query' '/1.0'", stdout: JSON.stringify({ environment: { server_version: "5.0.0" } }) },
  ];
  const ctx = fakeContext({ rules });
  await assert.rejects(run(ctx));
  const verbs = ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("'update-lock'")).map((c) => /'update-lock' '(\w+)'/.exec(c)![1]);
  assert.deepEqual(verbs, ["take", "release"]);
  const release = ctx.calls.findIndex((c) => c.join(" ").includes("'release'"));
  assert.equal(JSON.parse(ctx.execOptions[release]!.input!).token, TOKEN);
});

test("a host without the capability has no lock: no call is made and the command goes on as before", async () => {
  host();
  const ctx = fakeContext({ rules: [hello([]), { match: "'incus' 'query' '/1.0'", stdout: JSON.stringify({ environment: { server_version: "5.0.0" } }) }] });
  await assert.rejects(run(ctx), /Incus/);
  assert.deepEqual(ctx.calls.filter((c) => c.join(" ").includes("update-lock")), []);
});

test("an install takes the same lock, as an install", async () => {
  const h = host();
  const ctx = fakeContext({ rules: [hello(["host.update-lock"]), answer("take", { taken: false, held: { ...HELD, kind: "install" } })] });
  await assert.rejects(takeHostLock(ctx, h, "install"), /an install under way from laptop-b/);
  const i = ctx.calls.findIndex((c) => c.join(" ").includes("'take'"));
  assert.deepEqual(JSON.parse(ctx.execOptions[i]!.input!).kind, "install");
});

test("the station name sent is plain text: no path, no control character, at most 64 characters", () => {
  assert.equal(stationName("Alice's Mac.local"), "Alice-s Mac.local");
  assert.equal(stationName("/etc/\u001b[2Jx"), "etc---2Jx");
  assert.equal(stationName("").length > 0, true);
  assert.ok(stationName("x".repeat(200)).length <= 64);
});
