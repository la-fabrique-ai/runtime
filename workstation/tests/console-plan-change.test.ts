// T-164.2: the console shows the fate of each sub-task before the approval of a changed plan of a launched ticket. The engine
// reads the pending version (the host's `ticket.approve` offer) only on a host that announces `ticket.plan-fates`, and sends
// the existing `ticket.approve` at that version; the screen asks « Oui / Non » only when approving stops a mission or removes a
// sub-task, and a no sends nothing.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";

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
lib.useOneShotEngine();
const Console = lib.default as new () => any;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;

const at = "2026-12-01T10:00:00.000Z";
const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const item = (title: string, more: object = {}) => ({ repository: "web", title, text: "t", covers: [], ...more });
const prepared = (items: object[]) => ({
  phase: "launched", since: at, openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: at }, questions: [],
  spec: { revisions: [{ revision: 1, writtenAt: at, note: "", approvedAt: at, approvedBy: "x" }], text: "spec" },
  split: { revisions: [{ revision: 1, writtenAt: at, note: "", approvedAt: at, approvedBy: "x" }, { revision: 2, writtenAt: at, note: "", approvedAt: null, approvedBy: null }], items },
});
const changing = { by: "x", at, file: "split", revision: 1 };
const approve = { verb: "ticket.approve", params: { file: "split", revision: 2 } };
const changed = (items: object[], more: object = {}) => whole("dev", {
  preparation: prepared(items), changing, actions: [approve], subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "ready")], ...more,
});

// ---------------------------------------------------------------- the engine

test("with the capability, the pending version gives each item its sub-task and fate, and a summary computed from the ticket", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.plan-fates"]));
  r.put("ticket-T-3", changed([
    item("Refaire la recherche\u001b[2J", { subtask: "T-3.1", fate: "redo" }), item("Le reste", { subtask: "T-3.2", fate: "keep" }), item("Un ajout"),
  ]));
  const { planChange } = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.equal(planChange.version, 2);
  assert.equal(planChange.items.length, 3);
  assert.ok(planChange.items[0].fate.includes("T-3.1") && planChange.items[1].fate.includes("T-3.2"), "an item says its sub-task");
  assert.ok(!planChange.items[2].fate.includes("T-3") && planChange.items[2].fate !== "", "a new item has a fate and no sub-task");
  assert.equal(new Set(planChange.items.map((i: any) => i.fate)).size, 3);
  assert.ok(!planChange.items[0].title.includes("\u001b"), "an agent's title is cleaned by the engine");
  assert.equal(planChange.confirm, true);
  // T-171.3: the screen reads the closed code and the sub-task, and the missions the agreement stops, never the title's words.
  assert.deepEqual(planChange.items.map((i: any) => [i.subtask ?? null, i.code]), [["T-3.1", "redo"], ["T-3.2", "keep"], [null, "new"]]);
  assert.deepEqual(planChange.stopped, ["T-3.1"]);
  assert.ok(planChange.summary.some((l: string) => l.includes("T-3.1")), "the mission under way is named in the summary");
});

test("a plan that only keeps and adds needs no confirmation", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.plan-fates"]));
  r.put("ticket-T-3", changed([item("a", { subtask: "T-3.1", fate: "keep" }), item("b", { subtask: "T-3.2", fate: "keep" }), item("c")]));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).data.planChange.confirm, false);
});

test("without the capability (absent from hello, or hello in error) the page is as before: no version, no fates", async (t) => {
  const items = [item("a", { subtask: "T-3.1", fate: "redo" })];
  const without = runtime(t);
  without.put("hello", hello(["ticket.change"]));
  without.put("ticket-T-3", changed(items));
  assert.equal((await without.action("missions.show", { issueKey: "T-3" })).data.planChange, undefined);
  const broken = runtime(t);
  broken.put("hello", { v: 1, ok: false, error: { code: "refused", message: "m" } });
  broken.put("ticket-T-3", changed(items));
  assert.equal((await broken.action("missions.show", { issueKey: "T-3" })).data.planChange, undefined);
});

test("no pending version (no approval offered, or an approved one) shows nothing; approving sends ticket.approve at the version, with no confirm or discard", async (t) => {
  const none = runtime(t);
  none.put("hello", hello(["ticket.plan-fates"]));
  none.put("ticket-T-3", changed([item("a", { subtask: "T-3.1", fate: "redo" })], { actions: [] }));
  assert.equal((await none.action("missions.show", { issueKey: "T-3" })).data.planChange, undefined);

  const r = runtime(t);
  r.put("hello", hello(["ticket.plan-fates"]));
  r.put("ticket-T-3", changed([item("a", { subtask: "T-3.1", fate: "redo" })]));
  const reply = await r.action("plan.launch", { issueKey: "T-3", revision: 2 });
  assert.ok(reply.data, JSON.stringify(reply.error));
  assert.deepEqual(r.calls().filter((c) => c.verb === "ticket.approve").map((c) => c.params), [{ id: "T-3", file: "split", revision: 2 }]);
});

// ---------------------------------------------------------------- the screen

interface Drawn { id?: string; text: string[]; click?: (cx: unknown) => void }
function drawing() {
  const found: Drawn[] = [];
  const make = (): any => {
    const mine: Drawn = { text: [] };
    found.push(mine);
    const self: any = new Proxy(function () {}, {
      get: (_t, name) => {
        if (name === "id") return (id: string) => { mine.id = id; return self; };
        if (name === "on_click") return (fn: (event: unknown, cx: unknown) => void) => { mine.click = (cx) => fn({}, cx); return self; };
        if (name === "child") return (c: unknown) => { if (typeof c === "string") mine.text.push(c); return self; };
        return () => self;
      },
    });
    return self;
  };
  Object.assign(H, { div: make, h_flex: make, v_flex: make, terminals: () => [], shared: () => undefined, setShared: () => undefined, props: () => ({}) });
  return found;
}

const change = (confirm: boolean) => ({
  issueKey: "T-3", title: "t", stage: "develop", host: undefined,
  planChange: { version: 2, confirm, items: [{ title: "Une", fate: "sous-tâche T-3.1 : à refaire" }, { title: "Deux", fate: "nouvelle" }], summary: ["1 à refaire, 1 nouvelle", "la mission en cours est arrêtée sur : T-3.1"] },
});

function screen() {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { planApproving: null, prepSending: null, requestError: "" });
  const sent: any[][] = [];
  one.prepare = (...args: unknown[]) => sent.push(args);
  const cx = { notify() {} };
  const draw = (detail: object) => { const found = drawing(); one.planChangeCard(detail); return found; };
  const press = (detail: object, id: string) => { const hit = draw(detail).find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, sent, draw, press };
}

test("a plan with a stopped mission or a removal asks first: a no sends nothing, a yes sends once at the version shown", () => {
  const { one, sent, draw, press } = screen();
  const detail = change(true);
  press(detail, "plan-change-approve");
  assert.equal(one.planApproving.version, 2);
  assert.deepEqual(sent, []); // the first press only asks
  assert.ok(draw(detail).some((d) => d.id === "plan-change-yes") && draw(detail).some((d) => d.id === "plan-change-no"));
  press(detail, "plan-change-no");
  assert.equal(one.planApproving, null);
  assert.deepEqual(sent, []);
  press(detail, "plan-change-approve");
  press(detail, "plan-change-yes");
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]?.[1], sent[0]?.[2], sent[0]?.[3]], ["split", "approve", 2]);
  assert.equal(one.planApproving, null);
});

test("a plan that only keeps and adds is approved by the one press, with no question of its own", () => {
  const { one, sent, press } = screen();
  press(change(false), "plan-change-approve");
  assert.equal(sent.length, 1);
  assert.equal(one.planApproving, null);
});

test("each item is drawn with its sub-task and fate on its own line, only when the engine gave them", () => {
  const { draw } = screen();
  const found = draw(change(true));
  assert.ok(found.some((d) => d.id === "plan-change-item-1" || d.text.includes("sous-tâche T-3.1 : à refaire")));
  assert.deepEqual(draw({ issueKey: "T-3", title: "t", stage: "develop" }), []);
});
