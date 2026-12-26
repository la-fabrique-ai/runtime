// « Pendant ce temps » (T-170.3) and the target the new console leaves for the old one. The Pilot's states are said as the host says them; the queue gives no
// count; the notebook is the observations waiting. The old console reads the target once, erases it at once and ignores what is not on the closed list.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { pilotState, whileModel } from "../console/screen-next/model/while-model.ts";
import { member, make } from "./console-next-fixture.ts";

const STAND_IN = "export class View {}; const store = (globalThis.__shared ??= new Map());"
  + " const none = (name) => () => { throw new Error('not in Herdr App: ' + name); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const setShared = (k, v) => { store.set(k, v); }, shared = (k) => store.get(k);"
  + " export const TextView = {}, Input = {}, InputState = {}, Textarea = {}, TextareaState = {}, ScrollHandle = {}, Scrollbar = {}, Popover = {};";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const screen = await import(new URL("../console/screen/main.ts", import.meta.url).href) as any;
const shared = (globalThis as any).__shared as Map<string, unknown>;

test("the Pilot is « Libre » at rest or done, « au travail » when it works, and any other state is said as it is, never as ready to answer", () => {
  assert.deepEqual([pilotState("idle").free, pilotState("done").free, pilotState("working").free], [true, true, false]);
  assert.equal(pilotState("working").canWrite, true);
  for (const state of ["blocked", "lost", "none", "exited", "unknown", "a-newer-word"]) {
    const p = pilotState(state);
    assert.equal(p.free, false, state);
    assert.equal(p.canWrite, false, `${state}: no line is offered to write`);
  }
  assert.equal(pilotState("a-newer-word").word, "a-newer-word");
});

test("the block of each part reads on its own: executors with their mission, the queue without a count, the notebook's waiting observations", async () => {
  const m = make({
    "issues.list": () => [], "notebook.read": () => ({ pending: ["a", "b"] }),
    "team.list": () => [member("control", { session: "idle" }), member("exec-1", { mission: { kind: "dev", ticket: "T-1", subtask: "T-1.2" } }), member("exec-2", {}), member("exec-3", { present: false })],
  });
  const before = whileModel(m.shell, m.you);
  assert.deepEqual([before.executors.state, before.pilot.state, before.notebook.state], ["reading", "reading", "reading"]);
  await m.shell.refresh();
  m.you.tick();
  await new Promise((r) => setTimeout(r, 5));
  const after = whileModel(m.shell, m.you);
  assert.ok(after.executors.state === "list");
  assert.deepEqual(after.executors.lines.map((l) => [l.name, l.mission !== null, l.free, l.absent]), [["exec-1", true, false, false], ["exec-2", false, true, false], ["exec-3", false, false, true]]);
  assert.equal(after.queueCount, null, "the lists do not carry the queue faithfully: no count");
  assert.deepEqual(after.notebook, { state: "count", n: 2 });
  assert.ok(after.pilot.state === "known" && after.pilot.free);
});

test("a team that cannot be read says so for its blocks only: the notebook still counts", async () => {
  const m = make({ "issues.list": () => [], "notebook.read": () => ({ pending: ["a"] }), "team.list": () => new Error("down") });
  await m.shell.refresh(); m.you.tick();
  await new Promise((r) => setTimeout(r, 5));
  const w = whileModel(m.shell, m.you);
  assert.deepEqual([w.executors.state, w.pilot.state, w.notebook.state], ["unreadable", "unreadable", "count"]);
});

test("the target of the new console: a page or a ticket of the closed list becomes a gesture of the old one; anything else comes to nothing", () => {
  const g = screen.nextTargetGesture;
  assert.deepEqual(g({ page: "pilot" }), { kind: "pilot" });
  assert.deepEqual(g({ page: "issues" }), { kind: "show", page: "issues" });
  assert.deepEqual(g({ page: "team" }), { kind: "show", page: "development" });
  assert.deepEqual(g({ page: "project" }), { kind: "show", page: "settings" });
  assert.deepEqual(g({ host: "host-1", ticket: "T-170" }), { kind: "open", key: "T-170", host: "host-1" });
  for (const bad of [null, undefined, "pilot", 3, [], {}, { page: "constructor" }, { page: "inbox" }, { page: "pilot", more: 1 }, { host: "a b", ticket: "T-1" }, { host: "a", ticket: "x; rm -rf" }, { host: "a", ticket: "T-1", text: "do it" }, { ticket: "T-1" }]) {
    assert.equal(g(bad), null, JSON.stringify(bad));
  }
});

test("the old console reads the target once and erases it at once; a target off the list is erased and ignored; a second switch finds no key", () => {
  const carried: unknown[] = [];
  const self = { carryOut: (gesture: unknown) => { carried.push(gesture); } };
  const take = () => screen.default.prototype.takeNextTarget.call(self, {});
  shared.set("next.openOld", { host: "h", ticket: "T-5" });
  take();
  assert.deepEqual(carried, [{ kind: "open", key: "T-5", host: "h" }]);
  assert.equal(shared.get("next.openOld"), null, "erased as it is read");
  take(); // a second switch with no key: nothing
  assert.equal(carried.length, 1);
  shared.set("next.openOld", { page: "nowhere" });
  take();
  assert.equal(carried.length, 1, "an unknown target is ignored");
  assert.equal(shared.get("next.openOld"), null, "and erased");
  shared.set("next.openOld", "a text an agent wrote");
  take();
  assert.equal(carried.length, 1);
});
