import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import { agentRef, githubRef, realStartsFrom } from "../src/services/git/ship-plan.ts";
import { git } from "../../tests/lib/git-layout.ts";

// T-23, rule 4 (an irreversible gesture: signing). One function decides where a ticket that waits for another
// starts, for forge ship, fetch and review (checkedStartsFrom calls it): each state of the stack is a real git
// repository, and what is checked is the limit and which commits would be the ticket's own (those ship signs).
// R is the clone: refs/remotes/<remote>/agent/* is the team mirror, refs/remotes/origin/main the repository's base.
// Ticket T-1 (awaited) has the top agent/T-1.1; ticket T-2 has the bottom agent/T-2.1.
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-starts-from-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const R = "team";
const main = githubRef("main");
// A commit with `file`, on the branch checked out, then the branch moved to `ref` (a full ref name).
function commit(ref: string, file: string, parent: string | null, content = file): string {
  if (parent === null) git(dir, "checkout", "-q", "--orphan", "tmp"); else git(dir, "checkout", "-q", "--detach", parent);
  fs.writeFileSync(path.join(dir, file), `${content}\n`);
  git(dir, "add", file);
  git(dir, "commit", "-q", "-m", file);
  const sha = git(dir, "rev-parse", "HEAD");
  git(dir, "update-ref", ref, sha);
  return sha;
}
const subject = (sha: string) => git(dir, "log", "-1", "--format=%s", sha);
const agent = (task: string) => agentRef(R, task);

// What the ticket would sign: the commits of its top that its limit does not have.
async function limitOf(): Promise<{ limit: string; own: string[] }> {
  const from = await realStartsFrom(createContext(), dir, R, { branch: "agent/T-1.1" }, { branch: "agent/T-2.1" }, main);
  const limit = from === null ? main : agent("T-1.1");
  const own = git(dir, "rev-list", "--reverse", agent("T-2.1"), `^${limit}`).split("\n").filter(Boolean).map(subject);
  return { limit: from === null ? "base" : "awaited", own };
}

// m0 on the base; T-1's A1 on it; T-2's B1 on A1.
function stack(): { m0: string; a1: string; b1: string } {
  const m0 = commit(main, "m0", null);
  const a1 = commit(agent("T-1.1"), "A1", m0);
  const b1 = commit(agent("T-2.1"), "B1", a1);
  return { m0, a1, b1 };
}

test("the awaited ticket is intact: the ticket stands on it, only its own commit is signed", async () => {
  stack();
  assert.deepEqual(await limitOf(), { limit: "awaited", own: ["B1"] });
});

test("a fix was added under the awaited ticket: the ticket still stands on it", async () => {
  const { a1 } = stack();
  commit(agent("T-1.1"), "A2-fix", a1);
  assert.deepEqual(await limitOf(), { limit: "awaited", own: ["B1"] });
});

test("the awaited ticket was rewritten and the ticket replaced on it: the limit is the new top", async () => {
  const { m0 } = stack();
  const a1 = commit(agent("T-1.1"), "A1", m0, "rewritten");
  commit(agent("T-2.1"), "B1", a1);
  assert.deepEqual(await limitOf(), { limit: "awaited", own: ["B1"] });
});

// GitHub holds re-signed copies, never the mirror's commits: the common point stays where the ticket left the awaited branch.
test("the awaited ticket merged by a merge commit: the limit is still the awaited branch", async () => {
  const { m0, a1 } = stack();
  const signed = commit("refs/tmp/signed", "A1", m0, "signed");
  git(dir, "checkout", "-q", "--detach", m0);
  git(dir, "merge", "-q", "--no-ff", "-m", "merge", signed);
  git(dir, "update-ref", main, "HEAD");
  assert.notEqual(git(dir, "rev-parse", main), a1);
  assert.deepEqual(await limitOf(), { limit: "awaited", own: ["B1"] });
});

test("the awaited ticket squashed: the limit is still the awaited branch", async () => {
  const { m0 } = stack();
  commit(main, "squash-of-T-1", m0);
  assert.deepEqual(await limitOf(), { limit: "awaited", own: ["B1"] });
});

test("the awaited ticket rebased onto the base: the limit is still the awaited branch", async () => {
  const { m0 } = stack();
  commit(main, "A1", m0, "re-signed");
  assert.deepEqual(await limitOf(), { limit: "awaited", own: ["B1"] });
});

test("the ticket replaced on the base after the merge: the limit is the base, A's commits are not the ticket's", async () => {
  const { m0 } = stack();
  const merged = commit(main, "A1", m0, "re-signed");
  commit(agent("T-2.1"), "B1", merged);
  assert.deepEqual(await limitOf(), { limit: "base", own: ["B1"] });
});

test("the ticket started from the base because the awaited ticket was done: the limit is the base", async () => {
  const { m0 } = stack();
  const merged = commit(main, "A1", m0, "re-signed");
  const m2 = commit(main, "m2", merged);
  commit(agent("T-2.1"), "B1", m2);
  assert.deepEqual(await limitOf(), { limit: "base", own: ["B1"] });
});

test("an awaited branch or a base missing from the clone is kept: the caller's own check says what to fetch", async () => {
  stack();
  git(dir, "update-ref", "-d", main);
  const from = { branch: "agent/T-1.1" };
  assert.equal(await realStartsFrom(createContext(), dir, R, from, { branch: "agent/T-2.1" }, main), from);
});
