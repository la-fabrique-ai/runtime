// T-152: closing a ticket (« Clôturer le ticket », ticket.cancel) is not taken back (its branches stay, the ticket is « Annulé »):
// a first press asks, a no sends nothing. Launch and pause, which are taken back, send at once (console-launch, console-pause-comment).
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


function screen() {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { closing: null, closeError: "", requested: "T-9", requestedHost: undefined, page: "request", ticketProject: () => undefined });
  const sent: any[][] = [];
  one.closeTicket = (...args: unknown[]) => sent.push(args);
  const cx = { notify() {} };
  const issue = { key: "T-9", status: "dev" } as any;
  const draw = () => { const found = drawing(); one.closeControl("T-9", undefined, issue); return found; };
  const press = (id: string) => { const hit = draw().find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, sent, press };
}

test("closing a ticket asks first: a no sends nothing, a yes sends once", () => {
  const { one, sent, press } = screen();
  press("ticket-close");
  assert.equal(one.closing.phase, "confirm");
  assert.deepEqual(sent, []); // the first press only asks
  press("ticket-close-keep");
  assert.equal(one.closing, null);
  assert.deepEqual(sent, []);
  press("ticket-close");
  press("ticket-close-confirm");
  assert.deepEqual(sent.map((s) => [s[0], s[1]]), [["T-9", undefined]]);
});
