// T-180.2: a done fix in the stack is no step of the reading: it shares the branch of what it fixes, so it must not hide the step above it, nor the QA's commit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { codeFetch, codeRead } from "../console/engine/code-read.ts";
import { HOST, makeClone, makeFixture, ticketOf, type Fixture } from "./console-code-fixture.ts";

let f: Fixture;
let tip2 = "", tip3 = "";
const sub = (id: string, kind: string, fixes?: string) => ({ id, branch: kind === "fix" ? `agent/${fixes}` : `agent/${id}`, kind });

before(() => {
  f = makeFixture();
  f.branch("agent/T-1.1", "main", { "a.txt": "a\n" });
  tip2 = f.branch("agent/T-1.2", "agent/T-1.1", { "b.txt": "b\n" });
  tip3 = f.branch("agent/T-1.3", "agent/T-1.2", { "c.txt": "c\n" });
  makeClone(f);
});
after(() => execFileSync("rm", ["-rf", f.dir]));

const whole = (list: ReturnType<typeof sub>[], tour: string) => ticketOf(list, tour);

test("a done fix in the middle of the stack: the step above it is read against the sub-task it follows", async () => {
  const w = whole([sub("T-1.1", "implementation"), sub("T-1.2", "implementation"), sub("T-1.5", "fix", "T-1.2"), sub("T-1.3", "implementation")], tip3);
  const fetched = await codeFetch(HOST, w, "runtime", f.deps);
  assert.deepEqual(fetched.state === "fetched" && fetched.branches.map((b) => b.subtask), ["T-1.1", "T-1.2", "T-1.3"]);
  const r = await codeRead(HOST, w, "runtime", "T-1.3", undefined, f.deps);
  assert.equal(r.state, "read");
  assert.deepEqual(r.state === "read" && [r.below, r.files.map((x) => x.path), r.atTour], ["agent/T-1.2", ["c.txt"], true]);
});

test("a done fix on top of the stack: the ticket has not moved since the QA", async () => {
  const w = whole([sub("T-1.1", "implementation"), sub("T-1.2", "implementation"), sub("T-1.5", "fix", "T-1.2")], tip2);
  const fetched = await codeFetch(HOST, w, "runtime", f.deps);
  assert.equal(fetched.state === "fetched" && fetched.atTour, true);
});
