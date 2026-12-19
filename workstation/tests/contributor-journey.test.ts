// Le parcours interactif du mode contributeur : il reprend à la première étape non faite (règle 3), et un non au retrait
// ne fait rien (règle 4). La clé ne s'affiche jamais (règle 1). Un faux hôte qui répond aux verbes `contributor.*`.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { contributorJourney } from "../src/commands/project/contributor-journey.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let dir: string;
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const saved: Record<string, string | undefined> = {};
const HOST: LaptopHost = {
  name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-journey-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  saveHost(HOST);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const VERBS = ["contributor.state", "contributor.link", "contributor.key", "contributor.check", "contributor.set", "contributor.remove"];
const KEY = "-----BEGIN RSA PRIVATE KEY-----\nSECRETBODY\n-----END RSA PRIVATE KEY-----\n";
const answer = (data: object) => `${JSON.stringify({ v: 1, ok: true, data })}\n`;
const state = (o: { key: boolean; appId: boolean; contributor?: boolean }) => answer({
  relay: true, key: o.key, appId: o.appId, repositories: { api: { repo: "o/api", base: "main", contributor: o.contributor === true } },
});

// Les appels de verbes que l'hôte a reçus, dans l'ordre.
function host(o: { key: boolean; appId: boolean; contributor?: boolean }, seen: { verb: string; params: Record<string, unknown> }[]) {
  const verb = (name: string, stdout: string): ExecRule => ({
    match: "'forge-host' 'rpc'", input: `"verb":"${name}"`, stdout,
    respond: (opts) => { seen.push({ verb: name, params: JSON.parse(opts?.input ?? "{}").params }); },
  });
  return [
    verb("contributor.state", state(o)),
    verb("contributor.link", answer({ name: "forge-forge-test", link: "https://github.com/organizations/o/settings/apps/new" })),
    verb("contributor.key", answer({ installed: true })),
    verb("contributor.check", answer({ ready: true, repository: "o/api", branch: "main", refusals: [] })),
    verb("contributor.set", answer({ changed: true, contributor: true, repository: "api" })),
    verb("contributor.remove", answer({ removed: true, repositories: ["api"] })),
    { match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: answer({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: VERBS }) },
  ] as ExecRule[];
}
const verbs = (seen: { verb: string }[]) => seen.map((s) => s.verb).filter((v) => v !== "contributor.state");

test("a relaunch with the key and the App's id already on the host asks for neither, and only checks and sets", async () => {
  const seen: { verb: string; params: Record<string, unknown> }[] = [];
  // put a repository in contributor mode, the first one, then nothing.
  const ctx = fakeContext({ rules: host({ key: true, appId: true }, seen), answers: [1, 1, 4] });
  assert.equal(await contributorJourney(ctx, HOST), 0);
  assert.deepEqual(verbs(seen), ["contributor.check", "contributor.set"]);
  assert.deepEqual(seen.find((s) => s.verb === "contributor.set")!.params, { repository: "api", action: "on" });
});

test("a repository already in contributor mode is not set again", async () => {
  const seen: { verb: string; params: Record<string, unknown> }[] = [];
  // Only "put back to delivery" has a repository to offer: asking to put one in contributor mode finds none.
  const ctx = fakeContext({ rules: host({ key: true, appId: true, contributor: true }, seen), answers: [1, 4] });
  assert.equal(await contributorJourney(ctx, HOST), 0);
  assert.deepEqual(verbs(seen), []);
});

test("without the key: the link, then the key (in the params only, never shown), then the App's id, check and set", async () => {
  const file = join(dir, "app.pem");
  writeFileSync(file, KEY);
  const seen: { verb: string; params: Record<string, unknown> }[] = [];
  const rules = host({ key: false, appId: false }, seen);
  const ctx = fakeContext({ rules, answers: [1, 1, "my-org", file, "123", 3] });
  assert.equal(await contributorJourney(ctx, HOST), 0);
  assert.deepEqual(verbs(seen), ["contributor.link", "contributor.key", "contributor.check", "contributor.set"]);
  assert.equal(seen.find((s) => s.verb === "contributor.key")!.params.key, KEY);
  assert.equal(seen.find((s) => s.verb === "contributor.check")!.params.appId, "123");
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("SECRETBODY")));
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].join("\n").includes("SECRETBODY"));
});

test("stopping at the key's path leaves the host as it is: no key sent, no flag set", async () => {
  const seen: { verb: string; params: Record<string, unknown> }[] = [];
  const ctx = fakeContext({ rules: host({ key: false, appId: false }, seen), answers: [1, 1, "my-org", ""] });
  assert.equal(await contributorJourney(ctx, HOST), 0);
  assert.deepEqual(verbs(seen), ["contributor.link"]);
});

test("a no at the removal sends nothing; a yes sends confirm: true", async () => {
  const no: { verb: string; params: Record<string, unknown> }[] = [];
  const refused = fakeContext({ rules: host({ key: true, appId: true, contributor: true }, no), answers: [3, false, 3 + 1] });
  assert.equal(await contributorJourney(refused, HOST), 0);
  assert.deepEqual(verbs(no), []);
  const yes: { verb: string; params: Record<string, unknown> }[] = [];
  const done = fakeContext({ rules: host({ key: true, appId: true, contributor: true }, yes), answers: [3, true, 4] });
  assert.equal(await contributorJourney(done, HOST), 0);
  assert.deepEqual(yes.filter((s) => s.verb === "contributor.remove").map((s) => s.params), [{ confirm: true }]);
});

test("an older host without the verbs is refused before anything is asked", async () => {
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'rpc'", stdout: answer({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: [] }) }] });
  await assert.rejects(contributorJourney(ctx, HOST), /forge update/);
});
