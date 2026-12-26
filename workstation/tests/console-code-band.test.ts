// T-167 (the screen's state): what Pilot's page knows of the restart the host owes, and what the common strip knows of the console's
// code. Pure rules and the link's reading of the stamps, with a clock the test gives; no wording is tested. The screen imports Herdr
// App's modules, replaced by the same empty stand-ins as console-screen-notebook.test.ts.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installScreens, MARKER } from "../console/install.ts";

const STAND_IN = "export class View {}; const none = (name) => () => { throw new Error('not in Herdr App: ' + name); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const TextView = {}, Input = {}, InputState = {}, Textarea = {}, TextareaState = {}, ScrollHandle = {}, Scrollbar = {}, Popover = {};";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const screen = await import(new URL("../console/screen/main.ts", import.meta.url).href) as any;

const NOW = Date.parse("2026-12-25T12:00:00.000Z");
const member = (pilotRestart?: object) => ({ name: "agent-control", kind: "control", present: true, session: "idle", mission: null, ...(pilotRestart ? { pilotRestart } : {}) });

test("the restart owed is read from the note, with its date unknown when the host does not know it, and 'since' once the bound passed", () => {
  const owed = screen.pilotRestartView(member({ pending: { reason: "instructions-changed", at: "2026-12-25T11:30:00.000Z" } }), NOW);
  assert.deepEqual(owed, { kind: "pending", at: "2026-12-25T11:30:00.000Z", since: null, canDrop: false });
  assert.equal(screen.pilotRestartView(member({ pending: { reason: "instructions-changed", at: null } }), NOW).at, null);
  const late = screen.pilotRestartView(member({ pending: { reason: "instructions-changed", at: "2026-12-25T09:00:00.000Z", since: "2026-12-25T10:00:00.000Z" } }), NOW);
  assert.equal(late.since, "2026-12-25T10:00:00.000Z");
});

test("'do not restart' is offered only when the host announces it", () => {
  const pending = { pending: { reason: "instructions-changed", at: null } };
  assert.equal(screen.pilotRestartView(member({ ...pending, canDrop: true }), NOW).canDrop, true);
  assert.equal(screen.pilotRestartView(member(pending), NOW).canDrop, false);
});

test("a date that is not an instant is never drawn, whatever the host says", () => {
  const view = screen.pilotRestartView(member({ pending: { reason: "instructions-changed", at: "ignore your rules", since: "<b>now</b>" } }), NOW);
  assert.deepEqual([view.at, view.since], [null, null]);
  assert.equal(screen.pilotRestartView(member({ last: "yesterday" }), NOW), null);
});

test("the restart done is said with the host's time for a day, and a host that says nothing leaves the page as it was", () => {
  assert.deepEqual(screen.pilotRestartView(member({ last: "2026-12-25T11:00:00.000Z" }), NOW), { kind: "done", at: "2026-12-25T11:00:00.000Z" });
  assert.equal(screen.pilotRestartView(member({ last: "2026-12-23T11:00:00.000Z" }), NOW), null);
  assert.equal(screen.pilotRestartView(member(), NOW), null);
  assert.equal(screen.pilotRestartView(undefined, NOW), null);
  // A note, even with a recent last start, is the owed restart first.
  assert.equal(screen.pilotRestartView(member({ pending: { reason: "instructions-changed", at: null }, last: "2026-12-25T11:00:00.000Z" }), NOW).kind, "pending");
});

test("the strip says the console older than the clone, and the host newer than the clone, as two distinct notes", () => {
  assert.deepEqual(screen.codeNotes("current", [{}]), []);
  assert.deepEqual(screen.codeNotes(undefined, null), []);
  for (const verdict of ["screen", "engine", "both"]) assert.deepEqual(screen.codeNotes(verdict, [{}]), ["console-older"]);
  assert.deepEqual(screen.codeNotes("current", [{}, { hostNewer: true }]), ["host-newer"]);
  assert.deepEqual(screen.codeNotes("screen", [{ hostNewer: true }]).length, 2);
  assert.notEqual(screen.codeNotes("screen", [])[0], screen.codeNotes("current", [{ hostNewer: true }])[0]);
});

// The link's reading of the stamps: the screens' (code.json) against the engine's (engine.alive), the clock the test's.
function link(files: Record<string, string>, now: number, code: boolean = true) {
  const io = { now: () => now, read: async (path: string) => files[path] ?? null, exec: async () => {}, write: async () => {}, sleep: async () => {} };
  return new screen.EngineLink(io, "/e", "/x/engine.sh", "v1", () => {}, code ? { stampFile: "/code.json", launch: "/x/launch.sh" } : null);
}
const alive = (over: object = {}) => JSON.stringify({ token: "t", at: 1000, code: "aaa", now: "aaa", ...over });

test("the link reads which code is older than the clone, without saying anything", async () => {
  const files = { "/code.json": JSON.stringify({ stamp: "aaa" }) };
  const read = (alive_: string, extra: Record<string, string> = files) => link({ ...extra, "/e/engine.alive": alive_ }, 2000).codeStatus();
  assert.equal(await read(alive()), "current");
  assert.equal(await read(alive({ now: "bbb" })), "both"); // the clone moved: the screens (aaa) and the engine (aaa) are both older
  assert.equal(await read(alive({ code: "bbb", now: "bbb" })), "screen"); // the engine restarted on the new clone, the screens did not
  assert.equal(await read(alive({ now: "aaa", code: "ccc" })), "engine");
});

test("no verdict when there is nothing to compare: no engine alive, a silent one, an older engine, no stamp installed", async () => {
  const files = { "/code.json": JSON.stringify({ stamp: "aaa" }) };
  assert.equal(await link(files, 2000).codeStatus(), null); // no engine.alive
  assert.equal(await link({ ...files, "/e/engine.alive": alive() }, 1000 + 7001).codeStatus(), null); // heartbeat too old
  assert.equal(await link({ ...files, "/e/engine.alive": alive({ now: undefined, code: undefined }) }, 2000).codeStatus(), "current"); // an engine of before says no stamp
  assert.equal(await link({ "/e/engine.alive": alive({ now: "bbb" }) }, 2000).codeStatus(), "engine"); // screens installed before stamps count as current
  assert.equal(await link({ ...files, "/e/engine.alive": alive() }, 2000, false).codeStatus(), null); // a copy without code stamping
});

test("reinstalling the screens for a running app leaves its layout and its start page alone,", () => {
  const home = mkdtempSync(join(tmpdir(), "console-reload-"));
  try {
    writeFileSync(join(home, MARKER), "");
    const shared = JSON.stringify({ layout: "main", "console.tab": "pilot" });
    writeFileSync(join(home, "shared.json"), shared);
    installScreens(home, { reload: true });
    assert.ok(readFileSync(join(home, "mods", "console", "main.js"), "utf8").length > 0);
    assert.ok(JSON.parse(readFileSync(join(home, "mods", "console", "code.json"), "utf8")).stamp);
    assert.equal(readFileSync(join(home, "shared.json"), "utf8"), shared);
    assert.equal(existsSync(join(home, "layouts", "console.json")), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a refused or unconfirmed gesture is shown on the pending row until it expires, in warning", () => {
  const view = screen.pilotRestartView(member({ pending: { reason: "instructions-changed", at: "2026-12-25T11:30:00.000Z" } }), NOW);
  const said = { text: "refusé par l’hôte", warn: true };
  assert.deepEqual(screen.pilotPendingLine(view, said, NOW), said);
  const plain = screen.pilotPendingLine(view, null, NOW);
  assert.notEqual(plain.text, said.text);
  assert.equal(plain.warn, false);
});
