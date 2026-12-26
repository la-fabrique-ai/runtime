// T-134 : `forge-host team chain-ticket` passe par le canal réservé de l'humain (jamais celui du Pilote), la lecture sans
// `confirm`, l'écriture avec ; la ligne du canal sort sur stdout, un refus garde son code (règle 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ExecRule } from "../../tests/lib/fake-context.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const ORCH_IDS: ExecRule[] = [{ match: "id -u forge-orch", stdout: "1002\n" }, { match: "id -g forge-orch", stdout: "1002\n" }];
const client = "/opt/forge/containers/control/src/human-client.ts";

test("team chain-ticket sends the reading, then confirm only when told, with the setting as a boolean; a refusal is relayed", async () => {
  const read = '{"ok":true,"already":false,"confirmed":false,"chain":true,"effect":"starts-now","price":"replaced-on-review"}';
  const { ctx } = project(inControl(), [...ORCH_IDS, { match: client, stdout: `${read}\n` }]);
  assert.equal(await cmdTeam(ctx, ["chain-ticket", "T-2", "on"]), 0);
  assert.deepEqual(ctx.out_lines, [read]);
  assert.equal(await cmdTeam(ctx, ["chain-ticket", "T-2", "off", "confirm"]), 0);
  const inputs = ctx.calls.flatMap((c, i) => (c.includes(client) ? [JSON.parse(ctx.execOptions[i]!.input!)] : []));
  assert.deepEqual(inputs, [{ op: "chain-ticket", id: "T-2", chain: true }, { op: "chain-ticket", id: "T-2", chain: false, confirm: true }]);
  for (const bad of [["T-2"], ["T-2", "maybe"], ["T-2", "on", "yes"]]) {
    await assert.rejects(() => cmdTeam(ctx, ["chain-ticket", ...bad]), /chain-ticket/);
  }
  const refused = project(inControl(), [...ORCH_IDS, { match: client, code: 1, stdout: '{"ok":false,"error":"x"}\n', stderr: "chain-ticket: no\n" }]).ctx;
  assert.equal(await cmdTeam(refused, ["chain-ticket", "T-2", "on", "confirm"]), 1);
});

test("the host announces the chain gesture by a named capability of hello", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.chain"));
});
