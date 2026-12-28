// The measure's « left the session » count: only a read on an ssh program of its own (docs/reading.md, « The reading budget »).
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyExec, splitCountLines } from "../console/engine/measure.ts";

const own = ["ssh", "-o", "BatchMode=yes", "-o", "IdentityAgent=none", "h", "--", "'forge-host' 'rpc'"];

test("ssh -O check and ssh-add -L are not reads that left the session", () => {
  assert.equal(classifyExec(["ssh", "-O", "check", "h"]), "sshCheck");
  assert.equal(classifyExec(["ssh-add", "-L"]), "agentList");
  assert.equal(classifyExec(["ssh", "-O", "exit", "h"]), "other");
});

test("a read on its own ssh program is counted", () => {
  assert.equal(classifyExec(own), "own");
});

test("the text says what each count is", () => {
  const text = splitCountLines({ sessionsOpened: 1, requestsOnAProgramOfTheirOwn: 0, sshChecks: 1, agentListings: 2, otherPrograms: 0, failed: [] }).join("\n");
  assert.match(text, /reads that left the session for an ssh program of their own: 0 \(expected 0\)/);
  assert.match(text, /ssh -O check 1/);
  assert.match(text, /ssh-add -L 2/);
});
