// T-193.1: the target the new console leaves for the old one carries the host it shows. Two sides, each validating on its own (screen/ imports
// nothing of screen-next/): the closed list is compared here. The old console opens that host first (when it is offered), then the page or the ticket.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { parseOldTarget } from "../console/screen-next/switch/old-target.ts";

const STAND_IN = "export class View {}; const store = (globalThis.__shared ??= new Map());"
  + " const none = (name) => () => { throw new Error('not in Herdr App: ' + name); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const setShared = (k, v) => { store.set(k, v); }, shared = (k) => store.get(k);"
  + " export const TextView = {}, Input = {}, InputState = {}, Textarea = {}, TextareaState = {}, ScrollHandle = {}, Scrollbar = {}, Popover = {};";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const screen = await import(new URL("../console/screen/main.ts", import.meta.url).href) as any;
const shared = (globalThis as any).__shared as Map<string, unknown>;

const cx = { notify() {}, spawn() {} };

/** The real old console (its own takeNextTarget, carryOut, show, within, serverNow), with only its readings and the ticket's opening left out. */
function oldConsole(offeredHosts: string[], fresh: boolean) {
  const c = new screen.default() as any;
  c.projects = offeredHosts.map((host) => ({ host, name: host }));
  c.freshHosts = fresh ? offeredHosts : null;
  c.server = null;
  const opened: [string, string | undefined][] = [];
  c.refresh = () => {};
  for (const read of ["readTeam", "readFacts", "readPrepare", "readNotebook", "readBriefs"]) c[read] = () => {};
  c.open = (key: string, _cx: unknown, host: string | undefined) => { opened.push([key, host]); };
  return { c, opened };
}

test("a target on the second host opens that host, for a page and for a ticket (it opened the first host, or was refused, before)", () => {
  shared.set("next.openOld", { host: "b", page: "team" });
  const page = oldConsole(["a", "b"], true);
  page.c.takeNextTarget(cx);
  assert.equal(page.c.serverNow(), "b");
  assert.equal(page.c.page, "development");
  assert.equal(shared.get("next.openOld"), null);

  shared.set("next.openOld", { host: "b", ticket: "T-7" });
  const ticket = oldConsole(["a", "b"], true);
  ticket.c.takeNextTarget(cx);
  assert.deepEqual(ticket.opened, [["T-7", "b"]]);
  assert.equal(ticket.c.serverNow(), "b");
  assert.equal(shared.get("next.openOld"), null);
});

test("a host that is not offered opens nothing of another host, leaves a one-line notice, and the key is erased", () => {
  for (const target of [{ host: "gone", page: "team" }, { host: "gone", ticket: "T-7" }]) {
    shared.set("next.openOld", target);
    const { c, opened } = oldConsole(["a", "b"], true);
    const page = c.page;
    c.takeNextTarget(cx);
    assert.equal(c.serverNow(), "a", "no other host is chosen");
    assert.equal(c.page, page);
    assert.deepEqual(opened, []);
    assert.ok(c.targetNotice.includes("gone"));
    assert.ok(!c.targetNotice.includes("\n"));
    assert.equal(shared.get("next.openOld"), null);
  }
});

test("an inventory not yet fresh makes the target wait in the key, up to a bound; then the host counts as not offered", () => {
  shared.set("next.openOld", { host: "b", page: "team" });
  const { c } = oldConsole(["a", "b"], false);
  let now = 1_000_000;
  const clock = Date.now;
  Date.now = () => now;
  try {
    c.takeNextTarget(cx);
    assert.deepEqual(shared.get("next.openOld"), { host: "b", page: "team" }, "kept for the next turn");
    assert.equal(c.page === "development", false);
    c.freshHosts = ["a", "b"]; // the inventory arrives within the bound
    now += 3000;
    c.takeNextTarget(cx);
    assert.equal(c.serverNow(), "b");
    assert.equal(shared.get("next.openOld"), null);

    shared.set("next.openOld", { host: "b", page: "team" });
    const late = oldConsole(["a", "b"], false);
    late.c.takeNextTarget(cx);
    now += 10 * 60_000; // never fresh: the bound ends the wait
    late.c.takeNextTarget(cx);
    assert.equal(shared.get("next.openOld"), null);
    assert.ok(late.c.targetNotice.includes("b"));
    assert.equal(late.c.page === "development", false);
  } finally {
    Date.now = clock;
  }
});

test("an unparsable target is erased and ignored, without a notice", () => {
  for (const bad of [{ page: "team" }, { host: "a b", page: "team" }, { host: "a", page: "nowhere" }, { host: "a", ticket: "x" }, { host: "a", page: "team", more: 1 }, "text"]) {
    shared.set("next.openOld", bad);
    const { c, opened } = oldConsole(["a", "b"], true);
    c.takeNextTarget(cx);
    assert.equal(shared.get("next.openOld"), null, JSON.stringify(bad));
    assert.deepEqual(opened, []);
    assert.equal(c.targetNotice, "");
  }
});

test("the two parsers read the same closed list: the page or the ticket with its host, the exact keys, and the same refusals", () => {
  const good = [{ host: "forge-a", page: "pilot" }, { host: "b.c_d-1", page: "issues" }, { host: "b", page: "team" }, { host: "b", page: "notebook" }, { host: "b", page: "briefs" }, { host: "b", page: "project" }, { host: "b", ticket: "T-1" }, { host: "b", ticket: "T-999999" }];
  const bad = [null, "pilot", [], {}, { page: "team" }, { ticket: "T-1" }, { host: "", page: "team" }, { host: "a b", page: "team" }, { host: "x".repeat(65), page: "team" }, { host: "a", page: "settings" }, { host: "a", page: "constructor" },
    { host: "a", ticket: "T-1234567" }, { host: "a", ticket: "T-1; ls" }, { host: "a", page: "team", more: 1 }, { host: "a", ticket: "T-1", page: "team" }, { host: 1, page: "team" }];
  for (const value of good) {
    assert.deepEqual(parseOldTarget(value), value);
    assert.notEqual(screen.nextTargetGesture(value), null, JSON.stringify(value));
    assert.equal(screen.nextTargetGesture(value).host, (value as { host: string }).host);
  }
  for (const value of bad) {
    assert.equal(parseOldTarget(value), null, JSON.stringify(value));
    assert.equal(screen.nextTargetGesture(value), null, JSON.stringify(value));
  }
});
