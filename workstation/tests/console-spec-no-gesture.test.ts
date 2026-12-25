// T-165: no gesture asks for the spec. The engine no longer reads the host's `ticket.spec-request` offer and has no
// `spec.request` action; the questions step has no button for it, says Pilot goes on once every question is answered,
// and « Pilot écrit la spec… » once the interview is closed. A ticket read with the old wait code shows no request.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { waitsFor, type TicketLine } from "../src/services/host/reading.ts";
import { runtime, whole } from "./console-fixture.ts";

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
const asked = (phase: string, questions: object[] = []) => ({
  phase, since: at, openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: at }, questions,
  spec: { revisions: [], text: null }, split: { revisions: [], items: null },
});

// ---------------------------------------------------------------- the engine

const offer = [{ verb: "ticket.spec-request", params: {} }, { verb: "ticket.cancel", params: {} }];

test("an older host that still offers ticket.spec-request gives the console no offer of it, and the console has no such action", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { preparation: asked("interview"), actions: offer }));
  const shown = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.equal(shown.offers.specRequest, undefined);
  const reply = await r.action("spec.request", { issueKey: "T-3" });
  assert.ok(reply.error, "the action is gone");
  assert.equal(r.calls().filter((c) => c.verb === "ticket.spec-request").length, 0, "nothing reaches the host");
});

test("every question answered and the interview closed: the console reads that Pilot writes the spec", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { preparation: { ...asked("interview"), pilot: { state: "working", on: "spec", since: at } } }));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).data.pilotBusy, "spec");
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

const question = (id: string, answer?: string) => ({ id, text: "Q", answer, replies: [], proposals: [], revision: 1 });
const missionOf = (questions: object[], more: object = {}) => ({
  issueKey: "T-3", title: "t", stage: "questions", questions, pilotBusy: undefined, offers: { approve: {}, change: {} }, ...more,
});

function screen() {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { launching: null, prepSending: null, viewing: "" });
  const draw = (detail: object) => { const found = drawing(); one.questionsBody(detail); return found; };
  return { one, draw };
}

const pages = {
  "no question published (T-149)": () => missionOf([]),
  "every question answered": () => missionOf([question("1", "a"), question("2", "b")]),
  "an answered question on screen": () => missionOf([question("1", "a")]),
};

for (const [name, page] of Object.entries(pages)) {
  test(`questions step, ${name}: nothing to press asks for the spec, and the old state and button are gone`, () => {
    const { one, draw } = screen();
    if (name.startsWith("an answered")) one.viewing = "1";
    const drawn = draw(page());
    assert.ok(!drawn.some((d) => d.id?.startsWith("spec-request")));
    assert.equal("specAsking" in one, false);
    assert.equal(typeof one.requestSpec, "undefined");
  });
}

test("with every question answered the page says Pilot goes on alone; once the interview is closed, that it writes the spec", () => {
  const { draw } = screen();
  const answered = [question("1", "a"), question("2", "b")];
  assert.ok(draw(missionOf(answered)).some((d) => d.text.includes("Pilot continue…") || d.text.some((x) => x.includes("Pilot continue seul"))));
  assert.ok(!draw(missionOf(answered)).some((d) => d.text.some((x) => /Demander la spec/i.test(x))));
  const writing = draw(missionOf(answered, { pilotBusy: "spec" }));
  assert.ok(writing.some((d) => d.text.includes("Pilot écrit la spec…")));
  assert.ok(!writing.some((d) => d.text.includes("Pilot continue…")));
});

// ---------------------------------------------------------------- the loop

test("a ticket read with the old wait code spec-request is not shown as a request to make", () => {
  const line = { id: "T-1", status: "spec", awaits: "spec-request", waiting: 0, held: false } as unknown as TicketLine;
  assert.equal(waitsFor(line), null);
});
