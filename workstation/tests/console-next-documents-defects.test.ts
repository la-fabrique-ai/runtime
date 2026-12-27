// T-171.4 fixes: a launched plan's pending version is read, not labelled with the running text; a long line cannot stall the screen;
// the Pilot's panel follows the open ticket's host.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocument } from "../console/screen-next/ticket/document.ts";
import { panelHost } from "../console/screen-next/ticket/pilot-model.ts";
import { docModel } from "../console/screen-next/ticket/tab-documents.ts";
import { detail } from "./console-next-fixture.ts";

const running = { found: [], testMinutes: 0, validationMinutes: 0, advice: "", team: ["claude"], launched: true, tickets: [{ id: "T-1.1", key: "T-1.1", status: "ready", kind: "implementation", title: "Running", change: "RUNNING TEXT", how: "", covers: [], after: [], minutes: 0, sensitive: false, parallel: { dev: 1, step: 1 } }] };
const pending = () => detail("T-1", { plan: running as any, versions: { plan: { version: 2 } }, gestures: { approve: { split: 2 } } });

test("a launched plan with a version awaiting approval draws that version's text, and asks for its reading", () => {
  const loading = docModel("plan", pending(), { selected: () => null, revision: () => undefined });
  assert.deepEqual([loading.wants, loading.blocks, loading.shown], [2, null, 2], "grey shapes, never the running text under v2");
  assert.deepEqual(loading.gestures.map((g) => g.id), ["talk"], "no approval of a text not drawn yet");
  const read = docModel("plan", pending(), { selected: () => null, revision: (_f, n) => (n === 2 ? { phase: "ready", stale: false, value: { text: "## T-1.1 · New", note: "", at: "" } } : undefined) });
  assert.match(JSON.stringify(read.blocks), /New/);
  assert.doesNotMatch(JSON.stringify(read.blocks), /RUNNING/);
  assert.deepEqual([read.old, read.gestures.map((g) => g.id)], [false, ["approve", "talk"]]);
});

test("a launched plan with nothing awaiting approval is the running plan", () => {
  const m = docModel("plan", detail("T-1", { plan: running as any, versions: { plan: { version: 2 } } }), { selected: () => null, revision: () => undefined });
  assert.equal(m.wants, null);
  assert.match(JSON.stringify(m.blocks), /RUNNING/);
});

test("a line of 200,000 brackets is read in linear time, and its end is still in the document", () => {
  const started = Date.now();
  const blocks = parseDocument(`${"[".repeat(200_000)} FIN-DE-TEXTE\n\n${"![".repeat(100_000)} FIN-DES-IMAGES`);
  assert.ok(Date.now() - started < 1_000, "linear in the text, not quadratic in the line");
  const all = JSON.stringify(blocks);
  assert.ok(all.includes("FIN-DE-TEXTE") && all.includes("FIN-DES-IMAGES"));
});

test("hostile runs of addresses, spaces and marks are read in linear time, the end present", () => {
  const shapes = [
    "<http://".repeat(100_000), " ".repeat(200_000), `# ${" ".repeat(200_000)}x`, `${"- ".repeat(100_000)}x`, `|${" ".repeat(200_000)}|\n|---${" ".repeat(200_000)}`,
    "**".repeat(100_000), "`x ".repeat(70_000), "~~ ".repeat(70_000), `| a |\n${"|--".repeat(70_000)}x`, "_ ".repeat(100_000),
  ];
  for (const shape of shapes) {
    const started = Date.now();
    const all = JSON.stringify(parseDocument(`${shape}\n\n${shape} FIN-DU-TEXTE`));
    assert.ok(Date.now() - started < 1_000, `bounded: ${shape.slice(0, 12)}`);
    assert.ok(all.includes("FIN-DU-TEXTE") || shape.trim() === "", `end kept: ${shape.slice(0, 12)}`);
  }
});

test("the Pilot's panel is on the open ticket's host, not the rail's", () => {
  assert.equal(panelHost({ host: "a" }, "b"), "a");
  assert.equal(panelHost(null, "b"), "b");
});
