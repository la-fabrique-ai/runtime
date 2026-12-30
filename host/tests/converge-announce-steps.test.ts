// T-241.1 : `forge-host team converge --announce-steps` annonce ses trois phases par des lignes d'un format fixe ;
// sans l'option, sa sortie n'a aucune de ces lignes.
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
const marks = (lines: string[]): string[] => lines.filter((l) => l.startsWith("@@forge-step"));

function project(): FakeIncus {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } },
  }));
  return FakeIncus.withRuntime({ proxy: true });
}

test("with --announce-steps, each phase begins and ends once, in order; without it, no line", async () => {
  const fake = project();
  const quiet = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(quiet, ["converge"]), 0);
  assert.deepEqual(marks(quiet.out_lines), []);

  const loud = fakeContext({ incus: fake, rules: [...NO_CLONE, ...RULES] });
  assert.equal(await cmdTeam(loud, ["converge"], { announceSteps: true }), 0);
  assert.deepEqual(marks(loud.out_lines), [
    "@@forge-step 1 begin orchestrator-control", "@@forge-step 1 end orchestrator-control",
    "@@forge-step 1 begin executors", "@@forge-step 1 end executors",
    "@@forge-step 1 begin pilot", "@@forge-step 1 end pilot",
  ]);
});

test("a converge that stops on an error fails the phase it was in", async () => {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, env: join(home, "missing.env") } },
  }));
  const ctx = fakeContext({ incus: FakeIncus.withRuntime({ proxy: true }), rules: [...NO_CLONE, ...RULES] });
  await assert.rejects(cmdTeam(ctx, ["converge"], { announceSteps: true }));
  assert.deepEqual(marks(ctx.out_lines), ["@@forge-step 1 begin orchestrator-control", "@@forge-step 1 fail orchestrator-control"]);
});
