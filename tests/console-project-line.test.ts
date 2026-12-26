// The side menu line of a host. The screen imports Herdr App's
// modules, which exist only inside Herdr App: they are replaced here by empty
// stand-ins, enough to load the file, never to draw it.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Each stand-in calls the test's hook of the same name (`globalThis.__herdr`), else throws: the journeys below drive
// the real view with a fake engine, a fake shared store and a record of every `hc` call.
const STAND_IN = "export class View {}; const H = (globalThis.__herdr ??= {});"
  + " const none = (name) => (...args) => { if (H[name]) return H[name](...args); throw new Error('not in Herdr App'); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => !globalThis.consoleStarts;"
  + " export const TextView = { markdown: (...args) => none('markdown')(...args) }, Input = { new: (...args) => none('input')(...args) }, InputState = { new: (o = {}) => { let v = o.value ?? ''; return { value: () => v, set_value: (x) => { v = x; } }; } }, Textarea = { new: (...args) => none('input')(...args) }, TextareaState = { new: (o = {}) => { let v = o.value ?? ''; return { value: () => v, set_value: (x) => { v = x; } }; } }, ScrollHandle = { get new() { return H.scrollHandleNew; } }, Scrollbar = { horizontal: (...args) => none('div')(...args) }, Popover = { new: (...args) => none('popover')(...args) };";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const screen = new URL("../workstation/console/screen/main.ts", import.meta.url).href;
const { projectLine, hostAnswer } = await import(screen) as {
  projectLine: (project: { host: string; reachable: boolean; connection?: string }, missions: number | null) => string;
  hostAnswer: (reply: object) => { up: boolean; waiting?: true };
};

test("a host that waits for the human is never shown unreachable in the menu (T-130 rule 4)", () => {
  const waiting = hostAnswer({ error: { code: "awaiting_human" } });
  assert.equal(waiting.waiting, true);
  const line = projectLine({ host: "ai-dev", reachable: waiting.up, connection: "awaiting-human" }, null);
  assert.doesNotMatch(line, /injoignable/);
  assert.match(projectLine({ host: "ai-dev", reachable: false, connection: "unreachable" }, null), /injoignable/);
});
