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

test("no process holds Codex's journal open: the session is the newest journal written since the launcher started", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, utimesSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { sessionId } = await import("../cli/lib/pilot-transcript.ts");
  const root = mkdtempSync(join(tmpdir(), "forge-codex-session-"));
  const proc = join(root, "proc");
  const home = join(root, "home");
  // Booted at 1 000 000 s; the launcher started 5 000 ticks (50 s) later.
  mkdirSync(join(proc, "42", "task", "42"), { recursive: true });
  writeFileSync(join(proc, "42", "task", "42", "children"), "");
  writeFileSync(join(proc, "stat"), "cpu 1 2 3\nbtime 1000000\n");
  writeFileSync(join(proc, "42", "stat"), `42 (forge-agent) S 1 ${Array(17).fill("0").join(" ")} 5000 0 0`);
  const day = join(home, ".codex", "sessions", "2026", "12", "07");
  mkdirSync(day, { recursive: true });
  const started = (1_000_000 + 50) * 1000;
  const journal = (time: string, id: string, at: number) => {
    const path = join(day, `rollout-2026-12-07T${time}-${id}.jsonl`);
    writeFileSync(path, "{}\n");
    utimesSync(path, at / 1000, at / 1000);
  };
  journal("12-57-29", "01a25094-a6ff-7cc0-8f20-29afec8ab18d", started - 60_000); // an earlier session
  assert.equal(sessionId(42, home, proc), undefined);
  journal("13-18-05", "01a250a7-8586-74a3-ab6f-d0adf1328a6b", started + 5_000);
  assert.equal(sessionId(42, home, proc), "01a250a7-8586-74a3-ab6f-d0adf1328a6b");
});
