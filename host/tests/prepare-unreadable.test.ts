// Une marque de préparation illisible (T-169) : l'exécuteur est fermé aux missions (prepareRefusal), n'a ni jeton ni clone,
// et se retire même dans la config, comme prepareRefusal le conseille (remove, puis converge).
import { test } from "node:test";
import assert from "node:assert/strict";
import { home, project, useHome } from "../../tests/lib/control-fixture.ts";
import { installScript } from "../../tests/lib/prepare-archive.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { PREPARE_KEY } from "../src/services/project/prepare-state.ts";

useHome();

const E1 = "agent-executor-1";
const calls = (ctx: { calls: string[][] }) => ctx.calls.map((c) => c.join(" "));

test("converge puts no token, instructions or clone in an executor whose preparation mark is unreadable; remove retires it though it is in the config", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\ntrue\n" });
  const { fake } = project(undefined, [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }]);
  await cmdTeam(project(fake, []).ctx, ["converge"], { hostMemory: 2 ** 40 });
  fake.instances.get("agent-forge")!.get(E1)!.config[PREPARE_KEY] = "x";

  const again = project(fake, [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }]).ctx;
  await cmdTeam(again, ["converge"], { hostMemory: 2 ** 40 });
  assert.ok(!calls(again).some((c) => c.includes(E1) && (c.includes("claude-token") || c.includes("CLAUDE.md") || c.includes(" clone "))));

  // Un converge refait lui-même la préparation d'une marque illisible (prepare-redo) : la marque n'est plus illisible ensuite.
  const after = fake.instances.get("agent-forge")!.get(E1)!.config[PREPARE_KEY];
  assert.notEqual(after, "x");

  // Illisible de nouveau : remove le retire malgré la config, comme prepareRefusal le dit.
  fake.instances.get("agent-forge")!.get(E1)!.config[PREPARE_KEY] = "x";
  const rm = project(fake, []).ctx;
  assert.equal(await cmdTeam(rm, ["remove", E1], { force: true }), 0);
  assert.equal(fake.instances.get("agent-forge")!.get(E1), undefined);
});
