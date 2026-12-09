// What one Claude Code session consumed, read from its transcript (the Studio's agent runs, metrics lot 2).
// Executed inside an executor as aiuser, sent as source by the host (host/src/container-api/missions.ts): keep it self-contained,
// node:* only. Only the totals per model leave the container, never a line of the transcript; the host
// then lets through only the model names it knows (knownModels, decision 35).
import { closeSync, constants, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The totals of one model: `requests` counts the model's answers (assistant messages carrying
// `message.usage`), each counted once however many lines Claude Code wrote for it.
export type ModelUsage = {
  model: string; requests: number; inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number;
};
export type SessionUsage = { sessionId: string; models: ModelUsage[] };

// The Studio's bound for one count (a 32-bit integer): a larger sum is clamped, never refused.
export const TOKEN_MAX = 2_147_483_647;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
// The model names forge-agent accepts (container/forge-agent), the Studio's 200 characters at most.
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]{0,99}$/;
const MAX_MODELS = 20;
const FIELDS = [
  ["inputTokens", "input_tokens"], ["outputTokens", "output_tokens"],
  ["cacheReadInputTokens", "cache_read_input_tokens"], ["cacheCreationInputTokens", "cache_creation_input_tokens"],
] as const;

type Answer = { model: string; counts: Record<(typeof FIELDS)[number][0], number> };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0);

// The answers of transcript lines, by message id. Claude Code writes one line per content block of an
// answer, each with the same id and usage (an older version, a growing output count): the largest count
// of each field wins. A line that is not an answer, an answer Claude Code made up (`<synthetic>`, an API
// error) or a model name out of shape is skipped. Sub-agents' answers count: they are the session's work.
export function collectAnswers(lines: Iterable<string>, into = new Map<string, Answer>()): Map<string, Answer> {
  for (const line of lines) {
    if (!line.includes('"usage"')) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(entry) || entry.type !== "assistant" || entry.isApiErrorMessage === true || !isObj(entry.message)) continue;
    const { id, model, usage } = entry.message;
    if (typeof model !== "string" || !MODEL.test(model) || !isObj(usage)) continue;
    const key = typeof id === "string" && id !== "" ? id : typeof entry.requestId === "string" ? entry.requestId : typeof entry.uuid === "string" ? entry.uuid : null;
    if (key === null) continue;
    const seen = into.get(key);
    const counts = Object.fromEntries(FIELDS.map(([name, field]) => [name, Math.max(count(usage[field]), seen?.counts[name] ?? 0)])) as Answer["counts"];
    into.set(key, { model: seen?.model ?? model, counts });
  }
  return into;
}

// The totals per model, the busiest first (most requests, then most output tokens, then the name).
export function totalsByModel(answers: Map<string, Answer>): ModelUsage[] {
  const by = new Map<string, ModelUsage>();
  for (const { model, counts } of answers.values()) {
    const t = by.get(model) ?? { model, requests: 0, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
    t.requests = Math.min(TOKEN_MAX, t.requests + 1);
    for (const [name] of FIELDS) t[name] = Math.min(TOKEN_MAX, t[name] + counts[name]);
    by.set(model, t);
  }
  return [...by.values()]
    .sort((a, b) => b.requests - a.requests || b.outputTokens - a.outputTokens || (a.model < b.model ? -1 : 1))
    .slice(0, MAX_MODELS);
}

// The pure aggregation: transcript lines in, totals per model out.
export const aggregateTranscript = (lines: Iterable<string>): ModelUsage[] => totalsByModel(collectAnswers(lines));

// ---------------------------------------------------------------- reading the files, in the container

const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
// Beyond this, the rest of a file is not read: the totals stay a lower bound.
const FILE_BYTES = 256 * 1024 * 1024;
const CHUNK = 1024 * 1024;

// A regular file, line by line, in chunks: a transcript can weigh tens of MiB.
function* fileLines(path: string): Generator<string> {
  let fd: number;
  try {
    fd = openSync(path, READ_FLAGS);
  } catch {
    return;
  }
  try {
    if (!fstatSync(fd).isFile()) return;
    const buf = Buffer.alloc(CHUNK);
    let rest = "";
    for (let read = 0; read < FILE_BYTES; ) {
      const n = readSync(fd, buf, 0, CHUNK, null);
      if (n <= 0) break;
      read += n;
      const lines = (rest + buf.toString("utf8", 0, n)).split("\n");
      rest = lines.pop()!;
      yield* lines;
    }
    if (rest) yield rest;
  } finally {
    closeSync(fd);
  }
}

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

// The session's transcript, `~/.claude/projects/<cwd>/<id>.jsonl`, and its sub-agents'
// (`<id>/subagents/*.jsonl`), whatever directory Claude Code named after the session's cwd.
// null: no transcript (the session never started, or another tool ran).
export function readSessionUsage(sessionId: string, home = homedir()): SessionUsage | null {
  if (!UUID.test(sessionId)) return null;
  const projects = join(home, ".claude", "projects");
  const answers = new Map<string, Answer>();
  let found = false;
  for (const project of names(projects)) {
    const dir = join(projects, project);
    if (!names(dir).includes(`${sessionId}.jsonl`)) continue;
    found = true;
    collectAnswers(fileLines(join(dir, `${sessionId}.jsonl`)), answers);
    const subagents = join(dir, sessionId, "subagents");
    for (const f of names(subagents).filter((n) => n.endsWith(".jsonl")).sort()) collectAnswers(fileLines(join(subagents, f)), answers);
  }
  return found ? { sessionId: sessionId.toLowerCase(), models: totalsByModel(answers) } : null;
}

// ---------------------------------------------------------------- on the host

// Decision 35: nothing a developer writes enters the control. A model name is read from a
// transcript the agent can write, so the host lets through only the names it knows: those of
// the agents' settings (`configured`), and Claude Code's own ids, a closed form with no free
// text (`claude-<family>-<digits>`, a date, the 1M-context mark). Any other name is counted
// under OTHER_MODEL, with its tokens. The result keeps the busiest-first order.
export const OTHER_MODEL = "autre";
const CLAUDE_ID = /^claude-(?:fable|opus|sonnet|haiku)-[0-9]{1,2}(?:-[0-9]{1,2})?(?:-[0-9]{8})?(?:\[1m\])?$/;
export function knownModels(models: ModelUsage[], configured: ReadonlySet<string>): ModelUsage[] {
  const by = new Map<string, ModelUsage>();
  for (const m of models) {
    const model = configured.has(m.model) || CLAUDE_ID.test(m.model) ? m.model : OTHER_MODEL;
    const t = by.get(model);
    if (!t) {
      by.set(model, { ...m, model });
      continue;
    }
    t.requests = Math.min(TOKEN_MAX, t.requests + m.requests);
    for (const [name] of FIELDS) t[name] = Math.min(TOKEN_MAX, t[name] + m[name]);
  }
  return [...by.values()].sort((a, b) => b.requests - a.requests || b.outputTokens - a.outputTokens || (a.model < b.model ? -1 : 1));
}

// What the host accepts back from the container: exactly this shape, or nothing.
export function parseSessionUsage(v: unknown): SessionUsage | null {
  if (v === null) return null;
  const exact = (o: unknown, keys: string[]): o is Record<string, unknown> =>
    isObj(o) && Object.keys(o).length === keys.length && keys.every((k) => k in o);
  const fail = (): never => {
    throw new Error("invalid session usage");
  };
  if (!exact(v, ["sessionId", "models"]) || typeof v.sessionId !== "string" || !UUID.test(v.sessionId) ||
    !Array.isArray(v.models) || v.models.length > MAX_MODELS) return fail();
  const keys = ["model", "requests", ...FIELDS.map(([name]) => name)];
  const models = (v.models as unknown[]).map((m) => {
    if (!exact(m, keys) || typeof m.model !== "string" || !MODEL.test(m.model) ||
      !keys.slice(1).every((k) => Number.isSafeInteger(m[k]) && (m[k] as number) >= 0 && (m[k] as number) <= TOKEN_MAX)) fail();
    return m as unknown as ModelUsage;
  });
  return { sessionId: v.sessionId as string, models };
}
