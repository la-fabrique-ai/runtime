// T-150: the console asks for the spec. The engine reads the host's `ticket.spec-request` offer and sends the gesture
// (`spec.request`), reading the ticket back after an unknown outcome; the screen lights « Demander la spec » on the
// questions step only on that offer, asks once before it sends, and shows a refusal as the host gave it.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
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
const offer = [{ verb: "ticket.spec-request", params: {} }, { verb: "ticket.cancel", params: {} }];

// ---------------------------------------------------------------- the engine

test("the engine reads the host's spec-request offer, and has none without it (no actions, or another verb)", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { preparation: asked("interview"), actions: offer }));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).data.offers.specRequest, true);
  r.put("ticket-T-3", whole("spec", { preparation: asked("interview"), actions: [{ verb: "ticket.cancel", params: {} }] }));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).data.offers.specRequest, undefined);
  r.put("ticket-T-3", whole("spec", { preparation: asked("interview") }));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).data.offers.specRequest, undefined);
});

test("spec.request sends ticket.spec-request once and gives back the ticket as the host now has it", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { preparation: asked("spec-writing") }));
  const reply = await r.action("spec.request", { issueKey: "T-3" });
  assert.ok(reply.data, JSON.stringify(reply.error));
  assert.deepEqual(r.calls().filter((c) => c.verb === "ticket.spec-request").map((c) => c.params), [{ id: "T-3" }]);
});

test("a refusal of the host is a refusal; an unknown outcome reads the ticket: still in the interview is unknown, further is done", async (t) => {
  const refused = runtime(t);
  refused.put("ticket.spec-request", { v: 1, ok: false, error: { code: "refused", message: "m" } });
  refused.put("ticket-T-3", whole("spec", { preparation: asked("interview") }));
  const no = await refused.action("spec.request", { issueKey: "T-3" });
  assert.ok(no.error && no.error.code !== "outcome_unknown", "a refusal is not an unknown outcome");
  assert.equal(no.error.message, "m", "the host's reason reaches the reply as the host gave it");
  assert.equal(refused.calls().filter((c) => c.verb === "ticket.spec-request").length, 1);

  const still = runtime(t);
  still.put("ticket.spec-request", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  still.put("ticket-T-3", whole("spec", { preparation: asked("interview") }));
  assert.equal((await still.action("spec.request", { issueKey: "T-3" })).error.code, "outcome_unknown");
  assert.equal(still.calls().filter((c) => c.verb === "ticket.spec-request").length, 1);

  const moved = runtime(t);
  moved.put("ticket.spec-request", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  moved.put("ticket-T-3", whole("spec", { preparation: asked("spec-writing") }));
  assert.ok((await moved.action("spec.request", { issueKey: "T-3" })).data);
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
const missionOf = (questions: object[], specRequest: boolean, more: object = {}) => ({
  issueKey: "T-3", title: "t", stage: "questions", questions, pilotBusy: undefined, offers: { approve: {}, change: {}, ...(specRequest ? { specRequest: true } : {}) }, ...more,
});

function screen() {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { specAsking: null, specError: "", launching: null, prepSending: null, viewing: "" });
  const sent: any[][] = [];
  one.requestSpec = (...args: unknown[]) => sent.push(args);
  const cx = { notify() {} };
  const draw = (detail: object) => { const found = drawing(); one.questionsBody(detail); return found; };
  const press = (detail: object, id: string) => { const hit = draw(detail).find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, sent, draw, press };
}

const pages = {
  "no question published (T-149)": (offered: boolean) => missionOf([], offered),
  "every question answered": (offered: boolean) => missionOf([question("1", "a"), question("2", "b")], offered),
  "an answered question on screen": (offered: boolean) => missionOf([question("1", "a")], offered, { }),
};

for (const [name, page] of Object.entries(pages)) {
  test(`questions step, ${name}: « Demander la spec » is lit on the host's offer, and only then`, () => {
    const { one, draw } = screen();
    if (name.startsWith("an answered")) one.viewing = "1";
    assert.ok(draw(page(true)).some((d) => d.id === "spec-request" && d.click));
    assert.ok(!draw(page(false)).some((d) => d.id === "spec-request"));
    assert.equal(one.specAsking, null);
  });
}

test("once the spec is asked the page says Pilot writes it, and a refusal of the host is shown as it is", () => {
  const { one, draw } = screen();
  const writing = missionOf([], true, { pilotBusy: "spec" });
  assert.ok(!draw(writing).some((d) => d.id === "spec-request"));
  assert.ok(draw(writing).some((d) => d.text.includes("Pilot écrit la spec…")));
  one.specError = "une question est rouverte";
  assert.ok(draw(missionOf([], true)).some((d) => d.text.includes("une question est rouverte")));
});

test("« Demander la spec » asks first: a no sends nothing, a yes sends once", () => {
  const { one, sent, press } = screen();
  const detail = missionOf([], true);
  press(detail, "spec-request");
  assert.equal(one.specAsking.phase, "confirm");
  assert.deepEqual(sent, []); // the first press only asks
  press(detail, "spec-request-no");
  assert.equal(one.specAsking, null);
  assert.deepEqual(sent, []);
  press(detail, "spec-request");
  press(detail, "spec-request-yes");
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0]?.[0], sent[0]?.[1]], ["T-3", undefined]);
});

test("a request that was never confirmed sends nothing, whoever calls it", () => {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { specAsking: null, specError: "" });
  const calls: unknown[] = [];
  Console.prototype.requestSpec.call(one, "T-3", undefined, { notify: () => calls.push("notify"), spawn: () => calls.push("spawn") });
  assert.deepEqual(calls, ["notify"]);
  assert.equal(one.specAsking, null);
});
