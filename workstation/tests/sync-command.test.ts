// `forge sync` sur la machine de l'humain (conflits et rafraîchissement,
// tâche 5), avec un faux hôte (ssh scripté) et un faux gh.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdSync } from "../src/commands/git/sync.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { chooseLevel } from "../src/services/git/mirror-push.ts";
import { readManualMirrors, readSyncNotes, syncNotesPath } from "../src/services/git/sync-notes.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { rpcAnswers, rpcFails } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-sync-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
const line = (o: object) => `${JSON.stringify({ version: 1, ...o })}\n`;
// The reads go through the protocol (tickets.list, ticket.read); the other verbs stay forge team's.
const VERB: Record<string, string> = { "tickets-read": "tickets.list", "ticket-read": "ticket.read" };
const hostSays = (cmd: string, stdout: string, code = 0, stderr = ""): ExecRule => {
  if (!VERB[cmd]) return { match: `'forge-host' 'team' '${cmd}'`, stdout, code, stderr };
  if (code !== 0) return rpcFails(VERB[cmd], code, stderr);
  const { version: _v, ...data } = JSON.parse(stdout) as Record<string, unknown>;
  return rpcAnswers(VERB[cmd], data);
};
const counts = { ready: 0, inDev: 0, done: 2, cancelled: 0 };

const REPOSITORIES = hostSays("repositories", line({ repositories: [
  { name: "web", repo: "o/web", deployKey: false }, { name: "api", repo: "o/api", deployKey: true },
] }));
const IN_PR_REVIEW = hostSays("tickets-read", line({
  tickets: [{ id: "T-4", title: "Merge", status: "pr-review", priority: 1, waiting: 0, held: false, lastQa: "ok",
    prs: ["https://github.com/o/web/pull/1", "https://github.com/o/web/pull/2"], subtasks: counts,
    base: "current", baseBranch: "main", repository: "o/web" }],
  problems: [],
}));
const sub = (n: number) => ({
  id: `T-4.${n}`, repository: "web", position: n, rank: n, status: "done", kind: "implementation", fixes: null, reason: null,
  branch: `agent/T-4.${n}`, pr: `https://github.com/o/web/pull/${n}`, text: `s${n}`,
});
const WHOLE = hostSays("ticket-read", line({
  ticket: { id: "T-4", title: "Merge", description: "d", status: "pr-review", priority: 1, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ok", briefs: [], subtasks: [sub(1), sub(2)], requests: [], comments: [],
  mission: { spec: null, answers: null, split: null }, actions: [],
}));
const GH_OK: ExecRule[] = [{ match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth status", stdout: "" }];
const prs = (states: Record<string, string>): ExecRule[] => Object.entries(states).map(([branch, state]) => ({
  match: `--head ${branch} --state`, stdout: JSON.stringify([{ url: "https://github.com/o/web/pull/x", state, baseRefName: "main" }]),
}));
const PR_STATES = hostSays("pr-states", '{"done":false}\n');
const joined = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));

test("a pass refreshes the repository without a key (agent forwarded), leaves the one with a key to the host, and sends the merged sub-task", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", "Synced web.\n"), IN_PR_REVIEW, WHOLE, ...GH_OK,
    ...prs({ "agent/T-4.1": "MERGED", "agent/T-4.2": "OPEN" }), PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  const calls = joined(ctx);
  const syncs = calls.filter((c) => c.includes("'forge-host' 'team' 'sync'"));
  assert.deepEqual(syncs.length, 1);
  assert.ok(syncs[0]!.includes("'sync' 'web'") && syncs[0]!.includes(" -A "), syncs[0]);
  const i = ctx.calls.findIndex((c) => c.join(" ").includes("'pr-states' 'T-4'"));
  assert.deepEqual(JSON.parse(ctx.execOptions[i]!.input!), ["T-4.1"]);
});

// T-28 : la fusion que le miroir doit contenir, que la PR soit fusionnée, squashée ou rebasée : le commit que GitHub dit.
test("the merge commit of each merged pull request goes to the host with the ids; a host from before gets the ids alone", async () => {
  const oid = "d".repeat(40);
  const merged: ExecRule = { match: "--head agent/T-4.1 --state", stdout: JSON.stringify([
    { url: "https://github.com/o/web/pull/1", state: "MERGED", baseRefName: "main", mergeCommit: { oid } },
  ]) };
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, merged, ...prs({ "agent/T-4.2": "OPEN" }), PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  const i = ctx.calls.findIndex((c) => c.join(" ").includes("'pr-states' 'T-4'"));
  assert.deepEqual(JSON.parse(ctx.execOptions[i]!.input!), { merged: ["T-4.1"], commits: { "T-4.1": [oid] } });
  const old = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, merged, ...prs({ "agent/T-4.2": "OPEN" }),
    { match: "pr-states", code: 1, stderr: "forge team pr-states reads a JSON array of sub-task ids on stdin" }] });
  await assert.rejects(() => cmdSync(old, [], { host: "forge-local" }));
  const sent = old.calls.map((c, n) => [c.join(" "), old.execOptions[n]?.input] as const).filter(([c]) => c.includes("'pr-states' 'T-4'"));
  assert.deepEqual(sent.map(([, input]) => JSON.parse(input!)), [{ merged: ["T-4.1"], commits: { "T-4.1": [oid] } }, ["T-4.1"]]);
});

// T-28 (règle 3) : seul un commit arrivé dans la base est noté ; un commit fusionné ailleurs ne retient pas le ticket.
test("a merge commit that never reached the base is not sent; a branch with two pull requests into the base sends both", async () => {
  const a = "a".repeat(40), b = "b".repeat(40), c = "c".repeat(40);
  const sentFor = async (list: object[], extra: ExecRule[] = []) => {
    const rule: ExecRule = { match: "--head agent/T-4.1 --state", stdout: JSON.stringify(list) };
    const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, rule, ...extra, ...prs({ "agent/T-4.2": "OPEN" }), PR_STATES] });
    assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
    const i = ctx.calls.findIndex((x) => x.join(" ").includes("'pr-states' 'T-4'"));
    return JSON.parse(ctx.execOptions[i]!.input!);
  };
  // Merged into the branch below (diverged from main), then a second pull request into main.
  assert.deepEqual(await sentFor([
    { url: "https://github.com/o/web/pull/1", state: "MERGED", baseRefName: "agent/T-3.9", mergeCommit: { oid: a } },
    { url: "https://github.com/o/web/pull/2", state: "MERGED", baseRefName: "main", mergeCommit: { oid: b } },
  ], [{ match: `gh api repos/o/web/compare/main...${a}`, stdout: "diverged\n" }]),
  { merged: ["T-4.1"], commits: { "T-4.1": [b] } });
  // Two pull requests into the base: both are required.
  assert.deepEqual(await sentFor([
    { url: "https://github.com/o/web/pull/1", state: "MERGED", baseRefName: "main", mergeCommit: { oid: a } },
    { url: "https://github.com/o/web/pull/2", state: "MERGED", baseRefName: "main", mergeCommit: { oid: c } },
  ]), { merged: ["T-4.1"], commits: { "T-4.1": [a, c] } });
});

test("every pull request merged: the ticket is done; --json is one versioned line and nothing else", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK,
    ...prs({ "agent/T-4.1": "MERGED", "agent/T-4.2": "MERGED" }), hostSays("pr-states", '{"done":true}\n')] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
  assert.equal(ctx.out_lines.length, 1);
  const pass = JSON.parse(ctx.out_lines[0]!);
  assert.equal(pass.version, 1);
  assert.match(pass.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(pass.repositories, [
    { name: "web", refreshed: true, by: "agent", error: null }, { name: "api", refreshed: null, by: "deploy-key", error: null },
  ]);
  assert.deepEqual(pass.tickets, [{ id: "T-4", merged: 2, total: 2, done: true }]);
  assert.equal(pass.ticketsError, null);
});

// T-28.2: a ticket on two repositories, one behind, is named once, beside that one.
test("a ticket on two repositories is named only beside the one that is behind", async () => {
  const t = { id: "T-8", title: "w", status: "dev", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
    repositories: ["web", "api"], dependsOn: [{ id: "T-1", status: "done", satisfied: true }], retained: true, mirrorWait: "api: its mirror is behind" };
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), hostSays("tickets-read", line({ tickets: [t], problems: [] })),
    { match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth status", code: 1, stderr: "not logged in" }] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  const said = ctx.out_lines.join("\n");
  assert.equal(said.match(/T-8/g)?.length, 1);
  assert.match(said, /api: nothing to do.*T-8 is held back/);
});

test("gh logged out: the repositories are refreshed, no pull request read and no pr-states sent", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE,
    { match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth token", code: 1, stderr: "no oauth token found for github.com" }, { match: "gh auth status", code: 1, stderr: "not logged in" }, PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  const calls = joined(ctx);
  assert.ok(calls.some((c) => c.includes("'sync' 'web'")));
  assert.ok(!calls.some((c) => c.includes("gh pr list") || c.includes("'pr-states'")), calls.join("\n"));
});

test("a host that does not answer: exit 2, and with --json nothing on stdout; --watch 0 is refused", async () => {
  const down = fakeContext({ rules: [hostSays("repositories", "", 255, "ssh: connect to host: Connection refused")] });
  assert.equal(await cmdSync(down, [], { host: "forge-local", json: true }), 2);
  assert.deepEqual(down.out_lines, []);
  await assert.rejects(() => cmdSync(fakeContext(), ["0"], { host: "forge-local", watch: true }), /1 to 60/);
  await assert.rejects(() => cmdSync(fakeContext(), ["61"], { host: "forge-local", watch: true }), /1 to 60/);
  await assert.rejects(() => cmdSync(fakeContext(), ["5s"], { host: "forge-local", watch: true }), /10s to 3600s/);
});

// Relecture finale, 2 : une sous-tâche dont une PR plus récente est ouverte n'est pas fusionnée (la règle de forge ship).
test("a sub-task with a merged pull request and a newer open one is not counted as merged", async () => {
  const both: ExecRule = { match: "--head agent/T-4.1 --state", stdout: JSON.stringify([
    { url: "https://github.com/o/web/pull/1", state: "MERGED", baseRefName: "main" }, { url: "https://github.com/o/web/pull/3", state: "OPEN" },
  ]) };
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, both, ...prs({ "agent/T-4.2": "OPEN" }), PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.ok(!joined(ctx).some((c) => c.includes("'pr-states'")));
});

test("a pull request merged into the branch below it is not merged: the ticket is not done", async () => {
  const below: ExecRule = { match: "--head agent/T-4.2 --state", stdout: JSON.stringify([
    { url: "https://github.com/o/web/pull/2", state: "MERGED", baseRefName: "agent/T-4.1", mergeCommit: { oid: "c".repeat(40) } },
  ]) };
  const compare: ExecRule = { match: `gh api repos/o/web/compare/main...${"c".repeat(40)}`, stdout: "diverged\n" };
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, below, compare, ...prs({ "agent/T-4.1": "MERGED" }), PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  const sent = joined(ctx).find((c) => c.includes("'pr-states'"));
  assert.ok(sent !== undefined);
  // Kept for the console, which shows each pull request's state on the ticket; the next pass rewrites it.
  assert.deepEqual(readSyncNotes("forge-local"), { "T-4": [
    { subtask: "T-4.1", branch: "agent/T-4.1", state: "merged", url: "https://github.com/o/web/pull/x", mergedInto: [], base: "main" },
    { subtask: "T-4.2", branch: "agent/T-4.2", state: "elsewhere", url: "https://github.com/o/web/pull/2", mergedInto: ["agent/T-4.1"], base: "main" },
  ] });
  const clean = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK,
    ...prs({ "agent/T-4.1": "MERGED", "agent/T-4.2": "MERGED" }), hostSays("pr-states", '{"done":true}\n')] });
  assert.equal(await cmdSync(clean, [], { host: "forge-local" }), 0);
  assert.deepEqual(readSyncNotes("forge-local")["T-4"]!.map((n) => n.state), ["merged", "merged"]);
});

// Relecture finale, 4 : --json ne dit rien qu'il n'a pas lu.
test("--json: tickets is null with the reason when gh could not read them; a deploy-key repository's refresh is not claimed", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE,
    { match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth status", code: 1, stderr: "error connecting to api.github.com" }] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
  const pass = JSON.parse(ctx.out_lines[0]!);
  assert.equal(pass.tickets, null);
  assert.match(pass.ticketsError, /gh auth status failed with a token present.*error connecting to api\.github\.com/);
  assert.deepEqual(pass.repositories[1], { name: "api", refreshed: null, by: "deploy-key", error: null });
});

// The second barrier: hosts.json's schema refuses such a name first. Called
// alone, the notes' path never leaves the state folder.
test("syncNotesPath refuses a host name that is a path", () => {
  assert.throws(() => syncNotesPath("../evil"), /not a host name/);
});

// Rule 1: nothing in the background uses the human's personal key. A watch never forwards the agent,
// never fetches a repository without a deploy key, and still tells the host which pull requests are merged.
test("--watch never forwards the agent nor refreshes a repository without a deploy key, and still sends the merged sub-tasks", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", "Synced web.\n"), IN_PR_REVIEW, WHOLE, ...GH_OK,
    ...prs({ "agent/T-4.1": "MERGED", "agent/T-4.2": "OPEN" }), PR_STATES] });
  const stop = new AbortController();
  stop.abort();
  await cmdSync(ctx, [], { host: "forge-local", watch: true, json: true, stop: stop.signal });
  const calls = joined(ctx);
  assert.ok(!calls.some((c) => c.includes("'forge-host' 'team' 'sync'")), calls.join("\n"));
  assert.ok(!calls.some((c) => /\bssh\b.* -A /.test(c)), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes("'pr-states' 'T-4'")));
  const pass = JSON.parse(ctx.out_lines[0]!);
  assert.deepEqual(pass.repositories.map((r: { name: string; by: string; refreshed: unknown }) => [r.name, r.by, r.refreshed]),
    [["web", "manual", null], ["api", "deploy-key", null]]);
  // The console names the repositories a watch leaves.
  assert.deepEqual(readManualMirrors("forge-local"), ["web"]);
});

test("a pass the human runs by hand still forwards the agent for the repository without a key", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, ...prs({}), PR_STATES] });
  await cmdSync(ctx, [], { host: "forge-local" });
  assert.equal(joined(ctx).filter((c) => c.includes("'forge-host' 'team' 'sync'") && c.includes(" -A ")).length, 1);
  assert.deepEqual(readManualMirrors("forge-local"), ["web"]);
});

// Rule 2: forge sync --json's stdout is read by the console and by scripts: the final block never goes there, and
// no colour code goes anywhere (these tests run off a terminal). Rule 7: no action, no block.
test("a repository not refreshed ends on one block, on stderr with --json, and a clean pass has none", async () => {
  const failing = hostSays("sync", "", 1, "Permission denied");
  const ctx = fakeContext({ rules: [REPOSITORIES, failing, IN_PR_REVIEW, WHOLE, ...GH_OK, ...prs({}), PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
  assert.equal(ctx.out_lines.length, 1);
  assert.ok(JSON.parse(ctx.out_lines[0]!));
  const all = [...ctx.out_lines, ...ctx.err_lines].join("\n");
  assert.ok(!all.includes("\x1b["));
  assert.equal(ctx.err_lines.filter((l) => l.trim() === "forge sync --host forge-local").length, 1);

  const clean = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, ...prs({}), PR_STATES] });
  await cmdSync(clean, [], { host: "forge-local" });
  assert.ok(!clean.out_lines.some((l) => l.includes("To do next")));
});

// ---------------------------------------------------------------- niveau 2 : la machine de l'humain pousse
const CLONE_OF = (url: string): ExecRule[] => [
  { match: "rev-parse --show-toplevel", stdout: "/clones/web\n" }, { match: "config --get remote.origin.url", stdout: `${url}\n` },
];
const LEVEL2: ExecRule[] = [
  hostSays("receive", line({ repository: "web", mirror: "kept" })), { match: "--get-url ssh://", stdout: "ssh://forge-local/web\n" }, { match: "ls-remote", stdout: "ref: refs/heads/main\tHEAD\nabc\tHEAD\n" },
];
const withClone = () => saveHost({ ...host, clones: { web: "/clones/web" } });

// Règle 7 : le choix du niveau par dépôt.
test("the level of a repository: a deploy key wins, then gh and a known clone, else on demand", () => {
  const ok = { ghReady: true, clone: true };
  assert.equal(chooseLevel({ deployKey: true }, ok), 1);
  assert.equal(chooseLevel({ deployKey: false }, ok), 2);
  assert.equal(chooseLevel({ deployKey: false }, { ...ok, ghReady: false }), 3);
  assert.equal(chooseLevel({ deployKey: false }, { ...ok, clone: false }), 3);
  assert.equal(chooseLevel({ deployKey: false, lfs: true }, ok), 3);
});

// Règle 1 : un dépôt de niveau 2 est rafraîchi, même par un --watch, sans que l'agent soit transmis ni l'hôte
// sollicité pour GitHub ; la lecture est en HTTPS par gh et ne range que sous refs/forge/mirror.
test("--watch refreshes a level-2 repository from this machine: gh over HTTPS, a push, no agent", async () => {
  withClone();
  const ctx = fakeContext({ rules: [{ match: "for-each-ref", stdout: "refs/forge/mirror/heads/agent/T-1.1\n" },
    ...CLONE_OF("git@github.com:o/web.git"), REPOSITORIES, ...LEVEL2, IN_PR_REVIEW, WHOLE, ...GH_OK, ...prs({}), PR_STATES] });
  const stop = new AbortController();
  stop.abort();
  await cmdSync(ctx, [], { host: "forge-local", watch: true, json: true, stop: stop.signal });
  const calls = joined(ctx);
  assert.ok(!calls.some((c) => c.includes("'forge-host' 'team' 'sync'") || /\bssh\b.* -A /.test(c)), calls.join("\n"));
  const fetch = calls.find((c) => / fetch /.test(c))!;
  assert.ok(fetch.includes("https://github.com/o/web.git") && fetch.includes("credential.helper=!gh auth git-credential"), fetch);
  assert.ok(fetch.includes("+refs/heads/*:refs/forge/mirror/heads/*") && !/refs\/heads\/\*:refs\/heads/.test(fetch), fetch);
  const push = ctx.calls.findIndex((c) => c.includes("push"));
  assert.ok(ctx.calls.some((c) => c.includes("for-each-ref") && c.includes("refs/forge/mirror/heads/agent")), "agent branches are dropped before the push");
  assert.ok(push >= 0 && ctx.execOptions[push]!.env!.GIT_SSH_COMMAND!.includes("ForwardAgent=no"));
  assert.ok(calls[push]!.includes("ssh://forge-local/web") && calls[push]!.includes("refs/forge/mirror/heads/*:refs/heads/*"));
  const dflt = ctx.calls.findIndex((c) => c.join(" ").includes("'receive' 'default' 'web'"));
  assert.equal(ctx.execOptions[dflt]!.input, "main");
  assert.ok(calls.some((c) => c.includes("update-ref -d refs/forge/mirror/heads/agent/T-1.1")), calls.join("\n"));
  const pass = JSON.parse(ctx.out_lines[0]!);
  assert.deepEqual(pass.repositories[0], { name: "web", refreshed: true, by: "machine", error: null });
  assert.deepEqual(readManualMirrors("forge-local"), []);
});

// Règle 1 : l'hôte ne fait pas lire avec l'identifiant de l'humain un dépôt que son clone n'est pas.
test("a host naming another repository than the clone's is not read: the repository falls to the agent level", async () => {
  withClone();
  const ctx = fakeContext({ rules: [...CLONE_OF("git@github.com:o/other.git"), REPOSITORIES, ...LEVEL2, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK, ...prs({}), PR_STATES] });
  await cmdSync(ctx, [], { host: "forge-local" });
  const calls = joined(ctx);
  assert.ok(!calls.some((c) => / fetch /.test(c) || c.includes("ls-remote")), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes("'forge-host' 'team' 'sync' 'web'")));
});

test("gh logged out: a level-2 repository is not read, and a watch leaves it alone", async () => {
  withClone();
  const ctx = fakeContext({ rules: [...CLONE_OF("git@github.com:o/web.git"), REPOSITORIES, ...LEVEL2, IN_PR_REVIEW, WHOLE,
    { match: "gh --version", stdout: "gh 2\n" }, { match: "gh auth token", code: 1, stderr: "no oauth token found for github.com" }, { match: "gh auth status", code: 1, stderr: "no" }] });
  const stop = new AbortController();
  stop.abort();
  await cmdSync(ctx, [], { host: "forge-local", watch: true, json: true, stop: stop.signal });
  const calls = joined(ctx);
  assert.ok(!calls.some((c) => / fetch /.test(c) || c.includes("push")), calls.join("\n"));
  assert.equal(JSON.parse(ctx.out_lines[0]!).repositories[0].by, "manual");
});

// Règle 5 : un cas par échec qui revient à chaque passe du chemin de la machine ; chacun dit la cause, le remède
// et le repli (`forge team sync`).
async function level2Fails(rules: ExecRule[]): Promise<string> {
  withClone();
  const ctx = fakeContext({ rules: [...rules, ...CLONE_OF("git@github.com:o/web.git"), REPOSITORIES, ...LEVEL2, IN_PR_REVIEW, WHOLE, ...GH_OK, ...prs({}), PR_STATES] });
  const stop = new AbortController();
  stop.abort();
  await cmdSync(ctx, [], { host: "forge-local", watch: true, json: true, stop: stop.signal });
  const line = JSON.parse(ctx.out_lines[0]!).repositories[0];
  assert.deepEqual([line.by, line.refreshed], ["machine", false]);
  return line.error as string;
}

test("gh logged in without access to the repository: the cause, gh auth login, and the fallback", async () => {
  const error = await level2Fails([{ match: "--get-url https://", stdout: "https://github.com/o/web.git\n" }, { match: " fetch ", code: 128, stderr: "remote: Repository not found.\nfatal: repository 'https://github.com/o/web.git/' not found" }]);
  assert.ok(error.includes("gh auth login") && error.includes("forge team sync web"), error);
});

test("a git configuration rewriting https to ssh: the cause, the rule to remove, and the fallback", async () => {
  const error = await level2Fails([{ match: "--get-url https://", stdout: "git@github.com:o/web.git\n" },
    { match: " fetch ", code: 128, stderr: "fatal: transport 'ssh' not allowed" }]);
  assert.ok(error.includes("insteadOf") && error.includes("forge team sync web"), error);
});

test("a shallow clone: the cause, git fetch --unshallow, and the fallback", async () => {
  const error = await level2Fails([{ match: "--get-url https://", stdout: "https://github.com/o/web.git\n" },
    { match: "push", code: 1, stderr: "! [remote rejected] (shallow update not allowed)" },
    { match: "--is-shallow-repository", stdout: "true\n" }]);
  assert.ok(error.includes("--unshallow") && error.includes("forge team sync web"), error);
});

// T-72, règle 3 : T-31 et T-53 étaient en `qa` avec toutes leurs pull requests fusionnées, et le passage ne lisait que `pr-review`.
for (const status of ["qa", "human-review", "dev"]) {
  test(`a ticket in ${status} with merged pull requests is read, and its merges are sent as each is read`, async () => {
    const inState = hostSays("tickets-read", line({
      tickets: [{ id: "T-4", title: "Merge", status, priority: 1, waiting: 0, held: false, lastQa: null,
        prs: ["https://github.com/o/web/pull/1", "https://github.com/o/web/pull/2"], subtasks: counts,
        base: "current", baseBranch: "main", repository: "o/web" }],
      problems: [],
    }));
    const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), inState, WHOLE, ...GH_OK,
      ...prs({ "agent/T-4.1": "MERGED", "agent/T-4.2": "MERGED" }), hostSays("pr-states", '{"done":true}\n')] });
    assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
    const sent = ctx.calls.map((c, n) => [c.join(" "), ctx.execOptions[n]?.input] as const).filter(([c]) => c.includes("'pr-states' 'T-4'"));
    assert.deepEqual(sent.map(([, input]) => JSON.parse(input!)), [["T-4.1"], ["T-4.2"]]);
    assert.deepEqual(JSON.parse(ctx.out_lines[0]!).tickets, [{ id: "T-4", merged: 2, total: 2, done: true }]);
  });
}

test("a ticket outside pr-review without a pull request is not read", async () => {
  const none = hostSays("tickets-read", line({
    tickets: [{ id: "T-4", title: "Merge", status: "dev", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
      base: "current", baseBranch: "main", repository: "o/web" }],
    problems: [],
  }));
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), none, WHOLE, ...GH_OK, PR_STATES] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local" }), 0);
  assert.ok(!joined(ctx).some((c) => c.includes("ticket-read") || c.includes("'pr-states'")), joined(ctx).join("\n"));
});

// T-126, règle 2 : une branche que GitHub dit fusionnée et que l'hôte ne prouve pas est nommée, jamais comptée fusionnée.
test("a merged pull request the host does not prove is named, counted apart, and never said done", async () => {
  const ctx = fakeContext({ rules: [REPOSITORIES, hostSays("sync", ""), IN_PR_REVIEW, WHOLE, ...GH_OK,
    ...prs({ "agent/T-4.1": "MERGED", "agent/T-4.2": "OPEN" }), hostSays("pr-states", '{"done":false,"unproven":["T-4.1"],"why":{"T-4.1":"agent/T-4.1 is not proven in origin/main (conflict): the trial merge conflicts"}}\n')] });
  assert.equal(await cmdSync(ctx, [], { host: "forge-local", json: true }), 0);
  const pass = JSON.parse(ctx.out_lines[0]!);
  assert.deepEqual(pass.tickets, [{ id: "T-4", merged: 0, total: 2, done: false, unproven: ["T-4.1"] }]);
  const said = ctx.err_lines.join("\n");
  assert.match(said, /T-4\.1: GitHub says agent\/T-4\.1 is merged, but the host does not prove it: .*\(conflict\)/);
  assert.match(said, /forge ticket T-4 merged/);
  assert.ok(!said.includes("1 of 2 merged"), said);
});

// T-130: a watch of a host that waits for the human says it once and runs no pass (it has no terminal to ask on).
test("--watch of a host that waits for the human says so once and makes no ssh", { skip: process.stdin.isTTY }, async () => {
  const dir = join(tmp, ".ssh", "forge-cm");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "forge-local.waiting"), JSON.stringify({ since: 1, why: "refused" }));
  const ctx = fakeContext({ rules: [REPOSITORIES, IN_PR_REVIEW, WHOLE, ...GH_OK, PR_STATES] });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 50);
  await cmdSync(ctx, ["10s"], { host: "forge-local", watch: true, stop: stop.signal });
  assert.equal(joined(ctx).filter((c) => /\bssh\b/.test(c)).length, 0);
  assert.equal(ctx.err_lines.filter((l) => /waits for you/.test(l)).length, 1);
});
