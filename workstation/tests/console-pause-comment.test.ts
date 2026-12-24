// T-151: the console pauses a ticket, resumes it and comments it. The engine reads the host's offers (pause, resume,
// comment) on any open ticket and the ticket's thread, and sends the gestures (`tickets.pause`, `tickets.resume`,
// `tickets.comment`: never `ticket.note` nor `ticket.tell`), reading the ticket back after an unknown outcome; the screen
// lights its buttons only on the host's offer, asks before a pause (a no sends nothing), says « En pause », and draws the
// thread with every text as a plain string.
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
const open = (more: object = {}) => whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], ...more });
const verbs = (...names: string[]) => names.map((verb) => ({ verb, params: {} }));
const comment = (id: string, text: string, more: object = {}) => ({ id, author: "human", kind: "detail", subtask: null, at, text, gesture: null, ...more });

// ---------------------------------------------------------------- the engine

test("the engine reads the host's offers on a ticket at any step, and none without them", async (t) => {
  for (const status of ["spec", "dev", "qa", "human-review"]) {
    const r = runtime(t);
    r.put("ticket-T-3", whole(status, { actions: verbs("ticket.pause", "ticket.comment", "ticket.cancel") }));
    assert.deepEqual((await r.action("missions.show", { issueKey: "T-3" })).data.ticketOffers, { pause: true, comment: true }, status);
  }
  const paused = runtime(t);
  paused.put("ticket-T-3", open({ parked: { at }, actions: verbs("ticket.resume", "ticket.comment") }));
  assert.deepEqual((await paused.action("missions.show", { issueKey: "T-3" })).data.ticketOffers, { resume: true, comment: true });
  const old = runtime(t);
  old.put("ticket-T-3", open());
  assert.deepEqual((await old.action("missions.show", { issueKey: "T-3" })).data.ticketOffers, {});
});

test("the thread is the words of people, oldest first, cleaned and never changed into markup; the QA's reports and the orchestrator's notes stay out", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", open({ comments: [
    comment("c2", "**bold** <b>x</b> [l](http://x)\u001b[31m red", { at: "2026-12-02T10:00:00.000Z" }),
    comment("c1", "premier", { author: "alex", kind: "message" }),
    comment("c3", "rapport", { author: "agent-qa", kind: "qa-report" }),
    comment("c4", "replacement", { author: "orchestrator", kind: "note" }),
  ] }));
  const { comments } = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.deepEqual(comments.map((c: any) => c.id), ["c1", "c2"]);
  assert.equal(comments[1].text.includes("\u001b"), false);
  assert.ok(comments[1].text.startsWith("**bold** <b>x</b> [l](http://x)"), "the markup characters stay as they were written");
});

test("pause, resume and comment send their verb once, never ticket.note nor ticket.tell, and give back the ticket", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", open({ actions: verbs("ticket.pause", "ticket.comment") }));
  assert.ok((await r.action("tickets.pause", { issueKey: "T-3" })).data);
  assert.ok((await r.action("tickets.resume", { issueKey: "T-3" })).data);
  const sent = await r.action("tickets.comment", { issueKey: "T-3", text: "un mot", gesture: "g-1" });
  assert.ok(sent.data, JSON.stringify(sent.error));
  const gestures = r.calls().filter((c) => c.verb.startsWith("ticket.") && c.verb !== "ticket.read");
  assert.deepEqual(gestures.map((c) => [c.verb, c.params]), [["ticket.pause", { id: "T-3" }], ["ticket.resume", { id: "T-3" }], ["ticket.comment", { id: "T-3", text: "un mot", gesture: "g-1" }]]);
});

test("a comment that is empty, too long or without a gesture id sends nothing", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", open());
  for (const payload of [{ text: "  ", gesture: "g" }, { text: "x".repeat(65_537), gesture: "g" }, { text: "ok", gesture: "a b" }]) {
    assert.ok((await r.action("tickets.comment", { issueKey: "T-3", ...payload })).error);
  }
  assert.equal(r.calls().filter((c) => c.verb === "ticket.comment").length, 0);
});

for (const [action, verb] of [["tickets.pause", "ticket.pause"], ["tickets.resume", "ticket.resume"], ["tickets.comment", "ticket.comment"]] as const) {
  test(`${action}: a refusal reaches the reply as the host said it`, async (t) => {
    const r = runtime(t);
    r.put(verb, { v: 1, ok: false, error: { code: "refused", message: "ticket T-3 is done: nothing to do" } });
    r.put("ticket-T-3", open());
    const reply = await r.action(action, { issueKey: "T-3", text: "mot", gesture: "g" });
    assert.equal(reply.error.message, "ticket T-3 is done: nothing to do");
    assert.notEqual(reply.error.code, "outcome_unknown");
    assert.equal(r.calls().filter((c) => c.verb === verb).length, 1);
  });
}

test("an unknown outcome reads the ticket: the pause mark, the lifted mark or the comment of the gesture is a success; else it stays unknown", async (t) => {
  const timeout = { v: 1, ok: false, error: { code: "timeout", message: "m" } };
  const was = (verb: string, ticket: object) => { const r = runtime(t); r.put(verb, timeout); r.put("ticket-T-3", ticket); return r; };
  assert.ok((await was("ticket.pause", open({ parked: { at } })).action("tickets.pause", { issueKey: "T-3" })).data);
  assert.equal((await was("ticket.pause", open()).action("tickets.pause", { issueKey: "T-3" })).error.code, "outcome_unknown");
  assert.ok((await was("ticket.resume", open()).action("tickets.resume", { issueKey: "T-3" })).data);
  assert.equal((await was("ticket.resume", open({ parked: { at } })).action("tickets.resume", { issueKey: "T-3" })).error.code, "outcome_unknown");
  const there = was("ticket.comment", open({ comments: [comment("c1", "mot", { gesture: "g-1" })] }));
  assert.ok((await there.action("tickets.comment", { issueKey: "T-3", text: "mot", gesture: "g-1" })).data);
  const absent = was("ticket.comment", open({ comments: [comment("c1", "mot", { gesture: "other" })] }));
  assert.equal((await absent.action("tickets.comment", { issueKey: "T-3", text: "mot", gesture: "g-1" })).error.code, "outcome_unknown");
});

test("the pause never starts the Pilot: a gesture that is not told sends no pilot.start", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", open());
  await r.action("tickets.pause", { issueKey: "T-3" });
  assert.equal(r.calls().filter((c) => c.verb === "pilot.start").length, 0);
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
        if (name === "when") return (on: unknown, fn: (el: unknown) => unknown) => (on ? (fn(self), self) : self);
        return () => self;
      },
    });
    return self;
  };
  Object.assign(H, { div: make, h_flex: make, v_flex: make, input: () => ({}), terminals: () => [], shared: () => undefined, setShared: () => undefined, props: () => ({}) });
  return found;
}

const detailOf = (offers: object, comments: object[] = []) => ({ issueKey: "T-3", title: "t", stage: "develop", questions: [], ticketOffers: offers, comments });
function screen(detail: object, issue: object = { key: "T-3", waits: undefined }, typed = "") {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { pausing: null, pauseError: "", commenting: null, commentError: "", commentGesture: null, detail, issue, requested: "T-3", requestedHost: undefined,
    page: "request", commentText: { value: () => typed, set_value() {} } });
  one.ticketProject = () => "forge-dev";
  const sent: any[][] = [], comments: any[][] = [];
  one.pauseTicket = (...args: unknown[]) => sent.push(args);
  const cx = { notify() {} };
  const drawPause = () => { const found = drawing(); const el = one.pauseControl("T-3", undefined, one.issue); return { found, el }; };
  const drawPanel = () => { const found = drawing(); one.commentPanel("T-3", undefined); return found; };
  const press = (id: string) => { const hit = drawPause().found.find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, sent, comments, drawPause, drawPanel, press };
}

test("« Mettre en pause » exists only on the host's offer, and so does « Reprendre »; a host that offers neither draws nothing", () => {
  assert.ok(screen(detailOf({ pause: true })).drawPause().found.some((d) => d.id === "ticket-pause"));
  assert.equal(screen(detailOf({})).drawPause().el, undefined);
  assert.equal(screen(detailOf({ comment: true })).drawPause().el, undefined);
  const resumed = screen(detailOf({ resume: true }), { key: "T-3", waits: "paused" }).drawPause();
  assert.ok(resumed.found.some((d) => d.id === "ticket-resume"));
  assert.ok(!resumed.found.some((d) => d.id === "ticket-pause"), "a paused ticket is not offered a second pause");
  assert.ok(resumed.found.some((d) => d.text.includes("En pause")));
  // a paused ticket the host offers nothing on (an older host) still says so, with no button
  const said = screen(detailOf({}), { key: "T-3", waits: "paused" }).drawPause();
  assert.ok(said.found.some((d) => d.text.includes("En pause")) && !said.found.some((d) => d.id === "ticket-resume"));
});

test("the pause asks first: a no sends nothing, a yes sends once; the resume sends at once", () => {
  const { one, sent, press } = screen(detailOf({ pause: true }));
  press("ticket-pause");
  assert.equal(one.pausing.phase, "confirm");
  assert.deepEqual(sent, []);
  press("ticket-pause-keep");
  assert.equal(one.pausing, null);
  assert.deepEqual(sent, []);
  press("ticket-pause");
  press("ticket-pause-confirm");
  assert.deepEqual(sent.map((s) => [s[0], s[1]]), [["pause", "T-3"]]);

  const back = screen(detailOf({ resume: true }), { key: "T-3", waits: "paused" });
  back.press("ticket-resume");
  assert.deepEqual(back.sent.map((s) => [s[0], s[1]]), [["resume", "T-3"]]);
});

test("a refusal of the host is shown as it is beside the pause", () => {
  const { one, drawPause } = screen(detailOf({ pause: true }));
  one.pauseError = "ticket T-3 is done: nothing to do";
  assert.ok(drawPause().found.some((d) => d.text.includes("ticket T-3 is done: nothing to do")));
});

test("a paused ticket is « En pause » in the list and the inbox, not the raw code", () => {
  assert.equal(lib.waitLabel("paused").text, "En pause");
  assert.equal(lib.situationOf({ waits: "paused" }).text, "En pause");
});

test("the thread is drawn oldest first with each text as a plain string (never as markdown), the comment just sent among them", () => {
  const sentNow = { id: "c9", author: "human", at, text: "**gras** <script>x</script> `code`" };
  const { drawPanel } = screen(detailOf({ comment: true }, [{ id: "c1", author: "alex", at, text: "premier" }, sentNow]));
  const found = drawPanel();
  const texts = found.flatMap((d) => d.text);
  assert.ok(texts.indexOf("premier") >= 0 && texts.indexOf(sentNow.text) > texts.indexOf("premier"));
  assert.ok(found.some((d) => d.id === "comment-send"));
});

test("without the host's offer there is no field, and a ticket without comments draws nothing; an old thread is still shown", () => {
  assert.ok(!screen(detailOf({}, [{ id: "c1", author: "a", at, text: "x" }])).drawPanel().some((d) => d.id === "comment-send"));
  assert.equal(screen(detailOf({})).one.commentPanel("T-3", undefined), undefined);
  assert.ok(screen(detailOf({}, [{ id: "c1", author: "a", at, text: "x" }])).drawPanel().some((d) => d.text.includes("x")));
});

test("an empty comment sends nothing", () => {
  const { one } = screen(detailOf({ comment: true }), undefined, "   ");
  let notified = 0;
  one.sendComment("T-3", undefined, { notify: () => notified++, spawn: () => assert.fail("nothing is sent") });
  assert.equal(one.commenting, null);
  assert.equal(notified, 1);
});
