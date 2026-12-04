# Preparing a ticket from a screen, plan 2: the engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The orchestrator runs a preparation on a screen: the Pilot's verbs (spec §5) on its channel, the human's gestures (§6) on the reserved channel, the phases and their refusals, the replays and the stale versions of decision 89, the refusals of decision 84, and the `prepare` skill. Nothing of the dev machine: its commands, the readings (`preparation`, `awaits`, `pilot`), the diagnostic codes on standard error and the line that wakes the Pilot come with the third pull request.

**Architecture:** `cli/lib/orchestrator/preparation.ts` holds the rules that read a ticket's state (the last version of a file, who owes the next step, the `answers` and `split` mission files written from the questions and the version approved). The verbs live in `cli/lib/orchestrator/channel.ts`, beside the others: the Pilot's in its set, the human's in the reserved set. Every verb that names a ticket runs after the previous one on the same ticket (a queue per ticket id, shared by both channels, which run in the same process). A refusal of a gesture carries a `code` (`phase`, `stale`) and, for `stale`, the current revision, in the reply line the host reads. `forge-team` gains the Pilot's commands.

**Tech Stack:** TypeScript run by Node 24, `node:test`. No dependency.

**Spec:** `docs/superpowers/specs/2026-12-04-console-preparation-design.md` (§3, §5, §6, decisions 84 to 92, 95). Second of three pull requests, branch `agent/console-engine`, from `origin/main` once the first (#253) is merged.

## Global Constraints

- Commit messages conventional and in French; code comments in French; channel messages in English.
- Decisions 84 to 95 are settled. A ticket prepared in the terminal behaves exactly as today.
- **Every verb of a ticket after the previous one** (the maintainer's point 1): `setPreparation` and `answerRequest` read then rewrite without a lock; the queue is the lock, and the check of decision 89 (the version aimed at, the replay) runs inside it.
- **A question of the Pilot blocks no sub-task and never enters `requests` of a reading** (decision 95, the maintainer's point 2): every reader of requests in the existing code is reviewed; the developers' requests are those with a `subtask`.
- **`approve` and `request-change` aim at the last version only**; byte bounds are the channel's (`CHANNEL_TEXT_MAX`, `CHANNEL_FILE_MAX`, `TITLE_MAX`).
- **The Pilot cannot approve**: `approve`, `request-change`, `spec-request`, `answer`, `note`, `tell` and `prepare` are reserved verbs only.
- Tests stay light: the phase refusals, one replay of each kind, the stale version, two crossed answers, a nominal preparation from `prepare` to `launched`, the refusals of decision 84.

## Choices left to the builder (to note in the pull request)

1. **The verbs' names on the reserved channel**: `prepare`, `note`, `answer` (the existing verb, extended), `tell`, `spec-request`, `request-change`, `approve`. Each takes `by`, kept where the record has a place (`openedBy`, `answeredBy`, `approvedBy`, a comment's `by`), ignored elsewhere.
2. **A gesture's reply**: `{ok: true, already, phase, wake}`, plus `request` (`{id, revision}`) for `answer`, `comment` for a gesture that adds one, `subtasks` for the approval of a split. `wake` is whether the Pilot owes the next step after the gesture (decision 92, computed by `pilotState`): the host command of the third pull request writes the wake-up line when it is true (decision 90), a replay included.
3. **A refusal of a gesture**: `{ok: false, error, code}`, `code` being `phase` or `stale` (and `current`, the last revision, for `stale`); other refusals have no code. The Pilot's phase refusals carry `phase` too.
4. **The order of checks of a gesture**: the replay first (`already`), then the phase, then the version aimed at. A gesture on a ticket in preparation whose status is no longer `spec` (cancelled by hand) is refused with `phase`.
5. **A gesture half applied** (the orchestrator stopped between two writes) is finished by its replay: `approve` of the last version, approved, while the phase is still its review phase, moves the phase; `request-change` whose comment exists, on the last version, while the phase is still one it is accepted in, moves the phase; `prepare` on a preparation whose ticket is still `todo` sets it `spec`; `spec-request` rewrites `answers` before it moves the phase.
6. **The `answers` mission file** written by `spec-request`: a heading, then per question its text, its context, the proposal and the answer, in the order asked.
7. **The `split` mission file** written by the approval: per item its title, repository, the points it covers, then its text. `propose-split` refuses a split whose file would be over `CHANNEL_FILE_MAX`.
8. **Bounds the spec does not name**: a context, a note and a `covers` line are one line without a control character, at most 1000 bytes; at most 20 questions per `ask`, 50 `covers` per item, 50 items (the stack's bound).
9. **`ask` does not open twice a question whose text is that of a question still without an answer**: a Pilot that sends its list again after a lost reply opens nothing new.
10. **The Pilot's verbs print JSON** (`forge-team inbox` pretty-printed); a note comes by `--note-file`, a spec by stdin, a list as JSON on stdin, as the other verbs.
11. **`answer-request` refuses a question of the Pilot** at any phase: the human answers it on a screen, the Pilot never answers its own question.
12. **`forge pilot <ticket>` reads the ticket as JSON** (`forge-team ticket <id> --json`, which gains `preparation`) and refuses a ticket in preparation before `launched`.

## Review Focus

1. **Two gestures at once on a ticket**: two `answer` on the same question with revision 0 and different texts; one is applied, the other is `stale`. The same with the same text: one applied, the other `already` (Task 2).
2. **Every reader of a request** (Task 1): the tick's `waiting`, the `done` that sends a ticket to QA, the conflicts check, the QA's instruction, the `tickets` verb's `waiting` and `waitingSince`, the `ticket` verb's `requests`, the brief-change stop, `cancel-subtasks`.
3. **The approval of a split** creates the items the human saw, in order, titles and texts as in the version, and resumes after a stop between the stack and the phase (Task 3).
4. **A ticket prepared in the terminal**: every gesture refused, every Pilot verb of §5 refused, the existing verbs unchanged.

---

### Task 1: The rules, the queue, the readers of requests

**Files:**
- Create: `cli/lib/orchestrator/preparation.ts`
- Modify: `cli/lib/orchestrator/channel.ts`, `cli/lib/orchestrator/tick.ts`, `cli/lib/orchestrator/waiting.ts`
- Test: `tests/orchestrator-preparation.test.ts`

**Interfaces — Produces:**
- `fromDeveloper(r: Request): boolean` (`r.subtask !== null`), in `waiting.ts`.
- `lastRevision(revisions, file)`, `pilotState(prep, questions, comments): {state: "working" | "waiting", on: "questions" | "spec" | "split" | null}`, `answersText(questions)`, `splitText(items)`, `HUMAN_KINDS`, in `preparation.ts`.
- `ChannelReply` failure gains `code?: "phase" | "stale"` and `current?: number`.
- `inTurn(key, fn)`: the per-ticket queue in `channel.ts`, used by `handleChannel` for every verb with an `id`.

- [ ] **Step 1: Failing tests**: a question of the Pilot (opened in the base) leaves `ticket`'s `requests` and `tickets`' `waiting` as without it; the tick sends a ticket whose sub-tasks are done to `qa` with a question open.
- [ ] **Step 2: Run** `node --test tests/orchestrator-preparation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `fromDeveloper` at each reader; `preparation.ts`; the queue.
- [ ] **Step 4: Run.** Expected: PASS.

### Task 2: The Pilot's verbs and the gestures

**Files:** `cli/lib/orchestrator/channel.ts`, `cli/orchestrator.ts` (the reserved channel gets `host`, for the stack), test as above.

- [ ] **Step 1: Failing tests**: the nominal preparation (prepare, inbox, ask, answer by text and by proposal, end-interview, spec-request and its `answers`, propose-spec, request-change, propose-spec, approve spec and its `spec`, propose-split, approve split: sub-tasks, `split`, ticket `dev`, phase `launched`); the phase refusals (a Pilot verb, a gesture, `prepare` on a ticket opened in the terminal); one replay of each kind (`prepare`, `answer`, `spec-request`, `approve`, a gesture id); `approve` of a version that is not the last: `stale`, `current`; two crossed answers; a developer's request answered with a revision is refused.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: le moteur de la préparation d'un ticket depuis un écran : les verbes du Pilote, les gestes de l'humain, les phases`.

### Task 3: Decision 84, forge-team, the skill

**Files:** `cli/lib/orchestrator/channel.ts`, `cli/lib/commands/pilot.ts`, `container/forge-team`, `teams/reference/skills/prepare/SKILL.md`, `teams/reference/roles.json`, `teams/reference/prompts/control.md`; tests `tests/orchestrator-preparation.test.ts`, `tests/pilot.test.ts`, `tests/reference-kit.test.ts`.

- [ ] **Step 1: Failing tests**: `open`, `write-mission`, `create-stack`, `answer-request` refused on a ticket in preparation, accepted once it is launched (`write-mission` on a `dev` ticket stays refused as today: only its review statuses); `forge pilot T-3` refused on a ticket in preparation, nothing typed; the control's kit lists `prepare`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, then the `forge-team` commands (`inbox`, `ask`, `end-interview`, `propose-spec`, `ack`, `propose-split`), the skill and the prompt's line for `[forge] <ticket>: the human acted; read it with forge-team inbox <ticket>`.
- [ ] **Step 4: Run** `npm test`, `npm run check`, `FORGE_INTEGRATION=1 npm run test:integration` on the published head.
- [ ] **Step 5: Commit** `feat: un ticket préparé sur un écran refuse forge pilot et les verbes du terminal ; le skill prepare`.
