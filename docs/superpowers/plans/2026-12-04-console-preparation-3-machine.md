# Preparing a ticket from a screen, plan 3: the machine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A screen prepares a ticket from the dev machine. The commands of §6 send the human's gestures. The host wakes the Pilot (decision 90) and keeps its clones up to date from the mirrors (decision 94). The readings of §7 show the preparation, `awaits`, `preparing` and `pilot`. The diagnostic gains the codes `phase` and `stale`. `docs/reading.md`, `docs/commands.md` and `docs/tickets.md` say all of it.

**Architecture:**
- **One host command for every gesture:** `forge team gesture`. It reads a JSON request on stdin and checks its verb against the seven of the reserved channel (`prepare`, `note`, `answer`, `tell`, `spec-request`, `request-change`, `approve`). It sends the request through the existing client, then:
  - when the reply says `wake`, it starts the Pilot's session if it is dead (its clones first) and types the fixed line;
  - for `prepare`, it always brings the Pilot's clones up to date from the mirrors;
  - it prints one JSON line;
  - a refusal with a code ends its stderr with the diagnostic line, which the dev machine reads.
- **Each command of the dev machine** builds the request from its arguments, with the texts read from `--body-file`, and runs `forge team gesture` over the shared connection.
- **The readings:**
  - the channel's `ticket` verb gives the questions and the versions;
  - the host's `ticket-read` builds `preparation` from them, through `preparationReading` in `cli/lib/orchestrator/preparation.ts`;
  - the channel's `tickets` verb gives `awaits`, `waitingSince`, `preparing` and `pilot`, by the same rules;
  - `forge team revision-read` reads one version whole.

**Tech Stack:** TypeScript run by Node 24, `node:test`. No dependency.

**Spec:** `docs/superpowers/specs/2026-12-04-console-preparation-design.md` (§6, §7, decisions 89 to 95). Third of three pull requests, branch `agent/console-machine`, from `origin/main` once #259 is merged.

## Global Constraints

- **Decisions 84 to 95 are settled.** In this PR, the sentence of decision 89 is made precise: an approval of a version already approved is a replay only while that version is the last; otherwise it is `stale` (the maintainer's review of #259).
- **Additive in version 1** of `docs/reading.md`. `requests` keeps the developers' requests only (decision 95). A reader on the dev machine shows an `awaits` value it does not know; it never refuses the ticket for it.
- **A text travels on stdin, never in an argv:** on the dev machine it is read from `--body-file`. A name (`--by`) and a gesture id are labels, checked by the channel.
- **The wake-up line** carries the ticket id only: `[forge] <ticket>: the human acted; read it with forge-team inbox <ticket>`. A `note` on a `todo` ticket wakes nobody, and neither does a gesture whose reply says `wake: false`.
- **Tests stay light:**
  - for each kind of host behaviour: one wake, no wake, the start of a dead session, the clones at `prepare`, a refusal with its code;
  - one command of the dev machine for each kind of request: a text by file, a revision, `--accept`;
  - the reading of a preparation; `awaits` and its four values; an unknown `awaits` read; one version read.
- **The maintainer's notes from the review of #259:**
  - the skill `prepare` and the Pilot's instruction say that a live talk in the terminal is not recorded: only a turn opened by the `[forge]` line ends with a writing verb, and what matters goes through `ask` or a new version;
  - `createStack` loses its parameter `also`;
  - the minor points noted in #259 stay as they are.

## Choices left to the builder (to note in the pull request)

1. **One host command, `forge team gesture`**, with the request as JSON on stdin, rather than one subcommand per gesture: the texts and the names stay out of the host's argv.
2. **The output of a gesture with `--json`:**
   - one line `{version: 1, ticket, already, phase, wake, pilot}`, plus what the channel adds (`request`, `comment`, `subtasks`);
   - `pilot` is `told` (the line typed), `started` (the session started, then told) or `null` (nothing to tell).
   - Without `--json`: one sentence.
3. **The codes `phase` and `stale` join the diagnostic.** `stale` carries `current`.
4. **`forge answer`:**
   - `--body-file` is accepted for any request;
   - `--accept` and `--revision` go with a question of the Pilot only (the channel refuses them on a developer's request);
   - typing at a terminal stays for a developer's request only.
5. **`preparation.pilot.since`:**
   - working: the later of the human's last write and the phase's `at`;
   - waiting: the later of the Pilot's last write and the phase's `at`;
   - launched: the phase's `at`.
6. **`preparing`** in the list is the phase before `launched`, and `null` once launched or without a preparation.
7. **`awaits`:**
   - `question` while a question of the Pilot waits;
   - `spec-request` once the interview is ended and every question is answered;
   - `spec-approval` and `split-approval` in `spec-review` and `split-review`.

   Each of these is placed before `answer`; `held` stays first.
8. **`forge ticket <id> revision <spec|split> <n> [--json]`** reads one version; without `--json`, its note, then its text or its items.

## Review Focus

1. **A refusal with a code** (`stale` with `current`, `phase`) reaches the diagnostic of the dev machine, with exit code 1.
2. **The wake-up:**
   - typed once per gesture that wakes;
   - never for `wake: false`;
   - a dead session started from fresh clones, without reaching the origin.
3. **A reader of version 1** written before this lot reads the new list and the new ticket: `requests` unchanged, the new fields additive, the new `awaits` values shown.

---

### Task 1: The readings

**Files:** `cli/lib/orchestrator/preparation.ts`, `cli/lib/orchestrator/waiting.ts`, `cli/lib/orchestrator/channel.ts`, `container/forge-team`, `cli/lib/commands/team.ts`, `cli/lib/laptop/reading.ts`, `cli/lib/commands/tickets.ts`. Tests: `tests/orchestrator-preparation.test.ts`, `tests/team-command.test.ts`, `tests/reading.test.ts` (or the laptop reading test in place).

- [ ] **Step 1: Failing tests:**
  - the list gives `awaits` `question`, then `spec-request`, then `spec-approval`, with `preparing` and `pilot`;
  - `ticket-read` gives `preparation` (questions, the revisions of each file, the last text and items, `pilot`);
  - the reader accepts an `awaits` it does not know;
  - `revision-read` gives a version.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: les lectures donnent la préparation, ses questions et ses versions, et ce qu'attend un ticket préparé`.

### Task 2: The gestures

**Files:**
- `cli/lib/commands/team.ts` (`gesture`; `humanClient` gives the reply line on a refusal too);
- `cli/lib/commands/pilot.ts` (exports `refreshPilotClones`);
- `cli/lib/diagnostic.ts`;
- a new `cli/lib/commands/gestures.ts` (prepare, ticket note, tell, spec request, request-change, approve);
- `cli/lib/commands/answer.ts`;
- `cli/forge.ts`, `cli/lib/side.ts`, `cli/lib/help.ts`.

Tests: `tests/team-command.test.ts`, a new `tests/gestures.test.ts`, `tests/diagnostic.test.ts`.

- [ ] **Step 1: Failing tests:**
  - `forge team gesture` types the line once when `wake` is true, nothing when it is false, and starts a dead session after updating the clones;
  - a refusal ends stderr with `{"code": "stale", "current": 2}`;
  - `forge approve T-1 spec --revision 2 --json` sends the request and prints the host's line;
  - with `stale`, its diagnostic has the code and `current`;
  - `forge answer --accept --revision 0` and `forge tell --body-file` build their request.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: les gestes d'un écran depuis la machine de dev : forge prepare, tell, spec request, request-change, approve, ticket note, answer --revision`.

### Task 3: The docs, the skill, the notes of the review

**Files:**
- `docs/reading.md`, `docs/commands.md`, `docs/tickets.md`;
- the spec (the sentence of decision 89);
- `teams/reference/skills/prepare/SKILL.md`, `teams/reference/prompts/control.md`;
- `cli/lib/orchestrator/channel.ts` (`also` removed).

- [ ] **Step 1:** Write the docs, the sentence, the skill and the instruction.
- [ ] **Step 2: Run** `npm test`, `npm run check`, `FORGE_INTEGRATION=1 npm run test:integration` on the published head.
- [ ] **Step 3: Commit** `docs: la préparation d'un ticket depuis un écran, ses commandes et ses lectures`.
