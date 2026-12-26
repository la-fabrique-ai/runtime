// T-180.2 — the frontier of the engine that reads a ticket's code in the maintainer's clone (rule 1: a security boundary, one lane per case).
// A real clone of a real mirror, armed with every way git can be made to run a command from a repository: none of them may run, and the fetch writes review
// references only. The branch below holds hostile data (control characters, a name that looks like an option).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { codeFetch, codeRead } from "../console/engine/code-read.ts";
import { fetchReviewRefs, patchOf, pathIsSafe, refIsSafe, resolveRef, teamRef } from "../console/engine/git-read.ts";
import { arm, git, HOST, makeClone, makeFixture, proveArmed, ticketOf, tree, type Fixture } from "./console-code-fixture.ts";

let f: Fixture;
let tip1 = "", tip2 = "";
const whole = () => ticketOf([{ id: "T-1.1", branch: "agent/T-1.1" }, { id: "T-1.2", branch: "agent/T-1.2" }], tip2);

before(() => {
  f = makeFixture();
  tip1 = f.branch("agent/T-1.1", "main", { "a.txt": "alpha\nbeta", "src/new.txt": "x\n" });
  tip2 = f.branch("agent/T-1.2", "agent/T-1.1", {
    "ctl.txt": "red \u001b[31mred\u001b[0m\nbidi \u202eevil\u202c\nbell \u0007 csi \u009b\n",
    "-rf": "a file whose name looks like an option\n",
    "esc\u001b[2Jname.txt": "hidden name\n",
  });
  makeClone(f);
  arm(f);
});
after(() => execFileSync("rm", ["-rf", f.dir]));

test("the traps are armed: plain git, run by the test, makes each of them write its marker", () => {
  // A control for the other tests: a clone whose traps never fire would prove nothing.
  git(f.clone, "fetch", "-q", "--no-tags", f.mirror, "+refs/heads/agent/T-1.1:refs/remotes/probe/a", "+refs/heads/agent/T-1.2:refs/remotes/probe/b");
  const seen = proveArmed(f, "refs/remotes/probe/a", "refs/remotes/probe/b");
  for (const trap of ["diff-driver", "fsmonitor", "filter-clean", "hook-reference-transaction"]) assert.ok(seen.includes(trap), `${trap} is armed (${seen.join(", ")})`);
  git(f.clone, "update-ref", "-d", "refs/remotes/probe/a"); git(f.clone, "update-ref", "-d", "refs/remotes/probe/b");
  // The test's own plain git ran the hooks again while it cleaned up: the markers start over empty for the tests that follow.
  for (const m of f.ran()) execFileSync("rm", ["-f", join(f.markers, m)]);
});

test("fetching and reading the stack runs no hook, filter, diff driver, external diff, monitor, pager or credential program of the repository", async () => {
  // Even the environment of the engine cannot name one (GIT_EXTERNAL_DIFF is not passed on).
  process.env.GIT_EXTERNAL_DIFF = `touch ${join(f.markers, "env-external-diff")}; true`;
  process.env.GIT_PAGER = `touch ${join(f.markers, "env-pager")}; cat`;
  try {
    const fetched = await codeFetch(HOST, whole(), "runtime", f.deps);
    assert.equal(fetched.state, "fetched");
    const first = await codeRead(HOST, whole(), "runtime", "T-1.1", undefined, f.deps);
    const second = await codeRead(HOST, whole(), "runtime", "T-1.2", undefined, f.deps);
    assert.equal(first.state, "read");
    assert.equal(second.state, "read");
  } finally { delete process.env.GIT_EXTERNAL_DIFF; delete process.env.GIT_PAGER; }
  assert.deepEqual(f.ran(), [], "no marker: nothing of the repository was run");
});

test("the fetch changes only review references: not the branch checked out, not the working tree, not the clone's configuration", async () => {
  const before = { head: git(f.clone, "rev-parse", "HEAD"), branch: git(f.clone, "symbolic-ref", "HEAD"), config: readFileSync(join(f.clone, ".git", "config"), "utf8"), tree: tree(f.clone) };
  const refsBefore = git(f.clone, "for-each-ref", "--format=%(refname)").split("\n").filter(Boolean);
  // A mirror that moved: the fetch has something to write.
  const moved = f.branch("agent/T-1.2", "agent/T-1.2", { "later.txt": "later\n" });
  const r = await codeFetch(HOST, ticketOf([{ id: "T-1.1", branch: "agent/T-1.1" }, { id: "T-1.2", branch: "agent/T-1.2" }], moved), "runtime", f.deps);
  assert.equal(r.state === "fetched" && r.fetchError, null);
  assert.equal(git(f.clone, "rev-parse", "HEAD"), before.head);
  assert.equal(git(f.clone, "symbolic-ref", "HEAD"), before.branch);
  assert.equal(readFileSync(join(f.clone, ".git", "config"), "utf8"), before.config);
  assert.deepEqual(tree(f.clone), before.tree);
  const added = git(f.clone, "for-each-ref", "--format=%(refname)").split("\n").filter((x) => x && !refsBefore.includes(x));
  assert.ok(added.every((x) => x.startsWith("refs/remotes/")), `only review references: ${added.join(" ")}`);
  assert.equal(git(f.clone, "rev-parse", "refs/remotes/forge-t/agent/T-1.2").trim(), moved, "and the moved branch is there");
  assert.deepEqual(f.ran(), []);
  tip2 = moved;
});

test("a reference or a path that looks like an option is refused, and an address or a refspec that does is not fetched", async () => {
  for (const ref of ["--upload-pack=x", "refs/remotes/forge-t/--output=x", "refs/remotes/-x/agent/T-1.1", "refs/remotes/forge-t/agent/../../x", "-x", "refs/remotes/forge-t/a b"]) {
    assert.equal(refIsSafe(ref), false, ref);
    assert.equal(await resolveRef(f.clone, ref), null, ref);
  }
  for (const p of ["-rf", "--output=/tmp/x", "", "a\nb", "a\u001bb"]) assert.equal(pathIsSafe(p), false, JSON.stringify(p));
  assert.equal(await patchOf(f.clone, tip1, tip2, ["-rf"]), null, "a path with a dash first is never given to git");
  assert.equal(await patchOf(f.clone, "--stat", tip2, ["a.txt"]), null, "an id that is not hexadecimal is never given to git");
  const out = join(f.dir, "should-not-exist");
  assert.equal((await fetchReviewRefs(f.clone, `--upload-pack=touch ${out}`, ["+refs/heads/main:refs/remotes/x/main"], {})).ok, false);
  assert.equal((await fetchReviewRefs(f.clone, f.mirror, ["+refs/heads/main:refs/heads/main"], { protocols: ["file"] })).ok, false, "a refspec that writes a branch is not one");
  assert.equal((await fetchReviewRefs(f.clone, f.mirror, ["+refs/heads/main:refs/remotes/x/../../heads/y"], { protocols: ["file"] })).ok, false);
  assert.deepEqual(f.ran(), []);
});

test("a branch that is not exactly agent/<sub-task> is never asked for, never read", async () => {
  for (const branch of ["agent/other", "main", "agent/T-1.1/../T-1.2", "--all", "agent/T-1.2", null]) {
    // `T-1.1` with someone else's branch name, or none.
    assert.equal(teamRef("forge-t", "T-1.1", branch), null, String(branch));
  }
  const hostile = ticketOf([{ id: "T-1.1", branch: "agent/T-1.1" }, { id: "T-1.2", branch: "main" }], tip2);
  const fetched = await codeFetch(HOST, hostile, "runtime", f.deps);
  assert.deepEqual(fetched.state === "fetched" && fetched.branches.map((b) => [b.subtask, b.branch, b.present]), [["T-1.1", "agent/T-1.1", true], ["T-1.2", null, false]]);
  const read = await codeRead(HOST, hostile, "runtime", "T-1.2", undefined, f.deps);
  assert.equal(read.state, "not-fetched");
});

test("control and bidirectional characters of a diff, and of a file name, are shown as marks: no escape sequence reaches the screen", async () => {
  const read = await codeRead(HOST, whole(), "runtime", "T-1.2", undefined, f.deps);
  assert.equal(read.state, "read");
  if (read.state !== "read") return;
  const everything = JSON.stringify(read.files);
  for (const c of ["\u001b", "\u202e", "\u202c", "\u0007", "\u009b"]) assert.ok(!everything.includes(c), `no raw ${JSON.stringify(c)}`);
  const ctl = read.files.find((x) => x.path === "ctl.txt")!;
  assert.equal(ctl.state, "shown");
  assert.deepEqual(ctl.lines.filter((l) => l.kind === "add").map((l) => [l.text, l.marked]), [
    ["red ⟦U+001B⟧[31mred⟦U+001B⟧[0m", true], ["bidi ⟦U+202E⟧evil⟦U+202C⟧", true], ["bell ⟦U+0007⟧ csi ⟦U+009B⟧", true],
  ]);
  // A name that holds a control character, or starts with a dash, is named and not read.
  const odd = read.files.filter((x) => x.state === "refused").map((x) => x.path).sort();
  assert.deepEqual(odd, ["-rf", "esc⟦U+001B⟧[2Jname.txt"]);
  assert.deepEqual(f.ran(), []);
});
