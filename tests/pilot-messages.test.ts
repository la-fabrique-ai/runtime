import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readPilotTranscript } from "../cli/lib/pilot-transcript.ts";
import { pilotMessages } from "../cli/lib/rpc/pilot.ts";
import { RpcError } from "../cli/lib/protocol/envelope.ts";

// The pilot.messages handler, as forge rpc calls it (the host's forge pilot messages is gone, step 3 of
// forge rpc): its data, or its refusal and 2 (a stopped control, an unverified session).
async function handlerMessages(ctx: ReturnType<typeof fakeContext>): Promise<number> {
  try {
    ctx.out(JSON.stringify({ version: 1, ...(await pilotMessages(ctx)) }));
    return 0;
  } catch (e) {
    if (!(e instanceof RpcError)) throw e;
    ctx.err(`${e.code.replaceAll("-", "_")}: ${e.message}`);
    return 2;
  }
}
import { fakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";

test("the Pilot reader selects the launcher's live Claude child and only its visible conversation", (t) => {
  const home = mkdtempSync(join(tmpdir(), "pilot-messages-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const proc = join(home, "proc"), sessions = join(home, ".claude/sessions"), project = join(home, ".claude/projects/-workspace");
  const sid = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002";
  for (const dir of [sessions, project, join(proc, "21/task/21"), join(proc, "22")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(proc, "21/task/21/children"), "22 ");
  writeFileSync(join(proc, "22/stat"), "22 (claude) S 21 " + Array(17).fill("0").join(" ") + " 999 0\n");
  const index = { sessionId: sid, pid: 22, cwd: "/workspace", procStart: "999" };
  writeFileSync(join(sessions, "22.json"), JSON.stringify(index));
  const at = "2026-01-02T03:04:05.000Z";
  const row = (type: string, content: unknown, extra = {}) => ({ type, message: { role: type, content }, timestamp: at, sessionId: sid, isSidechain: false, ...extra });
  // Shape observed for a typed Claude Code prompt; only synthetic text is used here.
  const typed = (content: unknown, extra = {}) => row("user", content, {
    turnOrigin: "human", origin: { kind: "human" }, promptSource: "typed", ...extra,
  });
  const rows = [
    typed("[forge] ticket T-1"), typed("Bonjour"),
    typed("use the `<Button>` component"),
    typed("use the <Button> component if x<y", { promptSource: "queued" }), row("assistant", [
      { type: "thinking", thinking: "excluded" }, { type: "text", text: "Bonjour !" }, { type: "tool_use", input: { text: "excluded" } },
    ]), row("user", [{ type: "tool_result", content: "excluded" }, { type: "text", text: "excluded" }]),
    row("assistant", [{ type: "redacted_thinking", data: "excluded" }]), row("user", "excluded", { isMeta: true }),
    row("user", "excluded", { isCompactSummary: true }), row("assistant", "excluded", { isSidechain: true }),
    row("user", "excluded", { sessionId: other }), row("api-request-blob", "excluded", { message: { role: "user", content: "excluded" } }),
    row("user", "<local-command-stdout>excluded</local-command-stdout>"), row("user", "excluded", { origin: { kind: "agent" } }),
    row("user", "unattributed plain text"), typed("tool output", { rowSource: "local" }),
    typed("message\n<system-reminder>excluded</system-reminder>", { promptSource: "queued" }),
    typed("tool output", { sourceToolAssistantUUID: "source" }), typed("tool output", { promptSource: "system" }),
    typed([{ type: "text", text: "unattributed tool result" }]),
    ...["bash-stdout", "bash-stderr", "bash-input", "system-reminder", "local-command-stdout", "unknown-wrapper"]
      .map(tag => typed("  \n<" + tag + ">excluded</" + tag + ">")),
  ];
  const file = join(project, sid + ".jsonl");
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join("\n") + '\n{"type":');
  writeFileSync(join(project, other + ".jsonl"), JSON.stringify(row("user", "other conversation", { sessionId: other })));
  assert.deepEqual(readPilotTranscript(21, home, proc), { current: true, conversation: sid, truncated: false, messages: [
    { who: "forge", at, text: "[forge] ticket T-1" }, { who: "human", at, text: "Bonjour" },
    { who: "human", at, text: "use the `<Button>` component" },
    { who: "human", at, text: "use the <Button> component if x<y" }, { who: "pilot", at, text: "Bonjour !" },
  ] });
  const turns = Array.from({ length: 101 }, (_, i) => typed(i === 100 ? "é".repeat(5000) : String(i)));
  writeFileSync(file, turns.map(r => JSON.stringify(r)).join("\n") + "\n");
  const bounded = readPilotTranscript(21, home, proc);
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.messages.length, 100);
  assert.equal(bounded.messages[0]?.text, "1");
  assert.equal([...bounded.messages.at(-1)!.text].length, 4096);
  // The byte budget applies even when no visible turn is found. Count actual reads, including identity checks.
  writeFileSync(file, JSON.stringify(typed("Before the window")) + "\n" + "x".repeat(2 * 1024 * 1024) + "\n");
  let bytes = 0;
  const read = fs.readSync;
  const counter = t.mock.method(fs, "readSync", (...args: Parameters<typeof read>) => {
    const n = read(...args);
    bytes += n;
    return n;
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(readPilotTranscript(21, home, proc), { current: true, conversation: sid, truncated: true, messages: [] });
    assert.ok(bytes > 0 && bytes <= 1024 * 1024 + 2 * 64 * 1024, String(bytes));
  } finally { counter.mock.restore(); syncBuiltinESMExports(); }
  writeFileSync(join(sessions, "22.json"), JSON.stringify({ ...index, sessionId: other }));
  assert.equal(readPilotTranscript(21, home, proc).conversation, other);
  writeFileSync(join(sessions, "22.json"), JSON.stringify({ ...index, procStart: "998" }));
  assert.deepEqual(readPilotTranscript(21, home, proc), { current: false, truncated: false, messages: [] });
});

test("pilot.messages reads as aiuser in the running control, distinguishes an absent session and a stopped control", async () => {
  const conversation = "00000000-0000-4000-8000-000000000001";
  const messages = [{ who: "human", at: "2026-01-02T03:04:05.000Z", text: "Bonjour" }];
  const live = { state: "live", address: "t7", argv: ["forge-agent"], pid: 21, status: { state: "working" } };
  const lost = { ...live, argv: ["/bin/bash"] };
  const absent = { code: 3, stderr: JSON.stringify({ error: { kind: "not_found" } }) };
  const fault = { code: 1, stderr: "service unavailable" };
  for (const [mode, first, last, session, accepts] of [
    ["live", live, live, "working", true],
    ["done", live, { ...live, status: { state: "done" } }, "done", true],
    // hc names its sessions past t9 with letters too (t1c): the address still counts.
    ["done-t1c", { ...live, address: "t1c" }, { ...live, address: "t1c", status: { state: "done" } }, "done", true],
    ["blocked", live, { ...live, status: { state: "blocked" } }, "blocked", false],
    ["missing-pid", { ...live, pid: null }, live, null, false],
    ["lost-pid", live, { ...live, pid: null }, null, false],
    ["blocked-without-pid", { ...live, status: { state: "blocked" }, pid: null }, live, "blocked", false],
    ["blocked-child", live, { ...live, status: { state: "blocked" } }, "blocked", false],
    ["blocked-reader-failed", live, { ...live, status: { state: "blocked" } }, "blocked", false],
    ["absent", absent, absent, "none", false],
    ["lost", lost, lost, "lost", false], ["replaced", live, { ...live, pid: 23 }, "working", false],
    ["became-shell", live, lost, "lost", false], ["absent-child", live, live, null, false],
    ["stopped", live, live, null, false], ["error", fault, fault, null, false],
    ["malformed", {}, {}, null, false], ["lost-contact", live, fault, null, false],
  ] as const) {
    const incus = FakeIncus.withRuntime();
    incus.addInstance("agent-forge", "agent-control", { status: mode === "stopped" ? "Stopped" : "Running" });
    let observed = first as object;
    const ctx = fakeContext({ incus, rules: [
      { match: "-- node --input-type=module-typescript", code: mode === "blocked-reader-failed" ? 1 : 0, stdout: JSON.stringify({ current: !["absent-child", "blocked-child"].includes(mode), conversation, truncated: true, messages }) },
    ] });
    const exec = ctx.exec;
    ctx.exec = (argv, options) => {
      if (!argv.includes("hc")) return exec(argv, options);
      const observation = observed;
      observed = last;
      return Promise.resolve({ code: 0, stdout: JSON.stringify(observation), stderr: "", ...observation });
    };
    assert.equal(await handlerMessages(ctx), session ? 0 : 2, mode);
    const reads = ctx.calls.filter(argv => argv.includes("--input-type=module-typescript"));
    if (!session) {
      assert.deepEqual(ctx.out_lines, [], mode);
      if (mode === "absent-child") assert.match(ctx.err_lines[0]!, /^pilot_session_unverified:/);
      continue;
    }
    assert.deepEqual(ctx.out_lines.map(line => JSON.parse(line)), [{
      version: 1, session, accepts, ...(["live", "done", "done-t1c", "blocked"].includes(mode) ? { conversation } : {}), truncated: ["live", "done", "done-t1c", "blocked"].includes(mode), messages: ["live", "done", "done-t1c", "blocked"].includes(mode) ? messages : [],
    }], mode);
    if (mode === "live") assert.match(reads[0]!.join(" "), /exec agent-control --user 1001 --group 1001/);
  }
});
