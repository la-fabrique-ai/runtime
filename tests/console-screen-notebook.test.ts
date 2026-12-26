// The notebook page's pure rules (T-128): how the subjects are filtered, searched and ordered on the console, and the
// write contract of "Consolider maintenant". The screen imports Herdr App's modules, which exist only inside Herdr App:
// they are replaced by the same empty stand-ins as tests/console-screen.test.ts.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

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
const rules = await import(screen) as any;

const subject = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: `Subject ${id}`, kind: "improvement", files: ["a.ts"], text: "A text.", importance: "low", urgent: false, state: "open", observations: ["qa-1-0"], at: "2026-12-20T10:00:00.000Z", ...over,
});
const by = (over: Record<string, unknown> = {}) => ({ ...rules.NOTEBOOK_FILTER, ...over });
const ids = (list: { id: string }[]) => list.map((one) => one.id);

test("the subjects come urgent first whatever the sort, then by the sort asked", () => {
  const list = [
    subject("low-new", { at: "2026-12-21T10:00:00.000Z" }),
    subject("high", { importance: "high", at: "2026-12-10T10:00:00.000Z" }),
    subject("seen-3", { observations: ["a", "b", "c"], at: "2026-12-11T10:00:00.000Z" }),
    subject("urgent-low", { urgent: true, kind: "vulnerability", at: "2026-12-01T10:00:00.000Z" }),
  ];
  assert.deepEqual(ids(rules.subjectsShown(list, by())), ["urgent-low", "high", "seen-3", "low-new"]);
  assert.deepEqual(ids(rules.subjectsShown(list, by({ sort: "seen" }))), ["urgent-low", "seen-3", "high", "low-new"]);
  assert.deepEqual(ids(rules.subjectsShown(list, by({ sort: "date" }))), ["urgent-low", "low-new", "seen-3", "high"]);
});

test("the subjects are filtered by kind and state, and searched in the title, the text and the files", () => {
  const list = [
    subject("a", { title: "Cache is never cleared", text: "The loader keeps stale rows." }),
    subject("b", { kind: "idea", state: "retained", files: ["host/src/cache.ts"] }),
    subject("c", { state: "dismissed" }),
  ];
  assert.deepEqual(ids(rules.subjectsShown(list, by({ kind: "idea" }))), ["b"]);
  assert.deepEqual(ids(rules.subjectsShown(list, by({ state: "dismissed" }))), ["c"]);
  assert.deepEqual(ids(rules.subjectsShown(list, by({ search: "STALE rows" }))), ["a"]);
  assert.deepEqual(ids(rules.subjectsShown(list, by({ search: "host/src" }))), ["b"]);
  assert.deepEqual(rules.subjectsShown(list, by({ state: "aside" })), []);
});

test("what was set aside shows for all states or its own, with the observation it was and its reason", () => {
  const entry = { id: "qa-1-0", ticket: "T-1", event: "1", at: "x", kind: "idea", files: [], title: "Old idea", text: "Detail.", urgent: false, author: "qa" };
  const aside = [{ observation: "qa-1-0", reason: "covered", ref: "T-9", at: "2026-12-20T10:00:00.000Z" }, { observation: "gone", reason: "vague", ref: null, at: "2026-12-19T10:00:00.000Z" }];
  assert.equal(rules.setAsideShown(aside, [entry], by({ state: "aside" })).length, 2);
  assert.equal(rules.setAsideShown(aside, [entry], by({ state: "open" })).length, 0);
  assert.deepEqual(rules.setAsideShown(aside, [entry], by({ kind: "idea" })).map((one: { aside: { observation: string } }) => one.aside.observation), ["qa-1-0"]);
  assert.equal(rules.setAsideShown(aside, [entry], by({ search: "old idea" }))[0].entry.title, "Old idea");
});

test("\"Consolider maintenant\" is a write that succeeds only in the form the contract writes", () => {
  const ok = { host: "h", pending: 3, running: false, already: false };
  assert.equal(rules.contractSuccess("notebook.consolidate", { host: "h" }, ok), true);
  assert.equal(rules.contractSuccess("notebook.consolidate", { host: "h" }, null), false);
  assert.equal(rules.contractSuccess("notebook.consolidate", { host: "h" }, { ...ok, pending: "3" }), false);
  assert.equal(rules.contractSuccess("notebook.consolidate", { host: "h" }, { ...ok, host: "other" }), false);
});

test("the consolidation line says when it waits, runs or stopped, and nothing otherwise", () => {
  const state = { requested: false, running: false, failures: 0, stopped: false };
  assert.equal(rules.consolidationLine(undefined), "");
  assert.equal(rules.consolidationLine(state), "");
  assert.match(rules.consolidationLine({ ...state, requested: true }), /exécuteur libre/);
  assert.match(rules.consolidationLine({ ...state, running: true, requested: true }), /en cours/);
  assert.match(rules.consolidationLine({ ...state, failures: 2, stopped: true }), /ne repart plus seule/);
});
