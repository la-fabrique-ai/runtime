// Règle 6 (T-129) : un marqueur de mode déjà retiré n'avertit pas au converge ; un vrai échec avertit toujours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";

useHome();

const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];
const markerWarnings = (ctx: ReturnType<typeof fakeContext>) => ctx.err_lines.filter((l) => l.includes("old mode markers"));

function converged(): FakeIncus {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } },
  }));
  return FakeIncus.withRuntime({ proxy: true });
}

test("a converge on instances whose mode key is already gone does not warn", async () => {
  const fake = converged();
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] }), ["converge"]), 0);
  // Le converge suivant : la clé est absente, le faux la refuse comme Incus (« not currently set »).
  const again = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(again, ["converge"]), 0);
  assert.deepEqual(markerWarnings(again), []);
});

test("a key removal that fails for another reason still warns", async () => {
  const fake = converged();
  await cmdTeam(fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] }), ["converge"]);
  const again = fakeContext({ incus: fake, rules: [{ match: "config unset", code: 1, stderr: "Error: instance is busy" }, ...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(again, ["converge"]), 0);
  assert.ok(markerWarnings(again).length > 0, again.err_lines.join("\n"));
});
