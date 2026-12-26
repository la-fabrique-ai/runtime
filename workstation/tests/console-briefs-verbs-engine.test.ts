// T-160: the engine's actions `briefs.remove`, `briefs.sent` and `briefs.versions` send the protocol's verbs under the capability
// `briefs.protocol`, check the names before sending, relay the host's refusal, and run no `forge` command. `briefs.push` alone
// keeps the command (a request holds 2 MiB, a set's archive up to about 200 MiB).
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const VERBS = ["briefs.remove", "briefs.sent", "briefs.versions"];
const hello = (capabilities: string[], verbs = VERBS) => ({ protocol: 1, commit: "a".repeat(40), verbs, capabilities });
const hash = "a".repeat(64);
const PAYLOAD: Record<string, object> = {
  "briefs.remove": { set: "notes-v2", brief: "a.md" },
  "briefs.sent": { set: "notes-v2", files: [{ path: "notes-v2/a.md", hash }] },
  "briefs.versions": { set: "notes-v2" },
};
const ANSWER: Record<string, object> = {
  "briefs.remove": { set: "notes-v2", brief: "a.md", removed: true, tickets: ["T-1"] },
  "briefs.sent": { set: "notes-v2", files: 1 },
  "briefs.versions": { entries: { "a.md": { version: 2, files: { "a.md": hash } } } },
};

for (const verb of VERBS) {
  test(`${verb}: sent with the validated names, the host's answer given with its host, no forge command`, async (t) => {
    const r = runtime(t);
    r.put("hello", hello(["briefs.protocol"]));
    r.put(verb, ANSWER[verb]);
    const answer = await r.action(verb, PAYLOAD[verb]);
    assert.deepEqual({ ...answer.data, host: undefined }, { ...ANSWER[verb], host: undefined }, JSON.stringify(answer));
    assert.equal(answer.data.host, "forge-dev");
    assert.deepEqual(r.calls().filter((c) => c.verb === verb).map((c) => c.params), [PAYLOAD[verb]]);
    assert.deepEqual(r.forgeCalls(), []);
  });

  test(`${verb} on a host without the capability or the verb says host_outdated and sends nothing`, async (t) => {
    for (const h of [hello([]), hello(["briefs.protocol"], []), undefined]) {
      const r = runtime(t);
      if (h) r.put("hello", h);
      assert.equal((await r.action(verb, PAYLOAD[verb])).error?.code, "host_outdated");
      assert.equal(r.calls().filter((c) => c.verb === verb).length, 0);
    }
  });

  test(`${verb}: a set name that leaves its folder is refused before anything is sent`, async (t) => {
    const r = runtime(t);
    r.put("hello", hello(["briefs.protocol"]));
    for (const set of ["../x", "a/b", 3]) {
      assert.equal((await r.action(verb, { ...PAYLOAD[verb], set })).error?.code, "invalid_brief_set_name", String(set));
    }
    assert.equal(r.calls().filter((c) => c.verb === verb).length, 0);
  });
}

test("briefs.remove refuses a brief path that goes deeper or out, and relays the host's refusal", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["briefs.protocol"]));
  for (const brief of ["../a.md", "d/a.md", "/a.md"]) assert.ok((await r.action("briefs.remove", { set: "notes-v2", brief })).error, brief);
  assert.equal(r.calls().filter((c) => c.verb === "briefs.remove").length, 0);
  r.put("briefs.remove", { v: 1, ok: false, error: { code: "refused", message: "le jeu du Studio" } });
  const refused = await r.action("briefs.remove", PAYLOAD["briefs.remove"]);
  assert.deepEqual([refused.error?.code, refused.error?.message], ["failed", "le jeu du Studio"]);
});

test("briefs.sent refuses files out of bound, a bad path or a bad hash, sending nothing", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["briefs.protocol"]));
  const many = Array.from({ length: 5001 }, (_, i) => ({ path: `notes-v2/f${i}.md`, hash }));
  for (const files of [many, [{ path: "../a.md", hash }], [{ path: "notes-v2/a.md", hash: "xyz" }], "no"]) {
    assert.ok((await r.action("briefs.sent", { set: "notes-v2", files })).error);
  }
  assert.equal(r.calls().filter((c) => c.verb === "briefs.sent").length, 0);
});
