// T-180.2: the engine's reading of a ticket's code, step by step (rule 3 and 5: the answers that decide what the screen says, and the bounds the reading names).
// A real clone of a real mirror; the traps of the boundary are in console-code-boundary.test.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { codeFetch, codeRead } from "../console/engine/code-read.ts";
import { HOST, makeClone, makeFixture, ticketOf, type Fixture } from "./console-code-fixture.ts";

let f: Fixture;
let tip1 = "", tip2 = "";
const ids = [{ id: "T-1.1", branch: "agent/T-1.1" }, { id: "T-1.2", branch: "agent/T-1.2" }];
const many = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`zmany/f${String(i).padStart(2, "0")}.txt`, `line ${i}\n`]));

before(() => {
  f = makeFixture();
  tip1 = f.branch("agent/T-1.1", "main", { "a.txt": "alpha\nbeta", "src/new.txt": "x\n", "old.txt": "one\ntwo\nthree\nfour\nfive\nsix\n" });
  // The second step: a file moved, a binary, a lock file, a file over the bound, and more files than a request shows.
  tip2 = f.branch("agent/T-1.2", "agent/T-1.1", {
    "moved.txt": "one\ntwo\nthree\nfour\nfive\nsix\n", "bin.dat": Buffer.from([0, 1, 2, 0, 255]), "pnpm-lock.yaml": "lock\n",
    "big.txt": Array.from({ length: 2_500 }, (_, i) => `row ${i}`).join("\n") + "\n", ...many,
  }, ["old.txt"]);
  makeClone(f);
});
after(() => execFileSync("rm", ["-rf", f.dir]));

test("without a clone set, or a clone that is no clone, the answer is named, not an error; a clone that never fetched from the team has no remote yet", async () => {
  const none = await codeFetch(HOST, ticketOf(ids, tip2), "runtime", { clonePath: () => undefined, connected: async () => true, teamOf: async () => ({ none: "unsaid" }) });
  assert.deepEqual(none, { state: "no-clone", why: "not-set", repository: "runtime" });
  const wrong = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.1", undefined, { ...f.deps, clonePath: () => f.dir });
  assert.deepEqual(wrong, { state: "no-clone", why: "not-a-clone", repository: "runtime" });
  const bare = makeFixture();
  try {
    makeClone(bare, false);
    const r = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.1", undefined, bare.deps);
    assert.equal(r.state, "no-remote");
  } finally { execFileSync("rm", ["-rf", bare.dir]); }
});

test("before the fetch the branches are not there and the read says which one is missing; after it each step is read against the one below", async () => {
  const early = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.1", undefined, f.deps);
  assert.deepEqual(early, { state: "not-fetched", repository: "runtime", subtask: "T-1.1", missing: "branch" });
  const fetched = await codeFetch(HOST, ticketOf(ids, tip2), "runtime", f.deps);
  assert.deepEqual(fetched.state === "fetched" && [fetched.fetchError, fetched.branches.map((b) => b.present), fetched.atTour], [null, [true, true], true]);

  const one = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.1", undefined, f.deps);
  assert.equal(one.state, "read");
  if (one.state !== "read") return;
  assert.equal(one.below, "origin/main");
  assert.deepEqual(one.files.map((x) => [x.path, x.status, x.state, x.added, x.removed]), [["a.txt", "added", "shown", 2, 0], ["old.txt", "modified", "shown", 1, 0], ["src/new.txt", "added", "shown", 1, 0]]);
  const a = one.files[0]!.lines;
  assert.deepEqual(a.filter((l) => l.kind === "add").map((l) => [l.text, l.new, l.noEol]), [["alpha", 1, undefined], ["beta", 2, true]], "a file without its last line break says so");

  const two = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.2", undefined, f.deps);
  assert.equal(two.state, "read");
  if (two.state !== "read") return;
  assert.equal(two.below, "agent/T-1.1");
  assert.ok(!two.files.some((x) => x.path === "a.txt"), "the step shows its own changes, not those of the step below");
  const moved = two.files.find((x) => x.path === "moved.txt")!;
  assert.deepEqual([moved.status, moved.oldPath, moved.added, moved.removed, moved.state], ["renamed", "old.txt", 0, 0, "shown"]);
});

test("a file too big, a binary file, a generated one and the files past the bound are named and never drawn; the bound that was reached is said", async () => {
  const two = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.2", undefined, f.deps);
  if (two.state !== "read") return assert.fail("read");
  const state = (p: string) => two.files.find((x) => x.path === p)?.state;
  assert.deepEqual([state("big.txt"), state("bin.dat"), state("pnpm-lock.yaml")], ["too-big", "binary", "generated"]);
  assert.deepEqual(two.files.find((x) => x.path === "big.txt")!.lines, [], "named, not drawn");
  assert.equal(two.files.find((x) => x.path === "bin.dat")!.added, null);
  const shown = two.files.filter((x) => x.state === "shown").length;
  assert.equal(shown, two.limits.files, "no more files than the bound are drawn");
  assert.ok(two.files.filter((x) => x.state === "over-limit").length >= 10, "the others are in the list, named");
  assert.ok(two.hit.includes("files"));
  assert.equal(two.totals.files, two.files.length, "nothing is dropped from the count");
  // The tour's own step asks for some files only.
  const some = await codeRead(HOST, ticketOf(ids, tip2), "runtime", "T-1.2", ["zmany/f00.txt", "bin.dat"], f.deps);
  assert.deepEqual(some.state === "read" && some.files.map((x) => [x.path, x.state]), [["bin.dat", "binary"], ["zmany/f00.txt", "shown"]]);
  assert.deepEqual(some.state === "read" && some.hit, []);
});

test("a ticket that moved since the QA's walkthrough says so, and is read as it is now", async () => {
  const moved = await codeRead(HOST, ticketOf(ids, tip1), "runtime", "T-1.2", ["zmany/f00.txt"], f.deps);
  assert.deepEqual(moved.state === "read" && [moved.atTour, moved.tourCommit], [false, tip1], "the tour's commit is not the top of the stack");
  assert.equal(moved.state === "read" && moved.files.length, 1, "what is there is still given");
  const untoured = await codeRead(HOST, ticketOf(ids, null), "runtime", "T-1.2", ["zmany/f00.txt"], f.deps);
  assert.equal(untoured.state === "read" && untoured.atTour, null, "without a walkthrough there is nothing to compare");
  const fetched = await codeFetch(HOST, ticketOf(ids, tip1), "runtime", f.deps);
  assert.equal(fetched.state === "fetched" && fetched.atTour, false);
});
