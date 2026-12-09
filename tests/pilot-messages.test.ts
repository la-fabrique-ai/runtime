import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readPilotTranscript, isConversationId as transcriptId, isConversationText as transcriptText } from "../containers/control/src/pilot-transcript.ts";
import { isConversationId, isConversationText } from "../shared/src/workstation-api/pilot-conversation.ts";
import { pilotMessages } from "../host/src/workstation-api/pilot.ts";
import { callHost } from "../workstation/src/services/host/rpc-client.ts";
import { saveHost, type LaptopHost } from "../workstation/src/services/host/state.ts";
import { rpcAnswers } from "./lib/fake-rpc.ts";
import { RpcError } from "../shared/src/workstation-api/envelope.ts";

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
import { pilotConversation } from "../shared/src/workstation-api/pilot-reading.ts";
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
  ], actions: [[], [], [], [], []] }); // a tool call without a name is no action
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
    assert.deepEqual(readPilotTranscript(21, home, proc), { current: true, conversation: sid, truncated: true, messages: [], actions: [] });
    assert.ok(bytes > 0 && bytes <= 1024 * 1024 + 2 * 64 * 1024, String(bytes));
  } finally { counter.mock.restore(); syncBuiltinESMExports(); }
  writeFileSync(join(sessions, "22.json"), JSON.stringify({ ...index, sessionId: other }));
  assert.equal(readPilotTranscript(21, home, proc).conversation, other);
  writeFileSync(join(sessions, "22.json"), JSON.stringify({ ...index, procStart: "998" }));
  assert.deepEqual(readPilotTranscript(21, home, proc), { current: false, truncated: false, messages: [] });
});

test("the Pilot reader gives each message the kinds of the tool calls that follow it, and a project file's path only", (t) => {
  const home = mkdtempSync(join(tmpdir(), "pilot-actions-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const proc = join(home, "proc"), sessions = join(home, ".claude/sessions"), project = join(home, ".claude/projects/-workspace");
  const workspace = join(home, "workspace"), outside = join(home, "outside");
  const sid = "00000000-0000-4000-8000-000000000001";
  for (const dir of [sessions, project, join(proc, "21/task/21"), join(proc, "22"), join(workspace, "src"), outside]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(proc, "21/task/21/children"), "22 ");
  writeFileSync(join(proc, "22/stat"), "22 (claude) S 21 " + Array(17).fill("0").join(" ") + " 999 0\n");
  writeFileSync(join(sessions, "22.json"), JSON.stringify({ sessionId: sid, pid: 22, cwd: "/workspace", procStart: "999" }));
  writeFileSync(join(workspace, "src/a.js"), "");
  writeFileSync(join(workspace, "notes.ipynb"), "");
  writeFileSync(join(outside, "secret.txt"), "");
  symlinkSync(join(outside, "secret.txt"), join(workspace, "link.txt"));
  symlinkSync(outside, join(workspace, "away"));
  symlinkSync(join(workspace, "src/a.js"), join(workspace, "inside.js"));
  // Synthetic rows, shaped as the reader's other fixture: every line carries the same time, as the journal's order must decide.
  const at = "2026-01-02T03:04:05.000Z";
  const row = (type: string, content: unknown, extra = {}) => ({ type, message: { role: type, content }, timestamp: at, sessionId: sid, isSidechain: false, ...extra });
  const typed = (content: unknown) => row("user", content, { turnOrigin: "human", origin: { kind: "human" }, promptSource: "typed" });
  const use = (name: unknown, input: unknown) => ({ type: "tool_use", name, input });
  const w = (path: string) => join(workspace, path);
  const file = join(project, sid + ".jsonl");
  const write = (rows: object[]) => writeFileSync(file, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  // No /proc on the machine that runs the tests: what the kernel says of an open file is played by its real path.
  const paths = new Map<number, string>();
  const open = fs.openSync, link = fs.readlinkSync;
  t.mock.method(fs, "openSync", (...args: Parameters<typeof open>) => { const fd = open(...args); paths.set(fd, String(args[0])); return fd; });
  t.mock.method(fs, "readlinkSync", (...args: Parameters<typeof link>) => {
    const fd = /\/self\/fd\/(\d+)$/.exec(String(args[0]));
    return fd ? fs.realpathSync(paths.get(Number(fd[1]))!) : link(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const read = () => readPilotTranscript(21, home, proc, workspace);
  write([
    row("assistant", [use("Read", { file_path: w("src/a.js") })]), // before the first message: nothing to follow
    typed("Ouvre T-3"),
    row("assistant", [use("Bash", { command: "SECRET-COMMAND", description: "SECRET-DESCRIPTION" })]), // a line without text
    row("assistant", [use("Read", { file_path: w("src/a.js") }), use("Grep", { pattern: "SECRET-PATTERN", path: w("src") })]),
    row("user", [{ type: "tool_result", content: "SECRET-RESULT" }]),
    row("assistant", [{ type: "text", text: "Lu." }, use("Agent", { prompt: "SECRET-PROMPT" }), use("WebFetch", { url: "https://secret.example/SECRET-URL" })]),
    row("assistant", [
      use("Write", { file_path: w("src/new.js"), content: "SECRET-CONTENT" }), // not on disk yet: the kind alone
      use("Edit", { file_path: w("inside.js") }), use("NotebookEdit", { notebook_path: w("notes.ipynb") }),
      use("Read", { file_path: w("link.txt") }), use("Read", { file_path: w("away/secret.txt") }),
      use("Read", { file_path: join(outside, "secret.txt") }), use("Read", { file_path: w("src/../../outside/secret.txt") }),
      use("Read", { file_path: w("src") }), use("Read", { file_path: "src/a.js" }), use("Read", { file_path: ["SECRET-ARRAY"] }),
      use("Read", { notebook_path: w("notes.ipynb") }), use("Bash", { file_path: w("src/a.js") }),
      use("mcp__SECRET-SERVER__tool", { file_path: w("src/a.js") }), use("constructor", {}), use(7, {}),
      { type: "text", text: "", content: [use("Read", { file_path: w("src/a.js") })] },
    ]),
    row("assistant", [use("Read", { file_path: w("src/a.js") })], { isSidechain: true }),
    row("assistant", [use("Read", { file_path: w("src/a.js") })], { sessionId: "00000000-0000-4000-8000-000000000002" }),
    row("assistant", [use("Read", { file_path: w("src/a.js") })], { isMeta: true }),
    row("assistant", [use("Read", { file_path: w("src/a.js") })], { toolUseResult: {} }),
    row("assistant", [use("Read", { file_path: w("src/a.js") })], { sourceToolAssistantUUID: "u" }),
    row("assistant", [use("Read", { file_path: w("src/a.js") })], { rowSource: "local" }),
    row("user", [use("Read", { file_path: w("src/a.js") })]),
  ]);
  const got = read();
  assert.deepEqual(got, { current: true, conversation: sid, truncated: false, messages: [
    { who: "human", at, text: "Ouvre T-3" }, { who: "pilot", at, text: "Lu." },
  ], actions: [
    [{ kind: "command" }, { kind: "read", path: "src/a.js" }, { kind: "search" }],
    [{ kind: "agent" }, { kind: "web" }, { kind: "write" }, { kind: "write", path: "inside.js" }, { kind: "write", path: "notes.ipynb" },
      { kind: "read" }, { kind: "read" }, { kind: "read" }, { kind: "read" }, { kind: "read" }, { kind: "read" }, { kind: "read" },
      { kind: "read" }, { kind: "command" }, { kind: "other" }, { kind: "other" }],
  ] });
  assert.doesNotMatch(JSON.stringify(got), /SECRET|outside|secret/);
  // A path with a control character or past 200 code points gives the kind alone.
  writeFileSync(join(workspace, "a‮b.js"), "");
  const long = "d".repeat(201) + ".js";
  writeFileSync(join(workspace, long), "");
  write([typed("x"), row("assistant", [use("Read", { file_path: w("a‮b.js") }), use("Read", { file_path: w(long) })])]);
  assert.deepEqual(read().actions, [[{ kind: "read" }, { kind: "read" }]]);
  // The 200 most recent actions are kept, and the messages before them are still read.
  write([typed("a"), ...Array.from({ length: 150 }, () => row("assistant", [use("Bash", {})])), typed("b"),
    ...Array.from({ length: 150 }, () => row("assistant", [use("Grep", {})]))]);
  const capped = read();
  assert.deepEqual(capped.messages.map(m => m.text), ["a", "b"]);
  assert.deepEqual(capped.actions!.map(group => group.length), [50, 150]);
  assert.ok(capped.actions![0]!.every(action => action.kind === "command"));
  // One line of thousands of calls: the 200 last are kept, and only those are looked up on disk.
  write([typed("a"), row("assistant", [use("MultiEdit", { file_path: w("src/a.js") }), ...Array.from({ length: 5000 }, () => use("Read", { file_path: w("src/a.js") }))])]);
  const resolve = fs.realpathSync;
  let lookups = 0;
  const counter = t.mock.method(fs, "realpathSync", (...args: Parameters<typeof resolve>) => { lookups++; return resolve(...args); });
  syncBuiltinESMExports();
  try {
    assert.equal(read().actions![0]!.length, 200);
    assert.equal(lookups, 1 + 200); // the workspace once; then the test's own stand-in for /proc, once per call kept
  } finally { counter.mock.restore(); syncBuiltinESMExports(); }
  // A call written before a line's first text follows the message above; with none above, it is left.
  write([row("assistant", [use("Glob", {}), { type: "text", text: "Un" }, use("Bash", {})]), typed("Avant"),
    row("assistant", [use("Grep", {}), { type: "text", text: "Après" }, use("Read", { file_path: w("src/a.js") })])]);
  assert.deepEqual(read().actions, [[{ kind: "command" }], [{ kind: "search" }], [{ kind: "read", path: "src/a.js" }]]);
  // A path that is not well-formed Unicode gives the kind alone.
  writeFileSync(join(workspace, "src/a\ufffd.js"), ""); // what the disk would be asked for
  write([typed("a"), row("assistant", [use("Read", { file_path: w("src/a\ud800.js") })])]);
  assert.deepEqual(read().actions, [[{ kind: "read" }]]);
  write([typed("a"), row("assistant", [use("MultiEdit", { file_path: w("src/a.js") })])]);
  assert.deepEqual(read().actions, [[{ kind: "write", path: "src/a.js" }]]);
});

test("a reading's actions cross to the laptop only as kinds and plain relative paths, or not at all", () => {
  const at = "2026-01-02T03:04:05.000Z";
  const base = { version: 1, session: "working", conversation: "00000000-0000-4000-8000-000000000001", accepts: true, truncated: false,
    messages: [{ who: "human", at, text: "a" }, { who: "pilot", at, text: "b" }] };
  const plain = pilotConversation(base)!;
  assert.equal("actions" in plain, false); // a host that does not send them
  const good = [[{ kind: "read", path: "src/a.js" }, { kind: "command" }, { kind: "write" }], []];
  assert.deepEqual(pilotConversation({ ...base, actions: good })!.actions, good);
  // Anything else: the messages stay readable, the actions are dropped whole.
  for (const actions of [
    [[{ kind: "command", path: "src/a.js" }], []], [[{ kind: "shell" }], []], [[{ kind: "read", path: "src/a.js", at }], []],
    [[{ kind: "command", name: "Bash" }], []], [[{ kind: "read", path: undefined }], []], [[{ kind: "read", path: "a\ud800b" }], []], [[{ kind: "read", path: "/etc/passwd" }], []],
    [[{ kind: "read", path: "../a" }], []], [[{ kind: "read", path: "a/./b" }], []], [[{ kind: "read", path: "a//b" }], []],
    [[{ kind: "read", path: "a\nb" }], []], [[{ kind: "read", path: "a‮b" }], []], [[{ kind: "read", path: "d".repeat(201) }], []],
    [[{ kind: "read", path: "" }], []], [[{ kind: "read", path: 7 }], []], [[null], []], [{}, []], [[]], [[], [], []], "x",
    [Array.from({ length: 201 }, () => ({ kind: "other" })), []],
  ]) {
    const reply = pilotConversation({ ...base, actions });
    assert.deepEqual(reply?.messages, base.messages, JSON.stringify(actions).slice(0, 60));
    assert.equal("actions" in reply!, false, JSON.stringify(actions).slice(0, 60));
  }
  // Without a verified conversation, none.
  const { conversation: _none, ...unverified } = base;
  assert.equal("actions" in pilotConversation({ ...unverified, session: "blocked", accepts: false, messages: [], actions: [] })!, false);
});

// From #306, on the protocol (step 3 of forge rpc): the host's part through the pilot.messages handler, the text
// form through forge pilot messages on the laptop, which receives what the handler gives.
// The laptop's host, for its protocol client.
const LAPTOP_HOST: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [],
};

test("the host passes the reader's actions on, projected again, and drops them whole when they do not fit", async (t) => {
  const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
  const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  const home = mkdtempSync(join(tmpdir(), "pilot-actions-laptop-"));
  for (const k of ENV) delete process.env[k];
  process.env.FORGE_HOME = home;
  t.after(() => {
    for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    rmSync(home, { recursive: true, force: true });
  });
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const conversation = "00000000-0000-4000-8000-000000000001";
  const messages = [{ who: "human", at: "2026-01-02T03:04:05.000Z", text: "Bonjour" }];
  const live = { state: "live", address: "t7", argv: ["forge-agent"], pid: 21, status: { state: "working" } };
  for (const [actions, passed] of [
    [[[{ kind: "read", path: "src/a.js" }, { kind: "command" }]], [[{ kind: "read", path: "src/a.js" }, { kind: "command" }]]],
    [[[{ kind: "read", path: "src/a.js", name: "SECRET" }]], undefined], [[[{ kind: "command", path: "SECRET" }]], undefined], [[[{ kind: "read", path: "/etc/SECRET" }]], undefined], [undefined, undefined],
  ] as const) {
    const incus = FakeIncus.withRuntime();
    incus.addInstance("agent-forge", "agent-control", { status: "Running" });
    const ctx = fakeContext({ incus, rules: [
      { match: "-- node --input-type=module-typescript", code: 0, stdout: JSON.stringify({ current: true, conversation, truncated: false, messages, actions }) },
    ] });
    const exec = ctx.exec;
    ctx.exec = (argv, options) => argv.includes("hc") ? Promise.resolve({ code: 0, stdout: JSON.stringify(live), stderr: "", ...live }) : exec(argv, options);
    assert.equal(await handlerMessages(ctx), 0);
    assert.deepEqual(ctx.out_lines.map(line => JSON.parse(line)), [{ version: 1, session: "working", conversation, accepts: true, truncated: false, messages, ...(passed ? { actions: passed } : {}) }]);
    assert.doesNotMatch(ctx.out_lines.join("") + ctx.err_lines.join(""), /SECRET/);
    // The text form is the messages', as before.
    const text = fakeContext({ incus, rules: [
      { match: "-- node --input-type=module-typescript", code: 0, stdout: JSON.stringify({ current: true, conversation, truncated: false, messages, actions }) },
    ] });
    const plain = text.exec;
    text.exec = (argv, options) => argv.includes("hc") ? Promise.resolve({ code: 0, stdout: JSON.stringify(live), stderr: "", ...live }) : plain(argv, options);
    // The laptop's client keeps the conversation and its messages as the host gave them.
    const laptop = fakeContext({ rules: [rpcAnswers("pilot.messages", await pilotMessages(text))] });
    const read = await callHost(laptop, LAPTOP_HOST, "pilot.messages", {});
    assert.ok(read.ok, JSON.stringify(read));
    assert.equal(read.data.session, "working");
    assert.deepEqual(read.data.messages.map((m) => `${m.at}  ${m.who}: ${m.text}`), ["2026-01-02T03:04:05.000Z  human: Bonjour"]);
  }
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

// pilot-transcript.ts reste autonome et garde sa copie ; le reste de forge lit celle de pilot-conversation.ts.
test("the shared copies of isConversationId and isConversationText agree with pilot-transcript's", () => {
  const ids: unknown[] = [
    "0e8f7a64-2c1b-4d3e-9f5a-6b7c8d9e0f1a", "0E8F7A64-2C1B-4D3E-9F5A-6B7C8D9E0F1A", "ses_dae338123ffeIi9SLrgD6R1k80",
    "", "0e8f7a64-2c1b-4d3e-9f5a-6b7c8d9e0f1", "ses_short", "ses_dae338123ffeIi9SLrgD6R1k80x", 42, null,
  ];
  for (const v of ids) assert.equal(isConversationId(v), transcriptId(v), JSON.stringify(v));
  const texts = ["Bonjour", "a <Tag> in prose", "</b>", "a < b and c > d", "<div class=\"x\">", "x<y", "<Foo/>", "line\n<Bar>"];
  for (const t of texts) assert.equal(isConversationText(t), transcriptText(t), JSON.stringify(t));
});

