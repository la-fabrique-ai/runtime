// T-184 : un exécuteur marqué « à refaire » et libre est refait tout de suite, un par un, jamais pendant qu'une session travaille.
// Règle 3 (la machine à états de la file : un libre et marqué est refait au même appel, un libéré pendant qu'un autre se refait entre
// dans la même file, l'état de l'équipe dit « attend son tour derrière ») et règle 4 (un geste irréversible : retirer une machine ;
// jamais sur une mission, une CI ou une pause, même marquée). Sans attente réelle : aucune horloge, la file est appelée à la main.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { installScript, scriptRule } from "../../tests/lib/prepare-archive.ts";
import { home, project, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { redoWhenFree } from "../src/services/project/prepare-redo.ts";
import { setAside } from "../src/container-api/executor-aside.ts";
import { dropRedone } from "../src/services/project/executor-aside.ts";
import { endRebuild, readRebuild, setRebuildStep, rebuildView } from "../src/services/project/rebuild-state.ts";
import { PREPARE_KEY, writePrepareMark } from "../src/services/project/prepare-state.ts";

useHome();

const E1 = "agent-executor-1";
const E2 = "agent-executor-2";
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];
const HELD = JSON.stringify({ kind: "dev", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "origin/main" });
const NOW = () => new Date("2026-12-26T10:00:00.000Z");

function existing(): FakeIncus {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  fake.addInstance("agent-forge", "agent-orchestrator", { status: "Running", config: { "user.forge.role": "orchestrator", "limits.memory": "1GiB" } });
  for (const n of [E1, E2]) fake.addInstance("agent-forge", n, { status: "Running", config: { "user.forge.role": "executor" } });
  return fake;
}
const config = (fake: FakeIncus, name: string): Record<string, string> => fake.instances.get("agent-forge")!.get(name)!.config;
let since = 0;
// L'indice du premier appel (depuis la préparation du projet) dont le texte finit par `tail`, ou -1.
const at = (ctx: { calls: string[][] }, re: RegExp): number => ctx.calls.slice(since).findIndex((c) => re.test(c.join(" ")));

async function prepared() {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const fake = existing();
  const { ctx } = project(fake, [...NO_CLONE, scriptRule(() => ({}))]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  since = ctx.calls.length;
  return { fake, ctx, cfg: loadConfig(configPath()) };
}

test("two free marked executors are redone one after the other: the second is removed only once the first is back", async () => {
  const { ctx, cfg } = await prepared();
  for (const n of [E1, E2]) assert.equal(await setAside(ctx, n, "redo", "lost-twice", NOW), "marked");
  const reports = await redoWhenFree(ctx, cfg, { hostMemory: 2 ** 40 });
  assert.deepEqual(reports.filter((r) => r.effect !== "unchanged").map((r) => [r.executor, r.effect]), [[E1, "redone"], [E2, "redone"]]);
  const removeFirst = at(ctx, /delete agent-executor-1 --force/);
  const removeSecond = at(ctx, /delete agent-executor-2 --force/);
  assert.ok(removeFirst >= 0 && removeSecond > removeFirst);
  // Entre les deux retraits, le premier a été recréé (une création de ce nom) : jamais deux machines retirées à la fois.
  const between = ctx.calls.slice(since + removeFirst + 1, since + removeSecond).map((c) => c.join(" "));
  assert.ok(between.some((c) => /\b(init|launch) \S+ agent-executor-1\b/.test(c)), "E1 is created again before E2 is removed");
  assert.equal(readRebuild(E1), null, "the rebuild state ends with the preparation");
  assert.equal(readRebuild(E2), null);
  dropRedone(E1);
  dropRedone(E2);
});

test("an executor freed while another is redone enters the same queue, in the same call", async () => {
  const { fake, ctx, cfg } = await prepared();
  config(fake, E2)["user.forge.mission"] = HELD;
  for (const n of [E1, E2]) assert.equal(await setAside(ctx, n, "redo", "lost-twice", NOW), "marked");
  // E2 tient une mission : la file ne refait que E1 ; la mission de E2 est libérée pendant que E1 se refait (la création appelle la file à son tour).
  const first = redoWhenFree(ctx, cfg, { hostMemory: 2 ** 40 });
  delete config(fake, E2)["user.forge.mission"];
  const joined = redoWhenFree(ctx, cfg, { hostMemory: 2 ** 40 });
  assert.equal(joined, first, "a call during a pass joins it: nothing is started twice");
  const reports = await first;
  assert.deepEqual(reports.filter((r) => r.effect === "redone").map((r) => r.executor), [E1, E2]);
  dropRedone(E1);
  dropRedone(E2);
});

test("an executor that holds a mission, a CI check or a pause is never removed by the queue, marked or not", async () => {
  const ci = JSON.stringify({ repository: "web", branch: "agent/T-1.1", until: Date.now() + 3_600_000 });
  const { fake, ctx, cfg } = await prepared();
  config(fake, E1)["user.forge.mission"] = HELD;
  config(fake, E2)["user.forge.ci"] = ci;
  for (const n of [E1, E2]) assert.equal(await setAside(ctx, n, "redo", "lost-twice", NOW), "marked");
  assert.deepEqual(await redoWhenFree(ctx, cfg, { hostMemory: 2 ** 40 }), []);
  config(fake, E2)["user.forge.paused"] = JSON.stringify({ at: "2026-12-01T00:00:00.000Z", session: null, by: "human" });
  delete config(fake, E2)["user.forge.ci"];
  assert.deepEqual(await redoWhenFree(ctx, cfg, { hostMemory: 2 ** 40 }), []);
  assert.equal(at(ctx, /delete agent-executor/), -1, "nothing removed");
  assert.equal(config(fake, E1)["user.forge.mission"], HELD);
});

test("the state of the team says the rebuild and the turn, never free", async () => {
  const { fake, ctx } = await prepared();
  const instance = (n: string) => fake.instances.get("agent-forge")!.get(n) as unknown as Parameters<typeof rebuildView>[1];
  // Retiré, pas encore recréé : plus d'instance, et le fichier de l'hôte garde l'étape.
  setRebuildStep(E1, "removed", NOW());
  const others = [{ name: E1, inst: undefined }, { name: E2, inst: instance(E2) }];
  assert.deepEqual(rebuildView(E1, undefined, false, null, others), { state: "rebuilding", step: "removed", since: NOW().toISOString() });
  // L'autre, marqué et libre : il attend derrière le premier.
  await writePrepareMark(ctx, E2, { state: "redo", fingerprint: null, at: "2026-12-26T09:00:00.000Z", seconds: 0 });
  assert.deepEqual(rebuildView(E2, instance(E2), true, "2026-12-26T09:00:00.000Z", others), { state: "queued", behind: E1, since: "2026-12-26T09:00:00.000Z" });
  // Marqué mais tenant du travail : pas « en file » (il n'est pas libre) ; la marque de préparation le dit déjà.
  assert.equal(rebuildView(E2, instance(E2), false, "2026-12-26T09:00:00.000Z", others), null);
  // La reconstruction finie, le fichier s'efface, et celui qui attendait n'attend plus derrière personne.
  endRebuild(E1);
  assert.deepEqual(rebuildView(E2, instance(E2), true, "2026-12-26T09:00:00.000Z", [{ name: E1, inst: instance(E1) }, { name: E2, inst: instance(E2) }]), { state: "queued", behind: null, since: "2026-12-26T09:00:00.000Z" });
});

test("a rebuild file left by a host that restarted means rebuilding while the instance is missing or half created, and is dropped once the instance is whole", async () => {
  const { fake } = await prepared();
  const real = fake.instances.get("agent-forge")!.get(E1) as unknown as Parameters<typeof rebuildView>[1];
  setRebuildStep(E1, "script", NOW());
  assert.equal(rebuildView(E1, undefined, false, null, [])?.state, "rebuilding");
  const half = { ...real!, config: { ...real!.config, "user.forge.provisioning": E1 } };
  assert.equal(rebuildView(E1, half, false, null, [])?.state, "rebuilding");
  assert.equal(rebuildView(E1, real, true, null, []), null, "an entire instance is not rebuilding, whatever the file says");
  assert.equal(readRebuild(E1), null, "and the stale file is dropped");
  assert.equal(PREPARE_KEY.startsWith("user.forge"), true);
});
