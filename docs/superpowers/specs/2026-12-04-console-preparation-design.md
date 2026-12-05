# Preparing a ticket from a screen — design

Lot 4 of la-fabrique-ai/runtime#240, as the maintainer and the console's
author settled it on 2026-12-04. Follows the ticket-driven forge design, the
connector (`docs/connector.md`) and the connector facts design (lot 3).
Decisions are numbered after the earlier designs'.

## 1. Intent

A person prepares a ticket on a screen, without reading a terminal: the Pilot
works behind, and the screen shows its questions, its spec and its split as
objects. Today the preparation is a conversation in the Pilot's terminal: its
questions, the answers and the agreement on the spec are sentences the runtime
never sees. The runtime knows the result only (three mission files and a
status), so a screen has nothing to show before the launch and nothing to act
with.

**Why now.** The console is given to people who are not at ease in a terminal.
Lots 1 to 3 cover a ticket once launched; this one covers what comes before.

**Goals.**

- The Pilot's questions, each with a line of context and a proposed answer,
  are records a screen lists and answers one by one.
- The spec and the split have numbered versions; the human approves one
  version, or asks for a change.
- The runtime, not the Pilot, holds the order of the steps: nothing is split
  from a spec that is not approved, nothing is launched from a split that is
  not approved.
- A screen knows whether the Pilot works or waits for the human, and since
  when.
- Every gesture of the screen names what it aims at and can be sent twice
  without harm.

**Non-goals.**

- Creating a ticket from the screen (`forge ticket new`): the next lot. A
  ticket still comes from a brief or from the ticket manager.
- Importing a brief, a review or a brief change from the screen: they stay a
  conversation with the Pilot in its terminal.
- The provenance of each passage of a spec, estimates in minutes, a
  "sensitive" flag, parallel lanes, a choice of team.
- A stream of changes: the screen asks again every few seconds.
- Accounts and rights.
- A Pilot session per ticket: the Pilot stays one session (decision 85).
- Making the gestures already delivered (`forge cancel`, `forge retry`)
  replayable: a ticket of its own.

**Anti-goals.** Nothing a screen sends is typed into a session. No text of the
Pilot's terminal reaches a screen. A ticket prepared in the terminal behaves
exactly as today.

## 2. Approaches

- **A, chosen: everything in the ticket, through the connector.** Questions,
  versions, agreements, messages are data of the ticket; the protocol grows.
  The Pilot writes them through its channel, the human through the reserved
  channel. Costs the most, and is the only one that holds with a ticket
  manager other than the Markdown base.
- **B: the preparation in the orchestrator's state.** No protocol change,
  delivered sooner. Refused: data of a ticket outside its manager breaks
  decision 73, and no adapter exists yet, so growing the protocol breaks
  nothing today while B would have to be undone.
- **C: marked blocks read from the Pilot's terminal.** Refused: the screen
  would depend on the Pilot marking its blocks, and the console's author
  wants no terminal text.

## 3. Two ways to prepare a ticket

**Decision 84: a way per ticket, chosen when it is opened.** `forge pilot
<ticket>` opens it in the terminal, as today: nothing of this design applies
to it, and every gesture of section 6 is refused on it. `forge prepare
<ticket>` opens it for the screen: the ticket gets a **preparation** (section
4), and from then to its launch the screen leads. On such a ticket, `forge
pilot <ticket>` is refused, and so are the Pilot's `open`, `write-mission`,
`create-stack` and `answer-request` verbs: the Pilot reaches it by the verbs
of section 5 only. Its terminal stays readable by whoever wants it; nobody
answers there.

Once launched (status `dev` and after), a ticket prepared on the screen is a
ticket like any other: review, fixes and brief changes go through the Pilot's
terminal and its existing verbs, `write-mission` included.

**Decision 85: one Pilot session.** The Pilot stays the `agent` session of the
control. It may hold several preparations at once: every fact of a preparation
is in the ticket, each wake-up names its ticket, and the Pilot reads the
ticket's state before it acts. A session started fresh picks a preparation up
from the ticket alone.

## 4. What the ticket manager keeps

All required in a result, a value the manager does not have being `null`
(decision 74 stands). The protocol goes from eighteen operations to
twenty-three.

**The preparation**, a record per ticket, absent for a ticket prepared in the
terminal: `{ticket, phase, at, openedBy, interviewEndedAt, pilotReadAt,
pilotWroteAt}`.

- `phase`: `interview`, `spec-writing`, `spec-review`, `splitting`,
  `split-review`, `launched`.
- `at`: when it entered this phase.
- `interviewEndedAt`: when the Pilot last said it has no more questions,
  `null` otherwise.
- `openedBy`: the name given with `forge prepare`, or `null`.
- `pilotReadAt`: when the Pilot last read the ticket by `inbox`; `pilotWroteAt`:
  when it last wrote on it by another verb of section 5. `null` before the
  first.

Two operations: `getPreparation {ticket}` (the record, or `null`) and
`setPreparation {ticket, phase?, openedBy?, interviewEnded?, pilotRead?,
pilotWrote?}` (creates it at its first call). The last three are booleans:
the manager stamps the time (`interviewEnded: false` clears it), and stamps
`at` when `phase` changes.

**Decision 93: every time compared is the manager's.** A request's `at` and
`answeredAt`, a comment's `at`, a version's `at` and the times of the
preparation all come from the manager's clock, so the rule of decision 92
never compares two clocks.

**A request** changes: `subtask` may be `null` (a question of the Pilot about
the ticket), and it gains `context` (one line saying why it is asked, `null`
for a developer's request), `revision` (0 while it has no answer, one more at
each answer), `answeredAt` and `answeredBy` (`null` while it has no answer).
`openRequest` takes `context` and an optional `subtask`. `answerRequest` takes
`by` and now accepts a request that already has an answer when its `subtask`
is `null`: the answer is replaced. A developer's request is still answered
once.

**A version** of the spec or of the split, a new record: `{ticket, file,
revision, text, items, note, at, approvedAt, approvedBy}`.

- `file`: `spec` or `split`. `revision`: 1, 2, … per file.
- `text`: the Markdown of a spec; `null` for a split.
- `items`: the sub-tasks of a split, in the order of the stack, each
  `{repository, title, text, covers}` (`covers`: the points of the spec it
  covers, a list of lines); `null` for a spec.
- `note`: the Pilot's one or two sentences on this version: what it is written
  from, or what changed and what it costs.

Three operations: `addRevision {ticket, file, text?, items?, note}` (the
manager numbers it), `listRevisions {ticket}` (all, by file then revision) and
`approveRevision {ticket, file, revision, by}`.

**A comment** gains `gesture` (the identifier the screen gave, or `null`),
`by` (the name the screen gave, or `null`) and three kinds: `detail` (a precision the human adds to the ticket), `message`
(something the human tells the Pilot) and `change-request` (a change asked on
a version; its text starts with a line forge writes, `[forge change] <file>
<revision>`). `addComment` takes `gesture` and `by`. Their `author` is `human`:
`author` stays a role the code trusts (`orchestrator`, `pilot`, `peer`, an
executor), never a label a screen gave.

**Decision 86: the human's texts are comments.** A precision, a message and a
change request are things said about a ticket at a time by an author: the
record exists. A new record for each would repeat it.

**The Markdown base** (decision 80 stands: a base in use is read without a
change by hand): `preparation.md`, a header and no text; `revisions/<file>-<n>.md`,
a header (and `approved:`, `by:` once approved), the note, then the text of a
spec or one section per item of a split; the new fields of a request and of a
comment as header lines, absent in a record from before (`context`, `answeredAt`,
`answeredBy`, `gesture`, `by`: `null`; `revision`: 0 without an answer, 1 with one).
The exact layout is the builder's; it must stay readable and editable by hand.

## 5. The Pilot's verbs

On the Pilot's channel, for a ticket that has a preparation only; each refused
outside its phase, with the phase in the message. `inbox` stamps
`pilotReadAt`, every other one `pilotWroteAt`.

| Verb | Phase | What it does |
|---|---|---|
| `inbox {id}` | any | Reads: the phase, the request and its precisions, every question with its answer, what the human wrote since the `pilotReadAt` of before (answers, messages, change requests, precisions), the last version of each file. |
| `ask {id, questions}` | `interview` | Opens one request per question, `{text, context, recommended}`, all three required: a proposal is a complete answer. A list may be empty: "this changes nothing". Clears `interviewEndedAt` when it opens at least one. |
| `end-interview {id}` | `interview` | Sets `interviewEndedAt`. Refused while a question it asked has no answer. |
| `propose-spec {id, text, note}` | `spec-writing` | Adds a version of the spec; the phase becomes `spec-review`. |
| `ack {id}` | any before `launched` | "I read it, it changes nothing": the only writing verb of the review phases, where a message of the human may need no new version. |
| `propose-split {id, subtasks, note}` | `splitting` | Adds a version of the split, each sub-task `{repository, title, text, covers}` checked as `create-stack` checks its own (repository declared, title of one line, bounds); the phase becomes `split-review`. |

The Pilot ends every turn on such a ticket with one of the five writing verbs:
a screen shows it as working until one arrives. A change request it does not
understand still gets a version: its note says what it understood. A new skill, `prepare`, says
so, and how to interview (read the project first, one decision per question,
ask what the repository cannot answer, send the questions nothing depends on,
then those the answers open), how to write a spec and a split for a reader who
is not a developer, and that a written answer is the answer: if it is unclear,
the Pilot asks a new question (the console's author, question 2).

## 6. The human's gestures

Each is a command of the dev machine with `--json`, through a verb of the
reserved channel of the same name. `--by <name>` on each: a free label of one
line, 64 bytes at most, kept with what the gesture writes and never checked
(decision 91).

| Command | Phase | What it does |
|---|---|---|
| `forge prepare <ticket>` | ticket `todo` | Sets it to `spec`, creates the preparation in `interview`. Brings the Pilot's clones up to date from the host's mirrors, without reaching the origin (decision 94). |
| `forge ticket note <ticket> --body-file <f> --gesture <id>` | ticket `todo`, or any phase before `launched` | Adds a `detail` comment. |
| `forge answer <ticket> <n> (--accept \| --body-file <f>) --revision <r>` | `interview` | Answers a question of the Pilot: its proposal as it stands, or a text. `--revision` is the request's `revision` the screen saw. |
| `forge tell <ticket> --body-file <f> --gesture <id>` | any before `launched` | Adds a `message` comment. |
| `forge spec request <ticket>` | `interview` | Asks for the spec: refused unless the interview is ended and every question has an answer. Writes the `answers` mission file from the questions and their answers; the phase becomes `spec-writing`. From here the answers are fixed. |
| `forge request-change <ticket> <spec\|split> --revision <r> --body-file <f> --gesture <id>` | `spec-review`, `split-review`; for the spec, `splitting` and `split-review` too | Adds a `change-request` comment on the last version; the phase goes back to `spec-writing` or `splitting`. A change asked on an approved spec reopens it: its next version is to approve again, and so is a split after it. |
| `forge approve <ticket> <spec\|split> --revision <r>` | `spec-review`, `split-review` | Approves the last version. A spec: writes the `spec` mission file from it; the phase becomes `splitting`. A split: writes the `split` mission file, creates the stack as `create-stack` does and sets the ticket to `dev`; the phase becomes `launched`. |

`forge answer` on a developer's request is unchanged (`--revision` and
`--accept` are refused there).

**Decision 87: approving the split is launching.** One gesture; the runtime
has no "approved, not launched" state and this design adds none.

**Decision 88: the runtime creates the stack, from the version approved.**
Never the Pilot, and never from a text read back: the items the human saw are
the sub-tasks created. `covers` is kept in the version and goes into the
`split` mission file; a sub-task record does not carry it.

**Decision 89: a gesture aims at a state.** Every gesture that names a version
(`--revision`) is refused when it is not the current one, with the code
`stale` and the current one in the diagnostic. The same gesture received again
after it was applied is not an error: it answers as a success, with `"already":
true` and the current state. The cases:

- `prepare` on a ticket already in preparation; `spec request` in
  `spec-writing` or later; `approve` of the last version, already approved
  (an approved version that is no longer the last, the spec reopened by a
  change, is `stale`: the screen must read it again);
- `answer` whose text (or the proposal, for `--accept`) is the current answer
  and whose `--revision` is the current one minus one.

A gesture that adds (`ticket note`, `tell`, `request-change`) carries
`--gesture <id>`, 1 to 64 characters of `[A-Za-z0-9._-]`, given by the screen:
when a comment of the ticket already carries it, nothing is added and the
answer is `"already": true`. A gesture in the wrong phase that is none of
these is refused with the code `phase`. Both codes join the list of the
diagnostic on standard error.

**Decision 90: the human's gesture wakes the Pilot, by a fixed line.** After a
gesture the Pilot must act on, the command of the host writes one line in the
Pilot's session, as `forge comments` does: the ticket's identifier and
nothing of what the human wrote (`[forge] <ticket>: the human acted; read it
with forge-team inbox <ticket>`). Decision 31 stands: only a gesture of the
human writes there, never the orchestrator. The session is started if it is
dead. A replayed gesture writes the line again when the Pilot still owes
something: `inbox` reads a state, so twice is harmless. `ticket note` on a
`todo` ticket wakes nobody.

**Decision 91: the name is a label.** The console gives the name from its
settings; the runtime keeps it where the record has a place for it
(`openedBy`, `answeredBy`, `approvedBy`, a comment's `by`) and proves nothing
by it. It never becomes an `author`.

**Decision 94: a screen never needs the human's key.** `forge pilot` refreshes
the host's mirrors with the forwarded SSH agent, which may ask for a touch.
`forge prepare` does not: it updates the Pilot's clones from the mirrors as
they are. The mirrors are kept fresh by a repository's deploy key or by
`forge sync`. A wake-up that restarts a dead session updates the clones the
same way.

## 7. What a screen reads

Additive in version 1 of `docs/reading.md`.

`forge ticket <id> --json` gains `preparation`: `null` for a ticket prepared
in the terminal, else

```json
{"phase": "spec-review", "since": "2026-12-04T09:12:00.000Z",
 "interviewEnded": true,
 "pilot": {"state": "waiting", "on": null, "since": "2026-12-04T09:12:00.000Z"},
 "spec": {"revisions": [{"revision": 1, "writtenAt": "…", "note": "…", "approvedAt": null, "approvedBy": null}],
          "text": "…"},
 "split": {"revisions": [], "items": null}}
```

`text` and `items` are those of the last version. `forge ticket <id> revision
<spec|split> <n> --json` reads another one whole. Comments gain the three
kinds, `gesture` and `by`.

**Decision 95: the Pilot's questions are not in `requests`.** In the manager
they are requests whose `subtask` is `null`; in the reading they are
`preparation.questions`, each `{id, text, context, recommended, answer,
revision, at, answeredAt, answeredBy}`, and `requests` keeps the developers'
only, unchanged. A reader of version 1 written before this lot refuses a
request without a sub-task: a field that changes type is not an addition.
`waiting` counts the developers' requests only, as before.

**Decision 92: who owes the next step is computed, never told by a session.**
`pilot.state` is `working` when the Pilot owes it, `waiting` when the human
does:

- in any phase before `launched`, the Pilot owes it when the human wrote on
  the ticket (an answer, a message, a precision, a change request) after
  `pilotReadAt`, or when it read after it last wrote (`pilotReadAt` later than
  `pilotWroteAt`): something written while it works is still owed, and the
  gesture that wrote it woke it again;
- `interview`: also when the interview is not ended and no question of its
  own is without an answer;
- `spec-writing`, `splitting`: the Pilot;
- `spec-review`, `split-review`: otherwise the human;
- `launched`: nobody (`state`: `waiting`, `since`: the launch).

`on` is `questions`, `spec` or `split` when it works, `null` otherwise.
`since` is the time of the step that made it so (the human's last write, or
the phase's `at`). A Pilot silent for ten minutes is `working` with an old
`since`: the screen says it and offers the terminal; the runtime restarts
nothing (the console's author, question 11).

`awaits`, in the list and the detail, gains four values, placed before
`answer` in its order: `question` (a question of the Pilot without an
answer), `spec-request` (interview ended, every question answered),
`spec-approval` and `split-approval`. They are new values of an existing
field: the builder checks that the reader of the dev machine shows a value it
does not know instead of refusing the ticket. `waitingSince` is the time the ticket came to wait: the `at` of the oldest
question without an answer; `interviewEndedAt` or the last answer, whichever
is later; the `at` of the version to approve. The list also
gains `preparing` (the phase, or `null`) and `pilot` (as above).

## 8. Security

- The human's text reaches the Pilot as data read through its channel, never
  typed in its session; the line that wakes it carries a ticket identifier
  only.
- Nothing a developer writes enters a preparation: these verbs are the Pilot's
  and the human's.
- The reserved channel stays the only way a status changes from the machine;
  its socket, its user and its mode do not change.
- Every text is bounded as the channel's texts are; a title, a `covers` line
  and a name are one line without control characters.
- The Pilot cannot approve: `approve`, `request-change`, `spec request` and
  `answer` exist on the reserved channel only.

## 9. Delivery

Three pull requests, as lot 3:

1. **The protocol**: the records, the five operations, the Markdown base,
   `docs/connector.md`, the conformance suite.
2. **The engine**: the Pilot's verbs, the reserved verbs, the phases, the
   `prepare` skill, the refusals of decision 84.
3. **The machine**: the commands, the readings, the diagnostic codes,
   `docs/reading.md`, `docs/commands.md`, `docs/tickets.md`.

Left to the builder: the layout of the Markdown files, the wording of
messages, the bounds not named here (taken from the channel's), the tests
(light, as the project asks: the phase refusals, one replay of each kind, the
stale version, a nominal preparation from `prepare` to `launched`).
