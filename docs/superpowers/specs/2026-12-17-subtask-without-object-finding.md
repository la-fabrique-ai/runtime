# A sub-task with nothing to do, and a turn that ends without handing in: the finding (T-48.1)

Written before any code, as the ticket asks. No code changes in this
sub-task. **Verdict: no boundary opens as long as sub-task 4 follows the
recommendation in section 5; if it widens the Pilot's `cancel-subtasks`
instead, that is the one place to stop and ask.**

## 1. What the host knows of a session, and what the orchestrator reads

- The session is the `agent` terminal of herdr-core (`hc`). `sessionInfo`
  (`host/src/services/sessions/hc-session.ts:79`) reads `hc get agent`:
  `finished` terminal is `exited` (`:94`); a live terminal whose program is not
  `forge-agent` is `lost` (`:98`); otherwise the state is the one the program
  announces itself, `idle`, `working`, `done` or `blocked` (`:100`), anything
  else `unknown`; an `hc get` that times out is `unknown`, never `none`.
- The announcement is OSC 7501, sent by Claude Code and Codex themselves
  (`containers/common/opencode-status.js:3-8`, which does the same for
  OpenCode: `working` during a turn, `done` at its end, `blocked` when a
  permission or a question waits for the person). forge adds nothing: `done`
  means "the agent's turn ended", not "the mission was handed in".
- `executorSession` (`host/src/container-api/missions.ts:1320`) adds: a held
  mission with no terminal at all is `lost` (`:1329`); a free executor with a
  dirty clone is `unknown`. `status` (`:1342`) adds `paused` (`:1356`) and
  `unknown` for an executor whose mission is changing. The orchestrator takes
  this list as `ExecutorStatus` (`containers/control/src/orchestrator/host-client.ts:121-153`).
- What the tick does with it:
  - `LOST = exited | lost` (`tick.ts:130`): a held mission in those states is
    resumed on the same executor (`recover`, `tick.ts:518`, up to
    `MAX_RESTARTS = 3`, then problem `agent-crashing`, `tick.ts:1010-1018`).
    So a session that quit **is** already handled once, by resuming it: it is
    not a hole, only unbounded in the other direction (three resumes, then a
    problem).
  - `watchSessions` (`tick.ts:745-785`) reports `blocked` every turn (`:760`),
    `working` for over 90 minutes (`STALLED_SESSION_MS`, `:237`, `:764-773`),
    and `unknown` for over two minutes (`SILENT_SESSION_MS`, `:228`,
    `:775-783`). It changes nothing in the mission.
  - `done` and `idle` with a held mission are read by nothing. The only other
    use of `done` is `tick.ts:482`, where the QA-stop grace period treats a
    `done` QA session as finished.
- What tells a finished turn from an agent that waits for an answer: **the
  session state does not**. A real dialog (trust screen, permission,
  OpenCode question) is `blocked`. A question the agent writes as plain text
  ends its turn: `done`, the same as a turn that has nothing more to say. The
  only forge-side proof that an agent waits for the human is an `ask` event,
  which releases the executor (`tick.ts:918-935`). So "turn ended, mission
  still held, no `ask` pending" is exactly the state to nudge, and a plain-text
  question is not worth protecting: the instructions send questions to
  `forge-team ask`. `idle` with a mission is the short window between the
  launch and the first turn, and after a nudge is typed: sub-task 3 must give
  it a grace period, not nudge on the first `done`/`idle` seen.
- Where the nudge can be typed: `typeNotice` (`hc-session.ts:232`), the host's
  line typer already used for `tell` (control socket verb `tell`,
  `missions.ts:121`), with the `ifStatus` guard on `idle|working`
  (`hc-session.ts:223`). A `forge`-written line, never an agent's text.

## 2. Why the existing guard saw nothing on 17 December

The only guards for a held mission are those of `watchSessions` and `LOST`
above. On 17 December both sessions were `done` (turn finished, program alive,
OSC status announced) with the mission held:

- not `blocked`, `working` or `unknown`: `watchSessions` has no branch for
  `done` (`tick.ts:760-775`);
- not `exited` or `lost`: the program had not quit, `recover` never ran
  (`tick.ts:518`);
- the sub-task stayed `in-dev` and held (`tick.ts:607` skips held ones, and puts an `in-dev` sub-task nobody holds back to `ready`), no
  run was closed, no event was written (the agent never called `done` or
  `ask`): nothing to consume.

`session-stalled` counts only `working` (`tick.ts:764`); a `done` session
resets nothing and starts no timer. The guard was written for an agent that
works too long, not for one that stopped.

## 3. The refusals of `forge-team done` that leave an agent without an exit

`handBack` (the host side of `done` and `ask`) is `host/src/container-api/missions.ts:1479-1556`. For a dev or
rebase mission, in order:

| Refusal | Where | Exit today |
| --- | --- | --- |
| no mission held / unreadable key | `:1487-1489` | none needed: the mission is gone; the executor is free or released |
| QA without `--qa-report-file`, or a report on a non-QA | `:1493-1496` | the agent fixes its call: `forge-team done --qa-report-file` |
| a clone with tracked changes, or a missing/unreadable clone | `:1502-1511` | commit or discard, converge (host), retry; the agent can act |
| report file older than the mission | `containers/common/forge-team:241-258` | write it again in a fresh folder |
| **nothing committed beyond the base** | `:1527` | **none.** `ask` is the only call accepted without a commit (`:1527` tests `op === "done"` only), and it hands the sub-task to the human as a question; that is not "nothing to do" |
| rebase not standing on its base | `:1529-1535` | the agent rebases again; but a rebase whose commits were all skipped fails the previous row first |
| **a fix with no commit beyond the team mirror's branch** | `:1545` | **none**, same as above ("a fix adds its own commits") |

So two refusals leave no exit: "nothing committed" (a development whose
target is already in its base; a rebase whose only commit was skipped with
`git rebase --skip`, the first 17 December case; a rebase of an already
standing branch) and "a fix adds its own commits" (the target removed by an
earlier commit of the stack, the second case). The brief's second case
matches exactly: the agent has no commit to make and so no way to call
`done`. Two more places can leave a mission held without a refusal of `done`
itself: the orchestrator ignores a `done` event whose sub-task is no longer
`in-dev` (`tick.ts:813-815`, notice only; the executor stays held until its
session ends), and the replacement program returns `needs-agent` for a
commit that becomes empty (`host/src/services/git/replay.ts:164-166`), which
`replaceFrom` sends to an agent (`tick.ts:1158-1161`, `sendBack` `:1199`): the
agent then meets the "nothing committed" row. That one is the T-42 case the
spec wants closed without a mission: "every commit of the branch already in
its base" is `empty-commit` for all of them, today a rebase mission.

## 4. T-11.10: handed back with a question, work on its branch

The `ask` event: `onAsk` (`tick.ts:918-935`) opens the request, closes the run
`asked`, releases the executor and puts the sub-task `ready`. The agent's
commits are in the team mirror (`handBack` copies the branch when `ahead`,
`missions.ts:1549-1552`, for an `ask` too). From there:

- `cancel-subtasks` (`channel.ts:928-977`) refuses it twice over: by status
  (only `ready`/`cancelled`, `:949`), and by "handed back with a question (its
  work is on its branch): fix it instead" (`:967-970`; a fix is also refused
  there, `tests/orchestrator-channel.test.ts:812-820`); and a branch seen by
  the host (`:971-973`). It also only works on a ticket stopped by a changed
  brief (`:940-942`).
- The Pilot has nothing else; the human has `ticket.cancel`, which cancels the
  whole ticket (`channel.ts:851-863`, `host/src/workstation-api/actions.ts:64`),
  and `forge team release`, which frees the executor without closing the
  sub-task (`workstation/src/commands/team/index.ts:34`); `tick.ts:520-523`
  and the "in-dev held by nobody" branch hand it out again.
- What closes it today: the human answers; the sub-task goes back to an
  executor in a resumed mission (its branch already carries commits, so
  `done` passes the `:1527` check) and ends `done`, shipped as a PR even
  when the answer was "this is not needed". Nothing closes it as "no object"
  other than cancelling the whole ticket. That is the gap sub-task 4 fills
  (cancel a sub-task that has a branch and is not held).

## 5. Is the human's cancel the same verb as `cancel-subtasks`, widened?

**Recommendation: no. Two verbs.**

- `cancel-subtasks` is a Pilot verb (`channel.ts:153`), without `by`, without
  a confirmation, whose whole safety is "never started, never held, no
  question, no branch". Widening it to a sub-task under way would give the
  Pilot, a session that reads human and brief texts, a way to stop work and
  free executors with no human gesture behind it. The human has no such
  gesture today (only `ticket.cancel`), so the Pilot would hold a verb wider
  than the human's: the boundary the spec says to stop on.
- The human's gesture is a new **reserved verb**
  (`HUMAN_VERBS`, `channel.ts:98-132`; socket `/run/forge-orch/human.sock`, 600),
  with `by`, a reason, and `confirm` for the dependent sub-tasks (the commits
  above it in the stack). `forge` and the console call it as they call
  `cancel` and `retry`.
- What the Pilot gets: it still cannot send that verb. "The Pilot asks for
  the human" is a line it writes to the human naming the command, and the
  existing `tell`-style fixed line is the way forge answers (the host types a
  line that names only the ticket). Nothing the Pilot says is applied
  without the human's yes in `forge` or the console.
- Executors: the "return as without object" gesture is an **executor verb**
  of the host API (`VERBS.executor`, `missions.ts:122`), like `done` and
  `ask`: the host reads the caller's own held mission (`:1485`), so an
  executor can only end the mission it holds, never another sub-task or
  ticket. No new boundary: it goes through the same journal and cursor as
  `done` (`:1553`) and the orchestrator closes the sub-task.

## 6. Sub-task 3 (turn ended without handing in), for the builder

- Trigger: held mission, session `done` (or `idle` past a grace period after
  launch), no `ask` event pending for it. First time: the host types the
  nudge line (`typeNotice`), once, remembered in the orchestrator's memory
  like `silent` and `working` (`tick.ts:228-237`). After a bounded delay with
  no event and the session still finished: problem `agent-silent` (new code
  in `problems.ts:11-24`) naming executor, mission and since when, visible in
  `forge tickets`, `forge team status` and the console as every problem is.
- Resume rule I will propose: release the executor and put the sub-task
  `ready` again, so another executor (or this one, clean) gets a fresh mission
  on the branch, once; a second silent end is a problem the human reads,
  never a loop. This mirrors `MAX_RESTARTS` (`tick.ts:243-249`).
- A session that quit is already covered by `LOST` and `recover`; the change
  is only to count it against the same bound, so a quit session with nothing
  to hand in does not run three resumes for nothing.
