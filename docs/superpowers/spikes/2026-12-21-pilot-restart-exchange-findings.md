# T-62.1 — Finding: when forge restarts the Pilot, and what an exchange in progress is

Scope: points 1 and 2 of the T-62 brief, finding only, no code. Every claim has a `path:line`; what is
deduced and not run here is marked *deduced*.

## 1. What forge does today

The restart is one function, `restartPilotForUpdate` (`host/src/services/sessions/pilot.ts:192`):

1. `ensurePilot(ctx)` starts a session only if none runs (`pilot.ts:195`, `:127`, `:143`).
2. No stale marker: `current`, nothing touched (`pilot.ts:196`).
3. Marker present: it looks up to 24 times, 5 s apart (`pilot.ts:189-190`, `:201`). At the first look where
   hc says `idle` or `done` and forge typed no line in the last 60 s (`pilot.ts:207`, `pilot-queue.ts:67`),
   `restartAtRest` takes the Pilot lock, looks once more (state, pid and address unchanged, `pilot.ts:221`),
   and starts a fresh session (`pilot.ts:222`).
4. Otherwise, after the looks, it keeps (`pilot.ts:211`) and converge says "still working" (`converge.ts:150`).

So the only thing that protects the Pilot is "not in a turn". It protects a *turn*, not an *exchange*.

## 2. How forge could recognize an exchange in progress

"At rest" does not suffice. hc's `idle` comes from the tool's hooks (`pilot.ts:205`, `hc-session.ts:100-106`),
and a Pilot that asked the human a question and waits for the answer is `idle` (*deduced*: the turn ended).
That is the middle of an interview, and the most common moment at which `pilot.ts:207` says "go".

What forge can see, cheaply:

| Signal | Where | Tells |
|---|---|---|
| hc state `working`, `blocked` | `hc-session.ts:80-110` | a turn, or a dialog awaiting the human: already kept (`blocked` never matches `pilot.ts:207`) |
| the session's conversation: messages with `who` and `at` | `readPilotTranscript`, `containers/control/src/pilot-transcript.ts:539`; the host already runs this reader in the control (`pilot.ts:278-283`) | whether the human spoke in this session, and when the last message was |
| a line forge typed in the last 60 s | `pilot-queue.ts:67`, `:72` | already used |

What forge cannot see: the human's unsent draft in the terminal, and a decision given orally that the Pilot
has not written yet. Only the Pilot knows the second one. No signal recognizes it, so any rule is a
conservative proxy, and a doubt must keep the session.

Proposed rule (to be built in sub-task 2): an exchange is in progress when the session is live and
(it is not at rest, or the transcript holds a human message younger than a bound `EXCHANGE_IDLE_MS`, or the
transcript cannot be read). Otherwise it is at rest and the restart may go. The bound is the one
number to settle; the transcript has `at` on every message. Without a bound (any human message keeps
the session) a long session would stay on old instructions until the human gestures; with it, a day-old
conversation does not hold the update. A first meeting (`notes.md` says nothing, no human message yet) is
not an exchange.

## 3. The three paths and what each costs

1. **Ask.** `forge update` and `forge team converge` are unattended on the host side: `converge.ts` has no
   question channel, the human may be away, and the update would block or default. A question needs a new
   verb or capability in the protocol (`docs/reading.md`, the hello-capability rule). The explicit gesture
   `forge pilot --fresh` already asks (`pilot.ts:149-151`, exit 4). Highest cost, and it changes what the
   human sees.
2. **Keep on the old instructions and show it.** Already exists for a working Pilot: `kept`
   (`pilot.ts:211`), the stale marker (`pilot.ts:33`, cleared only by `startFresh`, `pilot.ts:181`),
   `forge team status --json` `pilotStale` (`commands/team/status.ts:70-82`), and the "give the Pilot a new
   session" line of the final block (`workstation/src/commands/team/up.ts:81-88`, whose cost line already
   says it "ends the Pilot's current conversation"). The change is to widen "not at rest" to "in an
   exchange" (section 2). Cost: one transcript read, one constant, a text that stops saying "still working"
   (`converge.ts:150`) when the reason is the exchange; the Pilot stays on old instructions longer, which
   point 3 of the brief (the console reading `pilotStale`) is there to cover. Nothing is lost, and nothing
   new is asked of the human.
3. **The Pilot writes first.** forge would type a line asking the Pilot to checkpoint (notes, ticket
   comment), wait for the answer, then restart. Cost: the Pilot's input is limited to the human and a
   closed list of forge lines (`pilot.ts:1-9`), so it adds a new kind of line to what the Pilot reads
   as an instruction; it needs a wait for the end of that turn (the 60 s settle of `pilot-queue.ts:67` is a
   guess, not a signal); and it ends in a restart the human did not choose, with a result nobody checks
   (the Pilot may write too little). It would also change `containers/control/pilot-prompt.md`, a critical
   file.

**Conclusion: path 2**, as the Pilot recommended in the spec. It does not change what the human sees beyond
a notice and a final-block line that exist already, so no `forge-team ask`. Path 3 stays possible later,
on top of path 2, and is out of scope.

## 4. Which convergences restart the Pilot

Every one of them ends in the same host command, `forge-host team converge` (`up.ts:70`), whose last step is
`pilotSession` (`host/src/commands/team/converge.ts:119`, `:143-155`):

| Gesture | Reaches converge by |
|---|---|
| `forge team up` | `up.ts:70` |
| `forge update` | `workstation/src/commands/machine/update.ts:187` (calls `up`) |
| `forge start` | `machine/start.ts:133` |
| `forge init` | `machine/init.ts:402` |
| `forge connect studio` | `project/connect-studio.ts:195` |
| `forge project add` | `project/add.ts:54` (not on the brief's list; same path) |
| `forge team converge` on the host | `host/src/commands/team/index.ts:90` |

What decides a restart is not the gesture but the stale marker:

- It is set when `installAgentFiles` reports `instructionsChanged` (`converge.ts:145`), which is a difference
  between what the control held and what is pushed now (`host/src/services/project/agent-files.ts:156`):
  CLAUDE.md, the Claude settings, the Codex and OpenCode texts, the env file, the reference kits. The
  condition is an OR over all the agents' files, not the Pilot's own agent: a change that only a Codex or
  OpenCode file carries marks a Claude Pilot stale (`agent-files.ts:156`, *deduced* from the OR, not run).
- It stays after `kept` or `gone` (`pilot.ts:181` is the only place it is removed). A later convergence that
  changed nothing, whatever the gesture, therefore finds the marker and tries again: it prints "The Pilot will
  restart: its instructions changed" (`pilot.ts:199`) and waits up to two minutes (`pilot.ts:189`, `:201`).
  That is the real "every convergence" of the brief: not a restart on a convergence with no change, but a
  retry of one that was kept, by any of them, with a wait each time.

Which are wanted: the *trigger* belongs to any gesture, because the inputs (the forge checkout, the
config, the env) can change under any of them. What is not wanted is (a) a retry by a gesture that did not
change anything paying the two-minute wait and re-announcing a restart, and (b) a retry that cuts an exchange.
Proposed shape for sub-task 2:

- `instructionsChanged` in this run: the attempt as today (wait for a turn to end), with the exchange rule of
  section 2 applied at each look.
- Marker only (nothing changed in this run): one look, no wait, the same rule; at rest it restarts (the
  Pilot is then brought to date at a quiet moment), in an exchange it keeps and shows it in the same words,
  without announcing a restart that does not happen.
- Optional, to settle in sub-task 2: narrow `instructionsChanged` to what the Pilot's profile reads.

## 5. Point 5, for sub-task 2 (not a finding of 1 and 2)

The restart always starts in `auto` (`pilot.ts:222` passes `false`; `pilot.ts:180`). A running session's mode
is probably readable (*deduced*, not run): it is in the session's `argv` that `hc get` returns (`hc-session.ts:187` writes it,
`hc-session.ts:98` already reads `argv`). The doc says the next restart puts it back in `auto` on purpose
(`docs/commands.md:251`). Carrying `bypassPermissions` over an automatic restart would keep a weakened mode
the human chose once, without a new gesture; recommendation: do not keep it, say it in the notice. The
human decides if they want the other.
