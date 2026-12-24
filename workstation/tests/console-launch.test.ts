// T-136: the console launches a ready ticket and shows its options. The engine's reading of a ticket whose plan is
// approved (ready, « Lancer » offered, or nothing offered on a host that does not know `ticket.launch`), the launch and
// the option gestures it sends, and the screen's confirmation: a first press asks, a no sends nothing.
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
const version = (revision: number, approvedAt: string | null = null) => ({ revision, writtenAt: at, note: "", approvedAt, approvedBy: approvedAt ? "screen" : null });
const items = [{ repository: "web", title: "L'index", text: "Un index trigram", covers: ["Recherche"] }];
const readyPreparation = {
  phase: "split-review", since: at, openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: at }, questions: [],
  spec: { revisions: [version(1, at)], text: "Chercher" }, split: { revisions: [version(2, at)], items },
};
const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const ready = (more: object = {}) => whole("spec", { preparation: readyPreparation, actions: [{ verb: "ticket.launch", params: {} }, { verb: "ticket.cancel", params: {} }], ...more });

test("a ticket whose plan is approved is ready: the plan stays, « Lancer » is offered, and the host says approving launches nothing", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.launch", "ticket.options"]));
  r.put("ticket-T-3", ready({ ticket: { ...whole("spec").ticket, options: [{ option: "approve-plan", by: "alex", at }] } }));
  const { data } = await r.action("missions.show", { issueKey: "T-3" });
  assert.deepEqual([data.plan.validated, data.plan.launched, data.offers.launch, data.launchable], [true, false, true, true]);
  assert.deepEqual(data.options, [{ option: "approve-plan", by: "alex", at }]);
});

test("a host without the ticket.launch capability is read as before T-133: nothing says the launch is a gesture of its own", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.options"]));
  r.put("ticket-T-3", ready({ actions: [{ verb: "ticket.approve", params: { file: "split", revision: 2 } }] }));
  const { data } = await r.action("missions.show", { issueKey: "T-3" });
  assert.equal(data.launchable, undefined);
  assert.equal(data.offers.launch, undefined);
  assert.equal(data.options, undefined);
});

test("plan.start sends ticket.launch and shows the ticket launched; an unknown outcome is read back, never sent twice", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "ready")], preparation: { ...readyPreparation, phase: "launched" } }));
  const reply = await r.action("plan.start", { issueKey: "T-3" });
  assert.equal(reply.data?.plan.tickets.length, 1, JSON.stringify(reply.error));
  assert.deepEqual(r.calls().filter((c) => c.verb === "ticket.launch").map((c) => c.params), [{ id: "T-3" }]);
  const u = runtime(t);
  u.put("ticket.launch", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  u.put("ticket-T-3", ready());
  assert.equal((await u.action("plan.start", { issueKey: "T-3" })).error.code, "outcome_unknown");
  assert.equal(u.calls().filter((c) => c.verb === "ticket.launch").length, 1);
});

test("plan.option ticks or unticks one of the three options; another name is refused before anything is sent", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", ready());
  await r.action("plan.option", { issueKey: "T-3", option: "approve-spec", on: true });
  await r.action("plan.option", { issueKey: "T-3", option: "launch", on: false });
  assert.deepEqual(r.calls().filter((c) => c.verb === "ticket.option").map((c) => c.params),
    [{ id: "T-3", option: "approve-spec", on: true }, { id: "T-3", option: "launch", on: false }]);
  assert.match((await r.action("plan.option", { issueKey: "T-3", option: "chain" as any, on: true })).error.message, /Option inconnue/);
  assert.equal(r.calls().filter((c) => c.verb === "ticket.option").length, 2);
});

// ---------------------------------------------------------------- the screen

interface Drawn { id?: string; click?: (cx: unknown) => void }
function drawing() {
  const found: Drawn[] = [];
  const make = (): any => {
    const mine: Drawn = {};
    const self: any = new Proxy(function () {}, {
      get: (_t, name) => {
        if (name === "id") return (id: string) => { mine.id = id; found.push(mine); return self; };
        if (name === "on_click") return (fn: (event: unknown, cx: unknown) => void) => { mine.click = (cx) => fn({}, cx); return self; };
        return () => self;
      },
    });
    return self;
  };
  Object.assign(H, { div: make, h_flex: make, v_flex: make });
  return found;
}

function screen() {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { launching: null, launchError: "", prepSending: null });
  const sent: any[][] = [];
  one.startTicket = (...args: unknown[]) => sent.push(args);
  const cx = { notify() {} };
  const draw = () => { const found = drawing(); one.launchControl("T-3", undefined, "plan"); return found; };
  const press = (id: string) => { const hit = draw().find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, sent, draw, press };
}

test("« Lancer » sends at once, without a question, and only once while it is on its way", () => {
  const { one, sent, draw, press } = screen();
  assert.ok(!draw().some((d) => d.id === "plan-launch-yes" || d.id === "plan-launch-no"));
  press("plan-launch");
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]?.[0], sent[0]?.[1]], ["T-3", undefined]);
  one.launching = { key: "T-3", host: undefined }; // on its way: the button is off
  assert.equal(draw().find((d) => d.id === "plan-launch")?.click, undefined);
  assert.equal(sent.length, 1);
});

test("startTicket sends plan.start once, and not while another launch is on its way", () => {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { launching: null, launchError: "", prepSending: null, opens: 0 });
  const calls: string[] = [];
  const cx = { notify: () => calls.push("notify"), spawn: () => calls.push("spawn") };
  Console.prototype.startTicket.call(one, "T-3", undefined, cx);
  assert.deepEqual(one.launching, { key: "T-3", host: undefined });
  assert.deepEqual(calls, ["notify", "spawn"]);
  Console.prototype.startTicket.call(one, "T-3", undefined, cx);
  assert.deepEqual(calls, ["notify", "spawn", "notify"]);
});

test("the Inbox puts a ticket ready to launch after the one that waits for its plan", () => {
  const order = (waits: string) => lib.inboxItems([{ key: "T-1", host: "h", title: "t", waits }]).map((i: any) => i.waits);
  assert.deepEqual(order("launch"), ["launch"]);
  const sorted = lib.inboxItems([{ key: "T-1", host: "h", title: "a", waits: "review" }, { key: "T-2", host: "h", title: "b", waits: "launch" }, { key: "T-3", host: "h", title: "c", waits: "split-approval" }]);
  assert.deepEqual(sorted.map((i: any) => i.waits), ["split-approval", "launch", "review"]);
});
