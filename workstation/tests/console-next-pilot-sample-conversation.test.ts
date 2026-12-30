// T-257.2: the sample Pilot conversation (what T-231's capture tool draws) goes through the panel's model: the Pilot's message is read as blocks, the
// known sample tickets are the only links, the human's message is not read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { command } from "../console/sample/sample-engine.ts";
import { LINES } from "../console/sample/data.ts";
import { pilotPanelModel } from "../console/screen-next/ticket/pilot-model.ts";
import type { Span } from "../console/screen-next/ticket/document.ts";

test("the sample conversation: a Pilot message is blocks with only the known keys as ticket links, a human message stays text", async () => {
  const reply: any = await command("pilot.messages");
  const model = pilotPanelModel(null, reply.data, false, false, false, LINES.map((l) => l.id));
  const [human, pilot] = model.messages;
  assert.equal(human!.blocks, null);
  assert.ok(pilot!.blocks!.some((b) => b.kind === "list") && pilot!.blocks!.some((b) => b.kind === "code"));
  const spans: Span[] = pilot!.blocks!.flatMap((b) => (b.kind === "paragraph" ? b.spans : b.kind === "list" ? b.items.flatMap((i) => i.spans) : []));
  assert.deepEqual([...new Set(spans.flatMap((s) => (s.mark === "ticket" ? [s.key] : [])))], ["T-1", "T-2"]);
});
