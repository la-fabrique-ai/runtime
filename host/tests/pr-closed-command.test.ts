// T-221 : forge team pr-closed, le retour du poste sur les pull requests sans objet, et la capacité qui l'annonce.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdTeam } from "../src/commands/team/index.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { type ExecRule } from "../../tests/lib/fake-context.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const ORCH_IDS: ExecRule[] = [{ match: "id -u forge-orch", stdout: "1002\n" }, { match: "id -g forge-orch", stdout: "1002\n" }];
const results = [{ subtask: "T-1.2", state: "closed", reason: "subtask-cancelled" }];

test("team pr-closed sends the results read on stdin through the reserved channel and says how many were noted", async () => {
  const client: ExecRule = { match: "human-client.ts", stdout: '{"ok":true,"noted":1,"already":0}\n' };
  const { ctx } = project(inControl(), [...ORCH_IDS, client]);
  assert.equal(await cmdTeam(ctx, ["pr-closed", "T-1"], { stdin: async () => JSON.stringify(results) }), 0);
  const i = ctx.calls.findIndex((c) => c.join(" ").includes("human-client.ts"));
  assert.deepEqual(JSON.parse(ctx.execOptions[i]!.input!), { op: "pr-closed", id: "T-1", closed: results });
  assert.deepEqual(JSON.parse(ctx.out_lines.at(-1)!), { noted: 1, already: 0 });
});

test("team pr-closed refuses what is not a JSON array before it asks the channel anything; a refusal of the channel is its code", async () => {
  const { ctx } = project(inControl(), [...ORCH_IDS]);
  await assert.rejects(cmdTeam(ctx, ["pr-closed", "T-1"], { stdin: async () => "{}" }), /JSON array/);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("human-client.ts")));
  const refused: ExecRule = { match: "human-client.ts", code: 1, stderr: "pr-closed: something is not a pull request that T-1 asks to close\n" };
  const r = project(inControl(), [...ORCH_IDS, refused]);
  assert.equal(await cmdTeam(r.ctx, ["pr-closed", "T-1"], { stdin: async () => JSON.stringify(results) }), 1);
});

test("the host announces the closing of pull requests by a capability", async () => {
  assert.ok((await declaredCapabilities()).includes("tickets.pr-closing"));
});
