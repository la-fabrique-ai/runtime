// T-210.3, the Hosts card: the saved output of the last `forge update` opens whenever the update file was read and has output (bug: only a « left » row carried the gesture). Ids and gestures, no wording.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostCard, Project } from "../console/engine/contract.ts";
import { hostCardModel } from "../console/screen-next/hosts/card-model.ts";

const project: Project = { host: "h", name: "h", reachable: true, connection: "connected" };
const card = (update: Partial<Extract<HostCard["update"], { state: "read" }>>): HostCard =>
  ({ kind: "remote", attached: false, update: { state: "read", at: "2026-12-28T10:00:00Z", redo: [], left: [], output: ["done"], ...update }, commands: { install: ["forge", "install", "--host", "h"] } }) as unknown as HostCard;
const model = (c: HostCard, outputOpen = false) => hostCardModel({ project, card: c, station: undefined, reading: false, now: Date.now(), outputOpen });
const outputRows = (c: HostCard) => model(c).rows.filter((r) => r.gestures.some((g) => g.id === "output")).map((r) => r.id);

test("the output gesture is on one row when the update left something, asks a redo, or did neither", () => {
  assert.deepEqual(outputRows(card({ left: [{ name: "vm", reason: "waits" }] })), ["left"]);
  assert.deepEqual(outputRows(card({ redo: [{ todo: "x", command: "c", why: [] }] })), ["redo"]);
  assert.deepEqual(outputRows(card({})), ["left"]);
});

test("no output, no gesture; the output box follows the toggle", () => {
  assert.deepEqual(outputRows(card({ output: [] })), []);
  const redo = card({ redo: [{ todo: "x", command: "c", why: [] }] });
  assert.equal(model(redo).output, null);
  assert.deepEqual(model(redo, true).output?.lines, ["done"]);
});
