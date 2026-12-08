# Host RPC, part 2: the console's engine on the protocol

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (inline) or superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the console's engine (`herdr/console/engine/`) reads and drives the runtime through the protocol of part 1 only, one `forge rpc` request per call over SSH, and stops guessing from exit codes and stderr texts. The screen does not change.

**Spec:** `docs/superpowers/specs/2026-12-06-host-rpc-design.md`, §5 (the console's engine), §7 step 2, §9 (tests). Part 1 (`docs/superpowers/plans/2026-12-07-host-rpc-part-1-protocol.md`, la-fabrique-ai/runtime#298) is merged first: this plan uses its `cli/lib/protocol/`, `cli/lib/rpc/` and `cli/lib/laptop/rpc-client.ts`.

**Starts after:** #298 merged (done), and the maintainer's OK on this plan (given, with the decisions at the end). The branch starts from `origin/main`.

## Global constraints

- The design is the authority. A plan step that contradicts it, or code that does not fit what a step assumes, stops the work: ask the maintainer.
- No dependency other than `zod`; no pnpm setting loosened.
- No change to security: no port, daemon, privilege, nftables rule or ACL. The engine reaches a host by the same SSH alias as today; only `pilot.open` forwards the agent, as `forge pilot <ticket>` does today.
- The screen (`herdr/console/screen/`) and the engine's contract with it (`herdr/console/engine/contract.ts`) do not change, except where a task says so (Task 4: a reply may carry `warnings`, which the screen ignores for now).
- What the engine keeps on the laptop does not change: the console's settings, `hosts.json` of the console, what it observed on a ticket (`runtime/<host>/<ticket>.json`).
- The old `forge` commands and `forge team` verbs stay: part 3 removes them. The Herdr bar keeps calling `forge team summary --json`.
- Tests stay light (CLAUDE.md, "Tests"). Existing tests stay unchanged except those this plan names: `tests/console-engine.test.ts` and `tests/console-fixture.ts` are rewritten (Task 5), as §9 of the design says.
- `README.md` and `README.en.md` change together; `CLAUDE.md` follows what changes.
- The pull request says what ran (`pnpm run test:unit`, `test:contract`, `check`, the integration test of part 1), what did not run, the deviations from this plan, and what to check by hand.

## What the engine calls today, and what it calls after

| Engine action (`contract.ts`) | Today | After |
|---|---|---|
| `projects.list` | `forge team summary --json` (hosts one after the other) | `hosts.json` of the checkout (`loadHosts`), then `status` on each host, in parallel |
| `issues.list`, `missions.list` | `forge tickets --json` | `tickets.list` |
| `issues.show` | `forge ticket <id> --json` | `ticket.read` |
| `missions.show`, `develop.start` | `forge ticket <id> --json`, `forge team status --quick --json` | `ticket.read`, `status` |
| `questions.validate`, `questions.reply`, `requests.answer` | `forge answer <id> <n>` (text on stdin), then a read back | `request.answer`, then `ticket.read` only when the outcome is unknown |
| `tickets.retry` | `forge retry <id>` | `ticket.retry` |
| `tickets.cancel` | `forge cancel <id> --yes` | `ticket.cancel` |
| `pilot.messages` | `forge pilot messages --typed-only --checked-send --json` | `pilot.messages` |
| `pilot.send` | `forge pilot send [--conversation <id>] --bounded-pilot` | `pilot.send` |
| `missions.create` | `forge pilot <id> [--fresh] --bounded-pilot` | `pilot.open` (agent forwarded) |
| `agents.restartPilot` | `forge pilot --fresh --bounded-pilot` | `pilot.start` with `fresh: true` (Task 1) |
| `agents.read` | `forge agents [models] --json` | `agents.read` (Task 1) |
| `agents.set` | `forge agents set|unset … --json` | `agents.write` (Task 1) |
| `briefs.list` | `forge briefs show <set> --json` | `brief.read` |
| `briefs.push` | `forge briefs push <folder> [--name <set>]` | unchanged (§11 of the design) |

The console's `forge` setting keeps naming the executable for `briefs.push` and for the delivery commands the screen starts in a terminal (`fetch`, `ship`, `preview`), nothing else (§5).

## Task 1: the host verbs the console still lacks

**Files:**
- Modify: `cli/lib/protocol/envelope.ts` (`pilot-agent-settings` renamed `agent-settings`), `cli/lib/protocol/verbs.ts`, `cli/lib/protocol/results.ts`, `cli/lib/rpc/handlers.ts`, `cli/lib/rpc/pilot.ts` (`pilotStart`, the renamed code), `cli/lib/commands/agents.ts` (`agentsWrite` takes the change as an object; the `forge team agents-write` wrapper keeps parsing stdin)
- Modify: `docs/superpowers/specs/2026-12-06-host-rpc-design.md` (§4: the table and the notes; done in the pull request of this plan)
- Test: `tests/protocol.test.ts`

**Interfaces:**
- `agents.read`, read, 30 s: params `{ models?: boolean }`; result: today's `forge team agents-read` line without `version` (`settings`, `credentials`, `running`, and `models` when asked). Codes: `CONTROL` and `agent-settings`.
- **One code for unreadable agents' settings, `agent-settings`, everywhere**: `pilot-agent-settings` of part 1 is renamed (the protocol, the lists of `pilot.start` and `pilot.open`, the design); no client reads it yet. `pilot-agent-credential` keeps its name.
- `agents.write`, write, 30 s: params `{ target: string, profile: { agent, model, effort } | null }`; result: the same as `agents.read` without `models`. A target or a profile that `parseTarget`/`parseProfile` refuses is `usage`. Nothing restarts a session: as today, a new setting applies to the next session.
- `pilot.start` gains `fresh?: boolean` (and `bypassPermissions` does not come with it: the console never asks for it). `fresh` starts a new session even when one runs, as `forge pilot --fresh` does; the answer is then `{ running: false }`.

- [ ] **Step 1: Write the failing tests:** `agents.read` answers the settings and the credentials, and `agent-settings` on an unreadable settings file; `agents.write` writes a profile and answers the new settings; an unknown target is `usage`; `pilot.start` with `fresh` replaces a running session (one `hc run` with the session up); the Pilot's start on unreadable settings answers `agent-settings` (the part 1 test, its expected code renamed).
- [ ] **Step 2: Run them to see them fail** — `node --test tests/protocol.test.ts`.
- [ ] **Step 3: Add the verbs and the handlers**, `agentsRead` and `agentsWrite` moved behind the table, not rewritten. `forge team agents-read` and `agents-write` become wrappers that print what they print today.
- [ ] **Step 4: Run** `node --test tests/protocol.test.ts tests/agent-settings.test.ts && pnpm run check` — PASS, the older file unchanged.
- [ ] **Step 5: Commit** `feat: les réglages des agents par le protocole, et un Pilote neuf par pilot.start`.

## Task 2: the engine's transport

**Files:**
- Create: `herdr/console/engine/rpc.ts`
- Modify: `herdr/console/engine/forge.ts` (the `run`, `read`, `act` and `versioned` helpers go once every caller has moved, Task 5)
- Test: `tests/console-engine.test.ts` (new tests only, in this task)

**Interfaces:**

```ts
// One call of a verb on a host of this checkout's hosts.json, through callHost (cli/lib/laptop/rpc-client.ts).
// Returns the data, or throws a CommandError whose message is the French sentence for its code
// and whose `code` is the protocol's (or the client's) code.
export async function call<V extends VerbName>(host: string, verb: V, params: Params<V>): Promise<Result<V>>;
// The French sentence of each code the screen can meet; a code it does not know falls back to the host's own message.
export const SAYS: Partial<Record<ErrorCode | ClientCode, string>>;
```

- The host comes from `loadHosts()` (`cli/lib/laptop/state.ts`), as `cli/forge` finds it, honouring `FORGE_HOME` (§5). An alias that is not in `hosts.json` is `Hôte inconnu.`
- `by` is not sent: the console has no name to give yet.
- `SAYS` holds today's sentences, now keyed by code: `UNREACHABLE` for `unreachable` and `control-unreachable`; `OUTDATED` for `host-outdated`, `unknown-verb` and `version`; `outcome_unknown`'s sentence for `outcome-unknown`, `timeout`, `connector`, `internal` and the three `pilot-*-unconfirmed`; each `pilot_*` sentence of `SEND_REFUSED`, keyed by its `pilot-*` code; and two new ones, `pilot-agent-credential` (the host's message, which names the `forge add` to run, kept after a French lead) and `agent-settings`.
- The `CommandError` code the screen already knows stays: `outcome_unknown` for every unknown outcome, the `pilot_*` codes of `SEND_REFUSED` with `_`, `pilot_session_unverified`.
- **Without its dependencies, the engine says what to run.** The screen starts the engine with `node`, not through `cli/forge`, so the shim's check on `node_modules` does not apply, and a missing `zod` would be a module error. `cli.ts` becomes a small entry that checks the checkout's `node_modules/zod` first (the same test as `cli/forge`), answers `{ error: { code: "dependencies", message: "… pnpm install in <checkout> …" } }` without it, and otherwise imports the engine (`engine.ts`, today's `cli.ts`) dynamically.

- [ ] **Step 1: Write the failing tests** of the transport and of the entry (the dependencies' check, its failure case only: a checkout without `node_modules/zod` gets the `pnpm install` sentence), with the fixture of Task 5's first step (a fake `ssh` on the engine's `PATH` that answers `forge rpc` from the test's files and records each request): a read that the host does not answer says `UNREACHABLE`; a write that the host does not answer says `outcome_unknown`; a host without `forge rpc` says `OUTDATED`; a `pilot-busy` refusal keeps its French sentence and its `pilot_busy` code.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Write `rpc.ts`.**
- [ ] **Step 4: Run** `node --test tests/console-engine.test.ts && pnpm run check`.
- [ ] **Step 5: Commit** `feat(console): le moteur atteint l'hôte par le protocole`.

## Task 3: the reads

**Files:** `herdr/console/engine/forge.ts`, `herdr/console/engine/cli.ts`, `herdr/console/engine/from-runtime.ts` (only where a field's source changes), `tests/console-engine.test.ts`

- `projects.list`: the hosts of `hosts.json`, then `status` on each one in parallel (§4 of the design); a host whose `status` fails stays listed and selectable, with the reason in `error`, as today with `team summary`. The console's own `hosts.json` snapshot is still written and read back when the list cannot be built.
- `issues.list`, `missions.list`: `tickets.list`; each problem prefixed with its host, as today.
- `issues.show`, `missions.show`, `develop.start`: `ticket.read`, and `status` for the team; `ticket.read`'s `actions` is not used yet (the screen does not change).
- `briefs.list`: `brief.read` with the set; a file's `text` is a boolean in the screen's model, as today.
- `pilot.messages`: `pilot.messages`; `pilot-session-unverified` keeps today's sentence and code.
- `agents.read`: `agents.read`.
- `members()`: `status`.

- [ ] **Step 1: Write the failing tests:** one per read, its answer mapped to the screen's model; the mapping tests of today (`the issues are the runtime's tickets…`, `the spec, then the split, show as Pilot writes them`, `the development follows the sub-tasks…`, `QA runs keep the full report…`, `delivery distinguishes…`) move onto the new fixture, their assertions on the model unchanged.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Move each read.**
- [ ] **Step 4: Run** `node --test tests/console-engine.test.ts tests/console-screen.test.ts && pnpm run check`.
- [ ] **Step 5: Commit** `feat(console): les lectures du moteur par le protocole`.

## Task 4: the writes

**Files:** `herdr/console/engine/forge.ts`, `herdr/console/engine/cli.ts`, `tests/console-engine.test.ts`

- **Answers** (`questions.validate`, `questions.reply`, `requests.answer`): `request.answer` with `request` as a number, `text`, and for a Pilot's question its `revision` (and `accept` for `questions.validate`), which is what makes those two actions work (§4 of the design). A refusal where nothing was written (`refused`, `not-found`, `phase`, `stale`) throws at once. An unknown outcome reads the ticket back once, as today, and keeps today's three answers: the same text recorded is a success, another text is `Une autre réponse est enregistrée…`, nothing recorded is `outcome_unknown`. The text-matching of stderr (`answerRefused`) goes.
- **`tickets.retry`, `tickets.cancel`**: `ticket.retry`, `ticket.cancel`.
- **`pilot.send`**: `pilot.send`, with `conversation` when the screen gives one. No `--bounded-pilot`, no deadline in the environment: the host counts the verb's budget (§3, "Time").
- **`missions.create`**: `pilot.open` with `fresh`; `details` still refused as today.
- **`agents.set`**: `agents.write`. **`agents.restartPilot`**: `pilot.start` with `fresh: true`.
- **A gesture that answers `pilot-not-told`** (the maintainer's point): a gesture leaves only what is left of its 30 s (90 s for `ticket.prepare`) to start a stopped Pilot, which can take longer. When a gesture's answer carries the warning `pilot-not-told`, the engine:
  1. calls `pilot.start` (180 s) once;
  2. then sends the same gesture once more. It answers `already: true` and writes nothing, and, since the channel computes `wake` from the ticket's state and not from the replay (`gestureReply`), `wake: true` while the Pilot owes the next step; the Pilot now runs, so the wake line fits in the gesture's budget.

  Step 2 is needed because `pilot.start` alone starts the session on its standing instruction, which never names the ticket. The replay is safe where the channel makes it so: a Pilot's question answered again with the same text and revision, `prepare`, `spec-request`, `request-change`, `approve`, and the gestures that carry a `gesture` id answer `already: true`. The engine never reads a refusal as "already applied": a replay that is refused, like a `pilot.start` that fails or a replay that still says `pilot-not-told`, leaves the action a success (the gesture is applied) with the missed notice in its warnings.

  **No case for a developer's request.** Its answer never comes with `wake: true`: a developer's request exists only once the ticket is launched, where `pilotState` says `waiting` (`cli/lib/orchestrator/preparation.ts`), or on a ticket prepared in the terminal, which has no preparation and so no `wake`. The sequence therefore never runs for it, and the plan has no special case.
- **Warnings are not dropped.** Every warning of a gesture's answer (`pilot-not-told` when it remains, `pilot-clone-stale`, `pilot-mirror-*`) goes back in the engine's reply, `{ data, warnings }` (`contract.ts`: `Reply<A>` gains an optional `warnings: { code: string; message: string }[]`), which the screen ignores for now. The same for the reads that carry warnings (`pilot.open`'s, through `missions.create`).

- [ ] **Step 1: Write the failing tests:** one per write, the request the fake host received (verb and params, never an argv); a refusal of each kind where nothing was written; an unknown outcome read back once; the `pilot-not-told` sequence (one `pilot.start`, then one replay of the same gesture, then success), and its failure (a refused replay: still success, the warning in the reply, no third call); a warning of a gesture's answer (`pilot-clone-stale`) found in the engine's reply.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Move each write.**
- [ ] **Step 4: Run** `node --test tests/console-engine.test.ts && pnpm run check`.
- [ ] **Step 5: Commit** `feat(console): les gestes du moteur par le protocole`.

## Task 5: what guessed goes, and the tests follow

**Files:** `herdr/console/engine/forge.ts`, `tests/console-engine.test.ts`, `tests/console-fixture.ts`

- The fixture (`tests/console-fixture.ts`) becomes a fake `ssh`, put first on the engine's `PATH`: it reads the request of `forge rpc` on stdin, records it, and answers from the test's files (one answer line per verb, or an exit code). `runtime()` writes the checkout's `hosts.json` under the test's `FORGE_HOME`. This is the first step of Task 2; it is listed here because it replaces the fake `forge`.
- Removed from the engine: `run`, `read`, `act`, `versioned`, `versionedOr`, `answerRefused`, `lastReason`, the use of `readDiagnostic`, `pilotHostUnreachable`, `pilotSendRefusal`, `lacksPilotMessages`, `legacyPilotConversation` and the `FORGE_PILOT_DEADLINE_MS` environment.
- Removed from the tests, with their code (§9): the tests that pin a `forge` argv, an exit code or a stderr text of the old commands (`--bounded-pilot`, the clock probe, `pilot_deadline_unavailable`, `pilot_conversation_unavailable`, the v1 diagnostic lines, the `team summary` deadline). Each removed test is listed in the pull request with the protocol test that covers its behaviour now, or "behaviour gone".

- [ ] **Step 1: Remove the old helpers and their tests.**
- [ ] **Step 2: Run** `pnpm test && pnpm run check` — PASS.
- [ ] **Step 3: Commit** `refactor(console): le moteur ne devine plus rien des sorties de forge`.

## Task 6: the words, and acceptance on a real host

- `docs/console.md`: how the console reaches a host (the protocol, `forge rpc` over the host's SSH alias), and that a host must be updated (`forge update --host`) when the console says so. `CLAUDE.md`: the engine on the protocol, in the CLI paragraph.
- [ ] **Acceptance, by hand** (the maintainer, or the pull request says it did not run), on a host updated with part 1 and this part:
  - each page of the console: projects, tickets, a ticket in each stage, the Pilot's conversation, the briefs, the agents;
  - each gesture: an answer, a Pilot question validated and replied, retry, cancel, a message to the Pilot, opening a ticket with the Pilot, an agents setting, restarting the Pilot;
  - a stopped Pilot woken by an answer (the `pilot-not-told` sequence);
  - a host that is stopped (`UNREACHABLE`, the other hosts still read);
  - a host not updated (no `forge rpc`: `OUTDATED`, saying to run `forge update --host`).
- [ ] **Commit** `docs: la console passe par le protocole`.

## Decided with the maintainer

1. `pilot.start` gains `fresh` (Task 1), and the design's §4 says so.
2. One code for unreadable agents' settings, `agent-settings`, everywhere; `pilot-agent-settings` is renamed (Task 1). `pilot-agent-credential` keeps its name.
3. After `pilot-not-told`, `pilot.start` then one replay of the gesture; a refusal is never read as "already applied" (Task 4). The developer's request needs no case: its answer never wakes the Pilot.
4. The warnings go back in the engine's reply, and a test checks it (Task 4).
5. Without its dependencies, the engine says to run `pnpm install` in the checkout (Task 2), with one test of that failure.
6. The acceptance of Task 6 is the maintainer's; the pull request says what could not run here.
