// T-173.2: the console's page of a held ticket. The engine copies the host's `lastRound` (cleaned, bounded), says "unread" when an
// older host sends none, and the screen's view model puts the last round first and the earlier rounds apart, recomputing nothing.
// Not tested, on purpose: the sentences and the look of the block (an aspect, not a contract).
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
const { lastRoundBlock } = await import(new URL("../console/screen/main.ts", import.meta.url).href) as Record<string, any>;

const round = (event: number, commit: string | null, defects: object[], omitted = 0) => ({ event, commit, defects, omitted });
const lastRound = {
  last: round(9, "abcdef0123456789", [{ subtask: "T-3.2", text: "un libellé" }, { subtask: null, text: "faille", security: true }]),
  earlier: [round(4, null, [{ subtask: "T-3.1", text: "test périmé", fixDelivered: ["T-3.4"] }, { subtask: "T-3.1", text: "sans correctif" }])],
};

test("the engine copies the last round of a held ticket, in the host's order, cleaned and bounded", async (t) => {
  const r = runtime(t);
  const hostile = { subtask: "T-3.2", text: `\u0007${"x".repeat(5000)}​` };
  r.put("ticket-T-3", whole("human-review", { held: true, lastRound: { ...lastRound, last: round(9, "abc", [hostile]) } }));
  const { lastRound: got } = (await r.action("missions.show")).data;
  assert.equal(got.last.defects.length, 1);
  assert.ok(got.last.defects[0].text.length <= 1000);
  assert.ok(!/[\u0007​]/.test(got.last.defects[0].text));
  assert.deepEqual(got.earlier[0].defects.map((d: any) => d.fixDelivered), [["T-3.4"], undefined]);
});

test("a held ticket on a host that sends no field is unread; a null field or a ticket not held shows nothing", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("human-review", { held: true }));
  assert.equal((await r.action("missions.show")).data.lastRound, "unread");
  r.put("ticket-T-3", whole("human-review", { held: true, lastRound: null }));
  assert.equal((await r.action("missions.show")).data.lastRound, undefined);
  r.put("ticket-T-3", whole("human-review", { held: false, lastRound }));
  assert.equal((await r.action("missions.show")).data.lastRound, undefined);
});

test("the view model puts the last round first, the earlier ones apart with the delivered fix, and says unread", () => {
  const block = lastRoundBlock({ delivery: "held", lastRound });
  assert.equal(block.state, "shown");
  assert.deepEqual(block.last.filter((x: any) => x.kind === "defect").map((x: any) => x.text), ["un libellé", "faille"]);
  const earlier = block.earlier.filter((x: any) => x.kind === "defect");
  assert.match(earlier[0].small, /T-3\.4/);
  assert.doesNotMatch(earlier[1].small, /correctif a été livré/);
  assert.deepEqual(lastRoundBlock({ delivery: "held", lastRound: "unread" }), { state: "unread" });
  assert.equal(lastRoundBlock({ delivery: "human-review", lastRound }), null);
  assert.equal(lastRoundBlock({ delivery: "held" }), null);
});
