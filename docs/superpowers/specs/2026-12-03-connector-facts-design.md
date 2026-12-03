# What a ticket's manager keeps: dates, titles, runs — design

Lot 3 of la-fabrique-ai/runtime#240, as the maintainer settled it on
2026-12-03. Follows the ticket-driven forge design and its connector
(`docs/connector.md`). Decisions are numbered after the earlier designs'.

## 1. Intent

A console shows, for each ticket, since when it changed and since when it
waits for the human; for each sub-task, a title and who worked on it, when,
and how it ended; for each comment, the sub-task it is about. Today the console
guesses: it takes a sub-task's first line of text for a title and times it saw
things itself, and the runtime reads a comment's sub-task back from its text.

**The principle** (decision 73). The console talks to the runtime only, and the
runtime to the connector. What describes a ticket is kept in the ticket's
manager, so it goes through the adapters' protocol. Only what holds while the
host runs (the orchestrator's problems, the host's mirrors) stays in the
runtime.

## 2. The protocol gains five things

All required in a result, like every other field (decision 74): no adapter
exists outside this repository, and the rule "every field is required" stays.
A value the manager does not have is `null`.

1. **`updatedAt` on a ticket**: the time of its last change, as the manager
   says it (ISO 8601).
2. **`at` on a request**: when it was opened.
3. **`subtask` on a comment**: the sub-task it is about, or `null`.
   `addComment` takes it; the orchestrator gives it when it writes a comment.
4. **`title` on a sub-task**: one line. `createSubtask` takes it. The Pilot
   writes it when it splits a ticket (the `split` skill, the `create-stack`
   verb) and when it creates fixes (the `review` and `brief-change` skills, the
   `create-fixes` verb).
5. **A run of a sub-task**, a new record: `{id, ticket, subtask, executor,
   kind, startedAt, endedAt, outcome}`. `kind` is `dev`, `rebase` or `qa`;
   `outcome` is `done`, `released` or `asked`, `null` with `endedAt` while the
   run is open. Three operations: `openRun` and `closeRun`, which the
   orchestrator calls, and `listRuns`, which reads them.

The protocol goes from fifteen operations to eighteen (and `briefWritten`,
optional).

## 3. Decisions

**Decision 75: "run".** "Mission" already names the mission files in the
protocol (`readMission`, `writeMission`); a run is one executor's work on one
sub-task, from the assign to its end.

**Decision 76: a read operation for runs.** The maintainer named two
operations, opening and closing. Reading them needs a third, `listRuns
{ticket}`, all the runs of the ticket by id: one call per ticket detail, as
`listRequests`. Runs are not carried on the sub-task record: `listSubtasks`
is read at every orchestrator turn, runs only by a reading.

**Decision 77: when a run opens and closes.** The orchestrator opens a run once
the host accepted the assign (never for a refused one), and closes it:

- `done` when the executor's `done` event is handled (a QA's verdict included);
- `asked` when its `ask` event is handled: the work is handed back, the
  sub-task goes back to `ready`;
- `released` when the orchestrator releases the executor for any other
  reason: a lost session it takes back, a ticket cancelled, a mission no
  longer to do, a session lost while a question waits.

It closes the open runs of that executor on that ticket (of that sub-task, for
a done or an ask): an event replayed finds none and does nothing. A failure to
open or close a run is one of the orchestrator's problems, never a reason to
hold a mission back: a run is a record, the mission is the work.

What the orchestrator does not do itself it finds afterwards. A release by the
human (`forge team release`) leaves a sub-task `in-dev` that nobody holds: the
orchestrator sets it back to `ready`, as before, and closes its open run
`released`. An executor holds one mission at a time, and a sub-task has one
mission at a time: before a new run, the run its executor left open on the
ticket and any run left open on its sub-task (a QA released by the human and
taken again by another executor) close `released`. An assign the host
accepted but whose answer was lost opens its run at the next turn, when the
orchestrator finds the sub-task held (a crash between the assign and the
run's opening leaves the mission without a run).

**Decision 78: titles nobody wrote.** A fix the orchestrator creates from a QA
defect gets a title forge writes, never the defect's text: the QA is a
developer, and nothing a developer writes becomes a value the console reads as
a fact. `Fix of T-3.2: <its title>` (or `Fix of T-3.2` when that sub-task has
no title); a defect of the whole ticket, `Fix of T-3`.

**Decision 79: the comment's sub-task comes from the orchestrator.** A
developer's report: the sub-task it hands in. The QA's report and the verdict:
the sub-task the QA tested (the top of the stack, from the host's record of the
mission, never from the report). A rebase note: the sub-task sent back. A merge
note on one sub-task: that one; on several, `null`. A member's comment: the
sub-task of its pull request, which `forge comments` names. The Pilot's notes
and a brief change: `null`. The `[forge report]` first line of a developer's
report stays for the human; nothing reads it back (the reading of #243 goes in
the next pull request).

## 4. The Markdown base

A base already in use is read without any change by hand (decision 80).

| New field | Kept as | A record from before |
|---|---|---|
| `updatedAt` | the latest modification time of the ticket's files (`ticket.md`, the mission files, sub-tasks, requests, answers, comments, runs) | the same: every file has one |
| request `at` | an `at:` header line, written by `openRequest` | the modification time of its file: the base writes a request's file once, at its opening, and never again (the answer is a file of its own) |
| sub-task `title` | a `title:` header line | `null`: its first line of text is the Pilot's text, not a title, and passing it off as one is what this lot ends |
| comment `subtask` | a `subtask:` header line | `null`, as a comment about the whole ticket |
| runs | `runs/<n>.md`, a header and no text | none: a sub-task worked on before has no run |

A modification time, not a header line, for `updatedAt`: a change by hand in
the folder is a change of the ticket, and an older ticket has it too. A clone
or a copy of the base resets it; the base is a folder of the host, which
neither does.

## 5. Out of this design

The JSON readings (`updatedAt`, `waitingSince`, a sub-task's `title` and runs,
a comment's `subtask` read from the connector) and the removal of
`comment-subtasks.ts` come in the next pull request (section 6). The codes of the
orchestrator's problems and the diagnostic on standard error are in their own
pull request.

## 6. The readings (the second pull request)

**Decision 81: `waitingSince` from times forge wrote.** By `awaits`: the
`at` of the oldest open request; the `at` of the last QA verdict that sent
the ticket to `human-review` (`to human review` or `held for the human`);
for `merge`, the `at` of a note the orchestrator now writes when `shipped`
moves the ticket to `pr-review` (`[forge ship] <n> pull requests`, author
`orchestrator`, sub-task `null`), since nothing kept the time of the
shipping. Either counts only when it is forge's last step on the ticket (a
verdict or a shipping): a ticket set to `human-review` or `pr-review` by hand
after a later step, or shipped before the note, has `null`, never a time
guessed from another one (`updatedAt` included). The note is written once: a
`shipped` sent again finds it as the last step. Dates compare by their value,
and one that is not a date gives `null`.

**Decision 82: the detail gains `awaits` too.** `waitingSince` reads through
`awaits`; the detail had `held` but not `awaits`, which it now gives by the
same rule as the list.

**Decision 83: a sub-task's runs in the detail** are `{id, executor, kind,
startedAt, endedAt, outcome}`, oldest first: the ticket and the sub-task are
those of the element holding them. A control older than the host (between
`forge update` and `forge team up`) gives no runs, no titles and no
`updatedAt`: `[]`, `null` and `null`.
