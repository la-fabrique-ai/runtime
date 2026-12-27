// T-191.1: the base of a ticket as the HOST gives it (`ticket.read`: a branch name, `main`) is read and fetched as the same ref as `origin/main`.
// Rule 6 (a bug that happened: the Review tab said "the base is not in your clone" on a real host) and rule 1 (what the console refuses to turn into a ref).
// The fakes carry the host's form (console-code-fixture.ts `ticketOf`), not an `origin/` the host never sends.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { codeFetch, codeRead } from "../console/engine/code-read.ts";
import { git, HOST, makeClone, makeFixture, ticketOf, type Fixture } from "./console-code-fixture.ts";

let f: Fixture;
const ids = [{ id: "T-1.1", branch: "agent/T-1.1" }, { id: "T-1.2", branch: "agent/T-1.2" }];
const read = (base: string, over: { startsFrom?: { ticket: string; branch: string } | null } = {}) => codeRead(HOST, ticketOf(ids, null, { base, ...over }), "runtime", "T-1.1", undefined, f.deps);

before(async () => {
  f = makeFixture();
  f.branch("agent/T-1.1", "main", { "a.txt": "alpha\n" });
  f.branch("agent/T-1.2", "agent/T-1.1", { "b.txt": "beta\n" });
  f.branch("agent/T-9.1", "main", { "z.txt": "zeta\n" });
  makeClone(f);
  // The clone's `origin` is a GitHub address that git rewrites to the local mirror, so the base fetch is real and offline.
  git(f.clone, "remote", "set-url", "origin", "https://github.com/o/runtime.git");
  git(f.clone, "config", `url.${f.mirror}.insteadOf`, "https://github.com/o/runtime.git");
  git(f.clone, "config", "protocol.file.allow", "always");
  await codeFetch(HOST, ticketOf(ids, null), "runtime", f.deps);
});
after(() => execFileSync("rm", ["-rf", f.dir]));

test("the base as the host gives it (main) and origin/main are the same reference: both are read", async () => {
  const plain = await read("main"), prefixed = await read("origin/main");
  assert.equal(plain.state, "read");
  assert.deepEqual(plain.state === "read" && [plain.below, plain.files.map((x) => x.path)], ["origin/main", ["a.txt"]]);
  assert.deepEqual(prefixed, plain);
});

test("the refresh brings the base in as refs/remotes/origin/main when the host gives main, and the read then works", async () => {
  git(f.clone, "update-ref", "-d", "refs/remotes/origin/main");
  assert.deepEqual(await read("main"), { state: "not-fetched", repository: "runtime", subtask: "T-1.1", missing: "base" }, "a ref that is really absent is said as such");
  const fetched = await codeFetch(HOST, ticketOf(ids, null, { base: "main" }), "runtime", f.deps);
  assert.deepEqual(fetched.state === "fetched" && fetched.fetchError, null);
  assert.equal((await read("main")).state, "read");
  git(f.clone, "update-ref", "-d", "refs/remotes/origin/main");
  await codeFetch(HOST, ticketOf(ids, null, { base: "origin/main" }), "runtime", f.deps);
  assert.equal((await read("origin/main")).state, "read");
});

test("a base that is valid but not in the clone says so; one that is empty or refused is another answer, and no ref is made for it", async () => {
  assert.deepEqual(await read("nope"), { state: "not-fetched", repository: "runtime", subtask: "T-1.1", missing: "base" });
  // `HEAD`, a stack base, a dotted name, an option, a doubled slash and the empty base never become a ref.
  for (const bad of ["", "HEAD", "origin/HEAD", "stack:T-1", "a..b", "-x", "a//b", "origin/", "x.lock", "main\nx"]) {
    const r = await codeRead(HOST, ticketOf(ids, null, { base: bad }), "runtime", "T-1.1", undefined, f.deps);
    assert.deepEqual(r, { state: "not-fetched", repository: "runtime", subtask: "T-1.1", missing: "base-unknown" }, JSON.stringify(bad));
  }
  const fetched = await codeFetch(HOST, ticketOf(ids, null, { base: "a..b" }), "runtime", f.deps);
  assert.equal(fetched.state, "fetched");
  assert.equal(git(f.clone, "for-each-ref", "refs/remotes/origin/a").trim(), "", "no ref was made for a refused base");
});

test("the branch the ticket starts from comes before the base; when it is not in the clone the base is not used in its place", async () => {
  const startsFrom = { ticket: "T-9", branch: "agent/T-9.1" };
  assert.deepEqual(await read("main", { startsFrom }), { state: "not-fetched", repository: "runtime", subtask: "T-1.1", missing: "base" });
  git(f.clone, "update-ref", "refs/remotes/forge-t/agent/T-9.1", git(f.work, "rev-parse", "agent/T-9.1").trim());
  const r = await read("main", { startsFrom });
  assert.deepEqual(r.state === "read" && [r.below, r.files.map((x) => x.path).sort()], ["agent/T-9.1", ["a.txt"]]);
  assert.equal((await read("main", { startsFrom: { ticket: "T-9", branch: "other" } })).state === "not-fetched" && "base-unknown", "base-unknown");
});
