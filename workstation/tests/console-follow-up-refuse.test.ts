// T-67.2 (rule 4): the console's « Refuser » on the QA's follow-up proposal asks first; a no refuses nothing.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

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
lib.useOneShotEngine(); // these tests play their own engine, one action per call
const Console = lib.default as new () => any;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;

/** A drawing that records the ids it was given, their labels and their click handlers. */
interface Drawn { id?: string; label?: string; click?: (cx: unknown) => void }
function drawing() {
  const found: Drawn[] = [];
  const make = (): any => {
    const mine: Drawn = {};
    const self: any = new Proxy(function () {}, {
      get: (_t, name) => {
        if (name === "__node") return mine;
        if (name === "id") return (id: string) => { mine.id = id; found.push(mine); return self; };
        if (name === "on_click") return (fn: (event: unknown, cx: unknown) => void) => { mine.click = (cx) => fn({}, cx); return self; };
        if (name === "child" || name === "children") return (...kids: any[]) => { for (const k of kids.flat()) if (typeof k === "string") { mine.label = k; if (!found.includes(mine)) found.push(mine); } return self; };
        return () => self;
      },
    });
    return self;
  };
  Object.assign(H, { div: make, h_flex: make, v_flex: make, input: () => make() });
  return found;
}


function card(addToTitle = "") {
  const one: any = Object.create(Console.prototype);
  const decided: unknown[][] = [];
  Object.assign(one, { decidingFollowUp: null, refusingFollowUp: null, followUpError: "", decideFollowUp: (...args: unknown[]) => decided.push(args) });
  const f = { comment: "c1", state: "pending", lines: ["x"], addTo: addToTitle ? "T-9" : null, addToTitle };
  const cx = { notify() {} };
  const draw = () => { const found = drawing(); one.followUpCard({ issueKey: "T-1", host: undefined }, f, () => []); return found; };
  const press = (id: string) => { const hit = draw().find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, draw, press, decided };
}

test("Refuser asks before refusing: the first press sends nothing, a no sends nothing, a yes refuses once", () => {
  const { one, draw, press, decided } = card();
  press("follow-up-refuse");
  assert.equal(decided.length, 0);
  assert.equal(draw().some((d) => d.id === "follow-up-refuse"), false);
  press("follow-up-refuse-keep");
  assert.equal(decided.length, 0);
  assert.equal(one.refusingFollowUp, null);
  assert.ok(draw().some((d) => d.id === "follow-up-refuse"));
  press("follow-up-refuse");
  press("follow-up-refuse-confirm");
  assert.deepEqual(decided.map((a) => a.slice(0, 4)), [["T-1", undefined, "c1", false]]);
});

test("the accept label drops the invisible characters of the proposal's ticket title", () => {
  const { draw } = card("Fix\u200B the\u202E list");
  const label = draw().find((d) => d.id === "follow-up-accept")!.label!;
  assert.ok(!/[\u200B\u202E]/.test(label), label);
});
