// T-183 : le contrôle de sortie avant une mission. Règle 1 (une frontière : il ne porte aucun secret et ne lit rien dans /workspace ; sa
// réponse est une donnée bornée, lue fermée) et règle 2 (un contrat : l'échec est une phrase que l'orchestrateur reconnaît).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { isExitCheckFailure } from "../../shared/src/container-api/aside.ts";
import { EXIT_CHECK_SCRIPT, readExitCheck, requireExit } from "../src/container-api/executor-aside.ts";

const E1 = "agent-executor-1";
const run = (rule: { stdout?: string; code?: number; timedOut?: boolean }) => {
  const ctx = fakeContext({ rules: [{ match: "node -e", ...rule }] });
  return { ctx, check: () => requireExit(ctx, E1) };
};

test("a reached provider passes; every other answer is a failure the orchestrator recognises", async () => {
  await run({ stdout: '{"ok":true}\n' }).check();
  const bad: { stdout?: string; code?: number; timedOut?: boolean }[] = [
    { stdout: '{"ok":false,"what":"ENETUNREACH"}' }, { stdout: "" }, { stdout: "not json" }, { stdout: '{"ok":"true"}' }, { stdout: "[]" },
    { stdout: '{"ok":true}', code: 1 }, { timedOut: true, code: 0, stdout: "" },
  ];
  for (const rule of bad) {
    const { check } = run(rule);
    await assert.rejects(check, (e: Error) => isExitCheckFailure(e.message), JSON.stringify(rule));
  }
});

test("the answer is read closed and bounded: a long or hostile « what » is cut and made printable", () => {
  const out = readExitCheck(`{"ok":false,"what":"${"x".repeat(5000)}\\u001b[31m"}`);
  assert.equal(out.ok, false);
  assert.ok(!out.ok && out.what.length <= 120 && !/\u001b/.test(out.what));
});

test("the check carries no secret and reads nothing in /workspace: it opens a TLS connection to the provider and sends nothing", async () => {
  assert.ok(!/workspace|readFile|require\("fs"\)|child_process|TOKEN|SECRET|KEY/i.test(EXIT_CHECK_SCRIPT));
  const { ctx, check } = run({ stdout: '{"ok":true}' });
  await check();
  const call = ctx.calls.map((c) => c.join(" ")).find((c) => c.includes("node -e"))!;
  assert.ok(call.includes(`exec ${E1} --user 1001`) && call.includes("-- node -e") && !call.includes("/workspace"), "run as the agent's user, never root");
});
