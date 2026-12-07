// The chat reads the Pilot's Codex journal in both of Codex's formats.
import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleCodex } from "../cli/lib/pilot-transcript.ts";

const at = "2026-12-07T12:57:30.926Z";
const line = (payload: unknown) => JSON.stringify({ timestamp: at, type: "event_msg", payload });

test("Codex 0.174 items and older events become chat messages; the rest is skipped", () => {
  const said = [
    line({ type: "item_completed", item: { type: "UserMessage", content: [{ type: "text", text: "[forge] You are the Pilot." }] } }),
    line({ type: "item_completed", item: { type: "AgentMessage", content: [{ type: "Text", text: "Je suis prêt." }], phase: "final_answer" } }),
    line({ type: "user_message", message: "Bonjour" }),
    line({ type: "agent_message", message: "Bonjour !" }),
    line({ type: "item_completed", item: { type: "CommandExecution", content: [{ type: "Text", text: "ls" }] } }),
    line({ type: "token_count" }),
  ].map(visibleCodex);
  assert.deepEqual(said.map((m) => m && [m.who, m.text]), [
    ["forge", "[forge] You are the Pilot."], ["pilot", "Je suis prêt."], ["human", "Bonjour"], ["pilot", "Bonjour !"], undefined, undefined,
  ]);
});
