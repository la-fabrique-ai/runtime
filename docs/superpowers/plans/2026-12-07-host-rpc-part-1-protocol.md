# Host RPC, part 1: the protocol and `forge rpc` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One host command, `forge rpc`, answers every verb a screen uses with one JSON line, each verb described once in a module the host and the laptop share; `forge call` reaches it from the dev machine. Nothing uses it yet: every existing command keeps working.

**Architecture:** `cli/lib/protocol/` holds the envelope, the error codes and the verb table (zod schemas). `cli/lib/rpc/` holds the host side: a server that validates a request, runs a handler under the verb's time budget and writes the answer, and handlers that are today's `forge team` and `forge pilot` functions moved out of `commands/team.ts` and `commands/pilot*.ts`, returning data and throwing `RpcError` instead of printing and returning exit codes. The old `team` verbs stay as thin wrappers over the same functions until part 3.

**Tech Stack:** TypeScript run by Node 24 (no build), `zod` 4.6.7, `node:test`, the fake `incus` of `tests/lib/`.

**Spec:** `docs/superpowers/specs/2026-12-06-host-rpc-design.md` (§3, §4, §5 "The CLI" and "The host", §6, §9). Part 0 (`2026-12-07-host-rpc-part-0-pnpm.md`) is merged first.

## Global Constraints

- Branch `agent/host-rpc`, one pull request to `main`. Ask the maintainer before each commit unless he said otherwise for this branch.
- `zod` is the only dependency added, at the exact version `4.6.7` (released October 2026: alive). Say its last release date in the pull request.
- `cli/lib/protocol/` imports only `node:*` and `zod`. `cli/lib/orchestrator/` and `cli/lib/tickets/` keep importing only `node:*` and each other (`tests/orchestrator-imports.test.ts`): the protocol module is never imported there.
- A request: `{"v": 1, "verb", "params", "by"?, "id"?}`. An answer, one line: `{"v": 1, "ok": true, "data"}` or `{"v": 1, "ok": false, "error": {"code", "message", "current"?}}`, with the request's `id` echoed when it had one.
- `forge rpc` exits 0 whenever it wrote an answer line. The request is capped at 2 097 152 bytes.
- Parameters are strict (an unknown field is `usage`); results are not (a client ignores a field it does not know).
- No text matching to find a code, on the host as on the laptop. Two exceptions the spec names: the laptop recognises a host without `forge rpc` (exit 127, or forge's `unknown command 'rpc'`).
- The security architecture does not move: no new socket, port, daemon or privilege; `shipped`, `merged`, `peer-comments`, `pr-states`, `brief-changed` are not verbs of the table; nothing of `cli/lib/rpc/` or `cli/lib/protocol/` is pushed into a container.
- Every test of `tests/team-command.test.ts`, `tests/gestures.test.ts`, `tests/answer.test.ts`, `tests/retry.test.ts`, `tests/pilot.test.ts`, `tests/pilot-messages.test.ts` passes unchanged, except the assertions Task 3 names. They are the proof that moving the handlers changed no behaviour.
- Tests stay light (spec §9): per verb, one accepted request and one refused.

## Review Focus

- **A request that is not what the table expects** (not JSON, an array, `v: 2`, a verb with a different case, a `params` that is a string, 3 MiB of input, an empty stdin): one answer line with `usage`, `version` or `unknown-verb`, exit 0, never a stack trace. Tests in Task 2.
- **A handler that outlives its budget**: the answer is `timeout`, written once, and the process exits even though the handler's child processes are still running. Test in Task 2.
- **A control container that is stopped, or an orchestrator that does not answer**: every verb but `hello` and `brief.read` answers `control-unreachable`, never `internal`. Tests in Tasks 4 and 5.
- **A refusal from an orchestrator not yet converged** (a reply `{ok: false, error}` without `code`): the answer is `refused` with the channel's sentence as `message`. Test in Task 5.
- **Text a person typed** (an answer, a note, a message for the Pilot) with quotes, newlines, a leading dash, 65 536 bytes: it travels in `params`, never in an argv, and comes out unchanged in the request the reserved channel receives. Test in Task 5.

---

## File structure

| File | Responsibility |
|---|---|
| `cli/lib/protocol/envelope.ts` | `PROTOCOL`, the error codes, `RpcError`, the request schema, the `Answer` type, `okLine`, `failLine` |
| `cli/lib/protocol/verbs.ts` | the verb table: kind, budget, params schema, result schema, possible codes |
| `cli/lib/protocol/results.ts` | the result schemas, one per verb, written from `docs/reading.md` |
| `cli/lib/rpc/server.ts` | `answerLine` (request text in, answer line out), `cmdRpc` |
| `cli/lib/rpc/control.ts` | reaching the control container: `readControl`, `humanCall`, both throwing `RpcError` |
| `cli/lib/rpc/reads.ts` | `status`, `tickets.list`, `ticket.read`, `ticket.revision`, `brief.read` |
| `cli/lib/rpc/actions.ts` | `actionsOf`: what a ticket accepts now |
| `cli/lib/rpc/gestures.ts` | the ten write verbs of the reserved channel |
| `cli/lib/rpc/pilot.ts` | `pilot.messages`, `pilot.send`, `pilot.start`, `pilot.open` |
| `cli/lib/rpc/handlers.ts` | the map verb → handler |
| `cli/lib/laptop/rpc-client.ts` | `callHost`: one request over SSH |
| `cli/lib/commands/call.ts` | `forge call` |
| `tests/protocol.test.ts` | the envelope and the table, through `answerLine` |
| `tests/lib/control-fixture.ts` | the fake control container the tests of `team-command.test.ts` build today, shared |

`cli/lib/commands/team.ts` loses about 400 lines to `cli/lib/rpc/`.

---

### Task 1: the envelope and the verb table

**Files:**
- Modify: `package.json` (`"dependencies": { "zod": "4.6.7" }`), `pnpm-lock.yaml`
- Create: `cli/lib/protocol/envelope.ts`, `cli/lib/protocol/verbs.ts`, `cli/lib/protocol/results.ts`
- Modify: `cli/forge` (the shim)
- Test: `tests/protocol.test.ts`

**Interfaces:**
- Produces, from `envelope.ts`:

```ts
export const PROTOCOL = 1;
export const REQUEST_MAX = 2_097_152;
export const ERROR_CODES = [
  "usage", "unknown-verb", "version", "phase", "stale", "not-found", "refused", "connector",
  "control-unreachable", "timeout", "internal",
  // One per key of PILOT_SEND_REFUSALS (cli/lib/pilot-diagnostics.ts), `_` written `-`,
  // without the two `*_unavailable` keys (they described an older host), then:
  "pilot-session-unverified", "pilot-open-unconfirmed",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export class RpcError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly current?: number);
}
export type Warning = { code: string; message: string };
export type Answer<T = unknown> =
  | { v: 1; id?: string; ok: true; data: T }
  | { v: 1; id?: string; ok: false; error: { code: ErrorCode; message: string; current?: number } };
export const requestSchema; // z.strictObject({ v: z.literal(1), id: z.string().max(64).optional(), verb: z.string(), params: z.record(z.string(), z.unknown()).default({}), by: z.string().min(1).max(64).optional() })
export function okLine(data: unknown, id?: string): string;
export function failLine(e: RpcError, id?: string): string;
export function parseAnswer(line: string): Answer | null; // null: not an answer of this protocol
```

- Produces, from `verbs.ts`:

```ts
export type VerbSpec = {
  kind: "read" | "write"; budgetMs: number;
  params: z.ZodType; result: z.ZodType;
  errors: readonly ErrorCode[];
  // The laptop starts this verb with the SSH agent forwarded, and refuses it for a cloud host.
  forwardAgent?: true;
};
export const VERBS = { /* 20 verbs */ } satisfies Record<string, VerbSpec>;
export type VerbName = keyof typeof VERBS;
export type Params<V extends VerbName> = z.infer<(typeof VERBS)[V]["params"]>;
export type Result<V extends VerbName> = z.infer<(typeof VERBS)[V]["result"]>;
export const isVerb = (v: string): v is VerbName => Object.hasOwn(VERBS, v);
```

The table, with `ticketId = z.string().regex(<the pattern of isTicketId in cli/lib/tickets/model.ts>)`, `seq = z.number().int().min(1).max(999_999_999)`, `text = z.string().min(1).max(65_536)`, `gesture = z.string()` with the pattern `gestureId` checks in `cli/lib/orchestrator/channel.ts`:

| Verb | kind | budgetMs | params (strict) |
|---|---|---|---|
| `hello` | read | 5 000 | `{}` |
| `status` | read | 30 000 | `{}` |
| `tickets.list` | read | 30 000 | `{ statuses?: TicketStatus[] }` |
| `ticket.read` | read | 30 000 | `{ id }` |
| `ticket.revision` | read | 30 000 | `{ id, file: "spec"\|"split", revision: seq }` |
| `brief.read` | read | 30 000 | `{ path: string }` (a set, or `<set>/<path>`) |
| `ticket.new` | write | 30 000 | `{ title, text, gesture, repository?, base? }` |
| `ticket.prepare` | write | 90 000 | `{ id }` |
| `ticket.note` | write | 30 000 | `{ id, text, gesture }` |
| `ticket.tell` | write | 30 000 | `{ id, text, gesture }` |
| `ticket.spec-request` | write | 30 000 | `{ id }` |
| `ticket.request-change` | write | 30 000 | `{ id, file, revision: seq, text, gesture }` |
| `ticket.approve` | write | 30 000 | `{ id, file, revision: seq }` |
| `ticket.cancel` | write | 30 000 | `{ id }` |
| `ticket.retry` | write | 30 000 | `{ id }` |
| `request.answer` | write | 30 000 | `{ id, request: seq, text?, accept?: true, revision?: number }` |
| `pilot.messages` | read | 30 000 | `{}` |
| `pilot.send` | write | 300 000 | `{ text: string (1..4096 code points), conversation?: uuid }` |
| `pilot.start` | write | 180 000 | `{ brief?: string }` |
| `pilot.open` | write | 180 000 | `{ id, fresh?: boolean }`, `forwardAgent: true` |

`ticket.prepare` gets 90 s because it refreshes the Pilot's clones (60 s today). `errors`: every verb lists `usage`, `timeout`, `internal`; every verb but `hello` and `brief.read` adds `control-unreachable`; the reads through the control add `not-found`, `refused`, `connector`; the gestures add `phase`, `stale`, `not-found`, `refused`, `connector`; the pilot verbs add their `pilot-*` codes.

- Produces, from `results.ts`: one `z.object` per verb (not strict), written field by field from `docs/reading.md` and from what the host functions print today: `hello` → `{ protocol: 1, commit: string | null, verbs: string[] }`; `status` → today's `ProjectStatus` (`members`, `problems: null`, `tickets: null`); the gestures → `{ ticket, already: boolean, phase: string | null, pilot: "told" | "started" | "not told" | null, warnings?: Warning[] }` plus the fields each returns today (`comment`, `request`, `revision`, `cleared`); `ticket.read` → today's fields plus `actions: { verb: string; params: Record<string, unknown> }[]`; `pilot.start` → `{ running: boolean }`; `pilot.send`, `pilot.open` → `{ warnings?: Warning[] }`.

- [ ] **Step 1: Add zod**

Run: `pnpm add --save-exact zod@4.6.7`
Expected: `package.json` has `"zod": "4.6.7"` under `dependencies`; `pnpm ls --prod --depth 5` shows zod alone. If pnpm refuses it (`minimumReleaseAge`, `trustPolicy`), stop and tell the maintainer; do not loosen a setting.

- [ ] **Step 2: Write the failing tests**

In `tests/protocol.test.ts`:

```ts
test("every verb of the spec is in the table, and no other", () => {
  assert.deepEqual(Object.keys(VERBS).sort(), [
    "brief.read", "hello", "pilot.messages", "pilot.open", "pilot.send", "pilot.start", "request.answer", "status",
    "ticket.approve", "ticket.cancel", "ticket.new", "ticket.note", "ticket.prepare", "ticket.read", "ticket.request-change",
    "ticket.retry", "ticket.revision", "ticket.spec-request", "ticket.tell", "tickets.list",
  ]);
});
test("no verb of the reserved channel that belongs to ship, comments, sync or the brief deposit", () => {
  for (const v of Object.keys(VERBS)) assert.doesNotMatch(v, /shipped|merged|peer|pr-states|brief-changed/);
});
test("params are strict: an unknown field is refused", () => {
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1, extra: 1 }).success, false);
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1 }).success, true);
});
test("an answer line round-trips, with its id", () => {
  assert.deepEqual(parseAnswer(okLine({ a: 1 }, "x")), { v: 1, id: "x", ok: true, data: { a: 1 } });
  assert.deepEqual(parseAnswer(failLine(new RpcError("stale", "read it again", 4))), { v: 1, ok: false, error: { code: "stale", message: "read it again", current: 4 } });
  assert.equal(parseAnswer("not json"), null);
  assert.equal(parseAnswer('{"version":1,"tickets":[]}'), null);
});
test("only pilot.open asks for the SSH agent", () => {
  assert.deepEqual(Object.entries(VERBS).filter(([, s]) => "forwardAgent" in s).map(([v]) => v), ["pilot.open"]);
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `node --test tests/protocol.test.ts` — expected FAIL, module not found.

- [ ] **Step 4: Write the three files** as the Interfaces block says. `okLine` and `failLine` return `JSON.stringify(...)` without a newline.

- [ ] **Step 5: The shim says when the dependencies are missing**

In `cli/forge`, before the `exec`: when `$(dirname of the resolved script)/../node_modules/zod` is not a directory, print on stderr `forge needs its dependencies: run 'pnpm install' in <that checkout's root>` and exit 1. Add one case to `tests/test-forge-shim.sh` if that file exists (look in `tests/` for the shim's Node 24 check and put the new case beside it); otherwise check by hand with `mv node_modules /tmp/nm && ./cli/forge --help; mv /tmp/nm node_modules`.

- [ ] **Step 6: Run the tests and the type check**

Run: `node --test tests/protocol.test.ts tests/orchestrator-imports.test.ts && pnpm run check` — expected PASS.

- [ ] **Step 7: Commit**

```bash
git add package.json pnpm-lock.yaml cli/lib/protocol cli/forge tests/protocol.test.ts
git commit -m "feat: le protocole d'un écran, son enveloppe et la table de ses verbes"
```

---

### Task 2: the server and `forge rpc`, with `hello`

**Files:**
- Create: `cli/lib/rpc/server.ts`, `cli/lib/rpc/handlers.ts`
- Modify: `cli/forge.ts` (dispatch: `case "rpc"`), `cli/lib/side.ts:24` (`HOST_COMMANDS` gains `"rpc"`), `cli/lib/help.ts` (the host list)
- Test: `tests/protocol.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
// server.ts
// `deadline`: Date.now() value after which the handler should stop starting work.
export type Handler<V extends VerbName> = (ctx: Context, project: ProjectConfig, params: Params<V>, by: string | null, deadline: number) => Promise<Result<V>>;
export type Handlers = { [V in VerbName]: Handler<V> };
export type RpcDeps = { handlers: Handlers; project: () => ProjectConfig | null; commit: () => string | null; budgetMs?: (verb: VerbName) => number };
// Never throws. One answer line, without the newline.
export async function answerLine(ctx: Context, input: string, deps: RpcDeps): Promise<string>;
export async function cmdRpc(ctx: Context, stdin?: () => Promise<string>): Promise<number>; // writes the line with ctx.out, returns 0
// handlers.ts
export const HANDLERS: Handlers;
```

`answerLine` in order: input longer than `REQUEST_MAX` → `usage`; not JSON or not matching `requestSchema` → `usage`, except a `v` that is a number other than 1 → `version`; `!isVerb(verb)` → `unknown-verb` with the message `this forge does not know the verb <verb>`; params not matching the verb's schema → `usage` with zod's first issue as the message (path and reason); `hello` runs without a project; any other verb with `deps.project()` null → `refused`, `no project on this host: forge project`; then the handler, raced against a timer of the verb's budget → `timeout`, `<verb> did not finish in <n> s`; an `RpcError` thrown → its code; any other throw → `internal` with the error's message. `by` is passed as given, or null.

`cmdRpc` reads stdin (stop reading past `REQUEST_MAX + 1` bytes), builds the deps from `loadConfig(configPath()).project` and the `COMMIT` file at the release root (null on a checkout), writes the line, and calls `process.exit(0)` after flushing when the answer is `timeout` (a handler's child may still hold the event loop).

- [ ] **Step 1: Write the failing tests**

With a `deps` whose handlers are stubs (`hello` real, `status` a function the test replaces):

```ts
const line = async (input: unknown, over: Partial<RpcDeps> = {}) =>
  JSON.parse(await answerLine(fakeContext(), typeof input === "string" ? input : JSON.stringify(input), { ...deps, ...over }));

test("hello answers the protocol, the commit and the verbs, without a project", async () => {
  const a = await line({ v: 1, verb: "hello" }, { project: () => null, commit: () => "abc" });
  assert.deepEqual(a, { v: 1, ok: true, data: { protocol: 1, commit: "abc", verbs: Object.keys(VERBS) } });
});
test("a malformed request is usage, another version is version, an unknown verb is unknown-verb", async () => {
  for (const bad of ["", "not json", "[]", '{"v":1}', JSON.stringify({ v: 1, verb: "hello", extra: 1 }), JSON.stringify({ v: 1, verb: "hello", params: "x" })]) {
    assert.equal((await line(bad)).error.code, "usage", bad);
  }
  assert.equal((await line({ v: 2, verb: "hello" })).error.code, "version");
  assert.equal((await line({ v: 1, verb: "Hello" })).error.code, "unknown-verb");
  assert.equal((await line("x".repeat(REQUEST_MAX + 1))).error.code, "usage");
});
test("the id of a request is echoed", async () => {
  assert.equal((await line({ v: 1, id: "r-7", verb: "hello" })).id, "r-7");
  assert.equal((await line({ v: 1, id: "r-8", verb: "nope" })).id, "r-8");
});
test("a verb other than hello needs a project", async () => {
  assert.equal((await line({ v: 1, verb: "status" }, { project: () => null })).error.code, "refused");
});
test("a handler that outlives its budget answers timeout, once", async () => {
  const handlers = { ...deps.handlers, status: () => new Promise<never>(() => {}) };
  const a = await line({ v: 1, verb: "status" }, { handlers, budgetMs: () => 20 });
  assert.equal(a.error.code, "timeout");
});
test("an RpcError keeps its code and current; anything else is internal", async () => {
  const thrower = (e: unknown) => ({ ...deps.handlers, status: async () => { throw e; } });
  assert.deepEqual((await line({ v: 1, verb: "status" }, { handlers: thrower(new RpcError("stale", "again", 4)) })).error, { code: "stale", message: "again", current: 4 });
  assert.equal((await line({ v: 1, verb: "status" }, { handlers: thrower(new Error("boom")) })).error.code, "internal");
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/protocol.test.ts` — expected FAIL, `answerLine` not found.

- [ ] **Step 3: Write `server.ts`, and `handlers.ts` with `hello` real and every other verb a stub** that throws `new RpcError("internal", "<verb> is not implemented yet")`. Tasks 4 to 6 replace the stubs.

- [ ] **Step 4: Wire the command**

`cli/forge.ts`: `case "rpc": return cmdRpc(ctx);` — no option goes with it: any positional after `rpc` is a `UsageError`. `side.ts`: `"rpc"` in `HOST_COMMANDS`, and `FROM_HERE.rpc = "forge call reaches it from here"`. `help.ts`, host list: `rpc    One request of a screen in JSON on stdin, one answer line (the protocol, docs/superpowers/specs/2026-12-06-host-rpc-design.md)`.

- [ ] **Step 5: Run the tests**

Run: `node --test tests/protocol.test.ts && FORGE_SIDE=host bash -c 'echo "{\"v\":1,\"verb\":\"hello\"}" | ./cli/forge rpc'`
Expected: PASS, then one line `{"v":1,"ok":true,"data":{"protocol":1,"commit":null,"verbs":[…]}}` and exit 0.

- [ ] **Step 6: Commit**

```bash
git add cli/lib/rpc cli/forge.ts cli/lib/side.ts cli/lib/help.ts tests/protocol.test.ts
git commit -m "feat: forge rpc, une requête en JSON, une ligne de réponse"
```

---

### Task 3: the reserved channel and the control's reads say a code

**Files:**
- Modify: `cli/lib/tickets/model.ts:5` (add `ConnectorNotFound`), `cli/lib/tickets/markdown-base.ts` (the nine `… not found: …` throws)
- Modify: `cli/lib/orchestrator/channel.ts:60-78` (`RefusalCode`, `ChannelError`), `:622-638` (`answer`), `:1425-1443` (`handleChannel`'s catch)
- Modify: `container/forge-team:440-447`
- Test: `tests/orchestrator-channel.test.ts`

**Interfaces:**
- Produces: every refusal of both channels carries a code: `export type RefusalCode = "phase" | "stale" | "not-found" | "refused" | "connector"`, and `ChannelReply`'s refusal is `{ ok: false; error: string; code?: RefusalCode; current?: number }` (`code` absent only for `internal error`). `forge-team <read> --json`, on a refusal, also writes the reply line on stdout before exiting 1.

- [ ] **Step 1: Write the failing tests** in `tests/orchestrator-channel.test.ts`, with that file's existing helpers for a base and a human-channel call:

```ts
test("a refusal says its code: not-found, refused, phase", async () => {
  assert.equal((await human({ op: "cancel", id: "T-404" })).code, "not-found");
  assert.equal((await human({ op: "answer", id: "T-1", request: 99, text: "x" })).code, "not-found");
  // T-1's request 1 is already answered in the fixture.
  assert.equal((await human({ op: "answer", id: "T-1", request: 1, text: "again" })).code, "refused");
  assert.equal((await human({ op: "approve", id: "T-1", file: "spec", revision: 1 })).code, "phase");
});
test("a failure of the base is connector, not refused", async () => {
  // A base whose answerRequest throws ConnectorError("adapter x: disk full").
  assert.equal((await humanOn(failingBase, { op: "answer", id: "T-1", request: 2, text: "x" })).code, "connector");
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/orchestrator-channel.test.ts` — expected FAIL, `code` is `undefined`.

- [ ] **Step 3: Implement**

- `model.ts`: `export class ConnectorNotFound extends ConnectorError {}`; `markdown-base.ts` throws it at the nine `not found` sites, messages unchanged.
- `channel.ts`, `handleChannel`'s catch, in this order: a `ChannelError` with a code → that code; `ConnectorNotFound` → `not-found`; a `ChannelError` without a code, a `RuleError`, a `HostError` → `refused`; a `ConnectorError` → `connector`; anything else → `{ ok: false, error: "internal error" }` as today.
- `channel.ts`, `case "answer"`, before calling the base for a developer's request: `asked === undefined` → `new ChannelError("<id> has no request <n>", "not-found")`; `asked.answer !== null` → `new ChannelError("<id>'s request <n> is already answered", "refused")`. The channel decides, so the base's sentence is no longer what a client reads.
- `container/forge-team`: where a refused reply prints `forge-team: <error>` and exits 1, first write `JSON.stringify(reply)` and a newline on stdout when `--json` was among the arguments.

An adapter of another ticket manager reports a missing ticket as a `ConnectorError`: it answers `connector` here. That is accepted for this part; say it in the pull request.

- [ ] **Step 4: Adjust the assertions that pin a whole refusal**

Run: `node --test tests/orchestrator-channel.test.ts tests/contract/*.test.ts tests/team-command.test.ts tests/answer.test.ts`
Where a test compares a refusal with `deepEqual` to `{ ok: false, error }`, add the expected `code`; where one pins the base's sentence for an already answered request, pin the channel's. Change nothing else.

- [ ] **Step 5: Commit**

```bash
git add cli/lib/tickets cli/lib/orchestrator/channel.ts container/forge-team tests
git commit -m "feat: un refus du canal dit son code"
```

---

### Task 4: the reads

**Files:**
- Create: `cli/lib/rpc/control.ts`, `cli/lib/rpc/reads.ts`, `cli/lib/rpc/actions.ts`, `tests/lib/control-fixture.ts`
- Modify: `cli/lib/commands/team.ts:477-516` (`status`), `:715-909` (the reads), `cli/lib/rpc/handlers.ts`
- Test: `tests/protocol.test.ts`, `tests/rpc-actions.test.ts`

**Interfaces:**
- Consumes: `RpcError`, `Result<V>`, the codes of Task 3.
- Produces:

```ts
// control.ts
// The Pilot's channel, read as aiuser in the control. Throws control-unreachable (not running,
// no answer in time, not JSON), or the code of the refusal line forge-team wrote (refused without one).
export async function readControl(ctx: Context, argv: string[], timeoutMs?: number): Promise<unknown>;
// reads.ts
export async function readStatus(ctx: Context, p: ProjectConfig): Promise<Result<"status">>;          // today's --json --quick
export async function readTickets(ctx: Context, p: ProjectConfig, params: Params<"tickets.list">): Promise<Result<"tickets.list">>;
export async function readTicket(ctx: Context, p: ProjectConfig, params: Params<"ticket.read">): Promise<Result<"ticket.read">>;
export async function readRevision(ctx: Context, params: Params<"ticket.revision">): Promise<Result<"ticket.revision">>;
export function readBrief(p: ProjectConfig, params: Params<"brief.read">): Result<"brief.read">;
// actions.ts
export type Action = { verb: VerbName; params: Record<string, unknown> };
export function actionsOf(t: Omit<Result<"ticket.read">, "actions">): Action[];
```

The data each returns is today's printed object without `version`. A missing revision, brief set or brief file throws `not-found`; a path that is not `<set>` or `<set>/<path>` throws `usage`.

`actionsOf`, in this order, each rule read against the phases the channel passes to `prepared(...)` for that verb in `cli/lib/orchestrator/channel.ts` (if a rule below disagrees with the channel, the channel is right: fix the rule and say so in the pull request):

1. each developer request with `answer === null` → `{ verb: "request.answer", params: { request: <id> } }`;
2. `preparation.phase === "interview"`: each question with `answer === null` → `{ verb: "request.answer", params: { request: <id>, revision: <its revision> } }`; when the interview is ended and no question is open → `ticket.spec-request`;
3. `preparation.phase === "spec-review"` → `ticket.approve` and `ticket.request-change`, both with `{ file: "spec", revision: <the last spec revision> }`; `"split-review"` → the same with `split`;
4. `ticket.status === "todo"` and `preparation === null` → `ticket.prepare`, `ticket.note`;
5. `preparation` not null and its phase not `launched` → `ticket.tell`, `ticket.note` (once);
6. `problems.length > 0` → `ticket.retry`;
7. `ticket.status` neither `done` nor `cancelled` → `ticket.cancel`.

- [ ] **Step 1: Move the fixture**

`tests/team-command.test.ts` builds a project with a running control container and scripted `forge-team` replies (`project(...)`, `inControl()` near line 560). Move those helpers to `tests/lib/control-fixture.ts`, exported, and import them back. Run `node --test tests/team-command.test.ts` — expected PASS, unchanged.

- [ ] **Step 2: Write the failing tests**

`tests/rpc-actions.test.ts`, one test per rule above on a minimal reading, for instance:

```ts
test("a spec in review can be approved or sent back, at its last revision", () => {
  const t = reading({ status: "spec", preparation: { phase: "spec-review", spec: { revisions: [{ revision: 1 }, { revision: 2 }] } } });
  assert.deepEqual(actionsOf(t).slice(0, 2), [
    { verb: "ticket.approve", params: { file: "spec", revision: 2 } },
    { verb: "ticket.request-change", params: { file: "spec", revision: 2 } },
  ]);
});
test("a done ticket accepts nothing", () => assert.deepEqual(actionsOf(reading({ status: "done" })), []));
```

In `tests/protocol.test.ts`, through `answerLine` with `HANDLERS` and the fixture:

```ts
test("tickets.list: the tickets and the problems; a stopped control is control-unreachable", async () => {
  const ok = await rpc(project(inControl()), { v: 1, verb: "tickets.list" });
  assert.equal(ok.ok, true);
  assert.deepEqual(Object.keys(ok.data).sort(), ["problems", "tickets"]);
  assert.equal((await rpc(project(stoppedControl()), { v: 1, verb: "tickets.list" })).error.code, "control-unreachable");
});
test("ticket.read: today's fields and the actions; an unknown ticket is not-found", async () => {
  const ok = await rpc(project(inControl()), { v: 1, verb: "ticket.read", params: { id: "T-1" } });
  assert.ok(Array.isArray(ok.data.actions));
  assert.equal(VERBS["ticket.read"].result.safeParse(ok.data).success, true);
  assert.equal((await rpc(project(inControl()), { v: 1, verb: "ticket.read", params: { id: "T-404" } })).error.code, "not-found");
});
test("ticket.revision, brief.read and status: one accepted, one refused each", async () => { /* same pattern: a missing revision and a missing set are not-found; status with a stopped control still answers ok, the control row saying so */ });
```

- [ ] **Step 3: Run them to see them fail**

Run: `node --test tests/rpc-actions.test.ts tests/protocol.test.ts` — expected FAIL (`not implemented yet`, `actionsOf` not found).

- [ ] **Step 4: Move the reads**

Move `readControl`, `ticketsRead`, `baseState`, `ticketRead`, `revisionRead`, `briefRead`, `asText` and the JSON half of `status` from `commands/team.ts` into `rpc/control.ts` and `rpc/reads.ts`, changed in two ways only: they return the object instead of `ctx.out(JSON.stringify({ version: 1, … }))`, and each `ctx.err(…); return 2` becomes `throw new RpcError("control-unreachable", …)`, each refusal an `RpcError` with its code. `readStatus` keeps the warnings `status` prints on stderr out of the data (they stay for the terminal form of `forge team status`).

In `commands/team.ts`, each old verb becomes a wrapper:

```ts
// An old verb over a function of the protocol: its line as before, its exit code as before
// (2 when the control does not answer, an Error otherwise).
async function legacy<T>(ctx: Context, read: () => Promise<T>, print: (data: T) => void): Promise<number> {
  try { print(await read()); return 0; } catch (e) {
    if (!(e instanceof RpcError)) throw e;
    if (e.code === "control-unreachable" || e.code === "timeout") { ctx.err(e.message); return 2; }
    if (e.code === "usage" || e.code === "not-found") throw new ForgeError(e.message);
    ctx.err(e.message); return 1;
  }
}
```

`print` writes `JSON.stringify({ version: 1, ...data })`, without `actions` for `ticket-read` (docs/reading.md does not have it yet).

- [ ] **Step 5: Plug the handlers** in `handlers.ts`: `status`, `tickets.list`, `ticket.read` (`{ ...data, actions: actionsOf(data) }`), `ticket.revision`, `brief.read`.

- [ ] **Step 6: Run everything that touches the reads**

Run: `node --test tests/protocol.test.ts tests/rpc-actions.test.ts tests/team-command.test.ts tests/team-laptop*.test.ts && pnpm run check`
Expected: PASS, with no assertion of `team-command.test.ts` changed in this task.

- [ ] **Step 7: Commit**

```bash
git add cli/lib/rpc cli/lib/commands/team.ts tests
git commit -m "feat: les lectures du protocole, et ce qu'un ticket accepte"
```

---

### Task 5: the gestures

**Files:**
- Create: `cli/lib/rpc/gestures.ts`
- Modify: `cli/lib/rpc/control.ts` (add `humanCall`), `cli/lib/commands/team.ts:915-929` (`retryCommand`), `:965-1076` (`humanGesture`, `humanClient`, `gestureCommand`), `cli/lib/rpc/handlers.ts`
- Test: `tests/protocol.test.ts`

**Interfaces:**
- Consumes: the codes of Task 3; `refreshPilotClones`, `ensurePilot`, `typeNotice`, `sessionState` as `gestureCommand` uses them today.
- Produces:

```ts
// control.ts
// One request to the reserved channel, as forge-orch in the control. Returns the reply without `ok`.
// Throws control-unreachable (ids unreadable, no answer, exit 2, a reply that is not JSON),
// or the reply's code (refused when it has none), with `current` when the reply has it.
export async function humanCall(ctx: Context, req: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
// gestures.ts
export type GestureOp = "prepare" | "note" | "answer" | "tell" | "spec-request" | "request-change" | "approve" | "new" | "cancel" | "retry";
export async function gesture(ctx: Context, p: ProjectConfig, op: GestureOp, fields: Record<string, unknown>, by: string | null): Promise<Result<"ticket.note">>;
```

`gesture` is `gestureCommand`'s body after its parsing: for `new` without `repository`, the project's only repository, or `usage` naming them when it has several; `humanCall({ op, ...fields, ...(by === null ? {} : { by }) })`; for `prepare`, `refreshPilotClones`; on `wake`, the Pilot told, and a failure there becomes `warnings: [{ code: "pilot-not-told", message }]` with `pilot: "not told"` instead of a line on stderr. `request` in `fields` is sent to the channel as the string the channel expects today (`String(n)`).

`humanClient` in `team.ts` stays for `shipped`, `merged`, `peer-comments`, `pr-states` and `briefs-receive`, which are not verbs of the table.

- [ ] **Step 1: Write the failing tests** in `tests/protocol.test.ts`, with the fixture's scripted reply of the reserved channel (the rule that matches `human-client.ts` in `team-command.test.ts`'s gesture tests) and its record of the request the channel received:

```ts
test("ticket.tell: the text travels in the request, unchanged, and the Pilot is told", async () => {
  const body = `He said: "no".\n-- two lines, a leading dash --`;
  const f = project(inControl({ human: { ok: true, already: false, phase: "interview", wake: true } }));
  const a = await rpc(f, { v: 1, verb: "ticket.tell", params: { id: "T-1", text: body, gesture: "g-1" }, by: "Ada" });
  assert.deepEqual(a.data, { ticket: "T-1", already: false, phase: "interview", wake: true, pilot: "told" });
  assert.deepEqual(f.humanRequests[0], { op: "tell", id: "T-1", text: body, gesture: "g-1", by: "Ada" });
  assert.ok(f.ctx.calls.every((argv) => !argv.join(" ").includes("two lines")), "the text is never in an argv");
});
test("a refusal of the channel keeps its code and current", async () => {
  const f = project(inControl({ human: { ok: false, error: "T-1: the spec is at revision 4", code: "stale", current: 4 } }));
  assert.deepEqual((await rpc(f, { v: 1, verb: "ticket.approve", params: { id: "T-1", file: "spec", revision: 3 } })).error,
    { code: "stale", message: "T-1: the spec is at revision 4", current: 4 });
});
test("a refusal without a code, from an orchestrator not yet converged, is refused", async () => {
  const f = project(inControl({ human: { ok: false, error: "T-1 is cancelled" } }));
  assert.equal((await rpc(f, { v: 1, verb: "ticket.cancel", params: { id: "T-1" } })).error.code, "refused");
});
test("a reserved channel that does not answer is control-unreachable", async () => {
  assert.equal((await rpc(project(inControl({ humanExit: 2 })), { v: 1, verb: "ticket.retry", params: { id: "T-1" } })).error.code, "control-unreachable");
});
test("a gesture applied whose wake-up fails is ok, with a warning", async () => {
  const a = await rpc(project(inControl({ human: { ok: true, already: false, phase: "interview", wake: true }, hcSendFails: true })),
    { v: 1, verb: "ticket.tell", params: { id: "T-1", text: "x", gesture: "g-2" } });
  assert.equal(a.ok, true);
  assert.equal(a.data.pilot, "not told");
  assert.equal(a.data.warnings[0].code, "pilot-not-told");
});
test("each write verb sends its op", async () => {
  const sent = async (verb: string, params: object) => { const f = project(inControl({ human: { ok: true, ticket: "T-9", already: false, phase: null, wake: false, cleared: 1 } })); await rpc(f, { v: 1, verb, params }); return f.humanRequests[0].op; };
  assert.equal(await sent("ticket.new", { title: "t", text: "x", gesture: "g" }), "new");
  assert.equal(await sent("ticket.prepare", { id: "T-1" }), "prepare");
  assert.equal(await sent("ticket.note", { id: "T-1", text: "x", gesture: "g" }), "note");
  assert.equal(await sent("ticket.spec-request", { id: "T-1" }), "spec-request");
  assert.equal(await sent("ticket.request-change", { id: "T-1", file: "spec", revision: 1, text: "x", gesture: "g" }), "request-change");
  assert.equal(await sent("ticket.approve", { id: "T-1", file: "split", revision: 1 }), "approve");
  assert.equal(await sent("ticket.cancel", { id: "T-1" }), "cancel");
  assert.equal(await sent("ticket.retry", { id: "T-1" }), "retry");
  assert.equal(await sent("request.answer", { id: "T-1", request: 2, text: "x" }), "answer");
});
```

Extend `tests/lib/control-fixture.ts` with the options these tests use (`human`, `humanExit`, `hcSendFails`, `humanRequests`) on top of what the gesture tests of `team-command.test.ts` already script.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/protocol.test.ts` — expected FAIL, `not implemented yet`.

- [ ] **Step 3: Write `humanCall` and `gesture`**, moving the code out of `team.ts`. `gestureCommand` becomes a wrapper: it parses stdin and checks the op as today, calls `gesture`, prints `{ version: 1, ticket, ...rest, pilot }` without `warnings`, writes the `WARNING: … the gesture is applied, but the Pilot was not told …` line on stderr when a warning came back, and on an `RpcError` with `phase` or `stale` ends stderr with today's diagnostic line and returns 1; `control-unreachable` returns 2; any other code writes the message and returns 1. `retryCommand` and `team answer` become the same kind of wrapper over `gesture`, their output as today (`{"cleared": n}`; nothing for `answer`).

- [ ] **Step 4: Plug the ten handlers** in `handlers.ts`, each one line: the verb's op and its params as fields.

- [ ] **Step 5: Run the tests**

Run: `node --test tests/protocol.test.ts tests/team-command.test.ts tests/gestures.test.ts tests/answer.test.ts tests/retry.test.ts && pnpm run check`
Expected: PASS, the four older files unchanged.

- [ ] **Step 6: Commit**

```bash
git add cli/lib/rpc cli/lib/commands/team.ts tests
git commit -m "feat: les gestes d'un écran par le protocole"
```

---

### Task 6: the Pilot's verbs

**Files:**
- Create: `cli/lib/rpc/pilot.ts`
- Modify: `cli/lib/commands/pilot.ts:76-129` (the host branch of `cmdPilotSend`), `:172-219` (`cmdPilot`), `cli/lib/commands/pilot-messages.ts:33-61` (`hostPilotMessages`), `cli/lib/rpc/handlers.ts`
- Test: `tests/protocol.test.ts`

**Interfaces:**
- Consumes: `ensurePilot`, `tellPilot`, `pilotRunning`, `refreshPilotClones`, `hostUptimeMs` (`cli/lib/pilot.ts`, `cli/lib/pilot-deadline.ts`).
- Produces:

```ts
// `expiresAt` is on the host's uptime clock, as ensurePilot and tellPilot take it today:
// hostUptimeMs() + (deadline - Date.now()) - 5000.
export async function pilotMessages(ctx: Context): Promise<Result<"pilot.messages">>;
export async function pilotSend(ctx: Context, params: Params<"pilot.send">, expiresAt: number): Promise<Result<"pilot.send">>;
export async function pilotStart(ctx: Context, p: ProjectConfig, params: Params<"pilot.start">, expiresAt: number): Promise<Result<"pilot.start">>;
export async function pilotOpen(ctx: Context, p: ProjectConfig, params: Params<"pilot.open">, expiresAt: number): Promise<Result<"pilot.open">>;
```

Each is the host half of today's command, returning data and throwing: `pilotMessages` throws `control-unreachable` when the control is not running and `pilot-session-unverified` where `hostPilotMessages` prints that code; `pilotSend` checks the text as `cmdPilotSend` does on the laptop today (the six `pilot_message_*` refusals) and throws the `pilot-*` code of each refusal `PilotRefusal` carries; `pilotStart` answers `{ running: true }` where `cmdPilot` returns `PILOT_RUNNING` (3), `{ running: false }` after starting it; `pilotOpen` throws `pilot-open-unconfirmed` where `cmdPilot` returns 2 with "Ticket opening unconfirmed", and turns the `WARNING:` lines of `refreshForTicket` into `warnings` with the code `pilot-clone-stale`. The deadline no longer comes from `FORGE_PILOT_DEADLINE_MS`: the old commands keep reading it (`hostPilotDeadline`) and pass it to the same functions.

- [ ] **Step 1: Write the failing tests** in `tests/protocol.test.ts`, with the rules `tests/pilot.test.ts` and `tests/pilot-messages.test.ts` use to script `hc` and the transcript reader:

```ts
test("pilot.messages: the conversation; a stopped control is control-unreachable", async () => { /* ok: data.session, data.messages; stopped: the code */ });
test("pilot.send: a message is typed in the session; a command is refused before anything is sent", async () => {
  assert.equal((await rpc(pilotUp(), { v: 1, verb: "pilot.send", params: { text: "Shorter, please." } })).ok, true);
  const f = pilotUp();
  assert.equal((await rpc(f, { v: 1, verb: "pilot.send", params: { text: "/clear" } })).error.code, "pilot-message-command");
  assert.ok(f.ctx.calls.every((argv) => !argv.includes("send")), "nothing reached hc");
});
test("pilot.start: running when a session is there, started otherwise", async () => {
  assert.deepEqual((await rpc(pilotUp(), { v: 1, verb: "pilot.start" })).data, { running: true });
  assert.deepEqual((await rpc(pilotDown(), { v: 1, verb: "pilot.start" })).data, { running: false });
});
test("pilot.open: the ticket is told to the Pilot; an unknown ticket is not-found", async () => { /* ok: {}; T-404: not-found, nothing typed */ });
```

- [ ] **Step 2: Run them to see them fail** — `node --test tests/protocol.test.ts`, expected FAIL.

- [ ] **Step 3: Move the host halves** into `rpc/pilot.ts`; `cmdPilot`, the host branch of `cmdPilotSend` and `hostPilotMessages` become wrappers that print and return what they do today. The laptop halves (`cmdPilotLaptop`, the laptop branch of `cmdPilotSend`, `laptopPilotMessages`, `remotePilotEnv`) are not touched: part 3 removes them.

- [ ] **Step 4: Plug the four handlers**, computing `expiresAt` from the server's `deadline`.

- [ ] **Step 5: Run the tests**

Run: `node --test tests/protocol.test.ts tests/pilot.test.ts tests/pilot-messages.test.ts && pnpm run check`
Expected: PASS, the two older files unchanged. Then check no stub is left: `grep -n "not implemented yet" cli/lib/rpc/handlers.ts` prints nothing.

- [ ] **Step 6: Commit**

```bash
git add cli/lib/rpc cli/lib/commands/pilot.ts cli/lib/commands/pilot-messages.ts tests
git commit -m "feat: les verbes du Pilote par le protocole"
```

---

### Task 7: `forge call` from the dev machine

**Files:**
- Create: `cli/lib/laptop/rpc-client.ts`, `cli/lib/commands/call.ts`
- Modify: `cli/lib/laptop/remote.ts:71-74` (`remoteExecForwarding` takes `input` and `timeoutMs`), `cli/forge.ts` (dispatch, the `params-file` option, the `--host` and `--by` lists), `cli/lib/side.ts:20` (`LAPTOP_COMMANDS` gains `"call"`), `cli/lib/help.ts` (the internal list)
- Test: `tests/rpc-client.test.ts`

**Interfaces:**
- Consumes: `VERBS`, `parseAnswer`, `remoteExec`, `remoteExecForwarding`, `selectHost`.
- Produces:

```ts
// What only a client can say: the host did not answer, or answered something else.
export type ClientCode = "unreachable" | "outcome-unknown" | "host-outdated";
export type Called<V extends VerbName> =
  | { ok: true; data: Result<V> }
  | { ok: false; error: { code: ErrorCode | ClientCode; message: string; current?: number } };
export const SSH_MARGIN_MS = 15_000;
export async function callHost<V extends VerbName>(ctx: Context, host: LaptopHost, verb: V, params: Params<V>, opts?: { by?: string }): Promise<Called<V>>;
// forge call <verb> [--params-file <file|->] [--by <name>] [--host <name>]
export async function cmdCall(ctx: Context, verb: string | undefined, opts: { host?: string; paramsFile?: string; by?: string; stdin?: () => Promise<string> }): Promise<number>;
```

`callHost`: the request on stdin of `forge rpc` on the host, by `remoteExec` (timeout: the verb's budget plus `SSH_MARGIN_MS`), or by `remoteExecForwarding` for a verb with `forwardAgent` (a cloud host: `refused`, the function's own message). Reading the result: the last stdout line parsed by `parseAnswer`; an answer → it, the `data` parsed with the verb's result schema (a mismatch → `host-outdated`); exit 127, or exit 1 with a stderr that contains `unknown command 'rpc'` → `host-outdated`, `<host> runs a forge without the protocol: forge update --host <host>`; anything else (255, a timeout, no line) → `unreachable` for a read verb, `outcome-unknown` for a write verb, the message naming the host and the exit code. An answer `unknown-verb` is returned as it is.

`cmdCall`: the verb must be in the table (else a `UsageError` listing them); params are `{}` without `--params-file`, else the JSON object of the file, or of stdin for `-`; it prints one line, `{"v":1,"ok":true,"data":…}` or `{"v":1,"ok":false,"error":…}`, and returns 0 when ok, 2 for `unreachable`, `outcome-unknown` and `control-unreachable`, 1 otherwise.

- [ ] **Step 1: Write the failing tests** in `tests/rpc-client.test.ts`, with `fakeContext({ rules })` matching `ssh`:

```ts
test("a call sends one request on stdin and returns the data", async () => {
  const ctx = fakeContext({ rules: [{ match: "forge rpc", stdout: '{"v":1,"ok":true,"data":{"protocol":1,"commit":null,"verbs":[]}}\n' }] });
  assert.deepEqual(await callHost(ctx, host, "hello", {}), { ok: true, data: { protocol: 1, commit: null, verbs: [] } });
  assert.deepEqual(JSON.parse(ctx.execOptions[0]!.input!), { v: 1, verb: "hello", params: {} });
  assert.ok(ctx.calls[0]!.includes("ForwardAgent=no"));
});
test("a refusal comes back as it is", async () => { /* stdout {"v":1,"ok":false,"error":{"code":"stale","message":"m","current":4}} → the same error */ });
test("no answer: unreachable for a read, outcome-unknown for a write", async () => {
  const down = () => fakeContext({ rules: [{ match: "forge rpc", code: 255 }] });
  assert.equal((await callHost(down(), host, "tickets.list", {})).error.code, "unreachable");
  assert.equal((await callHost(down(), host, "ticket.cancel", { id: "T-1" })).error.code, "outcome-unknown");
});
test("a host without forge rpc is host-outdated", async () => {
  const old = fakeContext({ rules: [{ match: "forge rpc", code: 1, stderr: "Error: unknown command 'rpc'\nUsage: forge …" }] });
  assert.equal((await callHost(old, host, "hello", {})).error.code, "host-outdated");
});
test("pilot.open forwards the agent and is refused for a cloud host", async () => {
  const ctx = fakeContext({ rules: [{ match: "forge rpc", stdout: '{"v":1,"ok":true,"data":{}}\n' }] });
  await callHost(ctx, host, "pilot.open", { id: "T-1" });
  assert.ok(ctx.calls[0]!.includes("-A") && ctx.calls[0]!.includes("ControlPath=none"));
  assert.equal((await callHost(fakeContext(), { ...host, kind: "cloud" }, "pilot.open", { id: "T-1" })).error.code, "refused");
});
test("forge call prints the answer line and maps the exit code", async () => { /* ok → 0; stale → 1; unreachable → 2; an unknown verb → UsageError */ });
```

- [ ] **Step 2: Run them to see them fail** — `node --test tests/rpc-client.test.ts`, expected FAIL.

- [ ] **Step 3: Write the client and the command.** `remoteExecForwarding(ctx, host, argv, input?, timeoutMs?)`: the two new parameters go to `ctx.exec` as `remoteExec` passes them; its one caller (`sync --json`) is unchanged.

- [ ] **Step 4: Wire `forge call`** in `cli/forge.ts`: `"params-file": { type: "string" }` in `parseArgs`, refused with any command but `call`; `call` joins the commands `--host` and `--by` go with; `case "call": return cmdCall(ctx, a, { host: laptop.host, paramsFile: values["params-file"], by: laptop.by })`. In `help.ts`, the internal list: `call <verb> [--params-file <file|->] [--by <name>] [--host <name>]    One request of the protocol to a host, its answer line (forge call hello)`.

- [ ] **Step 5: Run the tests**

Run: `node --test tests/rpc-client.test.ts tests/protocol.test.ts && pnpm run check` — expected PASS.

- [ ] **Step 6: Commit**

```bash
git add cli/lib/laptop cli/lib/commands/call.ts cli/forge.ts cli/lib/side.ts cli/lib/help.ts tests/rpc-client.test.ts
git commit -m "feat: forge call, une requête du protocole depuis la machine de dev"
```

---

### Task 8: a real Incus, and the words

**Files:**
- Create: `tests/integration/rpc.test.ts`
- Modify: `CLAUDE.md` (the CLI line of "Stack" and "Runtime v2"), `docs/commands.md` (the host and internal lists, if it has them)

- [ ] **Step 1: Write the integration test**, following `tests/integration/channel.test.ts` for the setup of a converged project: through the real `cmdRpc`, `hello` answers `protocol: 1`; `tickets.list` answers `ok: true`; `ticket.approve` on `T-404` answers `not-found`.

- [ ] **Step 2: Run it where an Incus is**

Run: `FORGE_INTEGRATION=1 node --test --test-concurrency=1 tests/integration/rpc.test.ts`
Expected: PASS on the dev VM or the maintainer's test host. In a forge container or on a machine without Incus it cannot run: write in the pull request that it did not.

- [ ] **Step 3: The words**

`CLAUDE.md`: in the CLI line, `rpc` among the host commands and `call` among the laptop ones, and one sentence after the gestures of a screen: `forge rpc` (host) answers every verb of a screen, one request in JSON on stdin, one answer line; `forge call <verb>` reaches it from the dev machine; the old `forge team` verbs stay until the console has moved (spec `docs/superpowers/specs/2026-12-06-host-rpc-design.md`). `docs/commands.md`: the same two commands where the host's and the internal ones are listed. `docs/reading.md` is not touched: part 3 rewrites it.

- [ ] **Step 4: The whole suite**

Run: `pnpm test && pnpm run check` — expected PASS.

- [ ] **Step 5: On a real host, by hand** (the maintainer, or say it did not run): `forge update --host <name>`, then from the dev machine `forge call hello --host <name>`, `forge call tickets.list --host <name>`, and `forge tickets --host <name>` still answering as before.

- [ ] **Step 6: Commit**

```bash
git add tests/integration/rpc.test.ts CLAUDE.md docs/commands.md
git commit -m "docs: forge rpc et forge call"
```
