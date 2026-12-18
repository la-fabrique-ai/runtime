// forge project app-link / app-key : le lien de création et la clé envoyée à l'hôte. Un faux hôte.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { appCheck, appKey, appLink, appRemove, contributorSetting } from "../src/commands/project/contributor-app.ts";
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
  dir = mkdtempSync(join(tmpdir(), "forge-app-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  saveHost(HOST);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const KEY = "-----BEGIN RSA PRIVATE KEY-----\nSECRETBODY\n-----END RSA PRIVATE KEY-----\n";
const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });

test("app-link prints the prefilled link, named for the host, and nothing is sent to GitHub", async () => {
  const ctx = fakeContext({});
  assert.equal(await appLink(ctx, "my-org", {}), 0);
  const link = ctx.out_lines.find((l) => l.startsWith("https://"))!;
  const u = new URL(link);
  assert.equal(u.pathname, "/organizations/my-org/settings/apps/new");
  assert.equal(u.searchParams.get("name"), "forge-forge-test");
  assert.equal(u.searchParams.get("public"), "false");
  assert.equal(ctx.calls.length, 0);
});

test("app-key sends the file's content on stdin only, shows nothing of it, and says to delete the file", async () => {
  const file = join(dir, "app.pem");
  writeFileSync(file, KEY);
  const seen: string[] = [];
  const ctx = fakeContext({ rules: [hello(["contributor.relay-key"]),
    { match: "'relay-key'", stdout: `${JSON.stringify({ version: 1, installed: true })}\n`, respond: (o) => { seen.push(o?.input ?? ""); } }] });
  assert.equal(await appKey(ctx, file, {}), 0);
  assert.deepEqual(seen, [KEY]);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("SECRETBODY")));
  assert.ok(![...ctx.out_lines, ...ctx.err_lines].join("\n").includes("SECRETBODY"));
  assert.ok(ctx.out_lines.some((l) => l.includes(`Delete the file you downloaded: ${file}`)));
});

test("an older host, a link instead of a file, or an unreadable file: refused, nothing sent", async () => {
  const file = join(dir, "app.pem");
  writeFileSync(file, KEY);
  const old = fakeContext({ rules: [hello([])] });
  await assert.rejects(appKey(old, file, {}), /forge update/);
  assert.ok(!old.calls.some((c) => c.join(" ").includes("relay-key")));
  const link = join(dir, "link.pem");
  symlinkSync(file, link);
  const c = fakeContext({ rules: [hello(["contributor.relay-key"])] });
  await assert.rejects(appKey(c, link, {}), (e: Error) => /not a regular file/.test(e.message) && !e.message.includes("SECRETBODY"));
  await assert.rejects(appKey(c, join(dir, "missing.pem"), {}), /cannot read/);
  assert.equal(c.calls.length, 0);
});

const ready = (o: object) => ({ match: "'relay-ready'", stdout: `${JSON.stringify({ version: 1, ...o })}\n` });

test("app-check sends the request on stdin, prints each refusal with its remedy, and exits 1; ready exits 0", async () => {
  const seen: string[] = [];
  const refused = fakeContext({ rules: [hello(["contributor.relay-ready"]), { ...ready({ ready: false, repository: "o/r", branch: "main", refusals: [{ code: "no-ruleset", cause: "no ruleset requires a pull request on main", remedy: "create a ruleset" }] }), respond: (o) => { seen.push(o?.input ?? ""); } }] });
  assert.equal(await appCheck(refused, "o/r", { appId: "123", branch: "main" }), 1);
  assert.deepEqual(JSON.parse(seen[0]), { repository: "o/r", branch: "main", appId: "123" });
  assert.ok(refused.out_lines.some((l) => l.includes("not ready")));
  assert.ok(refused.out_lines.some((l) => l.includes("To fix: create a ruleset")));
  const fine = fakeContext({ rules: [hello(["contributor.relay-ready"]), ready({ ready: true, repository: "o/r", branch: "main", refusals: [] })] });
  assert.equal(await appCheck(fine, "o/r", {}), 0);
});

test("app-check on an older host or with a bad repository is refused, and nothing is sent", async () => {
  const old = fakeContext({ rules: [hello([])] });
  await assert.rejects(appCheck(old, "o/r", {}), /forge update/);
  assert.ok(!old.calls.some((c) => c.join(" ").includes("relay-ready")));
  await assert.rejects(appCheck(fakeContext({}), "not-a-repo", {}), /<owner>\/<name>/);
});

const setting = (o: object) => ({ match: "'contributor'", stdout: `${JSON.stringify({ version: 1, ...o })}\n` });

// Règle 4 : retirer demande ; sans réponse, ou sur un non, rien ne part vers l'hôte.
test("app-remove asks first: a no, or no terminal, sends nothing to the host", async () => {
  const no = fakeContext({ rules: [hello(["contributor.setting"]), setting({ removed: true, repositories: [] })], answers: [false] });
  assert.equal(await appRemove(no, {}), 1);
  assert.ok(no.err_lines.some((l) => l.includes("Erase the App's key")));
  assert.ok(!no.calls.some((c) => c.join(" ").includes("'contributor'")));
  const mute = fakeContext({ rules: [hello(["contributor.setting"]), setting({ removed: true, repositories: [] })] });
  assert.equal(await appRemove(mute, {}), 1);
  assert.ok(!mute.calls.some((c) => c.join(" ").includes("'contributor'")));
});

test("app-remove after a yes sends the removal, says the repositories are back, and tells to uninstall the App", async () => {
  const seen: string[] = [];
  const yes = fakeContext({ rules: [hello(["contributor.setting"]), { ...setting({ removed: true, repositories: ["web"] }), respond: (o) => { seen.push(o?.input ?? ""); } }], answers: [true] });
  assert.equal(await appRemove(yes, {}), 0);
  assert.deepEqual(JSON.parse(seen[0]), { action: "remove" });
  assert.ok(yes.out_lines.some((l) => l.includes("Back to delivery by you: web")));
  assert.ok(yes.out_lines.some((l) => l.includes("uninstall the App")));
});

test("contributor on: a refusal says cause and remedy and exits 1; a ready repository exits 0; an older host is refused", async () => {
  const refused = fakeContext({ rules: [hello(["contributor.setting"]), setting({ changed: false, contributor: false, repository: "web", ready: false, refusals: [{ code: "no-ruleset", cause: "no ruleset", remedy: "create a ruleset" }] })] });
  assert.equal(await contributorSetting(refused, "web", "on", {}), 1);
  assert.ok(refused.out_lines.some((l) => l.includes("To fix: create a ruleset")));
  const held = fakeContext({ rules: [hello(["contributor.setting"]), setting({ changed: false, contributor: false, repository: "web", blocked: ["T-7"] })] });
  assert.equal(await contributorSetting(held, "web", "on", {}), 1);
  assert.ok(held.out_lines.some((l) => l.includes("T-7")));
  const fine = fakeContext({ rules: [hello(["contributor.setting"]), setting({ changed: true, contributor: true, repository: "web", ready: true })] });
  assert.equal(await contributorSetting(fine, "web", "on", { appId: "9" }), 0);
  const old = fakeContext({ rules: [hello([])] });
  await assert.rejects(contributorSetting(old, "web", "on", {}), /forge update/);
  await assert.rejects(contributorSetting(fakeContext({}), "Web!", "on", {}), /takes a repository/);
});
