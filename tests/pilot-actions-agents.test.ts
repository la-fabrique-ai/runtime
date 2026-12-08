// What a Codex or an OpenCode Pilot did with its tools, as the reader gives it: a kind per call and, for a read or a
// write of a project file, its relative path. Synthetic journals, in the formats of Codex 0.174 and OpenCode 1.19.6.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readPilotTranscript } from "../cli/lib/pilot-transcript.ts";

const STARTED = (1_000_000 + 50) * 1000;

// A control with a launcher (pid 42) started 50 s after boot, a workspace with files, and no /proc of its own: what the
// kernel says of an open file is played by its real path.
function control(t: TestContext, agent?: string) {
  const root = mkdtempSync(join(tmpdir(), "forge-pilot-actions-"));
  const proc = join(root, "proc"), home = join(root, "home"), workspace = join(root, "workspace"), outside = join(root, "outside");
  for (const dir of [join(proc, "42", "task", "42"), home, join(workspace, "src"), outside]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(proc, "42", "task", "42", "children"), "");
  writeFileSync(join(proc, "stat"), "cpu 1 2 3\nbtime 1000000\n");
  writeFileSync(join(proc, "42", "stat"), `42 (forge-agent) S 1 ${Array(17).fill("0").join(" ")} 5000 0 0`);
  if (agent) writeFileSync(join(proc, "42", "cmdline"), ["/bin/bash", "/usr/local/bin/forge-agent", "--forge-agent", agent, ""].join("\0"));
  writeFileSync(join(workspace, "src/a.js"), "");
  writeFileSync(join(workspace, "a.png"), "");
  writeFileSync(join(outside, "SECRET.txt"), "");
  symlinkSync(join(outside, "SECRET.txt"), join(workspace, "link"));
  const paths = new Map<number, string>();
  const open = fs.openSync, link = fs.readlinkSync;
  let opened = 0; // files of the project the reader tried to open, found or not
  let onOpen: ((path: string) => void) | undefined;
  t.mock.method(fs, "openSync", (...args: Parameters<typeof open>) => {
    if (String(args[0]).startsWith(workspace + "/") || String(args[0]).startsWith(outside + "/")) { opened++; onOpen?.(String(args[0])); }
    const fd = open(...args);
    paths.set(fd, String(args[0]));
    return fd;
  });
  t.mock.method(fs, "readlinkSync", (...args: Parameters<typeof link>) => {
    const fd = new RegExp(`^${proc}/self/fd/(\\d+)$`).exec(String(args[0]));
    return fd ? fs.realpathSync(paths.get(Number(fd[1]))!) : link(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); rmSync(root, { recursive: true, force: true }); });
  const w = (path: string) => join(workspace, path);
  return { proc, home, workspace, w, read: () => readPilotTranscript(42, home, proc, workspace), opened: () => opened, reset: () => { opened = 0; }, whenOpening: (f?: (path: string) => void) => { onOpen = f; } };
}

test("a Codex Pilot: each direct call is one action by its type and exact name; ends, outputs and the human's shell are none", (t) => {
  const c = control(t);
  const day = join(c.home, ".codex", "sessions", "2026", "12", "07");
  mkdirSync(day, { recursive: true });
  const id = "01a250a7-8586-74a3-ab6f-d0adf1328a6b";
  const journal = join(day, `rollout-2026-12-07T13-18-05-${id}.jsonl`);
  const at = "2026-12-07T12:57:30.926Z";
  const write = (lines: unknown[]) => {
    writeFileSync(journal, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
    utimesSync(journal, (STARTED + 5_000) / 1000, (STARTED + 5_000) / 1000);
  };
  const event = (payload: unknown) => ({ timestamp: at, type: "event_msg", payload });
  const item = (payload: unknown) => ({ timestamp: at, type: "response_item", payload });
  const human = (text: string) => event({ type: "user_message", message: text });
  const pilot = (text: string) => event({ type: "item_completed", item: { type: "AgentMessage", content: [{ type: "Text", text }] } });
  const call = (name: string, args: unknown = {}, extra: object = {}) => item({ type: "function_call", name, call_id: "SECRET-call", arguments: JSON.stringify(args), ...extra });
  const kinds = () => c.read().actions;

  write([
    call("exec_command", { cmd: "SECRET-before" }), // nothing visible before it: left
    human("Fais-le"),
    call("exec_command", { cmd: "SECRET-command" }),
    item({ type: "function_call_output", call_id: "SECRET-call", output: "SECRET-output" }),
    event({ type: "item_completed", turn_id: "SECRET-turn", item: { type: "CommandExecution", id: "SECRET-call", command: "SECRET-command" } }),
    item({ type: "custom_tool_call", name: "apply_patch", call_id: "SECRET-call", input: `*** Begin Patch\n*** Update File: ${c.w("src/a.js")}\nSECRET-patch` }),
    event({ type: "patch_apply_end", call_id: "SECRET-call", changes: { [c.w("src/a.js")]: { type: "update" } } }),
    event({ type: "item_completed", item: { type: "FileChange", id: "SECRET-call", changes: { [c.w("src/a.js")]: {} } } }),
    call("view_image", { path: c.w("a.png") }),
    event({ type: "item_completed", item: { type: "ImageView", id: "SECRET-call", path: "file://" + c.w("a.png") } }),
    pilot("Fait."),
    item({ type: "local_shell_call", call_id: "c", action: { type: "exec", command: ["SECRET-shell"] } }),
    item({ type: "web_search_call", id: "w", action: { type: "search", query: "SECRET-query" } }),
    item({ type: "tool_search_call", call_id: "c", arguments: { query: "SECRET-tools" } }),
    item({ type: "image_generation_call", id: "i", revised_prompt: "SECRET-prompt" }),
    call("grep_files", { pattern: "SECRET-pattern", path: c.w("src") }),
    call("list_dir", { dir_path: c.w("src") }),
    call("spawn_agent", { message: "SECRET-agent" }),
    call("write_stdin", { chars: "SECRET-stdin" }),
    call("update_plan", { plan: "SECRET-plan" }),
    call("run", { q: "SECRET-web" }, { namespace: "web" }), // any qualified call is "other"
    call("spawn_agent", {}, { namespace: "functions" }),
    call("exec_command", {}, { namespace: "mcp__SECRET" }),
    call("mcp__SECRET__read_file", { file_path: c.w("src/a.js") }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "<user_shell_command>SECRET-user-shell</user_shell_command>" }] }),
    event({ type: "item_completed", item: { type: "CommandExecution", id: "u", source: "user_shell", command: "SECRET-user-shell" } }),
    item({ type: "reasoning", summary: [{ text: "SECRET-reasoning" }] }),
  ]);
  const read = c.read();
  assert.deepEqual(read.messages.map((message) => [message.who, message.text]), [["human", "Fais-le"], ["pilot", "Fait."]]);
  assert.deepEqual(read.actions, [
    [{ kind: "command" }, { kind: "write" }, { kind: "read", path: "a.png" }],
    [{ kind: "command" }, { kind: "web" }, { kind: "other" }, { kind: "other" }, { kind: "search" }, { kind: "search" }, { kind: "agent" }, { kind: "command" },
      { kind: "other" }, { kind: "other" }, { kind: "other" }, { kind: "other" }, { kind: "other" }],
  ]);
  assert.doesNotMatch(JSON.stringify(read), /SECRET|call_id|turn/);

  // The path of a read: view_image's `path` alone, in the Pilot's own environment, and only a project file.
  const one = (payload: unknown) => { write([human("a"), payload]); return kinds(); };
  assert.deepEqual(one(call("view_image", { path: c.w("src/a.js") })), [[{ kind: "read", path: "src/a.js" }]]);
  for (const args of [{ path: c.w("a.png"), environment_id: "other" }, { path: c.w("a.png"), environment_id: null }, { path: c.w("link") }, { path: c.w("src") },
    { path: c.workspace + "/src/../a.png" }, { path: "a.png" }, { path: c.w("missing.png") }, { path: ["SECRET"] }, { file_path: c.w("a.png") }, [c.w("a.png")], "SECRET", null]) {
    assert.deepEqual(one(call("view_image", args)), [[{ kind: "read" }]], JSON.stringify(args));
  }
  assert.deepEqual(one(item({ type: "function_call", name: "view_image", arguments: "{SECRET" })), [[{ kind: "read" }]]);
  assert.deepEqual(one(item({ type: "function_call", name: "view_image", arguments: { path: c.w("a.png") } })), [[{ kind: "read" }]]); // not a JSON string
  assert.deepEqual(one(item({ type: "custom_tool_call", name: "view_image", arguments: JSON.stringify({ path: c.w("a.png") }), input: "SECRET" })), [[{ kind: "read" }]]);
  assert.deepEqual(one(item({ type: "custom_tool_call", name: "apply_patch", arguments: JSON.stringify({ path: c.w("a.png") }) })), [[{ kind: "write" }]]);
  assert.deepEqual(one(item({ type: "function_call", name: 7 })), [[{ kind: "other" }]]);
  assert.deepEqual(one(item({ type: "function_call" })), [[{ kind: "other" }]]);
  assert.deepEqual(one({ timestamp: at, type: "response_item", payload: "SECRET" }), [[]]);

  // A call follows the message above it in its own turn only: a turn's start between them leaves it, unless the
  // message is known to be of the turn that starts (it says so, or an older start of the same turn was read).
  const start = (turn_id?: unknown) => event({ type: "task_started", turn_id });
  const said = (text: string, turn_id?: string) => event({ type: "item_completed", turn_id, item: { type: "UserMessage", content: [{ type: "text", text }] } });
  const groups = (lines: unknown[]) => { write(lines); return kinds(); };
  assert.deepEqual(groups([start("t1"), human("a"), call("exec_command"), pilot("b"), start("t2"), call("list_dir"), start("t3"), human("c"), call("spawn_agent")]),
    [[{ kind: "command" }], [], [{ kind: "agent" }]]);
  assert.deepEqual(groups([start("A"), human("a"), call("list_dir"), start("B"), call("exec_command")]), [[{ kind: "search" }]]); // each side of a start apart
  assert.deepEqual(groups([start("t1"), human("a"), call("exec_command"), event({ type: "turn_started", turn_id: "t1" }), call("list_dir"),
    { timestamp: at, type: "turn_context", payload: {} }, call("spawn_agent")]), [[{ kind: "command" }, { kind: "search" }, { kind: "agent" }]]);
  assert.deepEqual(groups([start("t1"), human("a"), pilot("b"), start("t1"), call("exec_command"), start("t1"), call("list_dir")]), [[], [{ kind: "command" }, { kind: "search" }]]);
  // The message says its turn itself (Codex 0.174): the same turn keeps what follows its start, another does not.
  assert.deepEqual(groups([said("a", "A"), start("A"), call("list_dir")]), [[{ kind: "search" }]]);
  assert.deepEqual(groups([said("a", "A"), call("exec_command"), start("B"), call("list_dir")]), [[{ kind: "command" }]]);
  assert.deepEqual(groups([start("B"), said("a", "A"), start("A"), call("list_dir"), start("B"), call("exec_command")]), [[{ kind: "search" }]]);
  // An older message does not say its turn: one that no start read tells is left at the next start.
  assert.deepEqual(groups([human("a"), call("list_dir"), start("t1"), call("exec_command")]), [[{ kind: "search" }]]);
  assert.deepEqual(groups([start(), human("a"), call("list_dir"), start(), call("exec_command")]), [[{ kind: "search" }]]); // starts without an id never match
  assert.doesNotMatch(JSON.stringify(c.read()), /turn|"A"|"B"/);

  // The conversation replaced while the files are looked up is not given as the current one.
  write([human("a"), call("view_image", { path: c.w("a.png") })]);
  c.whenOpening(() => {
    const next = join(day, "rollout-2026-12-07T13-20-00-01a250a7-8586-74a3-ab6f-d0adf1328a6c.jsonl");
    writeFileSync(next, "{}\n");
    utimesSync(next, (STARTED + 9_000) / 1000, (STARTED + 9_000) / 1000);
  });
  assert.deepEqual(c.read(), { current: false, truncated: false, messages: [] });
  c.whenOpening();
  rmSync(join(day, "rollout-2026-12-07T13-20-00-01a250a7-8586-74a3-ab6f-d0adf1328a6c.jsonl"));

  // 201 calls: the 200 most recent, in order, and a file is opened for those kept only. The messages are as without actions.
  const many = [human("a"), call("view_image", { path: c.w("src/a.js") }), ...Array.from({ length: 150 }, () => call("view_image", { path: c.w("a.png") })),
    pilot("b"), ...Array.from({ length: 50 }, () => call("exec_command"))];
  write(many);
  c.reset();
  const capped = c.read();
  assert.equal(capped.actions![0]!.length, 150);
  assert.ok(capped.actions![0]!.every((action) => (action as { path?: string }).path === "a.png"));
  assert.equal(capped.actions![1]!.length, 50);
  assert.equal(c.opened(), 150);
  assert.deepEqual([capped.messages.map((message) => message.text), capped.truncated], [["a", "b"], false]);
});

test("an OpenCode Pilot: each tool part of an assistant is one action; the human's own shell is none", (t) => {
  const c = control(t, "opencode");
  mkdirSync(join(c.home, ".local", "share", "opencode"), { recursive: true });
  const file = join(c.home, ".local", "share", "opencode", "opencode.db");
  const pilot = "ses_dae338123ffeIi9SLrgD6R1k80";
  const fill = (rows: (db: { message: (id: string, role: string, extra?: object, session?: string) => void; part: (id: string, message: string, data: unknown) => void }) => void) => {
    rmSync(file, { force: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE session (id text PRIMARY KEY, parent_id text, directory text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL);
      CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, data text NOT NULL);
      CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, data text NOT NULL);`);
    db.prepare("INSERT INTO session VALUES (?, ?, ?, ?, ?)").run(pilot, null, "/workspace", STARTED + 1_000, STARTED + 9_000);
    let time = STARTED + 1_000;
    const message = db.prepare("INSERT INTO message VALUES (?, ?, ?, ?)"), part = db.prepare("INSERT INTO part VALUES (?, ?, ?)");
    rows({
      message: (id, role, extra = {}, session = pilot) => { time += 1_000; message.run(id, session, time, JSON.stringify({ role, time: { created: time }, ...extra })); },
      part: (id, of, data) => { part.run(id, of, JSON.stringify(data)); },
    });
    db.close();
  };
  const text = (value: string, extra = {}) => ({ type: "text", text: value, ...extra });
  const tool = (name: unknown, input: unknown = {}, extra: object = {}) => ({ type: "tool", tool: name, callID: "SECRET-call", state: { status: "completed", input, output: "SECRET-output", title: "SECRET-title", metadata: { files: [{ filePath: c.w("src/a.js") }] }, time: { start: 1 } }, ...extra });

  fill((db) => {
    db.message("m1", "assistant", { parentID: "m0" });
    db.part("p10", "m1", tool("read", { filePath: c.w("src/a.js") })); // nothing visible before it: left
    db.message("m2", "user");
    db.part("p20", "m2", text("Fais-le"));
    db.message("m3", "assistant", { parentID: "m2" });
    db.part("p30", "m3", { type: "step-start" });
    db.part("p31", "m3", tool("grep", { pattern: "SECRET-pattern", path: c.w("src") })); // before the text: follows the message above
    db.part("p32", "m3", text("Je regarde."));
    db.part("p33", "m3", tool("read", { filePath: c.w("src/a.js") }));
    db.part("p34", "m3", tool("bash", { command: "SECRET-command" }));
    db.part("p35", "m3", { type: "patch", files: [c.w("SECRET-patched")] });
    db.message("m4", "assistant", { parentID: "m2" }); // no text: follows the message above
    db.part("p40", "m4", tool("edit", { filePath: c.w("a.png"), oldString: "SECRET-old" }));
    db.part("p41", "m4", tool("write", { filePath: c.w("new-SECRET.js"), content: "SECRET-content" })); // no such file
    db.part("p42", "m4", tool("apply_patch", { patchText: "SECRET-patch" }));
    db.part("p43", "m4", tool("glob", { pattern: "SECRET-glob" }));
    db.part("p44", "m4", tool("lsp", { operation: "SECRET-lsp", filePath: c.w("src/a.js") }));
    db.part("p45", "m4", tool("task", { prompt: "SECRET-prompt" }));
    db.part("p46", "m4", tool("webfetch", { url: "https://SECRET" }));
    db.part("p47", "m4", tool("websearch", { query: "SECRET-query" }));
    db.part("p48", "m4", tool("todowrite", { todos: "SECRET-todo" }));
    db.part("p49", "m4", tool("SECRET_mcp_read", { filePath: c.w("src/a.js") }));
    db.message("m5", "user");
    db.part("p50", "m5", text("The following tool was executed by the user", { synthetic: true }));
    db.message("m6", "assistant", { parentID: "m5" }); // the human's own shell
    db.part("p60", "m6", tool("bash", { command: "SECRET-user-shell" }));
    db.message("m7", "user");
    db.part("p70", "m7", text("The following tool was executed by the user")); // typed by the human: an ordinary request
    db.message("m8", "assistant", { parentID: "m7" });
    db.part("p80", "m8", tool("bash", { command: "SECRET" }));
    db.part("p81", "m8", tool("read", { filePath: c.w("src/a.js") }, { state: { status: "pending", input: {}, raw: "" } }));
    db.part("p82", "m8", text("Fait."));
    db.message("m9", "assistant", { parentID: "gone" }); // whose request cannot be read: its shell is left, the rest stays
    db.part("p90", "m9", tool("bash", { command: "SECRET" }));
    db.part("p91", "m9", tool("glob"));
    db.message("mA", "assistant"); // no parent named
    db.part("pA0", "mA", tool("bash", { command: "SECRET" }));
    db.message("mB", "assistant", { parentID: "mX" }); // a parent of another session
    db.part("pB0", "mB", tool("bash", { command: "SECRET" }));
    db.message("mX", "user", {}, "ses_bbbbbbbbbbbbbbbbbbbbbbbbbb");
    db.part("pX0", "mX", text("ailleurs"));
  });
  const read = c.read();
  assert.deepEqual(read.messages.map((message) => [message.who, message.text]),
    [["human", "Fais-le"], ["pilot", "Je regarde."], ["human", "The following tool was executed by the user"], ["pilot", "Fait."]]);
  assert.deepEqual(read.actions, [
    [{ kind: "search" }],
    [{ kind: "read", path: "src/a.js" }, { kind: "command" }, { kind: "write", path: "a.png" }, { kind: "write" }, { kind: "write" }, { kind: "search" },
      { kind: "search" }, { kind: "agent" }, { kind: "web" }, { kind: "web" }, { kind: "other" }, { kind: "other" }],
    [{ kind: "command" }, { kind: "read" }],
    [{ kind: "search" }],
  ]);
  assert.doesNotMatch(JSON.stringify(read), /SECRET|callID/);

  // The human's shell: its request has OpenCode's own line, no text of the human's, and no file or agent part.
  const shell = (parts: unknown[]) => {
    fill((db) => {
      db.message("m1", "user");
      db.part("p10", "m1", text("a"));
      db.message("m2", "user");
      parts.forEach((part, at) => db.part(`p2${at}`, "m2", part));
      db.message("m3", "assistant", { parentID: "m2" });
      db.part("p30", "m3", tool("bash"));
    });
    return c.read().actions!.flat();
  };
  const own = text("The following tool was executed by the user", { synthetic: true });
  assert.deepEqual(shell([own]), []);
  assert.deepEqual(shell([own, text("  ")]), []);
  assert.deepEqual(shell([own, text("et ensuite")]), [{ kind: "command" }]);
  assert.deepEqual(shell([own, { type: "file", url: "SECRET", mime: "text/plain" }]), [{ kind: "command" }]);
  assert.deepEqual(shell([own, { type: "agent", name: "SECRET" }]), [{ kind: "command" }]);
  assert.deepEqual(shell([{ type: "file", url: "SECRET", mime: "text/plain" }]), [{ kind: "command" }]);
  // An attachment that names nothing tells neither a request of the human's nor their shell.
  for (const part of [{ type: "file" }, { type: "file", url: "SECRET" }, { type: "file", mime: "text/plain" }, { type: "file", url: 1, mime: 2 }, { type: "agent" }, { type: "agent", name: 7 }]) {
    assert.deepEqual(shell([part]), [], JSON.stringify(part));
    assert.deepEqual(shell([own, part]), [], JSON.stringify(part));
  }
  // A request that says neither: the origin of the shell is not known, and it is left.
  assert.deepEqual(shell([text("The following tool was executed by the user ", { synthetic: true })]), []);
  assert.deepEqual(shell(["SECRET"]), []);
  assert.deepEqual(shell([]), []);
  assert.deepEqual(shell([own, "SECRET"]), []);
  assert.deepEqual(shell([{ type: "step-start" }]), []);

  // A path: `state.input.filePath` of read, write and edit alone, and only a project file.
  const one = (part: unknown) => {
    fill((db) => { db.message("m1", "user"); db.part("p10", "m1", text("a")); db.message("m2", "assistant", { parentID: "m1" }); db.part("p20", "m2", part); });
    return c.read().actions;
  };
  for (const input of [{ filePath: c.w("link") }, { filePath: c.w("src") }, { filePath: c.workspace + "/src/../a.png" }, { filePath: "src/a.js" }, { filePath: [c.w("a.png")] },
    { file_path: c.w("a.png") }, { path: c.w("a.png") }, "SECRET", null]) {
    assert.deepEqual(one(tool("read", input)), [[{ kind: "read" }]], JSON.stringify(input));
  }
  assert.deepEqual(one(tool("apply_patch", { filePath: c.w("a.png") })), [[{ kind: "write" }]]);
  assert.deepEqual(one(tool("bash", { filePath: c.w("a.png") })), [[{ kind: "command" }]]);
  assert.deepEqual(one(tool(7)), [[]]);
  assert.deepEqual(one({ type: "tool", tool: "read" }), [[{ kind: "read" }]]);
  assert.deepEqual(one({ type: "tool", tool: "read", state: "SECRET" }), [[{ kind: "read" }]]);

  // A request older than the messages read tells nothing, and is read no further: its shells are left. The same
  // request, once among the messages read, tells its shell is the Pilot's.
  const old = (steps: number) => {
    fill((db) => {
      db.message("m000", "user");
      db.part("p0000", "m000", text("ancienne demande"));
      for (let at = 1; at <= steps; at++) { db.message(`m${String(at).padStart(3, "0")}`, "assistant", { parentID: "m000" }); db.part(`p${String(at).padStart(4, "0")}`, `m${String(at).padStart(3, "0")}`, { type: "step-start" }); }
      db.message("m998", "assistant", { parentID: "m000" });
      db.part("p9980", "m998", text("b"));
      db.message("m999", "assistant", { parentID: "m000" });
      db.part("p9990", "m999", tool("bash"));
    });
    return c.read().actions!.at(-1);
  };
  assert.deepEqual(old(397), [{ kind: "command" }]); // the request is the 400th message from the newest
  assert.deepEqual(old(398), []); // the 401st

  // 201 calls: the 200 most recent, in order; the human's shells and the calls left take none of the room, nor open a file.
  fill((db) => {
    db.message("m0", "assistant", { parentID: "none" });
    db.part("p000", "m0", tool("read", { filePath: c.w("src/a.js") }));
    db.message("m1", "user");
    db.part("p100", "m1", text("a"));
    db.message("m2", "assistant", { parentID: "m1" });
    db.part("p2000", "m2", tool("read", { filePath: c.w("src/a.js") }));
    for (let at = 1; at <= 200; at++) db.part(`p2${String(at).padStart(3, "0")}`, "m2", tool("read", { filePath: c.w("a.png") }));
    db.message("m3", "user");
    db.part("p300", "m3", text("The following tool was executed by the user", { synthetic: true }));
    db.message("m4", "assistant", { parentID: "m3" });
    for (let at = 0; at < 20; at++) db.part(`p4${String(at).padStart(2, "0")}`, "m4", tool("bash"));
  });
  c.reset();
  const capped = c.read();
  assert.equal(capped.actions![0]!.length, 200);
  assert.ok(capped.actions![0]!.every((action) => (action as { path?: string }).path === "a.png"));
  assert.equal(c.opened(), 200);
  assert.deepEqual([capped.messages.map((message) => message.text), capped.truncated], [["a"], false]);
});
