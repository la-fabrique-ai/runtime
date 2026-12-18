// Clé matérielle, partie 2, sous-tâche 3 : les commandes qui transmettaient l'agent passent par le niveau 1 ou 2
// quand c'est possible (règle 1 : l'agent de l'humain n'est transmis qu'à un dépôt sans autre voie) ; le choix du
// niveau par dépôt est testé dans sync-command.test.ts (règle 7).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { callHost } from "../src/services/host/rpc-client.ts";
import { cmdTeamLaptop } from "../src/commands/team/index.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-levels-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [], clones: { web: "/clones/web" },
};
const line = (o: object) => `${JSON.stringify({ version: 1, ...o })}\n`;
const declared = (repos: object[]): ExecRule => ({ match: "'forge-host' 'team' 'repositories'", stdout: line({ repositories: repos }) });
const WEB = { name: "web", repo: "o/web", deployKey: false, pushedAt: "2026-12-01T10:00:00.000Z" };
const API = { name: "api", repo: "o/api", deployKey: true };
const OTHER = { name: "lib", repo: "o/lib", deployKey: false };
const GH_OK: ExecRule[] = [{ match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth token", stdout: "x\n" }, { match: "gh auth status", stdout: "" }];
const CLONE: ExecRule[] = [
  { match: "rev-parse --show-toplevel", stdout: "/clones/web\n" }, { match: "config --get remote.origin.url", stdout: "git@github.com:o/web.git\n" },
];
const PUSH: ExecRule[] = [
  { match: "'team' 'receive'", stdout: line({ repository: "web" }) }, { match: "--get-url ssh://", stdout: "ssh://forge-local/web\n" }, { match: "ls-remote", stdout: "ref: refs/heads/main\tHEAD\nabc\tHEAD\n" },
];
const RPC: ExecRule = { match: "'forge-host' 'rpc'", stdout: '{"v":1,"ok":true,"data":{}}\n' };
const joined = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));
const forwarded = (ctx: ReturnType<typeof fakeContext>, what: string) => joined(ctx).filter((c) => c.includes(what) && / -A /.test(c));

test("pilot.open: a level 2 repository is pushed from this machine and the agent is not forwarded", async () => {
  saveHost(host);
  const ctx = fakeContext({ rules: [declared([WEB, API]), ...GH_OK, ...CLONE, ...PUSH, RPC] });
  const a = await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.equal(a.ok, true);
  const calls = joined(ctx);
  assert.ok(calls.some((c) => c.includes("push") && c.includes("ssh://forge-local/web")), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes("'forge-host' 'rpc'")) && forwarded(ctx, "'rpc'").length === 0, calls.join("\n"));
});

test("pilot.open: a repository with no other way than the agent still gets it, for the gesture the human launched", async () => {
  saveHost(host);
  const ctx = fakeContext({ rules: [declared([WEB, OTHER]), ...GH_OK, ...CLONE, ...PUSH, RPC] });
  await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.equal(forwarded(ctx, "'rpc'").length, 1, joined(ctx).join("\n"));
});

test("pilot.open: a level 2 push that fails opens anyway, with the repository said late and its last refresh", async () => {
  saveHost(host);
  const ctx = fakeContext({ rules: [declared([WEB]), ...GH_OK, ...CLONE, { match: "ls-remote", code: 128, stderr: "fatal: no access\n" }, ...PUSH.slice(0, 1), RPC] });
  const a = await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.ok(a.ok);
  const warnings = (a.ok ? (a.data as { warnings?: { code: string; message: string }[] }).warnings : undefined) ?? [];
  assert.equal(warnings[0]?.code, "pilot-mirror-stale");
  assert.match(warnings[0]!.message, /web.*2026-12-01T10:00:00\.000Z/);
  assert.equal(forwarded(ctx, "'rpc'").length, 0);
});

test("pilot.open: a host that cannot say what it declares is opened as before, with the agent", async () => {
  saveHost(host);
  const ctx = fakeContext({ rules: [RPC] });
  await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.equal(forwarded(ctx, "'rpc'").length, 1);
});

const agentAttached = (ctx: ReturnType<typeof fakeContext>) => ctx.attachCalls.filter((c) => c.argv.includes("-A")).length;

test("forge team sync: level 1 and 2 forward no agent, level 3 does", async () => {
  saveHost(host);
  const sync = async (repos: object[], name: string, extra: ExecRule[] = []) => {
    const ctx = fakeContext({ rules: [declared(repos), ...GH_OK, ...CLONE, ...PUSH, ...extra] });
    const code = await cmdTeamLaptop(ctx, ["sync", name], {});
    return { ctx, code };
  };
  const one = await sync([API], "api");
  assert.equal(one.code, 0);
  assert.ok(one.ctx.attachCalls.some((c) => c.argv.join(" ").includes("'team' 'sync' 'api'")));
  assert.equal(agentAttached(one.ctx), 0);
  const two = await sync([WEB], "web");
  assert.equal(two.code, 0);
  assert.ok(!joined(two.ctx).some((c) => c.includes("'team' 'sync'")), "the host reads nothing of a pushed repository");
  assert.equal(agentAttached(two.ctx), 0);
  const three = await sync([OTHER], "lib");
  assert.equal(agentAttached(three.ctx), 1);
});

// Règle 3 : les envois tiennent dans le délai du verbe ; passé leur budget, un envoi n'est pas lancé et le dépôt est dit en retard.
test("pilot.open: pushes are bounded, none starts once the budget is spent", async () => {
  saveHost(host);
  const ctx = fakeContext({ rules: [declared([WEB]), ...GH_OK, ...CLONE, ...PUSH, RPC] });
  const { prepareMirrors } = await import("../src/services/git/mirror-levels.ts");
  const prepared = await prepareMirrors(ctx, host, undefined, 0);
  // Le budget compte dès la lecture de ce que l'hôte déclare : épuisé, rien n'est lancé.
  assert.equal(prepared.late.length, 0);
  assert.ok(!joined(ctx).some((c) => c.includes("push")), "no push was started");
});

// Règle 3 : la transition d'un dépôt noté poussé par cette machine quand `gh` ne répond plus.
const PUSHED = { ...WEB, pushed: true };
const endCalls = (ctx: ReturnType<typeof fakeContext>) => joined(ctx).filter((c) => c.includes("'receive' 'end'"));
const pilot = async (gh: ExecRule[]) => {
  saveHost(host);
  const ctx = fakeContext({ rules: [declared([PUSHED]), { match: "gh --version", stdout: "gh 2\n" }, ...gh, ...CLONE, ...PUSH, RPC] });
  const a = await callHost(ctx, host, "pilot.open", { id: "T-1" });
  return { ctx, a };
};

// Sorties réelles de gh 2.46 (observées dans l'exécuteur), sur plusieurs lignes : la dernière ne dit pas la panne.
const GH_FAILED_STATUS = [
  "github.com", "  X Failed to log in to github.com account someone (/home/u/.config/gh/hosts.yml)", "  - Active account: true",
  "  - The token in /home/u/.config/gh/hosts.yml is invalid.", "  - To re-authenticate, run: gh auth login -h github.com",
  "  - To forget about this account, run: gh auth logout -h github.com -u someone", "",
].join("\n");
const GH_TOKEN_OK: ExecRule = { match: "gh auth token", stdout: "token-held-here\n" };
const FETCH_DOWN: ExecRule = { match: " fetch ", code: 128, stderr: "fatal: unable to access: Could not resolve host\n" };

test("gh holds a token but `gh auth status` fails (offline, multi-line output): the note of the host stays, the repository is said late, the agent is not forwarded", async () => {
  const { ctx, a } = await pilot([GH_TOKEN_OK, { match: "gh auth status", code: 1, stderr: GH_FAILED_STATUS }, FETCH_DOWN]);
  assert.ok(a.ok);
  assert.deepEqual(endCalls(ctx), []);
  assert.equal(forwarded(ctx, "'rpc'").length, 0);
  const warnings = (a.ok ? (a.data as { warnings?: { code: string }[] }).warnings : undefined) ?? [];
  assert.equal(warnings[0]?.code, "pilot-mirror-stale");
});

test("gh logged out (no token): the note of the host is ended and the repository falls to the agent, as before", async () => {
  const { ctx } = await pilot([
    { match: "gh auth token", code: 1, stderr: "no oauth token found for github.com\n" },
    { match: "gh auth status", code: 1, stderr: "You are not logged into any GitHub hosts. To log in, run: gh auth login\n" },
  ]);
  assert.equal(endCalls(ctx).length, 1);
  assert.equal(forwarded(ctx, "'rpc'").length, 1);
});

test("gh missing: the note of the host is ended and the repository falls to the agent", async () => {
  saveHost(host);
  const ctx = fakeContext({ rules: [declared([PUSHED]), { match: "gh --version", code: 127, stderr: "gh: not found\n" }, ...CLONE, ...PUSH, RPC] });
  await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.equal(endCalls(ctx).length, 1);
});

test("the token is never written in a message or a log", async () => {
  const { ctx, a } = await pilot([GH_TOKEN_OK, { match: "gh auth status", code: 1, stderr: GH_FAILED_STATUS }, FETCH_DOWN]);
  assert.ok(!JSON.stringify(a).includes("token-held-here"));
  assert.ok(![...ctx.out_lines, ...ctx.err_lines, ...ctx.calls.map((c) => c.join(" "))].join("\n").includes("token-held-here"));
});
