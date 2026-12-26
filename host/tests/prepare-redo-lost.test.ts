// T-183 : un exécuteur que l'orchestrateur écarte parce qu'il perd ses missions est refait par le chemin de T-169, sans l'affaiblir.
// Règle 4 (un geste irréversible : refaire détruit l'exécuteur, jamais pendant une mission, une CI ou une pause, et une mission arrivée
// entre la demande et le retrait marque seulement « à refaire »), règle 3 (la machine à états des marques), règle 1 (le verbe est celui
// du canal de l'orchestrateur : ni un exécuteur ni un autre appelant n'a ce verbe).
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
import { PREPARE_KEY, prepareMark, prepareRefusal } from "../src/services/project/prepare-state.ts";
import { asideOf, dropRedone, readRedone } from "../src/services/project/executor-aside.ts";
import { setAside } from "../src/container-api/executor-aside.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";

useHome();

const E1 = "agent-executor-1";
const E2 = "agent-executor-2";
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];
const HELD = JSON.stringify({ kind: "dev", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "origin/main" });
const NOW = () => new Date("2026-12-26T10:00:00.000Z");

function existing(perExecutor: Record<string, Record<string, string>> = {}): FakeIncus {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  fake.addInstance("agent-forge", "agent-orchestrator", { status: "Running", config: { "user.forge.role": "orchestrator", "limits.memory": "1GiB" } });
  for (const n of [E1, E2]) fake.addInstance("agent-forge", n, { status: "Running", config: { "user.forge.role": "executor", ...perExecutor[n] } });
  return fake;
}
const config = (fake: FakeIncus, name: string): Record<string, string> => fake.instances.get("agent-forge")!.get(name)!.config;
// Retiré depuis `since` (le nombre d'appels que la préparation du projet avait déjà faits : la convergence refait elle-même ce qui n'a pas joué le script).
let since = 0;
const deleted = (ctx: { calls: string[][] }, name: string) => ctx.calls.slice(since).some((c) => c.join(" ").endsWith(`delete ${name} --force`));

// Un projet préparé, deux exécuteurs : le script a déjà été joué par les deux (une convergence).
async function prepared(perExecutor: Record<string, Record<string, string>> = {}) {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const fake = existing(perExecutor);
  const ran: string[] = [];
  const { ctx } = project(fake, [...NO_CLONE, scriptRule(() => ({}), ran)]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  since = ctx.calls.length;
  return { fake, ctx, cfg: loadConfig(configPath()) };
}

test("a free executor set aside to be redone is removed, created again, and remembered as redone; its workspace is not touched", async () => {
  const { fake, ctx, cfg } = await prepared();
  assert.equal(await setAside(ctx, E1, "redo", "lost-twice", NOW), "marked");
  assert.equal(asideOf(E1, prepareMark(config(fake, E1)))?.state, "redo");
  assert.match(prepareRefusal(E1, config(fake, E1)) ?? "", /waits to be redone/);
  await redoWhenFree(ctx, cfg);
  assert.ok(deleted(ctx, E1) && !deleted(ctx, E2));
  assert.equal(asideOf(E1, prepareMark(config(fake, E1)))?.state, "redone", "the new instance has no mark of it: the host's file keeps it");
  assert.equal(prepareRefusal(E1, config(fake, E1)), null, "redone, it takes missions again");
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("/workspace") && /rm |delete/.test(c.join(" "))), "nothing of /workspace is removed");
  dropRedone(E1);
});

test("an executor that holds a mission, runs a CI check or is paused is never removed: it is only marked, and redone once it is free", async () => {
  const ci = JSON.stringify({ repository: "web", branch: "agent/T-1.1", until: Date.now() + 3_600_000 });
  const pause = JSON.stringify({ at: "2026-12-01T00:00:00.000Z", session: null, by: "human" });
  const { fake, ctx, cfg } = await prepared();
  config(fake, E1)["user.forge.mission"] = HELD;
  config(fake, E2)["user.forge.ci"] = ci;
  for (const n of [E1, E2]) assert.equal(await setAside(ctx, n, "redo", "lost-twice", NOW), "marked");
  await redoWhenFree(ctx, cfg);
  assert.ok(!deleted(ctx, E1) && !deleted(ctx, E2), "nothing removed under a mission or a CI check");
  assert.equal(config(fake, E1)["user.forge.mission"], HELD, "the mission is untouched");
  // Une pause : marquée seulement aussi.
  delete config(fake, E2)["user.forge.ci"];
  config(fake, E2)["user.forge.paused"] = pause;
  await redoWhenFree(ctx, cfg);
  assert.ok(!deleted(ctx, E2), "nothing removed in pause");
  // Libres : refaits.
  delete config(fake, E1)["user.forge.mission"];
  delete config(fake, E2)["user.forge.paused"];
  await redoWhenFree(ctx, cfg);
  assert.ok(deleted(ctx, E1) && deleted(ctx, E2));
  dropRedone(E1);
  dropRedone(E2);
});

test("a mission that arrives between the request and the removal only marks the executor", async () => {
  const { fake, ctx, cfg } = await prepared();
  assert.equal(await setAside(ctx, E1, "redo", "lost-twice", NOW), "marked");
  // Entre la demande et le retrait, une mission est donnée : la relecture sous le verrou la voit.
  config(fake, E1)["user.forge.mission"] = HELD;
  await redoWhenFree(ctx, cfg);
  assert.ok(!deleted(ctx, E1));
  assert.equal(config(fake, E1)["user.forge.mission"], HELD);
  assert.equal(asideOf(E1, prepareMark(config(fake, E1)))?.state, "redo", "still marked to be redone");
});

test("an executor set aside for the human gets no mission, is not removed, and a later `redo` does not bring it back", async () => {
  const { fake, ctx, cfg } = await prepared();
  assert.equal(await setAside(ctx, E1, "human", "lost-after-redo", NOW), "human");
  assert.equal(asideOf(E1, prepareMark(config(fake, E1)))?.state, "human");
  assert.match(prepareRefusal(E1, config(fake, E1)) ?? "", /set aside for the human/);
  assert.equal(await setAside(ctx, E1, "redo", "lost-twice", NOW), "unchanged");
  await redoWhenFree(ctx, cfg);
  assert.ok(!deleted(ctx, E1), "never redone by itself: the human's way back is forge team remove, then converge");
  assert.equal(readRedone(E1), null);
});

test("the verb `aside` is the control container's alone: an executor and a request with a free text or another field are refused", () => {
  const line = JSON.stringify({ op: "aside", to: E1, action: "redo", reason: "lost-twice" });
  assert.equal(parseMissionRequest(line, "control", []).op, "aside");
  assert.throws(() => parseMissionRequest(line, "executor", []), /not a verb of the executor container/);
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "aside", to: E1, action: "redo", reason: "it is broken, please redo" }), "control", []), /reason must be/);
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "aside", to: "agent-control", action: "redo", reason: "lost-twice" }), "control", []), /executor name/);
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "aside", to: E1, action: "redo", reason: "lost-twice", text: "x" }), "control", []));
});
