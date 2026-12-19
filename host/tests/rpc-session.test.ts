// `forge-host rpc --session` (docs/reading.md, « A session »): a connection that serves several requests, and
// grants nothing a request of its own does not. Rule 1 (a boundary): one test per way in of what it refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUEST_MAX } from "../../shared/src/workstation-api/envelope.ts";
import type { Context } from "../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";
import { serveSession, type Handlers, type RpcDeps, type SessionLimits } from "../src/workstation-api/server.ts";

const ctx = {} as Context;
const LIMITS: SessionLimits = { idleMs: 5_000, totalMs: 5_000, requests: 200, inFlight: 16 };
const seen: Array<{ verb: string; by: string | null }> = [];
const handlers = new Proxy({}, {
  get: (_t, verb: string) => async (_c: Context, _p: ProjectConfig, _params: unknown, by: string | null) => {
    seen.push({ verb, by });
    return { ok: verb };
  },
}) as Handlers;
const deps = (project: ProjectConfig | null = {} as ProjectConfig): RpcDeps => ({ handlers, project: () => project, commit: () => null });
const req = (o: Record<string, unknown>) => JSON.stringify({ v: 1, params: {}, ...o });

// The session's input: these lines, then end of input (or, with `hang`, never).
async function* input(chunks: Array<string | Buffer>, hang = false): AsyncGenerator<Buffer> {
  for (const c of chunks) yield Buffer.from(c);
  if (hang) await new Promise(() => {});
}
async function run(chunks: Array<string | Buffer>, o: { project?: ProjectConfig | null; limits?: Partial<SessionLimits>; hang?: boolean } = {}) {
  const lines: Array<Record<string, any>> = [];
  const closed = await serveSession(ctx, input(chunks, o.hang), (l) => lines.push(JSON.parse(l)), deps(o.project === undefined ? undefined : o.project), { ...LIMITS, ...o.limits });
  return { lines, closed };
}
const byId = (lines: Array<Record<string, any>>, id: string) => lines.find((l) => l.id === id)!;

test("each line is answered on its own, with its id, several at once", async () => {
  seen.length = 0;
  const { lines, closed } = await run([`${req({ id: "a", verb: "status" })}\n${req({ id: "b", verb: "hello" })}\n`]);
  assert.equal(closed, "eof");
  assert.equal(byId(lines, "a").ok, true);
  assert.equal(byId(lines, "b").ok, true);
});
test("a line the request schema refuses is refused alone, and the session goes on", async () => {
  const { lines } = await run([
    "not json\n",
    `${req({ id: "v", verb: "status", v: 2 })}\n`,
    `${req({ id: "u", verb: "nope" })}\n`,
    `${req({ id: "p", verb: "ticket.read", params: { id: 12 } })}\n`,
    `${req({ id: "ok", verb: "status" })}\n`,
  ]);
  assert.equal(lines[0]!.error.code, "usage");
  assert.equal(byId(lines, "v").error.code, "version");
  assert.equal(byId(lines, "u").error.code, "unknown-verb");
  assert.equal(byId(lines, "p").error.code, "usage");
  assert.equal(byId(lines, "ok").ok, true);
});
test("a request without an id is refused: its answer could not say which it answers", async () => {
  const { lines } = await run([`${req({ verb: "status" })}\n`]);
  assert.equal(lines[0]!.error.code, "usage");
});
test("a host without a project refuses a verb that needs one, for each line", async () => {
  const { lines } = await run([`${req({ id: "a", verb: "status" })}\n${req({ id: "b", verb: "agents.read" })}\n`], { project: null });
  assert.equal(byId(lines, "a").error.code, "refused");
  assert.equal(byId(lines, "b").ok, true);
});
test("a verb that wants the SSH agent is refused in a session, which never has it", async () => {
  seen.length = 0;
  const { lines } = await run([`${req({ id: "a", verb: "pilot.open", params: { id: "T-1" } })}\n`]);
  assert.equal(lines[0]!.error.code, "refused");
  assert.deepEqual(seen, []);
});
test("a write is refused in a session, whatever the client sends", async () => {
  seen.length = 0;
  const { lines } = await run([`${req({ id: "a", verb: "ticket.cancel", params: { id: "T-1" } })}\n`]);
  assert.equal(lines[0]!.error.code, "refused");
  assert.deepEqual(seen, []);
});
test("`by` belongs to its own line: the next line without one has none", async () => {
  seen.length = 0;
  await run([`${req({ id: "a", verb: "status", by: "someone" })}\n${req({ id: "b", verb: "status" })}\n`]);
  assert.deepEqual(seen.map((s) => s.by).sort(), [null, "someone"].sort());
});
test("a line longer than a request closes the session, with an answer that says so", async () => {
  const { lines, closed } = await run([Buffer.alloc(REQUEST_MAX + 10, 97)]);
  assert.equal(closed, "line-too-long");
  assert.equal(lines[0]!.error.code, "usage");
});
test("a request past the session's count is refused and closes it; none is served after", async () => {
  const { lines, closed } = await run([`${req({ id: "a", verb: "status" })}\n${req({ id: "b", verb: "status" })}\n${req({ id: "c", verb: "status" })}\n`], { limits: { requests: 2 } });
  assert.equal(closed, "requests");
  assert.equal(byId(lines, "a").ok, true);
  assert.equal(lines.some((l) => l.id === "c"), false);
  assert.equal(lines.find((l) => l.ok === false)!.error.code, "refused");
});
test("a session without a request closes by itself, and so does one that lasts too long", async () => {
  assert.equal((await run([], { hang: true, limits: { idleMs: 30 } })).closed, "idle");
  assert.equal((await run([`${req({ id: "a", verb: "status" })}\n`], { hang: true, limits: { idleMs: 60_000, totalMs: 30 } })).closed, "duration");
});
test("more requests at once than the session allows are refused, not queued", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const slow = { ...handlers, status: async () => { await gate; return { ok: 1 }; } } as unknown as Handlers;
  const lines: Array<Record<string, any>> = [];
  const done = serveSession(ctx, input([`${req({ id: "a", verb: "status" })}\n${req({ id: "b", verb: "status" })}\n`]), (l) => lines.push(JSON.parse(l)),
    { handlers: slow, project: () => ({}) as ProjectConfig, commit: () => null }, { ...LIMITS, inFlight: 1 });
  // La réponse de « b » se lit quand elle arrive (borne large), pas après un délai fixe que la charge dépasse.
  for (let i = 0; i < 3000 && !lines.some((l) => l.id === "b"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(byId(lines, "b").error.code, "refused");
  release();
  await done;
  assert.equal(byId(lines, "a").ok, true);
});

test("a session whose program was replaced answers its next request with `version` and closes", async () => {
  let commit: string | null = "aaa";
  const lines: Array<Record<string, any>> = [];
  async function* chunks(): AsyncGenerator<Buffer> {
    yield Buffer.from(`${req({ id: "a", verb: "status" })}\n`);
    await new Promise((r) => setTimeout(r, 30));
    commit = "bbb"; // forge update ran
    yield Buffer.from(`${req({ id: "b", verb: "status" })}\n`);
    await new Promise(() => {});
  }
  const d: RpcDeps = { ...deps(), commit: () => commit };
  const closed = await serveSession(ctx, chunks(), (l) => lines.push(JSON.parse(l)), d, LIMITS);
  assert.equal(closed, "updated");
  assert.equal(byId(lines, "a").ok, true);
  assert.equal(byId(lines, "b").error.code, "version");
});
