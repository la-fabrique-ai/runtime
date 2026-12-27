// The window of the Pilot's terminal follows the page (boundary: a window of host A never stays over host B's page, and keys never go to A's Pilot).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const calls: string[] = [];
(globalThis as any).__pw = { open: (o: { layout: { children: { content: { terminal?: string } }[] } }) => { calls.push(`open ${o.layout.children[1]!.content.terminal}`); return `id${calls.length}`; }, close: (id: string) => { calls.push(`close ${id}`); } };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "herdr") return { url: `data:text/javascript,${encodeURIComponent("const P = globalThis.__pw; export const openOverlay = (o) => P.open(o); export const closeOverlay = (id) => P.close(id);")}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const { PilotWindow } = await import(new URL("../console/screen-next/shell/pilot-window.ts", import.meta.url).href) as { PilotWindow: new () => any };
const place = () => ({ width: 10, height: 10 });

test("the window closes when the address goes away (another host without a terminal), and the next terminal opens one", () => {
  calls.length = 0;
  const w = new PilotWindow();
  w.follow("a", "A", place);
  w.follow("a", "A", place);
  assert.deepEqual(calls, ["open a"], "opened once per terminal");
  w.follow(null, "B", place);
  assert.deepEqual(calls, ["open a", "close id1"]);
  w.follow("b", "B", place);
  assert.deepEqual(calls, ["open a", "close id1", "open b"]);
});
