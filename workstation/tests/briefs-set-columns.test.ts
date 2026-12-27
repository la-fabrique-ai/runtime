// forge briefs set-columns : la capacité demandée avant d'écrire (règle 2), un cas nominal et des échecs (règle 5).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcRefuses } from "../../tests/lib/fake-rpc.ts";
import { cmdBriefs } from "../src/commands/briefs/index.ts";
import { saveHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-briefs-columns-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const hello = (capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: "a".repeat(40), verbs: ["hello", "briefs.columns"], capabilities });
const sent = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb !== "hello").map((r) => [r.verb, r.params]);
const ARGS = ["set-columns", "specs/Needs/a.md", '{"Priorité":"Haute","Pilote":null}'];

test("the values go in JSON by the verb; the host's refusal fails the command", async () => {
  const ok = fakeContext({ rules: [hello(["briefs.columns"]), rpcAnswers("briefs.columns", { set: "specs", path: "Needs/a.md", columns: ["Priorité"], ignored: [], reread: false, replaced: [] })] });
  assert.equal(await cmdBriefs(ok, ARGS, { expect: "r1" }), 0);
  assert.deepEqual(sent(ok), [["briefs.columns", { set: "specs", path: "Needs/a.md", values: { Priorité: "Haute", Pilote: null }, expect: "r1" }]]);
  const no = fakeContext({ rules: [hello(["briefs.columns"]), rpcRefuses("briefs.columns", "refused", "unknown_option")] });
  await assert.rejects(cmdBriefs(no, ARGS), /unknown_option/);
});

test("nothing is sent to a host without the capability, nor for values that are not a JSON object", async () => {
  const old = fakeContext({ rules: [hello([])] });
  await assert.rejects(cmdBriefs(old, ARGS), /forge update/);
  assert.deepEqual(sent(old), []);
  for (const json of ["Haute", "[]", "{}"]) {
    const ctx = fakeContext({ rules: [hello(["briefs.columns"])] });
    await assert.rejects(cmdBriefs(ctx, ["set-columns", "specs/a.md", json]));
    assert.deepEqual(sent(ctx), []);
  }
});
