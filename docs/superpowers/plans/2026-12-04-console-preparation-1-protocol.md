# Preparing a ticket from a screen, plan 1: the protocol — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The ticket manager keeps what a preparation on a screen needs: the preparation of a ticket, numbered versions of its spec and of its split, the Pilot's questions (requests about the whole ticket, answered again until the spec is asked for), and the human's texts as comments that name their gesture. Nothing reads or writes them yet: the engine and the commands come in the next two pull requests.

**Architecture:** Five operations join the connector (`getPreparation`, `setPreparation`, `addRevision`, `listRevisions`, `approveRevision`), and the request and comment records grow. The protocol's single table of parsers (`cli/lib/tickets/protocol.ts`) carries them to adapters; the Markdown base keeps them in new files beside the old ones, and reads a base from before without a change by hand. `docs/connector.md` and the conformance suite follow.

**Tech Stack:** TypeScript run by Node 24, `node:test`. No dependency.

**Spec:** `docs/superpowers/specs/2026-12-04-console-preparation-design.md` (§4, decisions 86, 91, 93; decisions 74 and 80 of the lot 3 design stand). First of three pull requests, branch `agent/console-protocol`, from `origin/main`.

## Global Constraints

- Commit messages conventional and in French; code comments in French; messages of a `ConnectorError` in English.
- **Every field is required in a result** (decision 74); a value the manager does not have is `null`.
- **A base in use is read without a change by hand** (decision 80). A record from before gives: request `context`, `answeredAt`, `answeredBy` `null`, `revision` 0 without an answer and 1 with one; comment `gesture` and `by` `null`; no preparation; no version.
- **A developer's request is answered once.** Only a request whose `subtask` is `null` takes a new answer, which replaces the old one.
- **Every time is the manager's** (decision 93): `at`, `answeredAt`, a version's `at` and `approvedAt`, the preparation's times.
- **A name is a label** (decision 91): one line, no control character, 64 bytes at most; never an `author`.
- Nothing of the engine, the channel verbs or the commands. Consumers of a changed type only narrow it.
- Tests stay light: one nominal case per operation, the refusals that protect a choice (replacing a developer's answer, approving a version that does not exist), the reading of a base from before. No sweep.

## Choices left to the builder (to note in the pull request)

1. **The answer of a request stays where it was**: `requests/<n>.answer.md`, the raw text, which a human may still write by hand (`docs/tickets.md`). Its revision, time and label go beside it in `requests/<n>.answered.md`, a header only (`revision`, `at`, `by`). Without that file, an answer is revision 1 with `answeredAt` and `answeredBy` `null`. A replacement writes the answer, then the header.
2. **`preparation.md`**: a header only: `phase`, `at`, `opened-by`, `interview-ended`, `pilot-read`, `pilot-wrote`.
3. **`revisions/<file>-<n>.md`**: a header (`revision`, `at`, then `approved` and `by` once approved), a blank line, the note on one line, a blank line, then the text of a spec, or the items of a split. Each item opens with a line `=== item <k>`, then its header (`repository`, `title`, one `cover` line per point it covers), a blank line and its text. A line of a text that starts with `=== item ` (after any backslashes) is written with one more leading backslash, and read back with one less: every text comes back to the byte.
4. **Bounds the spec does not name**, at the protocol: a note is one line, not empty; a `covers` line is one line, not empty; a split has at least one item; `context` is one line or `null`; a gesture is `^[A-Za-z0-9._-]{1,64}$`. Byte bounds stay the channel's (next pull request), as for the other records.
5. **`setPreparation` creates the record only with a `phase`**; a first call without one is refused. `pilotRead: false` and `pilotWrote: false` change nothing.
6. **`approveRevision` approves a version once**: a second approval is refused and the first stays, as `closeRun`. Which version may be approved (the last one) is the engine's rule.
7. **A gesture is not unique in the manager**: the engine looks for it before it adds.

## Review Focus

1. **A base from before**: a request with an answer and no `answered.md`, a comment without `gesture`/`by`, a ticket without `preparation.md` or `revisions/` (Task 5).
2. **The answer of a developer's request** after this change: still refused the second time, its first answer kept (Tasks 2, 5).
3. **A text that holds `=== item 1`, a final newline or none, a line `status: done`**, in a spec version and in a split item: read back to the byte (Task 4).
4. **A consumer that reads `request.subtask`** as a string (the orchestrator, the readings): it compiles and behaves as before, since no request without a sub-task exists until the engine (Task 1).

---

### Task 1: The records and the operations

**Files:**
- Modify: `cli/lib/tickets/model.ts`, `cli/lib/tickets/connector.ts`, `cli/lib/tickets/protocol.ts`, and the consumers `tsc` names
- Test: `tests/tickets-protocol.test.ts`

**Interfaces — Produces:**
- `PREPARATION_PHASES = ["interview", "spec-writing", "spec-review", "splitting", "split-review", "launched"]`; `Preparation = {ticket, phase, at, openedBy, interviewEndedAt, pilotReadAt, pilotWroteAt}`.
- `REVISION_FILES = ["spec", "split"]`; `SplitItem = {repository, title, text, covers: string[]}`; `Revision = {ticket, file, revision, text, items, note, at, approvedAt, approvedBy}`.
- `Request` gains `context`, `revision`, `answeredAt`, `answeredBy`; `subtask: string | null`.
- `CommentKind` gains `detail`, `message`, `change-request`; `Comment` gains `gesture`, `by`.
- `isLabel`, `isGesture`; `parsePreparation`, `parseRevision`.
- `Connector`: `getPreparation({ticket})`, `setPreparation({ticket, phase?, openedBy?, interviewEnded?, pilotRead?, pilotWrote?})`, `addRevision({ticket, file, text?, items?, note})`, `listRevisions({ticket})`, `approveRevision({ticket, file, revision, by?})`; `openRequest` takes `context?` and `subtask?`; `answerRequest` takes `by?`; `addComment` takes `gesture?` and `by?`.
- `OPS.length === 24` (23 operations and `briefWritten`).

- [ ] **Step 1: Write the failing test**: `OPS` holds the five operations; `getPreparation` through `execAdapter` refuses a result with a phase outside the vocabulary and accepts `null`.
- [ ] **Step 2: Run** `node --test tests/tickets-protocol.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types, parsers and table; narrow the consumers `npm run check` names.
- [ ] **Step 4: Run** the test and `npm run check`. Expected: PASS (the base does not implement the operations yet: `check` fails only there until Task 3, so Tasks 1 to 4 commit together if needed).
- [ ] **Step 5: Commit** `feat: le protocole des adaptateurs gagne la préparation, les versions, les questions du Pilote et les textes de l'humain`.

### Task 2: Requests and comments in the Markdown base

**Files:**
- Modify: `cli/lib/tickets/markdown-base.ts`
- Test: `tests/tickets-markdown-base.test.ts`, conformance (Task 5)

- [ ] **Step 1: Write the failing cases** (conformance): a request without a sub-task, with its `context`, answered twice (revision 2, the second text, `answeredBy`); a developer's request answered twice is refused, revision 1 and its first answer kept; a comment `human`, `message`, with `gesture` and `by`, read back.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**: `context`, `subtask` empty for `null`; `answered.md`; the three kinds and the two header lines.
- [ ] **Step 4: Run.** Expected: PASS.

### Task 3: The preparation in the Markdown base

- [ ] **Step 1: Failing case**: `getPreparation` is `null`; `setPreparation` without a phase is refused; with `interview` and `openedBy` it creates; `interviewEnded: true` stamps, `false` clears; `pilotRead` stamps `pilotReadAt`; a new phase moves `at`, the same phase does not.
- [ ] **Step 2–4:** run, implement `preparation.md`, run.

### Task 4: The versions in the Markdown base

- [ ] **Step 1: Failing cases**: `addRevision` numbers a spec 1, 2 and a split 1 apart; text and items come back to the byte (`TRICKY`, a text holding `=== item 1`); a spec with `items` or a split with `text` is refused, so is an item in a repository the ticket does not list; `approveRevision` stamps `approvedAt` and `approvedBy`, a second approval and a version that does not exist are refused.
- [ ] **Step 2–4:** run, implement `revisions/`, run.
- [ ] **Step 5: Commit** `feat: la base Markdown garde la préparation, les versions et les questions du Pilote`.

### Task 5: A base from before, the conformance suite, the docs

**Files:**
- Modify: `tests/lib/connector-conformance.ts`, `tests/tickets-markdown-base.test.ts`, `docs/connector.md`

- [ ] **Step 1:** The old-base test (lot 3's) gains a request answered by hand and a comment from before: their new fields as the Global Constraints say; `getPreparation` `null`, `listRevisions` `[]`.
- [ ] **Step 2:** The conformance list of unknown things and of the vocabulary gains the new operations.
- [ ] **Step 3:** `docs/connector.md`: twenty-three operations, the Preparation and Version records, the new fields, the invariants (a developer's request answered once; a question's answer replaced; a version approved once), `human` among the authors forge writes as, the compatibility note.
- [ ] **Step 4: Run** `npm test`, `npm run check`, `FORGE_INTEGRATION=1 npm run test:integration` on the published head.
- [ ] **Step 5: Commit** `docs: le protocole des adaptateurs à vingt-trois opérations`.
