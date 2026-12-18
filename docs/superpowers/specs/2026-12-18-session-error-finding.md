# T-78 finding: what the silent-agent tickets (T-48, T-55) already cover

Finding only, no code. Brief: `session-arretee-relancee.md`. Line numbers are from `origin/main` at the time of writing.

## Does a session in state `error` take the same path as a finished turn without a hand-in?

**No. It takes neither the unreturned path nor the recover path.**

- The host reads the session through `hc get agent`. `sessionInfo` keeps `status.state` only when it is `idle`, `working`, `done` or `blocked` (`host/src/services/sessions/hc-session.ts:99-103`); any other value, `error` included, is reported as `unknown` (`:103`). `SessionState` has no `error` value (`shared/src/workstation-api/pilot-conversation.ts:2`, `shared/src/container-api/missions.ts:36`).
- `watchUnreturned` (T-48/T-55) only handles `done` and `idle` (`containers/control/src/orchestrator/tick.ts:1141`). For any other state it resets `since` and `failures` and moves on.
- `recover` only handles `exited` and `lost` (`LOST`, `tick.ts:176`, used at `:668` and `:766`).
- `unknown` reaches only `watchSessions`, which after `SILENT_SESSION_MS` (2 min, `tick.ts:346`) says `session-silent: no session state for 2 minutes` (`tick.ts:1104-1109`). That is the only message the 18 December incident produced. It changes nothing on the mission, and it has no end: the executor stays taken.
- Also `executorSession` (`host/src/container-api/missions.ts:1845-1860`) can only return `unknown` for a live agent in `error`. It cannot tell `error` from a stopped container or an unreachable hc.

## How forge can recognise a transient error

- **Structured state, not text.** hc itself reports `error` as an agent status (`hc --skill`: statuses `working`, `blocked`, `error`; `hc read` marks a history read `why: error`). So `status.state === "error"` is structured and is the recognition forge should use. It satisfies the Pilot's rule (no free text from the agent or from a command output, T-61).
- **The cause is not exposed.** forge reads `status.state` only (`hc-session.ts:93`). Nothing in the repository reads a cause field, and none was found in `hc get --help` or `hc --skill`. So "connection lost / overloaded / rate limit" cannot be told apart from other errors by structure. Recommendation for sub-task 2: treat `error` as retryable without classifying the cause; the bound on retries (not the cause) is what makes it safe. If hc later gives a cause, `sessionInfo` is the single place to read it.
- **Open point for sub-task 2:** a live `hc get` of a session in `error` was not possible from this executor; its exact JSON (is `status.state` the string `"error"`, are there extra fields) must be checked by a test fixture and by V4 (human).

## Points of the brief

| # | Brief | Already there | Missing |
|---|-------|---------------|---------|
| 1 | Relaunch after a transient error, bounded, spaced, same mission, with a line | Nothing for `error`. For a session that exited, `recover` restarts the same mission, at most `MAX_RESTARTS = 3` in a row, no spacing (`tick.ts:361`, `:1750-1756`). For `done`/`idle`: one typed reminder (`host.notify(…, "unreturned")`, `tick.ts:1153`; text `host/src/container-api/missions.ts:835-841`). | The `error` state itself (`hc-session.ts:99-103`); a retry counter and growing delays (2, 5, 10 min proposed); a "resuming after an error" line that goes through `tell` (`missions.ts:128`, `:444`, `:924`) and the same resume as `recover`. |
| 2 | After the bound, the mission returns and the executor is freed | **Yes for `done`/`idle`**: `watchUnreturned` releases after `UNRETURNED_AFTER_MS` (10 min, `tick.ts:373`) via `releaseRun` (`tick.ts:1184`), keeps the commits (`releaseRun(…, !qa)`), puts the sub-task back to ready and writes a note on the ticket (`:1195-1203`); the second time the sub-task is set aside with `agent-silent` (`setAside`, `:1260-1265`, `refusals` = infinity, `:1210-1212`) until "Retry what is stuck". Release failures are bounded by `MAX_RELEASE_FAILURES` (`:380`, `:1165-1172`). For `exited`/`lost`: `agent-crashing` after 3 restarts (`:1750`), mission not freed. | For `error`: nothing. Reuse the release path of `watchUnreturned` (`releaseRun`, the note, `setAside`, `agent-silent`) rather than a second one. |
| 3 | State says "error", since when, number of retries | `working` and `unknown` have "since" maps in memory (`silent`, `working`, `tick.ts:1099-1105`); `agent-silent` problems say the reminder was sent (`:1254-1258`). | No `error` value in `SessionState` (two files above), nothing carries "since" or a retry count; the problem text for `unknown` is the only one shown. `docs/reading.md` and `docs/troubleshooting.md` will need the new value. Adding a value to `SessionState` is a protocol change: a capability or an optional field is needed so an older workstation ignores it (`host/CLAUDE.md`, "capacités"). |
| 4 | `done` session without hand-in: reminder on how to hand in, then the mission returns | **Yes, entirely**: reminder after 2 min (`UNRETURNED_GRACE_MS`, `tick.ts:372`, sent once, `:1148-1160`), text names `forge-team done`, `ask` and `no-object` for a dev mission, and `done`/`ask` for a QA (`missions.ts:835-841`); release after 10 more minutes (`tick.ts:1173-1203`), second time set aside. QA missions included (T-55). Docs: `docs/troubleshooting.md:70`, `docs/tickets.md:417`. | Nothing for `done`. Check only: the 18 December QA case (a question written on the screen) is exactly this path; if the incident happened anyway, the cause was a QA session whose state was not `done`/`idle` when read (for instance `error` or `unknown`), which brings us back to the first section. No evidence either way in the repository. |
| 5 | QA and developer instructions when the environment prevents checking | Dev: a required check that cannot run is a question by `forge-team ask`, "never a not-verified line" (`containers/executor/executor-prompt.md:14`). QA: "if nothing can be run, it is not an ok: it is a question for the human" (`executor-prompt.md:7`). No-object: "do not end your turn explaining on screen" (`:18`). | Nothing says "never wait on screen for an answer" in general, nor "say it in the report and hand back" when the environment (not the spec) blocks verification. `containers/common/skills/qa/SKILL.md` and `containers/common/agent-instructions.md` do not mention it either. |

## Paused executors

`watchSessions` skips a paused executor (`tick.ts:1079`), and `watchUnreturned` only acts on `done`/`idle` so a `paused` session never enters it. The new path must keep the same guard: check `ex.session === "paused"` before counting or typing anything.

## What to build (sub-tasks 2 and 3)

1. `error` as a session state read from `status.state` (`hc-session.ts`, `SessionState` in both shared files, with a host capability for the optional value).
2. In the tick, an `error` branch next to `watchUnreturned`: bounded retries (3), spaced and growing, resuming the same mission through the existing resume (`recover` / `assign` of the held sub-task) with a typed line; after the bound, the existing release + `agent-silent` path. In-memory counters like `unreturned`.
3. State shown as `error`, since when, retries made.
4. Point 4 needs no new code; point 5 is a text change in `executor-prompt.md` (and the QA skill).

Critical files: `containers/control/src/orchestrator/tick.ts` and `host/src/container-api/missions.ts` will be touched by sub-task 2; human review is asked then. This sub-task touches only this document.
