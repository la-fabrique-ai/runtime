// The chat reads the Pilot's OpenCode session from OpenCode's SQLite database
// (the tables and the JSON of OpenCode 1.19.6, trimmed to the columns read).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readPilotTranscript, sessionId, visibleOpencode } from "../cli/lib/pilot-transcript.ts";

const at = 1_796_668_686_067;
const text = (t: string, extra = {}) => JSON.stringify({ type: "text", text: t, ...extra });

test("OpenCode messages: the typed text and the answer; OpenCode's own parts and tool steps are skipped", () => {
  const user = { data: JSON.stringify({ role: "user", time: { created: at } }), time_created: at };
  const pilot = { data: JSON.stringify({ role: "assistant", time: { created: at + 5 } }), time_created: at + 5 };
  assert.deepEqual(visibleOpencode(user, [text("[forge] You are the Pilot.")]), { who: "forge", at: new Date(at).toISOString(), text: "[forge] You are the Pilot." });
  assert.equal(visibleOpencode(user, [text("Bonjour"), text("Called the Read tool", { synthetic: true })])?.text, "Bonjour");
  assert.equal(visibleOpencode(pilot, [JSON.stringify({ type: "step-start" }), text("Je suis prêt.")])?.who, "pilot");
  assert.equal(visibleOpencode(pilot, [JSON.stringify({ type: "tool", tool: "bash" })]), undefined);
});

test("the Pilot's session is the newest top-level session in /workspace updated since the launcher started", () => {
  const root = mkdtempSync(join(tmpdir(), "forge-opencode-session-"));
  const proc = join(root, "proc");
  const home = join(root, "home");
  // Booted at 1 000 000 s; the launcher, forge-agent running opencode, started 5 000 ticks (50 s) later.
  mkdirSync(join(proc, "42", "task", "42"), { recursive: true });
  writeFileSync(join(proc, "42", "task", "42", "children"), "");
  writeFileSync(join(proc, "42", "cmdline"), ["/bin/bash", "/usr/local/bin/forge-agent", "--forge-task", "agent-control-session",
    "--instruction-file", "/tmp/i", "--forge-agent", "opencode", "--permission-mode", "auto", ""].join("\0"));
  writeFileSync(join(proc, "stat"), "cpu 1 2 3\nbtime 1000000\n");
  writeFileSync(join(proc, "42", "stat"), `42 (forge-agent) S 1 ${Array(17).fill("0").join(" ")} 5000 0 0`);
  const started = (1_000_000 + 50) * 1000;
  mkdirSync(join(home, ".local", "share", "opencode"), { recursive: true });
  const db = new DatabaseSync(join(home, ".local", "share", "opencode", "opencode.db"));
  db.exec(`CREATE TABLE session (id text PRIMARY KEY, parent_id text, directory text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL);
    CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, data text NOT NULL);
    CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, data text NOT NULL);`);
  const session = db.prepare("INSERT INTO session VALUES (?, ?, ?, ?, ?)");
  session.run("ses_aaaaaaaaaaaaaaaaaaaaaaaaaa", null, "/workspace", started - 60_000, started - 50_000); // an earlier Pilot
  assert.equal(sessionId(42, home, proc), undefined);
  const pilot = "ses_dae338123ffeIi9SLrgD6R1k80";
  session.run(pilot, null, "/workspace", started + 1_000, started + 9_000);
  session.run("ses_bbbbbbbbbbbbbbbbbbbbbbbbbb", pilot, "/workspace", started + 2_000, started + 3_000); // a sub-agent's
  const message = db.prepare("INSERT INTO message VALUES (?, ?, ?, ?)");
  const part = db.prepare("INSERT INTO part VALUES (?, ?, ?)");
  message.run("msg_1", pilot, started + 1_000, JSON.stringify({ role: "user", time: { created: started + 1_000 } }));
  part.run("prt_1", "msg_1", text("[forge] You are the Pilot."));
  message.run("msg_2", pilot, started + 2_000, JSON.stringify({ role: "assistant", time: { created: started + 2_000 } }));
  part.run("prt_2", "msg_2", text("Je suis prêt."));
  db.close();
  assert.deepEqual(readPilotTranscript(42, home, proc), { current: true, conversation: pilot, truncated: false, messages: [
    { who: "forge", at: new Date(started + 1_000).toISOString(), text: "[forge] You are the Pilot." },
    { who: "pilot", at: new Date(started + 2_000).toISOString(), text: "Je suis prêt." },
  ], actions: [[], []] });
});
