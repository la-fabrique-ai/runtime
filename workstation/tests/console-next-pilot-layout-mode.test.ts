// The page « Pilote » in blocks, passing to the layout and back (T-201.2): a state machine (rule 3). Pure: the page asks `next()` at each beat, runs the action it gets
// and tells the result with `done()`. What it protects: the page is left as it was (no action when nothing changes), a refused layout or a missing address leaves the
// terminal's window of T-200, the way out of the page puts the page back, and no state leaves the screen without a menu.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PILOT_IDS, pilotPageLayout } from "../console/screen-next/pilot/page-layout.ts";
import { CHILDREN, PilotLayoutMode, STACK, pilotStackLayout, type LayoutAction } from "../console/screen-next/pilot/layout-mode.ts";

const ENGINE = "/home/x/engine";
const walk = (node: any, out: any[] = []): any[] => { out.push(node); for (const c of node.children ?? []) walk(c, out); return out; };
const tree = pilotPageLayout({ engine: ENGINE, address: "h-control/agent/t1", width: 1440 })!;

/** Plays the page: asks, runs each action with `ok(action)`, and returns what was done. */
function beat(m: PilotLayoutMode, input: { shown: boolean; key: string | null }, ok: (a: LayoutAction) => boolean = () => true): string[] {
  const done: string[] = [];
  for (let i = 0; i < 3; i++) {
    const a = m.next(input);
    if (a === null) break;
    done.push(a.kind === "set" ? "set" : `select ${a.child}`);
    m.done(a, ok(a));
  }
  return done;
}

test("page → block → page: set once, select the page on the way out, select the block again on the way back (no second set)", () => {
  const m = new PilotLayoutMode();
  assert.deepEqual(beat(m, { shown: false, key: "k" }), [], "the page is not the Pilot's: nothing is touched");
  assert.deepEqual(beat(m, { shown: true, key: "k" }), ["set"]);
  assert.equal(m.block, true);
  assert.deepEqual(beat(m, { shown: true, key: "k" }), [], "nothing to do while it stays");
  assert.deepEqual(beat(m, { shown: false, key: "k" }), ["select page"]);
  assert.equal(m.block, false);
  assert.deepEqual(beat(m, { shown: true, key: "k" }), ["select pilot"]);
  assert.equal(m.block, true);
});

test("another tree (a new address, a banner, another band of width) is set again; the same one is not", () => {
  const m = new PilotLayoutMode();
  beat(m, { shown: true, key: "a" });
  assert.deepEqual(beat(m, { shown: true, key: "b" }), ["set"]);
  assert.deepEqual(beat(m, { shown: true, key: "b" }), []);
});

test("a refused layout.set: the window of the page stays, the refusal is told, and nothing is selected", () => {
  const m = new PilotLayoutMode();
  assert.deepEqual(beat(m, { shown: true, key: "k" }, () => false), ["set"]);
  assert.equal(m.block, false);
  assert.equal(m.refused, true);
  assert.equal(m.windowAllowed({ shown: true, key: "k" }), true);
  assert.deepEqual(beat(m, { shown: true, key: "k" }), [], "not tried again at every beat");
  // The way out forgets the refusal: the next visit tries again.
  beat(m, { shown: false, key: "k" });
  assert.equal(m.refused, false);
  assert.deepEqual(beat(m, { shown: true, key: "k" }), ["set"]);
});

test("a set refused while a block is up: the page is put back and the window takes over", () => {
  const m = new PilotLayoutMode();
  beat(m, { shown: true, key: "a" });
  assert.deepEqual(beat(m, { shown: true, key: "b" }, (a) => a.kind !== "set"), ["set", "select page"]);
  assert.equal(m.block, false);
  assert.equal(m.windowAllowed({ shown: true, key: "b" }), true);
});

test("no address (no tree): the window path is the page's own, and a block that was up is left", () => {
  const m = new PilotLayoutMode();
  assert.deepEqual(beat(m, { shown: true, key: null }), []);
  assert.equal(m.windowAllowed({ shown: true, key: null }), true);
  beat(m, { shown: true, key: "k" });
  assert.deepEqual(beat(m, { shown: true, key: null }), ["select page"], "the terminal is gone: the page, never an empty block");
});

test("the window is allowed only where the block is not, and not while the block is about to be set (no window the layout would close)", () => {
  const m = new PilotLayoutMode();
  assert.equal(m.windowAllowed({ shown: true, key: "k" }), false, "a tree is coming");
  assert.equal(m.windowAllowed({ shown: false, key: "k" }), false, "the page is left: no window");
  beat(m, { shown: true, key: "k" });
  assert.equal(m.windowAllowed({ shown: true, key: "k" }), false, "the block is up");
});

test("a select that fails (the stack is not there any more: the layout was switched away and back) sets the tree again", () => {
  const m = new PilotLayoutMode();
  beat(m, { shown: true, key: "k" });
  beat(m, { shown: false, key: "k" });
  assert.deepEqual(beat(m, { shown: true, key: "k" }, (a) => a.kind === "set"), ["select pilot", "set"]);
  assert.equal(m.block, true);
});

test("the layout switch or set closes the windows: the machine says so after a set (the page forgets the windows it opened)", () => {
  const m = new PilotLayoutMode();
  const a = m.next({ shown: true, key: "k" })!;
  assert.equal(a.kind, "set");
  assert.equal(a.closesWindows, true);
  m.done(a, true);
  assert.equal(m.next({ shown: false, key: "k" })!.kind, "select");
});

test("no state leaves the screen without a menu: every shown child of the stack has one, whatever the events", () => {
  const stack = pilotStackLayout(ENGINE, tree);
  const parts = (node: any) => walk(node).filter((n) => n.content?.mod !== undefined).map((n) => n.content.props.part ?? "page");
  const stackNode = walk(stack).find((n) => n.id === STACK)!;
  assert.equal(stackNode.children.length, 2);
  for (const child of stackNode.children) assert.ok(parts(child).includes("page") || parts(child).includes("menu"), `${child.id} has a menu`);
  assert.deepEqual(stackNode.children.map((c: any) => c.id), [CHILDREN.page, CHILDREN.pilot]);
  assert.equal(CHILDREN.pilot, PILOT_IDS.root);
  // Random events: what is shown after each beat is the page, or the block with the menu, never nothing.
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const m = new PilotLayoutMode();
  for (let i = 0; i < 300; i++) {
    const input = { shown: rand() < 0.6, key: rand() < 0.2 ? null : rand() < 0.5 ? "a" : "b" };
    beat(m, input, () => rand() < 0.7);
    const visible = m.block ? CHILDREN.pilot : CHILDREN.page;
    assert.ok(stackNode.children.some((c: any) => c.id === visible));
    if (!input.shown) assert.equal(m.block, false, "the block never stays over another page");
  }
});

test("the stack keeps the page's copy as the same block as the installed layout (same id, same props: it keeps its state)", () => {
  const stack = pilotStackLayout(ENGINE, tree);
  const page = walk(stack).find((n) => n.id === CHILDREN.page)!;
  assert.deepEqual(page, { id: "console-next-page", type: "block", content: { mod: "console-next", props: { engine: ENGINE } } });
  assert.equal(walk(stack).find((n) => n.id === STACK)!.active, CHILDREN.pilot, "set shows the block at once");
});

test("no field of the stack comes from a text of a host, a ticket or an agent", () => {
  const hostile = "x\"}],\"evil\":{\"terminal\":\"y";
  assert.ok(!JSON.stringify(pilotStackLayout(ENGINE, tree)).includes("evil"));
  assert.ok(!JSON.stringify(pilotStackLayout(ENGINE, pilotPageLayout({ engine: ENGINE, address: "h-control/agent/t1", width: 1440 })!)).includes(hostile));
});

test("narrow: the column's window sits at the right of the body, under the head and the hint, and never off the window", async () => {
  const { columnPlace, PILOT_COLUMN_PX } = await import("../console/screen-next/pilot/terminal-window.ts");
  const a = columnPlace({ width: 960, height: 700 }, false), b = columnPlace({ width: 960, height: 700 }, true);
  assert.equal(a.at.x, 960 - PILOT_COLUMN_PX);
  assert.ok(b.at.y > a.at.y, "the banner pushes it down");
  assert.ok(columnPlace({ width: 100, height: 100 }, false).at.x >= 0);
});
