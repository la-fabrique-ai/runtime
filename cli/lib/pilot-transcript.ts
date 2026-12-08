// Executed inside agent-control as aiuser. Keep this reader self-contained: only the projected messages leave it.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PilotMessage } from "./pilot-conversation.ts";

const JOURNAL_BYTES = 1024 * 1024;
const IDENTITY_BYTES = 64 * 1024; // per lookup, shared by /proc and all candidate session indices
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const MAX_MESSAGES = 100;
const MAX_CHARS = 4096;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
// An OpenCode session: ses_ and 26 letters and digits (ses_dae338123ffeIi9SLrgD6R1k80).
const OPENCODE_SESSION = /^ses_[\dA-Za-z]{26}$/;

export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && ((value.length === 36 && UUID.test(value)) || OPENCODE_SESSION.test(value));
}

// The Pilot's conversation: Claude Code's (an index per process, a journal per
// session under ~/.claude/projects/-workspace), Codex's (the rollout journal
// codex writes, ~/.codex/sessions/…/rollout-<time>-<uuid>.jsonl) or OpenCode's
// (a session in its SQLite database, ~/.local/share/opencode/opencode.db).
type PilotSession = { kind: "claude" | "codex" | "opencode"; id: string; path: string };

function pilotSession(launcher: number, home: string, proc: string): PilotSession | undefined {
  // forge-agent's command line names the tool the host chose (--forge-agent).
  if (launcherRuns(launcher, proc, "opencode")) return opencodeSession(launcher, home, proc);
  const claude = claudeSessionId(launcher, home, proc);
  if (claude) return { kind: "claude", id: claude, path: join(home, ".claude", "projects", "-workspace", claude + ".jsonl") };
  return codexSession(launcher, home, proc);
}

function launcherRuns(launcher: number, proc: string, tool: string): boolean {
  try {
    const args = readFileSync(join(proc, String(launcher), "cmdline"), "utf8").split("\0");
    const at = args.indexOf("--forge-agent");
    return at >= 0 && args[at + 1] === tool;
  } catch {
    return false;
  }
}

// OpenCode keeps its sessions in SQLite. node:sqlite, built into Node 24, reads
// it without a module of its own (this reader is sent to the container as is).
// Fetched when used: the host imports this file and never opens a database.
type Row = Record<string, unknown>;
function openDatabase(path: string): { all(sql: string, ...params: unknown[]): Row[]; close(): void } | undefined {
  try { statSync(path); } catch { return; }
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new sqlite.DatabaseSync(path, { readOnly: true });
  return { all: (sql, ...params) => db.prepare(sql).all(...(params as never[])) as Row[], close: () => db.close() };
}

const opencodeDb = (home: string) => join(home, ".local", "share", "opencode", "opencode.db");

// The Pilot is the only OpenCode session in the control that starts in
// /workspace: the newest one (its sub-agents' sessions have a parent) updated
// since the launcher started. A /new in OpenCode starts a newer one.
function opencodeSession(launcher: number, home: string, proc: string): PilotSession | undefined {
  const since = startedAt(launcher, proc);
  if (since === undefined) return;
  const path = opencodeDb(home);
  const db = openDatabase(path);
  if (!db) return;
  try {
    const [row] = db.all("SELECT id FROM session WHERE parent_id IS NULL AND directory = '/workspace' AND time_updated >= ? " +
      "ORDER BY time_created DESC, id DESC LIMIT 1", since - 2000);
    return isConversationId(row?.id) ? { kind: "opencode", id: row.id, path } : undefined;
  } finally { db.close(); }
}

// What one OpenCode message says: its role (user or assistant) and its data,
// its text in its parts of type text, those OpenCode adds itself (synthetic)
// or leaves out (ignored) skipped.
export function visibleOpencode(message: { data: string; time_created: number }, parts: string[]): PilotMessage | undefined {
  let m, ps;
  try { m = JSON.parse(message.data); ps = parts.map((p) => JSON.parse(p)); } catch { return; }
  if (m?.role !== "user" && m?.role !== "assistant") return;
  const at = new Date(Number(m.time?.created ?? message.time_created));
  if (!Number.isFinite(at.getTime())) return;
  const human = m.role === "user";
  let text = ps.filter((p) => p?.type === "text" && typeof p.text === "string" && !p.synthetic && !p.ignored).map((p) => p.text).join("\n");
  if (!text.trim() || (human && !isConversationText(text))) return;
  const chars = [...text.slice(0, MAX_CHARS * 2 + 1)];
  if (chars.length > MAX_CHARS) text = chars.slice(0, MAX_CHARS - 1).join("") + "…";
  return { who: human ? (text.startsWith("[forge] ") ? "forge" : "human") : "pilot", at: at.toISOString(), text };
}

// The newest messages of a session, newest first; a message without visible
// text (a tool step) takes no place among the hundred.
function opencodeMessages(path: string, id: string): { messages: PilotMessage[]; truncated: boolean } {
  const db = openDatabase(path);
  if (!db) return { messages: [], truncated: false };
  try {
    const rows = db.all("SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created DESC, id DESC LIMIT ?", id, MAX_MESSAGES * 4 + 1);
    const messages: PilotMessage[] = [];
    let truncated = rows.length > MAX_MESSAGES * 4;
    for (const row of rows.slice(0, MAX_MESSAGES * 4)) {
      const parts = db.all("SELECT data FROM part WHERE message_id = ? ORDER BY id", row.id).map((p) => String(p.data));
      const message = visibleOpencode({ data: String(row.data), time_created: Number(row.time_created) }, parts);
      if (!message) continue;
      if (messages.length === MAX_MESSAGES) { truncated = true; break; }
      messages.push(message);
    }
    return { messages, truncated };
  } finally { db.close(); }
}

export function sessionId(launcher: number, home = homedir(), proc = "/proc"): string | undefined {
  return pilotSession(launcher, home, proc)?.id;
}

const ROLLOUT = /\/rollout-[^/]*-([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\.jsonl$/i;

// The launcher runs codex's Node wrapper, which runs the native binary: the
// journal is open in a child or a grandchild of the launcher.
function codexSession(launcher: number, home: string, proc: string): PilotSession | undefined {
  const sessions = join(home, ".codex", "sessions") + "/";
  const childrenOf = (pid: string): string[] => {
    try {
      return readdirSync(join(proc, pid, "task")).flatMap((task) => {
        const fd = openSync(join(proc, pid, "task", task, "children"), READ_FLAGS);
        try {
          const data = Buffer.alloc(4096);
          const n = readSync(fd, data, 0, data.length, null);
          return data.toString("utf8", 0, n).trim().split(/\s+/).filter((c) => /^\d+$/.test(c));
        } finally { closeSync(fd); }
      });
    } catch (error) {
      if (disappeared(error)) return [];
      throw error;
    }
  };
  const level1 = childrenOf(String(launcher));
  for (const pid of [...level1, ...level1.flatMap(childrenOf)]) {
    let fds: string[];
    try { fds = readdirSync(join(proc, pid, "fd")); } catch (error) { if (disappeared(error)) continue; throw error; }
    for (const fd of fds) {
      let target: string;
      try { target = readlinkSync(join(proc, pid, "fd", fd)); } catch { continue; }
      const m = ROLLOUT.exec(target);
      if (m && target.startsWith(sessions) && isConversationId(m[1])) return { kind: "codex", id: m[1].toLowerCase(), path: target };
    }
  }
  return newestRollout(sessions, startedAt(launcher, proc));
}

// When the launcher started, in ms since the epoch: its start in clock ticks
// after boot (/proc/<pid>/stat, field 22), the boot time (/proc/stat, btime).
// Linux counts 100 ticks a second.
function startedAt(pid: number, proc: string): number | undefined {
  try {
    const stat = readFileSync(join(proc, String(pid), "stat"), "utf8");
    const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
    const boot = Number(/^btime (\d+)$/m.exec(readFileSync(join(proc, "stat"), "utf8"))?.[1]);
    return Number.isFinite(ticks) && Number.isFinite(boot) ? boot * 1000 + ticks * 10 : undefined;
  } catch {
    return undefined;
  }
}

// Codex 0.174 writes its journal and closes it, and its app-server daemon may
// outlive the session that started it: no process holds the journal open. The
// Pilot is the only Codex session in the control: its journal is the newest one
// written since the launcher started (a /new in Codex starts a newer one).
function newestRollout(sessions: string, since: number | undefined): PilotSession | undefined {
  if (since === undefined) return;
  const newest = (dir: string): string[] => {
    try { return readdirSync(dir).filter((name) => /^\d+$/.test(name)).sort().reverse(); } catch { return []; }
  };
  let best: { name: string; path: string; id: string } | undefined;
  // The two newest days are enough: a session that started earlier wrote to its
  // own day's folder, and a later day has its own folder.
  const days = newest(sessions).slice(0, 2).flatMap((y) => newest(join(sessions, y)).slice(0, 2).flatMap((m) =>
    newest(join(sessions, y, m)).slice(0, 2).map((d) => join(sessions, y, m, d)))).sort().reverse().slice(0, 2);
  for (const dir of days) {
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const path = join(dir, name);
      const m = ROLLOUT.exec("/" + name);
      if (!m || !isConversationId(m[1])) continue;
      try { if (statSync(path).mtimeMs < since - 2000) continue; } catch { continue; }
      if (!best || name > best.name) best = { name, path, id: m[1].toLowerCase() };
    }
  }
  return best && { kind: "codex", id: best.id, path: best.path };
}

function claudeSessionId(launcher: number, home: string, proc: string): string | undefined {
  let remaining = IDENTITY_BYTES;
  function metadata(path: string): string {
    const fd = openSync(path, READ_FLAGS);
    try {
      if (!fstatSync(fd).isFile()) throw new Error("unreadable Pilot session metadata");
      const data = Buffer.allocUnsafe(Math.min(remaining, 16 * 1024));
      let size = 0;
      while (size < data.length) {
        const n = readSync(fd, data, size, data.length - size, null);
        if (!n) return data.toString("utf8", 0, size);
        remaining -= n;
        size += n;
      }
      throw new Error("Pilot session metadata exceeds the read limit");
    } finally { closeSync(fd); }
  }
  const children = metadata(join(proc, String(launcher), "task", String(launcher), "children")).trim().split(/\s+/);
  for (const child of children.filter(pid => /^\d+$/.test(pid))) {
    try {
      const index = JSON.parse(metadata(join(home, ".claude", "sessions", child + ".json")));
      // /proc stat starts with pid (name); after the last ')' come state, parent PID and, at offset 19, start ticks.
      const stat = metadata(join(proc, child, "stat"));
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (fields[1] === String(launcher) && fields[19] === String(index.procStart) && index.pid === Number(child) &&
          index.cwd === "/workspace" && isConversationId(index.sessionId)) return index.sessionId;
    } catch (error) {
      if (!disappeared(error)) throw error;
    }
  }
}

function disappeared(error: unknown): boolean {
  return ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "");
}

// A technical envelope can follow a line of user text. An inline component
// name in prose and a comparison such as x<y are ordinary keyboard input.
export function isConversationText(text: string): boolean {
  const prose = text.replace(/(\S[^\S\n]*)<[A-Z][A-Za-z0-9]*>/gu, "$1");
  return !/<\/?[a-zA-Z][\w:.-]*(?:\s[^<>]*?)?\/?>/u.test(prose);
}

function visible(line: string, id: string): PilotMessage | undefined {
  let r;
  try { r = JSON.parse(line); } catch { return; } // the last write can still be in progress
  if (r?.sessionId !== id || r.isSidechain || r.isMeta || r.isCompactSummary || r.isApiErrorMessage ||
      (r.type !== "user" && r.type !== "assistant") || r.message?.role !== r.type || r.message.model === "<synthetic>" ||
      typeof r.timestamp !== "string" || !Number.isFinite(Date.parse(r.timestamp))) return;
  const human = r.type === "user";
  const blocks = r.message.content;
  let text: string;
  if (human) {
    // Tool and local-command output can also have role=user and turnOrigin=human.
    // Claude marks input queued during a turn with the same human origin.
    if (r.turnOrigin !== "human" || r.origin?.kind !== "human" || (r.promptSource !== "typed" && r.promptSource !== "queued") ||
        r.rowSource !== undefined || r.toolUseResult !== undefined || r.sourceToolAssistantUUID !== undefined ||
        typeof blocks !== "string" || !isConversationText(blocks)) return;
    text = blocks;
  } else if (Array.isArray(blocks)) {
    text = blocks.filter(b => b?.type === "text" && typeof b.text === "string").map(b => b.text).join("\n");
  } else return;
  if (!text.trim()) return;
  const chars = [...text.slice(0, MAX_CHARS * 2 + 1)];
  if (chars.length > MAX_CHARS) text = chars.slice(0, MAX_CHARS - 1).join("") + "…";
  return { who: human ? (text.startsWith("[forge] ") ? "forge" : "human") : "pilot", at: r.timestamp, text };
}

// Codex's journal: what the human typed (`user_message`) and what Codex answered
// (`agent_message`); the instructions it sends the model, tool calls and their
// output are other records.
// What one Codex record says, in either journal format: `user_message` and
// `agent_message` events (older Codex), or `item_completed` events whose item is
// a UserMessage or an AgentMessage, its text in content parts (Codex 0.174).
function codexSaid(p: unknown): { human: boolean; text: string } | undefined {
  if (typeof p !== "object" || p === null) return;
  const payload = p as { type?: unknown; message?: unknown; item?: { type?: unknown; content?: unknown } };
  if (payload.type === "user_message" || payload.type === "agent_message") {
    return typeof payload.message === "string" ? { human: payload.type === "user_message", text: payload.message } : undefined;
  }
  const item = payload.type === "item_completed" ? payload.item : undefined;
  if (!item || (item.type !== "UserMessage" && item.type !== "AgentMessage") || !Array.isArray(item.content)) return;
  const text = item.content
    .map((part: { type?: unknown; text?: unknown }) => (typeof part?.text === "string" && (part.type === "text" || part.type === "Text") ? part.text : ""))
    .filter(Boolean).join("\n");
  return { human: item.type === "UserMessage", text };
}

export function visibleCodex(line: string): PilotMessage | undefined {
  let r;
  try { r = JSON.parse(line); } catch { return; }
  if (r?.type !== "event_msg" || typeof r.timestamp !== "string" || !Number.isFinite(Date.parse(r.timestamp))) return;
  const said = codexSaid(r.payload);
  if (!said) return;
  const { human } = said;
  let text = said.text;
  if (!text.trim() || (human && !isConversationText(text))) return;
  const chars = [...text.slice(0, MAX_CHARS * 2 + 1)];
  if (chars.length > MAX_CHARS) text = chars.slice(0, MAX_CHARS - 1).join("") + "…";
  return { who: human ? (text.startsWith("[forge] ") ? "forge" : "human") : "pilot", at: r.timestamp, text };
}

// The fragment at the start of a cropped window may belong to a larger record.
function* newestLines(fd: number, end: number, floor: number): Generator<string> {
  let parts: Buffer[] = [];
  while (end > floor) {
    const start = Math.max(floor, end - 64 * 1024);
    const block = Buffer.allocUnsafe(end - start);
    if (readSync(fd, block, 0, block.length, start) !== block.length) throw new Error("Pilot transcript changed during read");
    let stop = block.length;
    while (stop > 0) {
      const newline = block.lastIndexOf(10, stop - 1);
      parts.push(block.subarray(newline + 1, stop));
      if (newline < 0) break;
      yield Buffer.concat(parts.reverse()).toString("utf8");
      parts = [];
      stop = newline;
    }
    end = start;
  }
  if (floor === 0 && parts.length) yield Buffer.concat(parts.reverse()).toString("utf8");
}

interface Transcript { current: boolean; conversation?: string; truncated: boolean; messages: PilotMessage[] }

export function readPilotTranscript(launcher: number, home = homedir(), proc = "/proc"): Transcript {
  const absent: Transcript = { current: false, truncated: false, messages: [] };
  try {
    const session = pilotSession(launcher, home, proc);
    if (!session) return absent;
    const { id, path } = session;
    let messages: PilotMessage[] = [];
    let truncated = false;
    if (session.kind === "opencode") ({ messages, truncated } = opencodeMessages(path, id));
    else try {
      const fd = openSync(path, READ_FLAGS);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) throw new Error("unreadable Pilot transcript");
        const floor = Math.max(0, stat.size - JOURNAL_BYTES);
        truncated = floor > 0;
        for (const line of newestLines(fd, stat.size, floor)) {
          const message = session.kind === "codex" ? visibleCodex(line) : visible(line, id);
          if (!message) continue;
          if (messages.length === MAX_MESSAGES) { truncated = true; break; }
          messages.push(message);
        }
      } finally { closeSync(fd); }
    } catch (error) {
      if (!disappeared(error)) throw error; // a new session may not have written its journal yet
    }
    if (sessionId(launcher, home, proc) !== id) return absent;
    messages.reverse().sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return { current: true, conversation: id, truncated, messages };
  } catch (error) {
    if (disappeared(error)) return absent;
    throw error;
  }
}
