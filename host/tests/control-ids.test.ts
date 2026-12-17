// The ids of forge-orch the reserved channel runs under (control.ts): read before each request of its own, kept
// for a minute inside a session only, and forgotten when the control container did not answer (rule 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Context, ExecResult } from "../../shared/src/system/context.ts";
import { forgetOrchIds, humanCall, keepOrchIds } from "../src/workstation-api/control.ts";

function control(clientCode = 0) {
  const idCalls: string[][] = [];
  const ctx = {
    exec: async (argv: string[]): Promise<ExecResult> => {
      if (argv.includes("id")) { idCalls.push(argv); return { code: 0, stdout: "1002\n", stderr: "" }; }
      return { code: clientCode, stdout: clientCode === 0 ? '{"ok":true}\n' : "", stderr: "boom" };
    },
  } as unknown as Context;
  return { ctx, idCalls };
}

test("a request of its own reads the ids each time; a session reads them once, and forgets them after a failed call", async () => {
  const alone = control();
  await humanCall(alone.ctx, {});
  await humanCall(alone.ctx, {});
  assert.equal(alone.idCalls.length, 4);

  keepOrchIds();
  forgetOrchIds();
  const session = control();
  await humanCall(session.ctx, {});
  await humanCall(session.ctx, {});
  assert.equal(session.idCalls.length, 2);

  const broken = control(2);
  await assert.rejects(humanCall(broken.ctx, {}));
  await humanCall(session.ctx, {});
  assert.equal(session.idCalls.length, 4);
});
