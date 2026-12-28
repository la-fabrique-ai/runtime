// T-206.3 (rule 2, a contract with the host, and rule 4 for the refusals): the engine's `ci.write` sends the verb `project.ci-write` with the value the screen read (`from`) and nothing else,
// only to a host that announces the capability of the same name, and `host.size` says whether it does (the screen then offers the field; else the terminal).
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";
import { READ } from "./console-folders-fixture.ts";

const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: ["project.read", "project.ci-write"], capabilities });
const PAYLOAD = { repository: "web", ci: { command: "pnpm test", timeoutSeconds: 600 }, from: null };

test("the verb is sent with the repository, the new CI and the value that was read; the answer is the CI the host read back", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.ci-write"]));
  r.put("project.ci-write", { repository: "web", ci: { command: "pnpm test", timeoutSeconds: 600 } });
  const { data } = await r.action("ci.write", PAYLOAD);
  assert.deepEqual(data, { host: "forge-dev", repository: "web", ci: { command: "pnpm test", timeoutSeconds: 600 } });
  const calls = r.calls().filter((c) => c.verb === "project.ci-write");
  assert.deepEqual(calls.map((c) => c.params), [{ repository: "web", ci: PAYLOAD.ci, from: null }]);
});

test("a host that does not announce the capability is never sent the verb: the answer says to update it", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.ci"]));
  const reply = await r.action("ci.write", PAYLOAD);
  assert.equal(reply.error?.code, "host_outdated");
  assert.equal(r.calls().filter((c) => c.verb === "project.ci-write").length, 0);
});

test("a refusal of the host (a changed CI, a bound, an unknown repository) comes back as it is said, with the code `stale` kept; nothing is made up", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.ci-write"]));
  r.put("project.ci-write", { v: 1, ok: false, error: { code: "stale", message: "the CI changed" } });
  const stale = await r.action("ci.write", PAYLOAD);
  assert.deepEqual([stale.error?.code, stale.error?.message], ["stale", "the CI changed"]);
  r.put("project.ci-write", { v: 1, ok: false, error: { code: "usage", message: "command too long" } });
  const usage = await r.action("ci.write", PAYLOAD);
  assert.deepEqual([usage.error?.code, usage.error?.message], ["failed", "command too long"]);
});

test("a request that is not of the shape is refused before the host is asked", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.ci-write"]));
  for (const body of [{ ...PAYLOAD, repository: "../x" }, { ...PAYLOAD, repository: 3 }, { ...PAYLOAD, ci: "pnpm test" }, { ...PAYLOAD, from: undefined }]) {
    assert.ok((await r.action("ci.write", body as never)).error, JSON.stringify(body));
  }
  assert.equal(r.calls().filter((c) => c.verb === "project.ci-write").length, 0);
});

test("host.size says whether the host announces the verb", async (t) => {
  const r = runtime(t);
  r.put("project.read", READ);
  r.put("hello", hello(["project.ci-write"]));
  assert.equal((await r.action("host.size", {})).data.ciWrite, true);
  r.put("hello", hello(["project.ci"]));
  assert.equal((await r.action("host.size", {})).data.ciWrite, undefined);
});
