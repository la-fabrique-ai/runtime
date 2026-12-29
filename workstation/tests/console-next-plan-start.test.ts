// T-216.2: the start on the tab « Plan » (rule 3, a model of the screen): offered at « Prêt » when the host offers it, never otherwise, and nothing on « Spec ».
// The approval of a version not launched yet is drawn as the button in two parts; a plan already launched keeps the plain one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { docModel } from "../console/screen-next/ticket/tab-documents.ts";
import { detail } from "./console-next-fixture.ts";

const reads = { selected: () => null, revision: () => undefined };
const ids = (tab: "spec" | "plan", d: ReturnType<typeof detail>) => docModel(tab, d, reads).gestures.map((g) => g.id);

test("at « Prêt » the plan offers the start when the host does, and the spec offers none", () => {
  const ready = detail("T-1", { versions: { spec: { version: 1 }, plan: { version: 2 } }, gestures: { launch: true } });
  assert.deepEqual(ids("plan", ready), ["start", "talk"]);
  assert.deepEqual(ids("spec", ready), ["talk"]);
});

test("the start is not offered when the host does not offer it, nor with an older version", () => {
  const none = detail("T-1", { versions: { plan: { version: 2 } }, gestures: {} });
  assert.deepEqual(ids("plan", none), ["talk"]);
  const older = docModel("plan", detail("T-1", { versions: { plan: { version: 2 } }, gestures: { launch: true } }), { selected: () => 1, revision: () => undefined });
  assert.deepEqual(older.gestures.map((g) => g.id), []);
});

test("an approval is the button in two parts until the plan is launched", () => {
  const waiting = docModel("plan", detail("T-1", { versions: { plan: { version: 2 } }, gestures: { approve: { split: 2 } } }), reads);
  assert.equal(waiting.gestures.find((g) => g.id === "approve")?.chain, true);
  assert.deepEqual(waiting.gestures.map((g) => g.id), ["approve", "talk"], "the start is never offered with the approval");
});
