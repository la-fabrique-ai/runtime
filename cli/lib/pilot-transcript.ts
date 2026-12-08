// Executed inside agent-control as aiuser. Keep this reader self-contained: only the projected messages leave it.
import { closeSync, constants, fstatSync, openSync, readlinkSync, readSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PilotAction, PilotMessage } from "./pilot-conversation.ts";

const JOURNAL_BYTES = 1024 * 1024;
const IDENTITY_BYTES = 64 * 1024; // per lookup, shared by /proc and all candidate session indices
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const MAX_MESSAGES = 100;
const MAX_CHARS = 4096;
const MAX_ACTIONS = 200;
const MAX_PATH = 200;
// A tool call leaves the control as one of these kinds, by its exact name; any other name, MCP tools included, is "other".
const KINDS = new Map<string, PilotAction["kind"]>([
  ["Read", "read"], ["Write", "write"], ["Edit", "write"], ["MultiEdit", "write"], ["NotebookEdit", "write"], ["Bash", "command"],
  ["Grep", "search"], ["Glob", "search"], ["Agent", "agent"], ["Task", "agent"], ["WebFetch", "web"], ["WebSearch", "web"],
]);
// The one input field that names the file a tool reads or writes. No other tool, and no other field, gives a path.
const PATH_FIELDS = new Map([["Read", "file_path"], ["Write", "file_path"], ["Edit", "file_path"], ["MultiEdit", "file_path"], ["NotebookEdit", "notebook_path"]]);
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && UUID.test(value);
}

export function sessionId(launcher: number, home = homedir(), proc = "/proc"): string | undefined {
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

// A journal line of this session's main conversation, by a user or the assistant, with a readable time.
function admitted(line: string, id: string): any {
  let r;
  try { r = JSON.parse(line); } catch { return; } // the last write can still be in progress
  if (r?.sessionId !== id || r.isSidechain || r.isMeta || r.isCompactSummary || r.isApiErrorMessage ||
      (r.type !== "user" && r.type !== "assistant") || r.message?.role !== r.type || r.message.model === "<synthetic>" ||
      typeof r.timestamp !== "string" || !Number.isFinite(Date.parse(r.timestamp))) return;
  return r;
}

function visible(r: any): PilotMessage | undefined {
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

// Where a reading looks project files up: the workspace as written in the journal, and its real place, resolved once.
interface Workspace { path: string; proc: string; real?: string | null }

// The path of a project file, relative to the workspace, or nothing: the string must name a place under the workspace
// in plain segments, and what it leads to on this disk, links followed, must be a regular file under the workspace too.
// Both are said of one object: the file is opened (never read), and the place the kernel gives for that open file
// (/proc/self/fd) must be under the workspace's real one. A file not written yet or deleted since, a directory, a link
// out, anything unreadable or uncertain gives nothing.
function projectFile(value: unknown, workspace: Workspace): string | undefined {
  if (typeof value !== "string" || value.length > 4 * MAX_PATH + workspace.path.length + 1 ||
      !value.startsWith(workspace.path + "/")) return;
  const relative = value.slice(workspace.path.length + 1);
  if (relative.split("/").some(part => part === "" || part === "." || part === "..") ||
      /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(relative) || [...relative].length > MAX_PATH) return;
  let fd: number | undefined;
  try {
    if (workspace.real === undefined) {
      try { workspace.real = realpathSync(workspace.path); } catch { workspace.real = null; }
    }
    if (workspace.real === null) return;
    fd = openSync(value, constants.O_RDONLY | constants.O_NONBLOCK);
    const opened = readlinkSync(join(workspace.proc, "self", "fd", String(fd)));
    if (!fstatSync(fd).isFile() || !opened.startsWith(workspace.real + "/") || opened.endsWith(" (deleted)")) return;
  } catch { return; } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return relative;
}

// The last `room` tool calls of an assistant line, in order: the direct blocks of its content only, never a technical
// line. Those written before the line's first text come `before` it (they follow the message above), the others
// `after`. Only the calls kept have their path looked up on disk: a line of thousands costs `room` lookups at most.
function actionsOf(r: any, workspace: Workspace, room: number): { before: PilotAction[]; after: PilotAction[] } {
  const found = { before: [] as PilotAction[], after: [] as PilotAction[] };
  if (room <= 0 || r.type !== "assistant" || r.rowSource !== undefined || r.toolUseResult !== undefined || r.sourceToolAssistantUUID !== undefined ||
      !Array.isArray(r.message.content)) return found;
  const blocks: any[] = r.message.content;
  const text = blocks.findIndex(block => block?.type === "text" && typeof block.text === "string" && block.text.trim() !== "");
  const calls = blocks.map((block, at) => ({ block, at })).filter(({ block }) => block?.type === "tool_use" && typeof block.name === "string");
  for (const { block, at } of calls.slice(Math.max(0, calls.length - room))) {
    const kind = KINDS.get(block.name) ?? "other";
    const field = PATH_FIELDS.get(block.name);
    const path = field !== undefined && block.input && typeof block.input === "object" ? projectFile(block.input[field], workspace) : undefined;
    (text >= 0 && at < text ? found.before : found.after).push((path === undefined ? { kind } : { kind, path }) as PilotAction);
  }
  return found;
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

interface Transcript { current: boolean; conversation?: string; truncated: boolean; messages: PilotMessage[]; actions?: PilotAction[][] }

export function readPilotTranscript(launcher: number, home = homedir(), proc = "/proc", workspace = "/workspace"): Transcript {
  const absent: Transcript = { current: false, truncated: false, messages: [] };
  try {
    const id = sessionId(launcher, home, proc);
    if (!id) return absent;
    const path = join(home, ".claude", "projects", "-workspace", id + ".jsonl");
    // Newest first: each message with the actions that follow it, up to the next one. The MAX_ACTIONS most recent
    // are kept; those before the oldest message read have nothing to follow and are left.
    const turns: { message: PilotMessage; actions: PilotAction[] }[] = [];
    let later: PilotAction[] = [];
    const project: Workspace = { path: workspace, proc };
    let kept = 0;
    let truncated = false;
    try {
      const fd = openSync(path, READ_FLAGS);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) throw new Error("unreadable Pilot transcript");
        const floor = Math.max(0, stat.size - JOURNAL_BYTES);
        truncated = floor > 0;
        for (const line of newestLines(fd, stat.size, floor)) {
          const record = admitted(line, id);
          if (!record) continue;
          const message = visible(record);
          if (message && turns.length === MAX_MESSAGES) { truncated = true; break; }
          const own = actionsOf(record, project, MAX_ACTIONS - kept);
          kept += own.before.length + own.after.length;
          if (!message) { later.push(...own.after.reverse(), ...own.before.reverse()); continue; }
          turns.push({ message, actions: [...own.after, ...later.reverse()] });
          later = own.before.reverse(); // written before this line's text: they follow the message above
        }
      } finally { closeSync(fd); }
    } catch (error) {
      if (!disappeared(error)) throw error; // a new session may not have written its journal yet
    }
    if (sessionId(launcher, home, proc) !== id) return absent;
    turns.reverse().sort((a, b) => Date.parse(a.message.at) - Date.parse(b.message.at));
    return { current: true, conversation: id, truncated, messages: turns.map(turn => turn.message), actions: turns.map(turn => turn.actions) };
  } catch (error) {
    if (disappeared(error)) return absent;
    throw error;
  }
}
