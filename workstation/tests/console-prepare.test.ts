// T-169 : la console et le script de préparation des exécuteurs. Le moteur lit l'état par la commande forge et la sortie par le verbe
// `executor.prepare-output`, sous la capacité `project.prepare` ; un hôte qui ne l'annonce pas n'est jamais interrogé et l'écran reste comme avant.
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { runtime } from "./console-fixture.ts";

const STAND_IN = "export class View {}; const H = (globalThis.__herdr ??= {});"
  + " const none = (name) => (...args) => { if (H[name]) return H[name](...args); throw new Error('not in Herdr App'); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const TextView = { markdown: (...args) => none('markdown')(...args) }, Input = { new: (...args) => none('input')(...args) }, InputState = {}, Textarea = { new: (...args) => none('input')(...args) }, TextareaState = {}, ScrollHandle = {}, Scrollbar = { horizontal: (...args) => none('div')(...args) }, Popover = { new: (...args) => none('popover')(...args) };";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});

const lib = await import(new URL("../console/screen/main.ts", import.meta.url).href) as Record<string, any>;
const { memberFacts, prepareOffers, prepareText } = lib;
import { prepareOf } from "../console/engine/engine.ts";

const FP = "ab".repeat(32);
const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: ["executor.prepare-output"], capabilities });
const OUTPUT = { executor: "e1", state: "failed", fingerprint: FP, at: "2026-12-24T10:00:00Z", seconds: 12, text: "boom\u001b[31m\nsecret-looking line", bytes: 30 };

test("prepare.output asks the verb under the capability, and the text comes back cleaned of control characters", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.prepare"]));
  r.put("executor.prepare-output", OUTPUT);
  const a = await r.action("prepare.output", { executor: "e1" });
  assert.equal(a.data.executor, "e1");
  assert.ok(!a.data.text.includes("\u001b"));
  assert.deepEqual(r.calls().filter((c) => c.verb === "executor.prepare-output").map((c) => c.params), [{ executor: "e1" }]);
});

test("without the capability nothing is asked: the output says host_outdated, the reading says unsupported, the removal runs no command", async (t) => {
  for (const h of [hello([])]) {
    const r = runtime(t);
    r.put("hello", h);
    assert.equal((await r.action("prepare.output", { executor: "e1" })).error?.code, "host_outdated");
    const read = await r.action("prepare.read", {});
    assert.deepEqual([read.data?.supported, read.data?.script], [false, null]);
    assert.equal((await r.action("prepare.remove", {})).error?.code, "host_outdated");
    assert.equal(r.calls().filter((c) => c.verb === "executor.prepare-output").length, 0);
    assert.deepEqual(r.forgeCalls(), []);
  }
});

test("an executor name that is not a name is refused before anything is sent", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.prepare"]));
  for (const executor of ["../x", "a b", 3, ""]) assert.ok((await r.action("prepare.output", { executor })).error, String(executor));
  assert.equal(r.calls().filter((c) => c.verb === "executor.prepare-output").length, 0);
});

test("prepare.read gives the script the command read; prepare.remove runs the command with --yes and gives what the host did", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.prepare"]));
  writeFileSync(r.path("forge-project.json"), JSON.stringify({ stdout: JSON.stringify({ version: 1, script: { fingerprint: FP, files: [{ path: "prepare.sh", bytes: 3 }] }, executors: [] }) }));
  const read = await r.action("prepare.read", {});
  assert.deepEqual(read.data.script, { fingerprint: FP, files: 1 });
  writeFileSync(r.path("forge-project.json"), JSON.stringify({ stdout: JSON.stringify({ version: 1, fingerprint: null, previous: FP, files: 0, executors: [{ executor: "e1", effect: "redone" }, { executor: "e2", effect: "failed" }] }), code: 1 }));
  const removed = await r.action("prepare.remove", {});
  assert.equal(removed.data.removed, true);
  assert.deepEqual(removed.data.executors.map((e: { effect: string }) => e.effect), ["redone", "failed"]);
  assert.ok(r.forgeCalls().some((c) => c.join(" ").startsWith("project prepare remove --yes")));
});

test("a removal whose command says nothing readable is an unknown outcome, not a refusal", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["project.prepare"]));
  writeFileSync(r.path("forge-project.json"), JSON.stringify({ stdout: "boom", code: 2 }));
  assert.equal((await r.action("prepare.remove", {})).error?.code, "outcome_unknown");
});

test("the team carries the preparation of a member as the host says it, the tail cleaned, and nothing from a malformed one", () => {
  const ok = prepareOf({ state: "failed", fingerprint: FP, at: "t", seconds: 3, tail: "x\u001b[2Jy" });
  assert.equal(ok?.state, "failed");
  assert.ok(!ok?.tail?.includes("\u001b"));
  assert.equal(prepareOf({ state: "weird", at: "t", seconds: 1 }), undefined);
  assert.equal(prepareOf(undefined), undefined);
  assert.equal(prepareOf({ state: "prepared", fingerprint: "nope", at: "t", seconds: 1 })?.fingerprint, null);
  assert.equal(prepareOf({ state: "prepared", fingerprint: FP, at: "t", seconds: 1, tail: "x" })?.tail, undefined);
});

test("the screen offers the gestures only when the host announces the capability; a member without preparation reads as before", () => {
  const team = [{ name: "e1", prepare: { state: "failed" as const, fingerprint: FP, at: "t", seconds: 1 } }, { name: "e2", prepare: { state: "prepared" as const, fingerprint: FP, at: "t", seconds: 1 } }, { name: "e3" }];
  assert.deepEqual(prepareOffers(undefined, team), { remove: false, output: [] });
  assert.deepEqual(prepareOffers({ supported: false, script: null }, team), { remove: false, output: [] });
  assert.deepEqual(prepareOffers({ supported: true, script: null }, team), { remove: false, output: ["e1"] });
  assert.deepEqual(prepareOffers({ supported: true, script: { fingerprint: FP, files: 1 } }, team).remove, true);
  const bare = { name: "e3", kind: "executor" } as const;
  assert.deepEqual(memberFacts(bare, undefined, undefined), []);
  assert.equal(memberFacts({ ...bare, prepare: team[0]!.prepare }, undefined, undefined).length, 1);
  assert.ok(prepareText(team[0]!.prepare).length > 0);
});
