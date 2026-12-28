// The layout tree of the page « Pilote » in blocks (T-201.1): a pure function of the terminal's address, the engine's folder and the width.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PILOT_IDS, partOf, pilotPageLayout } from "../console/screen-next/pilot/page-layout.ts";
import { pilotTerminalAddress } from "../console/screen-next/pilot/terminal-address.ts";

const ENGINE = "/home/x/engine";
const walk = (node: any, out: any[] = []): any[] => { out.push(node); for (const c of node.children ?? []) walk(c, out); return out; };
const ids = (l: { layout: any }) => walk(l.layout).map((n) => n.id);

test("one terminal block with the address, the other blocks are parts of the module", () => {
  const l = pilotPageLayout({ engine: ENGINE, address: "h-control/agent/t1", width: 1440 })!;
  const nodes = walk(l.layout);
  const terminals = nodes.filter((n) => n.content?.terminal !== undefined);
  assert.equal(terminals.length, 1);
  assert.deepEqual(terminals[0].content, { terminal: "h-control/agent/t1" });
  assert.deepEqual(nodes.filter((n) => n.content?.mod !== undefined).map((n) => n.content.props.part), ["menu", "head", "column"]);
  assert.ok(nodes.filter((n) => n.content?.mod !== undefined).every((n) => n.content.mod === "console-next" && n.content.props.engine === ENGINE));
});

test("no address, no tree", () => {
  assert.equal(pilotPageLayout({ engine: ENGINE, address: null, width: 1440 }), null);
  assert.equal(pilotPageLayout({ engine: ENGINE, address: "", width: 1440 }), null);
});

test("the ids are the same whatever the address and the width (the copies keep their state), the ids are unique", () => {
  const a = pilotPageLayout({ engine: ENGINE, address: "a/agent/t1", width: 1440 })!;
  const b = pilotPageLayout({ engine: ENGINE, address: "b/agent/t7", width: 1300, banner: true })!;
  assert.deepEqual(ids(a), ids(b));
  assert.equal(new Set(ids(a)).size, ids(a).length);
  assert.deepEqual(ids(a).sort(), Object.values(PILOT_IDS).sort());
});

test("wide: the column is a block beside the terminal; at 960 px it goes over it and the terminal keeps the whole width", () => {
  const wide = pilotPageLayout({ engine: ENGINE, address: "a", width: 1440 })!;
  assert.equal(wide.column, "block");
  const half = pilotPageLayout({ engine: ENGINE, address: "a", width: 960 })!;
  assert.equal(half.column, "window");
  assert.ok(!ids(half).includes(PILOT_IDS.column));
  assert.ok(ids(half).includes(PILOT_IDS.terminal));
  assert.equal(pilotPageLayout({ engine: ENGINE, address: "a", width: 1199 })!.column, "window");
  assert.equal(pilotPageLayout({ engine: ENGINE, address: "a", width: 1200 })!.column, "block");
});

test("the banner makes the head taller; nothing else changes", () => {
  const head = (banner: boolean) => walk(pilotPageLayout({ engine: ENGINE, address: "a", width: 1440, banner })!.layout).find((n) => n.id === PILOT_IDS.head).size.px;
  assert.ok(head(true) > head(false));
});

test("an agent's or a ticket's text reaches no field of the tree: the address comes from Herdr's terminals, a hostile name finds no terminal", () => {
  const hostile = "x\"}],\"evil\":{\"terminal\":\"y";
  const list = [{ address: "h-control/agent/t1", name: "agent", state: "live", title: hostile }, { address: hostile, name: "agent", state: "live" }];
  const address = pilotTerminalAddress(list, "h");
  const l = pilotPageLayout({ engine: ENGINE, address, width: 1440 })!;
  assert.ok(!JSON.stringify(l.layout).includes("evil"));
  assert.deepEqual(l, pilotPageLayout({ engine: ENGINE, address: "h-control/agent/t1", width: 1440 }));
});

test("a part that is not known is the whole page (the default, as before)", () => {
  assert.equal(partOf(undefined), "page");
  assert.equal(partOf("page"), "page");
  assert.equal(partOf("bogus"), "page");
  assert.equal(partOf({}), "page");
  for (const p of ["menu", "head", "column"]) assert.equal(partOf(p), p);
});
