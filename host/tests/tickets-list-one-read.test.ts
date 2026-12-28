import { test } from "node:test";
import assert from "node:assert/strict";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

// T-208.1, règle 6 : `tickets.list` lisait la liste d'Incus trois fois (membres, mémoire, disque) ; une fois suffit.
useHome();
const rpc = async (f: ReturnType<typeof project>, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));
// Ce que la lecture lance après la réponse du contrôle (la lecture du contrôle est celle de control.ts, hors de ce test).
const listsAfterControl = (f: ReturnType<typeof project>) => {
  const at = f.ctx.calls.findLastIndex((c) => c.join(" ").includes("forge-team tickets"));
  assert.ok(at >= 0);
  return f.ctx.calls.slice(at).filter((c) => c.includes("incus") && c.includes("list"));
};

test("tickets.list runs `incus list` once", async () => {
  const fake = inControl();
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running" });
  const f = project(fake, [{ match: "forge-team tickets", stdout: '{"tickets":[],"problems":[]}' }]);
  const ok = await rpc(f, { v: 1, verb: "tickets.list" });
  assert.equal(ok.ok, true);
  assert.deepEqual(Object.keys(ok.data).sort(), ["awaitingReview", "problems", "tickets"]);
  assert.equal(listsAfterControl(f).length, 1);
});
