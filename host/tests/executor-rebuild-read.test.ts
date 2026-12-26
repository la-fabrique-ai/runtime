// T-184 : la lecture que le poste fait de l'état de l'équipe (`forge team status --json`, la console) dit la reconstruction, jamais « libre » ;
// un hôte sans exécuteur à refaire ne rend aucun champ de plus (règle 2 : un champ optionnel, annoncé par une capacité).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { useHome } from "../../tests/lib/control-fixture.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { memberStatuses } from "../src/workstation-api/reads.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { endRebuild, setRebuildStep } from "../src/services/project/rebuild-state.ts";
import { PREPARE_KEY } from "../src/services/project/prepare-state.ts";
import { REBUILD_CAPABILITY } from "../../shared/src/container-api/rebuild.ts";

useHome();
const E1 = "agent-executor-1";
const E2 = "agent-executor-2";

function team() {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  for (const n of [E1, E2]) fake.addInstance("agent-forge", n, { status: "Running", config: { "user.forge.role": "executor" } });
  return { fake, ctx: fakeContext({ incus: fake }), p: loadConfig(configPath()).project! };
}
const read = async (t: ReturnType<typeof team>) => (await memberStatuses(t.ctx, t.p, null, undefined, { marks: true })).members;

test("an executor being rebuilt reads `unknown` with its step and the time, one marked and free waits its turn behind it; the others carry no new field", async () => {
  const t = team();
  assert.equal((await read(t)).some((m) => "rebuild" in m), false, "an older host's shape: nothing more when nothing is rebuilt");
  // E1 retiré, pas encore recréé ; E2 marqué à refaire et libre.
  t.fake.instances.get("agent-forge")!.delete(E1);
  setRebuildStep(E1, "script", new Date("2026-12-26T09:51:00.000Z"));
  t.fake.instances.get("agent-forge")!.get(E2)!.config[PREPARE_KEY] = JSON.stringify({ state: "redo", fingerprint: null, at: "2026-12-26T09:45:00.000Z", seconds: 0 });
  const members = await read(t);
  const one = members.find((m) => m.name === E1)!;
  assert.deepEqual([one.session, one.rebuild], ["unknown", { state: "rebuilding", step: "script", since: "2026-12-26T09:51:00.000Z" }]);
  const two = members.find((m) => m.name === E2)!;
  assert.deepEqual(two.rebuild, { state: "queued", behind: E1, since: "2026-12-26T09:45:00.000Z" });
  assert.notEqual(two.session, "free");
  endRebuild(E1);
  assert.equal(members.find((m) => m.name === "agent-control")!.rebuild, undefined);
});

test("the host announces the capability a client asks for: no version, no guess", async () => {
  assert.ok((await declaredCapabilities()).includes(REBUILD_CAPABILITY));
});
