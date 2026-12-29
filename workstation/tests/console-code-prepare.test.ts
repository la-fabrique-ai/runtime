// T-238.1: the Review tab fetches the ticket's branches by itself, even in a clone that never fetched from the team (rules 1, 2, 6 of the project's tests).
// One real git repository for the file (console-code-fixture.ts), no real host: the host's side is the fixture's `host` (what it answers, what was asked of it), the address of the mirror is the engine's test seam.
// What is proved: the fetch and the preparation write nothing but the team's references and the team source's own keys; a hostile name is refused before git runs; a closed connection fetches nothing and asks nothing;
// each failure gives its reason of the closed list, and git's text never reaches the reply.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { codeFetch, codeRead, teamInProject } from "../console/engine/code-read.ts";
import { declareTeamRemote } from "../console/engine/git-read.ts";
import { arm, git, HOST, makeClone, makeFixture, proveArmed, ticketOf, tree, type Fixture } from "./console-code-fixture.ts";

let f: Fixture;
const ids = [{ id: "T-1.1", branch: "agent/T-1.1" }, { id: "T-1.2", branch: "agent/T-1.2" }];
// The ticket starts from a team branch, so the base is not fetched from GitHub (no network in a test).
const ticket = (subtasks = ids) => ticketOf(subtasks, null, { startsFrom: { ticket: "T-0", branch: "agent/T-9.1" } });
// The team is the repository's own name on the host, so the source the engine declares is `forge-runtime`, as `forge fetch` would name it.
const SOURCE = [
  "remote.forge-runtime.uploadpack=forge-host team upload-pack runtime", "remote.forge-runtime.tagopt=--no-tags", "remote.forge-runtime.prunetags=false",
  `remote.forge-runtime.fetch=+refs/heads/*:refs/remotes/forge-runtime/*`, `remote.forge-runtime.url=${HOST}:team-runtime`,
];

const config = (): string[] => git(f.clone, "config", "--local", "--list").split("\n").filter(Boolean).sort();
const refs = (): string[] => git(f.clone, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean);
const outside = (): string[] => refs().filter((r) => !r.startsWith(`refs/remotes/forge-runtime/`));

/** A clone that never fetched from the team: only `main`, an `origin` that is a GitHub address (never contacted), no team source. */
function fresh(): void {
  execFileSync("rm", ["-rf", f.clone]);
  makeClone(f, false);
  git(f.clone, "remote", "set-url", "origin", "git@github.com:acme/runtime.git");
  f.host.open = true; f.host.team = { team: "runtime" }; f.host.asked.length = 0;
}

before(() => {
  f = makeFixture();
  f.branch("agent/T-1.1", "main", { "a.txt": "alpha\n" });
  f.branch("agent/T-1.2", "agent/T-1.1", { "b.txt": "beta\n" });
});
after(() => execFileSync("rm", ["-rf", f.dir]));

test("a clone that never fetched from the team is prepared and read: the source is declared with what forge fetch writes, and only the team's references arrive", async () => {
  fresh();
  const before = { config: config(), outside: outside(), tree: tree(f.clone), head: git(f.clone, "rev-parse", "HEAD") };
  const r = await codeFetch(HOST, ticket(), "runtime", f.deps);
  assert.deepEqual(r.state === "fetched" && [r.fetchError, r.branches.map((b) => b.present)], [null, [true, true]]);
  assert.deepEqual(f.host.asked, ["acme/runtime"]);
  // The configuration gained the source's own keys and nothing else.
  const added = config().filter((l) => !before.config.includes(l));
  assert.deepEqual(added, [...SOURCE].sort());
  assert.deepEqual(config().filter((l) => before.config.includes(l)), before.config);
  // No branch, no tag, no origin reference changed; the working tree and HEAD are the same.
  assert.deepEqual(outside(), before.outside);
  assert.deepEqual([tree(f.clone), git(f.clone, "rev-parse", "HEAD")], [before.tree, before.head]);
  assert.ok(refs().some((x) => x.startsWith("refs/remotes/forge-runtime/agent/T-1.1 ")));
  // Read without a command: the second step, against the first.
  const read = await codeRead(HOST, ticket(), "runtime", "T-1.2", undefined, f.deps);
  assert.equal(read.state === "read" ? read.files.map((x) => x.path).join() : read.state, "b.txt");
});

test("a clone that already has the source is not asked the team and not rewritten", async () => {
  fresh();
  git(f.clone, "remote", "add", "forge-runtime", `${HOST}:team-runtime`);
  const was = config();
  const r = await codeFetch(HOST, ticket(), "runtime", f.deps);
  assert.equal(r.state === "fetched" && r.fetchError, null);
  assert.deepEqual([f.host.asked, config()], [[], was]);
});

test("a closed connection fetches nothing, reads nothing of the host and says so, with or without the source", async () => {
  for (const withSource of [false, true]) {
    fresh();
    if (withSource) git(f.clone, "remote", "add", "forge-runtime", `${HOST}:team-runtime`);
    f.host.open = false;
    const was = { config: config(), refs: refs() };
    assert.deepEqual(await codeFetch(HOST, ticket(), "runtime", f.deps), { state: "connection-closed", repository: "runtime" });
    assert.deepEqual([f.host.asked, config(), refs()], [[], was.config, was.refs]);
  }
});

test("the closed list of reasons: no clone, a folder that is no clone, a team the host does not say, a repository it does not know, a fetch that fails or takes too long", async () => {
  fresh();
  assert.deepEqual(await codeFetch(HOST, ticket(), "runtime", { ...f.deps, clonePath: () => undefined }), { state: "no-clone", why: "not-set", repository: "runtime" });
  assert.deepEqual(await codeFetch(HOST, ticket(), "runtime", { ...f.deps, clonePath: () => f.dir }), { state: "no-clone", why: "not-a-clone", repository: "runtime" });
  for (const none of ["unsaid", "unknown"] as const) {
    f.host.team = { none };
    assert.deepEqual(await codeFetch(HOST, ticket(), "runtime", f.deps), { state: "no-remote", repository: "runtime", why: "team-unknown" });
  }
  // The host names the team of another repository than the one asked for: this clone is not the ticket's.
  f.host.team = { team: "other" };
  assert.equal((await codeFetch(HOST, ticket(), "runtime", f.deps)).state, "no-remote");
  // An origin that is not a GitHub address cannot be said to the host at all.
  git(f.clone, "remote", "set-url", "origin", f.mirror);
  f.host.asked.length = 0; f.host.team = { team: "runtime" };
  assert.equal((await codeFetch(HOST, ticket(), "runtime", f.deps)).state, "no-remote");
  assert.deepEqual(f.host.asked, []);
  assert.deepEqual(config().filter((l) => l.startsWith("remote.forge-")), []);
  // The source is there and the fetch fails, or is too long: the reason is one word, never git's text.
  git(f.clone, "remote", "add", "forge-runtime", `${HOST}:team-runtime`);
  const gone = { ...f.deps, fetchOptions: { ...f.deps.fetchOptions!, address: () => join(f.dir, "no-such-secret-place.git") } };
  const failed = await codeFetch(HOST, ticket(), "runtime", gone);
  assert.equal(failed.state === "fetched" && failed.fetchError, "failed");
  assert.ok(!JSON.stringify(failed).includes("no-such-secret-place"));
  const slow = { ...f.deps, fetchOptions: { ...f.deps.fetchOptions!, uploadPack: "sleep 20 #", timeoutMs: 300 } };
  const long = await codeFetch(HOST, ticket(), "runtime", slow);
  assert.equal(long.state === "fetched" && long.fetchError, "timeout");
});

test("a source declared under another address is never overwritten, and the fetch then says failed", async () => {
  fresh();
  git(f.clone, "remote", "add", "forge-runtime", "ssh://elsewhere.example/other.git");
  const was = config();
  const r = await codeFetch(HOST, ticket(), "runtime", f.deps);
  assert.equal(r.state === "fetched" && r.fetchError, "failed");
  assert.deepEqual(config(), was);
});

test("a hostile host alias, team name or branch is refused before git runs, with every trap of the clone armed", async () => {
  fresh();
  arm(f);
  assert.ok(proveArmed(f, "main", "main").length > 0); // the traps are live: plain git makes them write their markers (erased after)
  const was = { config: config(), refs: refs(), tree: tree(f.clone) };
  for (const alias of ["-oProxyCommand=touch x", "forge-a b", "forge-", "forge-a:b", "", "other"]) {
    assert.equal(await declareTeamRemote(f.clone, alias, "runtime"), false, alias);
    assert.equal((await codeFetch(alias, ticket(), "runtime", { ...f.deps, clonePath: () => f.clone })).state, "no-clone", alias);
  }
  for (const team of ["-x", "a b", "A", "t;touch x", "t/../x", "", "t--u", "x".repeat(70), "t\nurl"]) assert.equal(await declareTeamRemote(f.clone, HOST, team), false, team);
  // The branch of a sub-task is exactly `agent/<id>`: anything else gets no reference and no refspec.
  f.host.team = { team: "runtime" };
  const hostile = ticket([{ id: "T-1.1", branch: "agent/T-1.1 --upload-pack=touch" }, { id: "T-1.2", branch: "-oProxyCommand=x" }, { id: "T-1.3", branch: "agent/T-1.2" }]);
  const r = await codeFetch(HOST, hostile, "runtime", f.deps);
  assert.deepEqual(r.state === "fetched" && r.branches.map((b) => b.present), [false, false, false]);
  assert.deepEqual(f.ran(), []);
  assert.equal(existsSync(join(f.clone, "x")), false);
  assert.deepEqual(tree(f.clone), was.tree);
  assert.deepEqual(refs().filter((x) => !x.startsWith("refs/remotes/forge-")), was.refs.filter((x) => !x.startsWith("refs/remotes/forge-")));
  assert.deepEqual(readFileSync(join(f.clone, ".git", "HEAD"), "utf8").trim(), "ref: refs/heads/main");
});

test("the team a host says is read from its project: the entry whose repository is the clone's, case apart", () => {
  const project = { repositories: { runtime: { repo: "Acme/Runtime" }, web: { repo: "acme/web" } } };
  assert.deepEqual(teamInProject(project, "acme/runtime"), { team: "runtime" });
  assert.deepEqual(teamInProject(project, "acme/none"), { none: "unknown" });
  for (const bad of [null, undefined, "x", {}, { repositories: 3 }]) assert.deepEqual(teamInProject(bad, "acme/runtime"), { none: "unsaid" });
});
