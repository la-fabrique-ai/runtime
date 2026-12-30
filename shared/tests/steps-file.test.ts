// Le fichier d'étapes (T-241.1) : un contrat entre la commande qui l'écrit et le moteur qui le lit. Une ligne hors format,
// une étape hors liste ou un évènement hors ordre n'inventent jamais une étape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { convergeMark, parseConvergeMark, readSteps, stepsLine } from "../src/steps/steps-file.ts";

const text = (...lines: string[]): string => lines.join("\n");

test("the lines the command writes are read back as the steps' fate", () => {
  const r = readSteps(stepsLine("begin", "verify") + stepsLine("end", "verify") + stepsLine("begin", "deploy"), "update");
  assert.deepEqual(r.steps.map((s) => [s.id, s.status]), [
    ["verify", "done"], ["deploy", "running"], ["orchestrator-control", "pending"], ["executors", "pending"], ["pilot", "pending"],
  ]);
  assert.equal(r.current, "deploy");
  assert.equal(r.rejected, 0);
  assert.equal(readSteps(stepsLine("begin", "executors") + stepsLine("fail", "executors"), "update").steps[3].status, "failed");
});

test("an unreadable file invents no step: every step stays pending and the lines are counted as rejected", () => {
  const r = readSteps(text("garbage", "steps/2 begin verify", "steps/1 begin nothing", "steps/1 end verify", "steps/1  begin verify", "\u001b[31msteps/1 begin verify"), "update");
  assert.ok(r.steps.every((s) => s.status === "pending"));
  assert.equal(r.current, null);
  assert.equal(r.rejected, 6);
});

test("a step of another kind of command is not one of this kind's", () => {
  const r = readSteps(stepsLine("begin", "playbook") + stepsLine("begin", "verify"), "install");
  assert.deepEqual(r.steps.filter((s) => s.status !== "pending").map((s) => s.id), ["playbook"]);
  assert.equal(r.rejected, 1);
});

test("an event out of order is refused: an end without a begin, a begin twice", () => {
  const r = readSteps(text("steps/1 end verify", "steps/1 begin verify", "steps/1 begin verify", "steps/1 fail pilot"), "update");
  assert.equal(r.steps[0].status, "running");
  assert.equal(r.rejected, 3);
});

test("the converge announcement is the exact line and a known phase, nothing else", () => {
  assert.deepEqual(parseConvergeMark(convergeMark("begin", "executors")), { event: "begin", phase: "executors" });
  for (const bad of ["@@forge-step 1 begin verify", "@@forge-step 2 begin pilot", " @@forge-step 1 end pilot", "@@forge-step 1 end pilot x", "Updating agent-control..."]) {
    assert.equal(parseConvergeMark(bad), null, bad);
  }
});
