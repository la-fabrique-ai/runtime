# A ticket's life

## Write tickets

Tickets come from your briefs, made with the Pilot (see
[Working with briefs](briefs.md)): you write no file. This section is the
format of a ticket, for reading the base or fixing a ticket by hand.

The ticket base is a folder on the host (`project.tickets.base`), mounted into
the control container. It is plain Markdown: one folder per ticket, named by
its id (`<prefix>-<n>`, such as `T-1`), with a `ticket.md` and one file per
sub-task under `subtasks/`. Each file is a header of `key: value` lines
between two `---` lines, then the text:

```
T-1/ticket.md
---
id: T-1
title: Reject an empty password
status: dev
priority: 2
repositories: web:main
---
The login form accepts an empty password. …

T-1/subtasks/1.md
---
id: T-1.1
repository: web
position: 1
rank: 1
status: ready
kind: implementation
fixes:
reason:
branch:
pr:
title: Refuse an empty password
---
Refuse an empty password in the form's validation, with a test.
```

The header opens on the file's first line, `---`, and closes on the next
`---` line; the text after it is kept byte for byte. A key ends at the first
`: `, a value is the rest of the line as it is, with no quoting, and a key
never comes twice. This is the format Le Studio exchanges too
([the Studio's lines](#studio-provenance)).

A base written before this format holds files without the two `---` lines: the
header from the first line to the first blank line, then the text. forge still
reads them, and rewrites a file in the new form only when it next writes it (a
status, a sub-task handed in): nothing is rewritten in bulk, since a ticket's
date is the date of its files. **An older forge cannot read a file in the new
form**: see [the upgrade note](updating.md#ticket-files-take-the-studios-exchange-format).

A ticket's `status` is one of `todo`, `spec`, `dev`, `qa`, `human-review`,
`pr-review`, `done`, `cancelled`; `priority` goes from 1 (most urgent) to 4,
0 for none; `repositories` lists `<repository>:<base branch>`. A sub-task's
`status` is `ready`, `in-dev` or `done`; `position` is its place in its
repository's stack, `rank` its place in the ticket; `title` is the one line
that names it in lists, written by the Pilot (empty for a sub-task written
before titles). The orchestrator also keeps, in the ticket's folder, its
requests (`requests/`), its comments (`comments/`, each with the sub-task it
is about) and the **runs** of its sub-tasks (`runs/`): which executor worked
on which sub-task, when, and how it ended (`done`, `released`, `asked`).

The orchestrator looks at the tickets in `dev`, most urgent first. For each, it
takes the sub-task of lowest `rank` that is not `done`; when that one is
`ready` and an executor is free, it sets it `in-dev` and hands it to the
executor as a **mission**: a fresh Claude Code session in the repository's
clone, on a branch `agent/<sub-task>` (`agent/T-1.1`). The first sub-task of a
repository starts from the ticket's base branch (`origin/main`, or the
repository's own default branch: a ticket made without a base gets it); the next one
is stacked on the branch of the one before it (`agent/T-1.1`). The executor
commits, has its branch reviewed by a sub-agent, then runs `forge-team done`:
the host checks that the branch has commits beyond its base, copies it to the
agents' mirror and records it; the orchestrator sets the sub-task `done`,
frees the executor, and moves on. When every sub-task of the ticket is `done`,
the ticket goes to `qa` (see QA below). Several tickets advance in parallel,
one executor each. A ticket lists one repository for now: one with several
gets no QA. Once you have reviewed it, a ticket is shipped as a whole: see
[Get the work back](#get-the-work-back).

### Studio provenance

A ticket imported from Le Studio carries `studio-` lines in the header of
`ticket.md`. `studio-origin` is the canonical HTTPS origin, written by forge
from its configuration; the others are copied from the header the Studio
returns for the task, at every pass: `studio-id` the stable item UUID,
`studio-backlog` and `studio-key` the readable keys, then what the Studio says
of the task (`studio-sprint`, `studio-sprint-state`, `studio-rank`,
`studio-type`, `studio-kind`, `studio-title`, `studio-status`,
`studio-priority`, `studio-parent`, `studio-assignee`, `studio-estimate`,
`studio-start`, `studio-due`, `studio-labels`, `studio-updated`, and any
`studio-` line a newer Studio adds; a line with nothing to say is empty). The origin and UUID together identify the task across token rotations
and item renames. A local ticket sent to the Studio gets its lines once its
task is created; until then, its creation command waits in the hidden
`.studio-exports/<sha256-of-origin>/<ticket>.json`.

The `studio-` lines are a reflection of the Studio: forge never copies a line
whose key does not start with `studio-`, and the ticket's own `title`,
`priority`, `status` and text are forge's copy, taken once at the import and
never overwritten afterwards. `forge-team ticket <id>` shows the Pilot both
(`studio:` and `in the Studio:` lines), so that a task renamed or re-prioritised
in the Studio after the import is visible; an executor's mission says nothing
of them. Do not edit a `studio-` line by hand: the next pass puts back what
the Studio says. A pass that only changes `studio-` lines keeps the date of
`ticket.md`: the ticket itself has not changed, and its date (the date of its
files) does not move.

Renaming a backlog in Le Studio rewrites the keys but not the UUIDs. Runtime
does not follow the rename by itself and never adopts a task for a similar key:
it keeps what it could not send, says so in a problem, and resumes once the human
has fixed the backlog in the configuration (see
[a backlog renamed in Le Studio](project.md#a-backlog-renamed-in-le-studio)).

The hidden `.studio-imports/<sha256-of-origin>/<uuid>.md` receipt records the
allocated forge ticket ID and its initial document. Keep it with the ticket
base when copying or restoring a host. After an interrupted import, forge
can finish writing the ticket from the receipt even while Studio is offline.
When a restored base lacks receipts, forge uses the origin and UUID in each
ticket to rebuild its receipt with the local document and original ticket
number. A base containing tickets from another Studio origin suspends the
entire import until the configuration and base agree.
An interrupted or competing allocation can leave a gap in the ticket numbers.
Keep the hidden `.studio-outbox/` directory in the same backup as the ticket
files and import receipts. Stop the orchestrator or take a consistent filesystem
snapshot. The journal groups receipts by local ticket, Studio origin and task UUID.
Its directories inherit the ticket base's shared group access. Restoring newer
Markdown with an older journal can replay intermediate history or create new
markers for comments already delivered. Newer journal entries with older
Markdown can publish stale decisions or a stale closure. Reusing a request
number after restoration can suppress a new question under the old receipt.

**Before upgrading forge, copy the entire `.studio-outbox/` directory** with
the matching ticket files and import receipts. Stop the orchestrator or use
a consistent snapshot for this copy. Journal migration is one-way. An older
forge version cannot use the migrated journal.

Journal migration skips the prototype layout used by commit `0a339ab`. For
supported journals that predate text filtering, the first opening filters stored text
and runs SQLite `VACUUM` to remove old text from free pages. Journals that combined read and
write failures also have their pending attempt counts reset. New journals
start in the current format. Pre-upgrade backups contain their original bytes.

If a journal is corrupt, stop the orchestrator and save a copy of the affected journal and ticket files.
Restore a consistent backup, restart the orchestrator, and check `forge tickets` and the Studio task for gaps or repeats.

Runtime records an initially closed ticket silently. For an open ticket it can
publish only the phase and exchanges still on disk. A phase or answer
overwritten between passes can be missed. The publisher orders a phase change
by the ticket file's modification time and a manual answer without metadata
by its answer file's modification time. An observation between the answer text
write and its metadata write can see the new answer under the prior revision
and then publish it again under the new one.

Publication reads Markdown independently of forge writes. The initial
scan of the base and the reads for a single ticket are synchronous. A large
base or slow mount can delay missions and `forge tickets` beyond the time
budget checked between tickets.

[Configure the Studio bridge](project.md#import-tasks-from-le-studio)

## Follow your tickets

From your machine, with no session on the host:

```bash
forge                          # the loop: what waits for you, then every ticket, briefs and the Pilot
forge tickets                  # the tickets under way, and what waits for you (a ticket that waits for the Pilot says its rank)
forge ticket T-3               # one ticket whole: its briefs, sub-tasks, open requests, comments
forge ticket T-3 --spec        # one of its mission files (--answers, --split); a spec under review: its last version
forge briefs show shop         # a brief set's files; shop/<path> prints a text file
```

### Pause a ticket

"This ticket, not now": the human pauses a ticket at any stage (not one that is done or cancelled), by a gesture of the reserved channel (`pause-ticket`, with its author; the protocol verb is `ticket.pause`, the host command `forge team pause-ticket <ticket>`), and lifts the pause by another (`resume-ticket`, the verb `ticket.resume`). It is not the pause of an executor ([the difference](executors.md#pausing-an-executor-is-not-pausing-a-ticket)) and it is not a cancellation: the ticket keeps everything.

- The ticket carries a mark with its author and its time (a `parked` line of `ticket.md`; an optional operation of the connector, `setTicketParked`, see [the connector](connector.md)). An adapter that does not keep it refuses the gesture: no ticket is paused there.
- Nothing is handed out for it any more, at any place of the turn: no development, no fix, no QA, no replacement (by an agent, or by the program, which rewrites a branch with no agent), no examination of what arrived on its base, no check of the CI command, no alignment of delivered branches. Nothing automatic plays either: neither an approval option nor the launch option. A ticket whose sub-tasks are all done does not go to QA by itself.
- Its state is `you`, with the reason `paused`, before every other reason ([the states](stage-and-state.md)).
- The tickets that wait for a paused ticket go on waiting; their line says which ticket is paused (`parked: true` in `dependsOn`).
- **The missions under way are stopped**, by the same operation as a cancellation ([stopping a mission](executors.md#stopping-a-mission-t-132)): the agent has 60 seconds to commit, forge commits what is left in a work-in-progress commit, and the interim report is kept in the ticket. The sub-task goes back to `ready` and its executor is freed. The mark is written first, so nothing starts again during the delay; a stop the host refuses refuses the gesture, and sending it again stops what is left. A mission the gesture did not see is stopped by the next turn.
- **What continues while a ticket is paused**: your gestures are received (answer, approve, launch, comment, cancel). What the team returns during the 60 seconds is kept, and starts nothing: a QA verdict handed in counts, a `done` or a question is written down, and none of them lifts the pause. What forge learns from outside is noted (a pull request merged, a delivery). The Pilot may still file what it was preparing (a question, a version): it is kept, and nothing follows from it before the ticket resumes.
- **What lifts the pause**: `resume-ticket`, or a gesture that asks the ticket to go on: **launching** it, or **passing it now** ([the order of the queue](queue-order.md#pass-now-the-gesture-of-the-human)). Answering, approving and commenting do not lift it (an answer does not make the ticket start again). Nothing an agent returns lifts it. Launching and pausing at the same time: the gesture that arrives last wins (gestures on one ticket are taken one after the other).
- **Resuming**: the mark falls and the ticket is back in the queue at its rank (no new rank is given). A new mission starts from the commits and the interim report of the one that was stopped, as after any stop.
- **What the Pilot learns**: a fixed line in its terminal when its session runs (the ticket only, never a text an agent or you wrote); a Pilot that is stopped reads the mark in `forge-team inbox`.

From a laptop: `forge ticket <id> pause` and `forge ticket <id> resume` (capability `ticket.pause`, [commands](commands.md); the command sends the verbs `ticket.pause` and `ticket.resume` when the host lists them, and the host's command otherwise); on the host, `forge team pause-ticket <ticket>` and `forge team resume-ticket <ticket>`.

### Change the spec or the plan after the launch

Once a ticket has started (stages `development`, `qa`, `review`, `pull-request`), you can still change your mind: the gesture **Ask for a change** of the spec or of the plan (`ticket.request-change`, capability `ticket.change`; in the loop of `forge`, or `forge call ticket.request-change`), with your text, on the last version of the file. Before the launch the same gesture only works in review ([the preparation](preparation.md)).

- **The change is open.** The ticket carries a mark with its author, its time, the file and the version you saw (a `changing` line of `ticket.md`; an optional operation of the connector, `setTicketChanging`, see [the connector](connector.md)), and your text is kept on the ticket as a `change-request` comment. An adapter that does not keep the mark refuses the gesture. One change is open at a time: a second one is refused until the first is withdrawn.
- **It holds the transitions of the ticket, and stops nothing.** The missions under way finish normally (the cost is accepted: a mission may end on a text that is going to change, and its work be done again). While the change is open: no sub-task is handed out (development, fix, rebase), the QA does not start and no check of the CI command runs, the ticket does not go to QA or to review, no branch is replaced or aligned, no examination of what arrived on the base starts, nothing automatic plays, and **nothing is shipped** (`forge ship` is refused until you decide). The turn holds them at one place, with the same list that holds a ticket for an open question; what watches a mission under way (a lost session, a silent one) keeps working. [The pause of a ticket](#pause-a-ticket) is different: it stops the missions, so use it when you want everything to stop now. An executor whose mission ends is not kept for the ticket: it goes to another ticket.
- **A QA under way finishes.** Its verdict advances nothing while the change is open (no fix is created, the ticket does not enter review), its executor is freed, a note says so, and the QA starts again when the change is settled.
- **The ticket is "yours".** Its state is `you` with the reason `change` ([the states](stage-and-state.md)); its stage does not move, and it does not count in the time a ticket waits for you. A ticket that is already delivered (`pull-request`) stays delivered: the open change only holds what follows.
- **The Pilot is woken** (the fixed line, the ticket only) and deposits the new version with the verbs of the preparation, `propose-spec` and `propose-split`, which now accept a ticket that has started when a change is open on that file (a change of the spec lets it deposit both). The new version is added to the ticket and **nothing is approved or applied**: no mission file is written, the preparation stays `launched`, no option approves it. No agent in a mission is told that there is something new: a mission carries approved documents only.
- **You can withdraw your request** (`ticket.withdraw-change`, the loop of `forge`, `forge call ticket.withdraw-change`): the transitions resume at once and nothing else changes: no mission was stopped, and a version the Pilot already deposited stays in the ticket, not approved.

### A changed brief, at any stage

A [brief that changes](briefs.md) opens a change on the ticket (a mark with `file` `brief`; the same hold as above, the same state `you` with the reason `change`), whether the ticket has started or not, and stops no mission. You decide with `ticket.decide-brief` (capability `ticket.brief-change`): `continue` lifts the mark and the transitions resume; `change` is a request for a new version of the spec or of the plan, as above (the mark is replaced by that request, which you can also give with `ticket.request-change`); `cancel` cancels the ticket. While the brief waits, no version is approved after the launch, and before the launch the options approve and launch nothing; the Pilot can deposit a version only before the launch (on a launched ticket `propose-spec` and `propose-split` are refused while the mark is a brief's, and nothing is approved). A change already open (a request on the spec or the plan) is not replaced by a changed brief: a note is added. A brief sent again while a change of the brief is open **renews its time** (and its number): what follows is compared with the last sending.

Two cases leave nothing to decide, and nothing waits for you:

- **A ticket with no version of the spec yet** is not held: the Pilot will read the up-to-date brief, and a note on the ticket says so.
- **A change that has no object lifts itself**, at the next turn of the orchestrator, with a note from forge: the spec and the plan, both written after the last sending of the brief, are approved by a gesture of a person after it (an approval by an option does not count), and no sub-task had started. A ticket already in that state leaves it at the next turn. If a sub-task had started, or a version predates the change, you decide as above.

`continue` and `cancel` need no `gesture`; one that comes with them is ignored.

### The fate of the sub-tasks, applied when you approve the plan

With the new version of the plan, the Pilot proposes **what becomes of each sub-task**; only your approval applies it, in one gesture, on one version. In the version, each item is a sub-task of the plan, and an item that carries `subtask` (a sub-task of the ticket) and `fate` says what happens to it: `keep`, `redo` (with the new text of the item) or `remove`; an item with neither is a **new** sub-task. Every live sub-task is named exactly once, the existing ones first in the order of the stack, the new ones after them (on top of the stack). The Pilot sees the stack in `forge-team inbox` while the change is open, and a list that does not say the fate of every sub-task is refused when it is deposited. The shape is optional for the connector ([the connector](connector.md#the-text-of-a-sub-task-optional-t-146)).

You approve a version deposited **after** the change was opened (`ticket.approve`, the loop of `forge`; the host offers it when there is one, capability `ticket.plan-fates`). A version that is no longer the last is refused (`stale`), and so is one that was there before the change. A list nobody approved changes nothing. A new version of the spec without a new version of the plan keeps every sub-task: its approval writes `spec.md` and nothing else moves. When the change asked on one file has a version of the other file deposited since and not yet approved, the change stays open until that one is approved too (or withdrawn).

On approval:

- **kept**: nothing moves. If its mission runs it goes on without knowing; if not started it goes out in its turn.
- **new**: it takes its place on top of the stack. A sub-task more on top stops nobody.
- **redone**: its text is replaced; if its mission runs, it is stopped by the stop operation (sixty seconds to commit, then the commits are in the team mirror), and a new mission starts on the same sub-task with the new text, **from its commits** (a finished sub-task becomes ready again). The sub-tasks stacked on it are replaced on its new tip when it is done, by the usual replacement.
- **removed**: its mission is stopped if it runs, the sub-task is cancelled, **its commits stay** on `agent/<sub-task>` in the team mirror.
- The plan's mission file (`split.md`) is written without the removed ones, the change closes, and **the transitions resume at once**, with no gesture more. If a sub-task was redone, removed or added, a ticket in `qa`, `review` or `pull-request` goes back to development and passes a **whole QA**; a QA under way is freed (no commit is lost).

**What you see before approving.** The loop of `forge` and `forge ticket <id>` show, for each item of the version, its sub-task and its fate in words (kept, to redo, removed, new: an item with neither is new only while a change is open), then a summary that a program computes from the fates and the state of the ticket, never from the Pilot's text: the count by fate; the sub-tasks whose mission under way will be stopped (the missions of their fixes too); which ones already have commits (finished, or with a branch; for the others forge says `unknown`, never "none"); a removed sub-task with commits under a kept one of the same repository, whose commits then stay in the kept branch and ship with it (said, not prevented); and that the ticket goes back to development. An approval that redoes or removes a sub-task or stops a mission asks one more yes that repeats the summary; a no sends nothing. A plan that only keeps and adds asks nothing more. A host without the capability `ticket.plan-fates` gives the display of before. An older screen that cannot show the fates is not covered: a `fate` outside the list makes its whole reading fail, extra keys pass.

**Throw the work away and start again.** For a redone sub-task you can ask that it starts from its base (`discard` with the sub-task, `forge call ticket.approve`). It asks for a yes (`confirm`): without it the answer says what would be set aside (its branch `agent/<sub-task>`, its pull request if any) and nothing happens. With it, the old sub-task is cancelled and **its branch is kept under its name, no commit is deleted**; the redone sub-task is a **new sub-task** (another id and branch) that starts from the base of the stack. It is refused when sub-tasks the plan keeps are stacked on the old one, or when it has a pull request.

A finished sub-task whose branch was shipped is redone on its branch, which then gets more commits: ship the stack again (`forge ship` writes the new commits to the open pull requests, as after a fix).

### Resume a cancelled ticket

A cancelled ticket is not lost: its branches stay, and you can start again from them. The gesture **Resume the cancelled ticket** (`ticket.resume-cancelled`, capability `ticket.resume-cancelled`; offered by the host on a cancelled ticket, in the loop of `forge`, or `forge call ticket.resume-cancelled` with the `id` of the cancelled ticket and a `gesture` that makes it replayable) creates a **new ticket**:

- **It is linked to the old one.** `resumes` names the old ticket and the branch it starts from; the old ticket reads `resumedBy` ([reading](reading.md)). Optional for the ticket base: an adapter that does not know `setTicketResumes` makes the gesture **refused** before any ticket is created ([the connector](connector.md#the-ticket-a-ticket-resumes-optional-t-146)).
- **It carries the same briefs** (the links of the old ticket, with the hashes of now), its title, its text, its priority and its repositories. A ticket of one repository only: with several, the gesture is refused (a ticket starts from one branch). A cancelled ticket that a live ticket already resumes is refused.
- **It starts from the top of the old stack**: its first sub-task is based on the branch of the last sub-task of the old stack that has a published branch in the team mirror (finished sub-tasks, and the commits a stop saved; a merged sub-task is in the base already). Without a published branch it starts from the base of its repository. The old sub-tasks keep their names (`agent/<old sub-task>`); the new ones have their own ids and branches, and the first one carries the old commits too, so **`forge fetch` and `forge ship` of the new ticket deliver them with its own**, signed by you; the old ticket's pull requests are not taken over (close them yourself). It is not a ticket that *waits for* another: nothing waits for a merge, and the old ticket is not asked to deliver.
- **Its spec and its plan are first versions, to approve.** The spec is the last version of the old one, the plan is what remained to do of the old stack (the done sub-tasks are already in the branch); the ticket is in `spec-review`. **Nothing is inherited as approved**: no approval, no option ticked, no mission file; you approve the spec, the Pilot proposes the plan (it reads the old stack in its inbox), you approve it and launch, as for any ticket. Its QA is a whole one.
- **The old ticket stays cancelled and is not changed**: not its status, its comments, its sub-tasks, its branches.

### Comment at any stage

A comment is a text of yours left on a ticket at any stage: before its launch, in development, in review, paused, even done or cancelled. It is the gesture `ticket.comment` (capability `ticket.comment`; in the loop of `forge`, **Comment on the ticket**; from a script, `forge call ticket.comment`), and it replaces the note and the message that only worked before the launch. It has one kind (a precision), not two. It is kept on the ticket with your name, once per gesture, bounded like the other texts of the channel, and the reads show it among the ticket's comments.

- **The Pilot reads it** (`forge-team inbox` for a ticket it prepared, `forge-team ticket`). It is not a change: it stops nothing, enters no mission under way, lifts no pause, and is never read as a gesture (a comment that says "approve" approves nothing). If the Pilot reads a request for a change in it, it tells you, and you make the gesture.
- `ticket.note` and `ticket.tell` stay accepted, with their phases, for a screen that does not know the comment yet.

### A ticket waits for other tickets

A ticket can wait for others: `forge ticket T-5 depend T-3` (and `undepend`),
while T-5 is not launched. Its preparation goes on as usual; its launch waits
until every ticket it waits for is `done` (merged), then forge launches it by
itself, as soon as the origin mirror holds that work. `forge sync` reads the
merge commit of each merged pull request on GitHub (whether it was merged,
squashed or rebased, it is the commit that landed in the base) and hands it to
the host: the ticket starts when the base branch of the mirror contains it,
whenever the mirror was last fetched. When forge has no merge commit for the
work (a ticket marked merged without `forge sync`, a host from before this
rule), the ticket starts once the mirror was fetched after the last wait was
seen satisfied. Until
then `forge tickets`, `forge ticket`, `forge team status` and the console say
`held back, not launched: waits for T-3 dev`, which is not the same as a
ticket waiting for an executor. A wait that is satisfied says nothing on a
ticket's line any more (it reads as a block): `forge ticket T-5` keeps the
trace (`waited for T-3 done`), and a ticket held back only by its mirror says
`held back, not launched:` and why. The advice is the one that works for the
repository: with a deploy key the host refreshes the mirror by itself, within
the delay the message gives (about ten minutes at most), and that wait is shown
on the ticket, not under PROBLEMS; it becomes a problem when it lasts longer
than that. Without a deploy key only `forge sync` from your machine refreshes
it, and the problem says so at once. A waited ticket that is cancelled stops the
ticket, in any phase (`dev`, `qa`, `human-review`, `pr-review`): forge asks you
once, as a request of its first sub-task, and nothing is thrown away before your
answer. Three choices: start from the default branch (`undepend`: the ticket is
rebased onto it, without the commits of the cancelled ticket, and goes through QA
again; the gesture answers the question), wait for another ticket (`depend` a ticket that passed its QA, then
`undepend` the cancelled one), or cancel. Removing the last wait that was not satisfied launches
the ticket. In the console, the ticket's page lists what it waits for, each
with a way to stop, and a way to wait for another open ticket. The fields are in
[reading](reading.md); a ticket base that does not keep the data is in
[the connector](connector.md#what-a-ticket-waits-for-optional).

**A ticket waited for takes the priority of those that wait for it.** For the hand-out, an
unfinished ticket takes the most urgent priority among its own and those of the tickets that wait
for it, directly or through a chain of waits, as long as they wait (priority 0, none, counts only
when nothing else does; a `done` or cancelled ticket gives nothing). Its own priority is never
rewritten, in the ticket or in the connector: the calculation is made again at each turn, and once
the wait is lifted (the ticket waited for is merged, or `undepend`) the ticket is back to its own
priority. `forge tickets`, `forge ticket` and the console show it when it differs, with the ticket
that gives it (`(high for T-70)` after the own priority word, blank for a ticket without one, of a ticket that T-70 waits for), and
`forge tickets` lists the tickets in the order of the hand-out (the effective priority, then the number; the full order of the hand-out, with its ranks, is in [The order of the queue](queue-order.md)). The console shows the effective priority on the ticket's page and keeps its own list order (sprint and rank). The workstation computes it from
`priority` and `dependsOn` with the same function as the orchestrator: no field was added to the
protocol, so nothing changes for an older host. A reading limited to some statuses
(`forge tickets dev`), or `forge ticket` when the list cannot be read, may not show the ticket that
waits: the own priority is shown then, never a wrong one. A loop of waits (refused when made) does not
stop the calculation; the orchestrator says it as a problem.

#### Starting from the branch of the ticket it waits for

A ticket that waits for **one** ticket of the **same repository** does not wait
for the merge. Once the review of the ticket it waits for is validated (it is
delivered: `pr-review` or `done`), or, with the "chain" option
(`forge ticket <id> chain on`, see [the order of the queue](queue-order.md#chaining-an-option-of-the-ticket)),
once its QA has passed (`human-review`, `pr-review` or `done`), its first sub-task
starts from the top of that ticket's stack (its last sub-task), not from the
default branch. Before that, while the other ticket is in development or in QA
(or, without the option, in review), its branches may still be rewritten, so
the ticket stays held back as above. A ticket already `done` whose
work is in the refreshed mirror starts from the default branch, as before.

- `forge tickets`, `forge ticket`, `forge team status` and the console say
  `starts from T-3's branch` instead of `held back`; `startsFrom` in
  [reading](reading.md) names the ticket and its branch.
  Once the ticket it starts from is cancelled, they say `T-3 was cancelled` and
  that the ticket waits for your answer, not `starts from`.
- When the ticket it starts from changes after its review (you send it back,
  fixes, a rebase), the sub-tasks that start from it are rebased on it, as a
  sub-task is when the one below changes: only when there is a conflict or the
  base was rewritten, never on principle.
- When the ticket it starts from is cancelled, the ticket stops and asks you
  (start from the default branch, cancel too, or keep waiting). Nothing is
  thrown away before your answer.
- **Delivery keeps the order.** `forge ship` refuses to ship a ticket before
  the one it starts from (the message names it), and pushes nothing. Its first
  pull request aims at the branch of that ticket while it is not merged, then
  at the default branch. `forge fetch` and `forge review` give the range from
  the top of the ticket it starts from to the top of the ticket: you do not
  review the first ticket twice.
- **The ticket it starts from is merged after you shipped yours.** If you merge
  it by squash or by rebase, GitHub writes new commits that are not the ones
  your ticket is built on, so the pull request of your ticket keeps the commits
  of the other ticket in its list. forge does not repair this: `forge ship
  <ticket>` run again pushes nothing new (it only says that it signs the
  commits of your ticket alone), and it never changes a pull request. What to do
  is yours, on GitHub: make sure the first pull request aims at the default
  branch (GitHub does it itself when the other branch is deleted at the merge;
  change it by hand if not). Its diff then shows only the changes of your
  ticket, because the rest is already on the base, so you can review and merge
  it as it is; its commit list stays longer than the ticket. To get a clean
  list, rebase the branch yourself, in your clone, onto the default branch and
  push it under your own credentials; forge does not do it. A plain merge
  commit keeps the commits as they were and needs none of this.
- **Several tickets waited for**: a ticket starts from one branch only, with no
  merge commit, so it stays held back until all of them are merged, as above.
  The Pilot offers to put them in line (T-3 waits for T-1 and T-2: T-2 waits
  for T-1 and starts from it, T-3 starts from T-2: one queue, one merge order).
  The cost is that T-2 can no longer be merged before T-1. You decide; if you
  refuse, the ticket stays held back.
- Two tickets of different repositories: the wait stays a hold until the
  merge.

Only that information is new for a ticket base: it needs nothing more than
`dependsOn` ([the connector](connector.md#what-a-ticket-waits-for-optional)).

What waits for you, in this order: a ticket held after three failed QAs, a
question to answer, a review (`human-review`), a merge (`pr-review`).
`forge ticket` prints each open request, and where to answer it. At a
terminal, handling a ticket is the loop: `forge` opens on what waits for you,
and a ticket's menu offers what the host says it accepts now (answer a
request, retry what is stuck, cancel the ticket…), then reads it again
(see [Commands](commands.md#forge-the-loop)). Each reading command has
`--json`, one line whose fields are described in [docs/reading.md](reading.md):
the contract the Herdr App screens are built on. Nothing is cached: each call
reads the host as it is. A script changes a ticket with `forge call <verb>`.

## Open a ticket with the Pilot

The Pilot creates a ticket from your briefs (see
[Working with briefs](briefs.md)) with the repositories and what you want,
and the ticket is created already open (`spec`, phase `interview`): the
Pilot prepares it in the order of its dependencies, and the questions reach
you as its queue gives them. A ticket written by hand in the base, in the
format below (see [Write tickets](#write-tickets)), stays in `todo`. To open
one of those, from your machine:

```bash
forge pilot T-1            # --fresh: in a new session of the Pilot (between two tickets)
```

It refreshes the origin mirrors with your forwarded SSH agent, brings the
Pilot's clones up to date from them, starts the **Pilot** if its session does
not run, and tells it you open `T-1`. The Pilot
is a Claude Code session in the control container (its `agent` terminal: open
it in Herdr App); `forge team up` starts it too. It
reads the code in its own clones, asks you its questions in rounds, each with
the answer it proposes. Since T-133 this is the same **preparation** as on a
screen ([preparation](preparation.md)): `forge-team open` gives the ticket its
preparation, the Pilot deposits its questions, the spec and the split on the
ticket by the same verbs, and **you** answer, approve each version and launch
by your own gestures (the console, or the loop of `forge`). The mission files
(`spec.md`, `answers.md`, `split.md`) are written by forge from what you
approved and answered, never by the Pilot. Nothing goes to development before
your launch. Each mission gets a read-only copy of these files
(`/etc/forge/mission/` in the executor), and the developer reads them before
the code.

**The first meeting.** The first time you meet the Pilot (its notes say
nothing of you and the base holds no ticket), it says hello, explains the flow
in a few lines (a brief says what you want; it makes tickets from it with you;
for each ticket a spec and a split, written together; the executors develop;
a QA tests; you review, then ship from your machine), says that it
decides its own questions and notes them in the spec (you can ask to be consulted on
all of them), and asks what you want to do. `forge init` starts it on no ticket
(`forge pilot` without a ticket does the same when its session is not running);
when you typed what you want to build, the Pilot reads that first brief and
starts from it.

**The Pilot decides its own questions.** By default the Pilot does not ask
whether it may: it takes the answer it would recommend and writes it in the
spec, in a section "Décidé par le Pilote" (one line per decision: the question,
the answer, the reason), after what is built and before the tests. It asks only
what neither the brief nor the code settles: a functional choice only you know,
or a decision that touches security, a contract, a critical file or an
irreversible gesture; the spec says those were asked. The exception is yours:
say "ask me all your questions on this ticket" (or on a group of tickets) and
the Pilot runs the full interview for it; it never offers it. The approval of a
version, the launch, the answer to a request, your review and the shipping stay
yours: the Pilot has no verb that does them, and the automatic approval you
ticked is neither touched nor extended. A request with no
brief gets one, a few lines the Pilot writes from your words.

Forge types its line (the one that tells the Pilot to read a ticket) only when the Pilot's session is at rest, for one ticket at a time, and repeats a request that stays without a deposit twice at most ([the rule](reading.md#when-a-line-is-typed-to-the-pilot-t-1612)); what you type by hand is never delayed.

Only you write into the Pilot's session (`forge pilot`, `forge init`'s line
naming your first brief, and what you type):
no developer and no orchestrator message reaches it. It reaches the tickets
only through a few verbs of the orchestrator (read a ticket, open it, deposit
its questions, spec and split, comment), never the files themselves; it writes
a mission file only after the launch (a spec that the review changes), and it
neither creates the stack, nor approves, nor launches, nor answers for you.

## Prepare a ticket on a screen

A ticket can also be prepared from a screen (a console), without reading a
terminal. You choose the way when you open it: `forge pilot T-1` opens it in
the Pilot's terminal, as above; **Prepare the ticket**, in its menu in the
loop of `forge` (or on a screen), opens it for the screen. It is one
preparation either way: what is below applies to a ticket opened in the
terminal too, once the Pilot opened it (`forge-team open`), and `forge pilot`
opens a ticket in preparation as it opens any other.

A screen can create the ticket too, without a brief and without the Pilot
(**New ticket**, in the loop of `forge`: a title and a text; `ticket.new` for
a script): a `todo` ticket, priority 0, on the repository's default branch
(`base` for another, `repository` when the project declares several). The
host checks the base first, as for an import. The screen chooses the gesture
id: sent twice, the gesture creates one ticket. Nobody is woken: preparing it
or `forge pilot` opens it next. A ticket the Pilot creates from a brief
(`create-tickets`) is the exception: it is opened as it is created (below), and
never waits in `todo`.

A ticket born of a brief needs no gesture to be prepared: once `create-tickets`
has written its brief links, its waits and the brief's options, the
orchestrator opens its preparation itself (`spec`, phase `interview`, opened
by `orchestrator`), for each ticket of the call in the order of the list, and
a replay after a cut opens what was left. It wakes nobody: the Pilot is the
one who called. It prepares them one at a time through its queue (priority,
then age, so the order of the list), and a ticket that waits its turn is not
yours. Only a ticket with a link to a brief is opened this way; a ticket made
with `ticket.new` or `create-ticket`, and every ticket already in `todo`,
stays there.

Preparing the ticket (`ticket.prepare`), for those, sets it `spec`, gives it a **preparation** in its
first phase, `interview`, brings the Pilot's clones up to date from the
host's mirrors (without your key: keep them fresh with a deploy key or
`forge sync`) and wakes the Pilot. From there, the runtime holds the order of
the steps, and each of your gestures is an entry of the ticket's menu in the
loop of `forge`, or a button of a screen (each a verb of the protocol):

1. **interview**: the Pilot asks its questions, each with a line of context
   and the answer it proposes. You answer each one, its proposal as it
   stands or a text (**Answer question 2**); the next open question follows
   at once, until the last, and each can be skipped (it stays open). An
   answer can be changed until the spec is deposited (T-165: even after the
   Pilot ended the interview; the Pilot is told at each answer). There is no
   gesture to ask for the spec: once the last open question is answered, the
   Pilot goes on by itself, with other questions or with the spec, and forge
   writes your answers into the ticket's `answers.md` when the spec is
   deposited. A deposit with a question still open is refused. The old
   `ticket.spec-request` verb is retired: it is still accepted from an older
   workstation, does nothing, and will be removed once none sends it. When the Pilot asked **no question at all**, there is nothing
   to fix: it ends the interview and deposits the spec in the same turn, and
   the ticket goes straight to the spec review (a line of forge's, in the
   ticket and the console, says the spec came without a question and without
   your request; it stays yours to approve). Once a question has been asked,
   the answers are what the spec rests on.
2. **spec-writing**, then **spec-review**: the Pilot proposes a version of
   the spec, with a note on what it is written from. **Review the spec,
   version 1** shows it whole, then offers to approve it (it becomes
   `spec.md`), to ask for a change (with its text), which brings a new
   version, or to go back. Either gesture goes with the version shown.
3. **splitting**, then **split-review**: the same for the split
   (**Review the split, version 1**), each sub-task shown with its
   repository, the points of the spec it covers and its text. Approving it only keeps the plan: nothing is created, and
   the ticket is **ready**. Launching is a gesture of its own, after it ([the preparation](preparation.md)).
   From the launch on, it is a ticket like any other: the review goes through the Pilot's terminal.

**During a review, the Pilot can deposit a new version.** When you ask for a
change in the Pilot's terminal while you read the spec (`spec-review`) or the
split (`split-review`), the Pilot deposits the new version with `propose-spec`
or `propose-split`, with a note that says why it changed, and tells you to read
it on the screen: you do not have to ask for the change again by the gesture.
The phase stays the review; the earlier versions stay readable with their
notes; **nothing approves the new version but your gesture**, which names it
(an option ticked for the approval or the launch does not apply to it, and
stays ticked; a split approved before is no longer approved, the ticket is no
longer ready). At most **3** versions of a file (the spec and the split each
have their count) are deposited this way without a gesture of yours between
two: the next deposit is refused, and the Pilot asks you for a gesture on the
screen. An approval you give, a change you ask for, an answer, a comment or a
precision starts the count again; nothing the Pilot writes does. `ask` stays
refused during a review, and an answer stays your gesture. The gesture **Ask
for a change** stays for when you are not in the terminal.

At any stage, **Comment on the ticket** leaves a text of yours on it ([comment at any stage](#comment-at-any-stage)).
At any phase before the launch, **Tell the Pilot something** sends it a text,
and **Add a note** adds a precision to the ticket (a host that knows the comment offers it instead). After each gesture the Pilot owes something on, forge types one
line in its session, the ticket's id and nothing you wrote; the Pilot reads
what you wrote through its channel. You can also talk with it in its terminal,
which a screen may show beside the ticket: that talk is not recorded, and what
comes out of it reaches the ticket only as a question or a new version (during
a review, a new version the Pilot deposits with its note, see above).
`forge tickets` says what each ticket waits for (your answers, your request
for the spec, your approval) and `forge ticket T-1` shows its questions and
versions; [Reading from your machine](reading.md#the-preparation) gives the
JSON.

In the ticket's folder, the Markdown base keeps the preparation in
`preparation.md` (a header: `phase`, `at`, `opened-by`, `interview-ended`,
`pilot-read`, `pilot-wrote`), each version in `revisions/<spec|split>-<n>.md`
(a header with `revision`, `at`, and `approved`, `by` once approved; the
note; then the spec, or each sub-task after a line `=== item <k>`), the
Pilot's questions as requests without a `subtask` (their `context` in the
header, the time and name of the last answer in `requests/<n>.answered.md`),
and your texts as comments of author `human` (kind `detail`, `message` or
`change-request`, with their `gesture` and `by`). A ticket created by
**New ticket** (`ticket.new`) has two more header lines in `ticket.md`, `gesture` and
`created-by` (the name a screen gave); a ticket created otherwise has
neither.

## Questions

A developer with a doubt that blocks it first asks a sub-agent of its own
container, `spec-reader`, which reads the mission files and the code and
answers with its source (a passage of the spec, a file and line), or says the
spec does not settle it. It never guesses. When it settles the question, the
developer goes on, and its report lists the question, the answer and the
source. When it does not, the question goes to you: the developer commits its
work in progress and runs `forge-team ask`, the host takes its branch back,
and the orchestrator opens a **request** in the ticket, releases the executor
and sets the sub-task `ready`. The ticket then waits (no mission, no `qa`),
while its executor takes other tickets. A waiting request is a file
`requests/<n>.md` in the ticket's folder, without its `requests/<n>.answer.md`;
it may carry the answer the developer recommends. Answer it by telling the
Pilot (it shows the request and writes your answer, in your words), or by
writing that answer file yourself. At its next turn the orchestrator hands the
sub-task out again, as a mission that resumes, with every answer given so far.
Nothing a developer writes reaches the control container.

### The questions of a research hold the rest of the ticket (T-144)

A sub-task of the plan may be a research (reading an API, a documentation or
the code of another repository): its result is what it found, and often
questions only you can settle. Its developer hands them in with
`forge-team done --no-commit --report-file <file> --questions-file <file>`
(see [the executors](executors.md#the-questions-file-of-a-research)). Each one
becomes a **request** of the ticket, on the research sub-task, with the context
`research question`, like the request of `ask`, but from a mission that is
finished, not blocked.

While one of these questions is open:

- no later sub-task of the ticket starts, and its QA does not start (the
  research may be the last sub-task: the ticket then stays in development, and
  goes to `qa` when the last question is answered);
- the missions already running finish; the other tickets go on;
- the ticket is yours: its state is `you`, its reason `question`
  ([stage and state](stage-and-state.md)).

Only a gesture of yours answers (the console, `forge`, or your words to the
Pilot, which writes them under your name): no executor and no program of forge
does, and a sub-task returned as without object, or merged, never answers it.
Once answered, the hold lifts at the next turn. Your answer reaches **every
mission that follows on the ticket** (development, fix, rebase and QA), in its
"Questions already answered" section, not only the sub-task that asked; what the
research found reaches them by its report. The plan does not change after an
answer: to change it, comment on the ticket or cancel it. A question is text an
agent wrote: it is shown as data, bounded in number and size, and approves and
launches nothing.

A sub-task that carries pending fixes or a pull request is never cancelled by
`no-object` alone: forge opens a request that names what it carries and the
agent's reason, sets the sub-task `ready` and frees the executor. You then
cancel it yourself (**Cancel sub-task**, with its yes), or answer the request to
send it back to an agent. A `no-object` logged by an executor that no longer
holds the sub-task (it was released, and another holds it now) is ignored.

When a sub-task has nothing to change (a replacement whose only commit is
already in its base, a fix whose target an earlier commit of the stack
removed), the developer returns it with `forge-team no-object`, the reason on
standard input, instead of ending its turn with nothing handed in. The
orchestrator writes the reason in the ticket as a note whose first line is
`[forge no-object] <sub-task>`, answers the sub-task's open requests (a
question it asked before no longer holds the ticket), sets the sub-task
`cancelled` (it leaves its stack: with no commit there is no pull request),
frees the executor, and the ticket goes on. The QA is given each reason as
quoted data, not as a fact, and checks in the code that what the sub-task
asked for is held; a sub-task it finds not held is a defect. A fix you asked
for that is returned this way comes first in the review report, under "needs
your attention", with the agent's reason. Your own answers stay in what the QA
is given, also for a sub-task returned this way (only the answers forge wrote
itself are left out), and your answer to a brief change that a cancelled
sub-task carried reaches the next developer and the QA. A cancelled sub-task's
open request no longer shows `awaits answer` in `forge tickets`. The replacement the host makes
without an agent follows the same rule: a branch whose commits are all in its
base is closed as without object, with no mission, unless it has a pull
request, which then waits for `forge sync` to note the merge.

### A lost mission

One rule for every way a mission is lost: its session quit, its turn ended without handing in, its session consumed nothing, or an error that the relaunches did not clear stopped it (a QA included), or it stayed `working` without finishing for over 90 minutes (a frozen session: [below](#a-frozen-session)). forge gives it again alone, once, from its last commit on the executor it finds free (a lost QA starts again whole). The second time the executor is released, nothing is given out, and the ticket is **yours**: the problem `mission-lost-twice` says what happened both times (kind, executor, time). The count is kept in the ticket (`[forge lost]` notes), so a restart of the orchestrator does not reset it; **Retry what is stuck** does. A refusal of the host is not a lost mission. Where a rule of failure is kept: `containers/control/src/orchestrator/loss-rule.ts` (`countsAsLoss` is the one place to say that an error does not count).

A mission lost on an executor that is then set aside (T-183) does not count against its sub-task: two losses in a row on one executor set it
aside and are marked `[forge lost-aside]` on their tickets, the mission goes to another executor, and « lost twice » only applies to losses on
different executors (or on the same one once redone). Only an `error` and a quit session count for the executor; see
[executors](executors.md#an-executor-that-loses-its-missions-t-183).

### A frozen session

A session that stays `working` on the same sub-task for over 90 minutes is frozen. forge reads nothing of its screen or transcript: only the structured state of the session and the time count. 90 minutes stays the right threshold now that the session is stopped and no longer only reported: it is twice the longest check known (`vm-test.sh`, about 45 minutes in a VM) and twice the time after which a session that consumes nothing is already lost (30 minutes plus the 15 of the reminder), so no legitimate command is cut, and the stop keeps what was committed. forge stops it with the stop operation of [a stopped mission](#a-stopped-mission) (60 seconds for the agent to commit and hand in an interim report, then the host copies the commits and releases the executor), then gives the sub-task again once, from its branch and that interim report; the ticket shows `session-stalled` once. If the stop cannot keep the work (the host refuses or does not answer), forge releases the executor anyway and the work is redone from the last recorded commit. A frozen session counts as one loss of its mission, like any other: the second time the ticket is **yours** (`mission-lost-twice`, the kind `stalled` in the note). A lost QA starts again whole. The clock lives in the orchestrator's memory: after a restart it starts again, so the stop comes later, never sooner; the count of losses is in the ticket.

### A session stopped on an error

A session that hc reports in `error` while it holds a development or rebase mission is relaunched by forge on the same executor and the same mission, with a line saying it resumes after an error: after 2, then 5, then 10 minutes of error, three times at most. The ticket shows `agent-silent` meanwhile (since when, relaunches made). The relaunches are not counted as losses; an error after the third one is a lost mission (below). A QA is released after 2 minutes of error and started again by the ticket. A paused executor is never relaunched. No connector or protocol change.

### A session busy without producing anything

A session that stays `working` while its token consumption does not move for 30 minutes (forge reads it at most every 5 minutes; a foreground command is capped at 10 minutes, so a legitimate one does not reach it) gets one fixed line from forge: look at your background commands, stop those that wait (one that reads input nobody gives it, such as `cat > file` without a heredoc), then finish the mission. The agent keeps its context. If the consumption has not moved 15 minutes after the line, forge releases the executor as for a session in error: the committed work is published and the sub-task is given again once, with the line that the mission resumes; the ticket shows `session-idle`. A second time, the sub-task is set aside (`mission-lost-twice`) until **Retry what is stuck**. A consumption that moves at any point closes the episode with no release. A paused executor is never touched. A session that keeps consuming but never finishes is the frozen one ([above](#a-frozen-session)).

### A turn ended without handing in

An agent whose turn ended while it still holds a development, rebase or QA mission,
with no question or hand-in sent, gets one reminder line written by forge (after
2 minutes; a QA's line asks for its verdict or a question), and the ticket shows the problem `agent-silent` from then on. If it ends again 10 minutes after, the mission is released and the
sub-task given again, once. A release that fails (the copy of the commits is
refused, or the host does not answer within its delay) is counted: after three in
a row forge keeps the mission, stops trying and says so. A second time, the executor is released, the sub-task
is set aside and the ticket shows the problem `mission-lost-twice` (the kind, the executor
and the time of both losses) in `forge tickets`, `forge team status` and the console,
until you read its screen and **Retry what is stuck**. Nothing is reminded more than
once, and nothing stays held without end ([reading](reading.md#the-codes-of-a-problem)).

### Cancel a sub-task

You can cancel a sub-task of a ticket in development, under way or not, with a reason,
from the ticket's menu in `forge` or from its page in the console, after a yes
(the sub-tasks stacked on it are named first). The reason is written on the ticket,
its executor's mission is stopped (see [a stopped mission](#a-stopped-mission): 60 seconds to commit, nothing is pulled at once), and the ticket goes on. The last live sub-task is refused: cancel the ticket instead. This is a gesture of
yours only: the Pilot has no verb that cancels a sub-task, and none that writes
a mission file (`cancel-subtasks` and `write-mission` are removed). What they
did goes through a version of the spec or the plan that you approve, with the
fate of each sub-task.

A developer ends its mission with a report (what it did, what it checked, what
stays doubtful, the questions settled without you), which the ticket keeps as
a comment whose first line, `[forge report] <sub-task>`, names its sub-task:
its terminal does not. The report is required (see `forge-team done` in
[executors.md](executors.md)), and the next missions of the ticket read it: a
development, a fix and a rebase get the earlier reports of the ticket, and the
QA those of the stack, in `/etc/forge/mission/reports.md` ([the reports of the
earlier missions](executors.md#the-reports-of-the-earlier-missions-t-141)),
quoted as data, cut at a fixed bound. Five titles are read: `Needs your
attention`, `What was done`, `What was verified`, `Choices made`, `Not done`;
a section with nothing to say holds `Nothing.` and is not taken, here or in the
review report.

## QA

When every sub-task of a ticket is `done`, a free executor tests the top of its
stack, which holds the whole ticket: a **QA** mission, on a detached commit,
that runs the project's checks and exercises what the ticket changes, as a user
would, then reports a verdict and a list of defects. QA takes free executors
before development does: finishing a ticket comes before starting one. A refusal
creates **one fix per sub-task named** (a sub-task on its branch; a defect named
on a fix goes with the sub-task the fix corrects) and **one for all the defects
that name none** (a new sub-task on top of the stack; so do those that name a
cancelled or unknown sub-task). Each fix lists its defects one by one, numbered,
with their reason when they have one, and its developer reports on each number.
A defect the QA wrote twice (word for word) is listed once; two different texts
stay both. A list too long for one mission is cut into several fixes of the same
target, each defect whole in one of them. The kept verdict still lists every
defect; the ticket goes back to `dev`. Once a fix is done, the sub-tasks above it are **rebased**
one by one, each by a mission that replays its own commits onto the branch
below, then the QA runs again. Before any QA, a stack whose base moved (a
commit on `main`) is rebased first. A clean QA sends the ticket to
`human-review`. The QA's report is kept in the ticket. On entering `human-review` forge also writes one **review report**, assembled from the sections the agents wrote in their reports: what needs your attention first (what was not verified and why, the critical files touched, the verdict line of a security review, the decisions taken for you), then what was done, then what was verified. `forge ticket` and the console show it first; the original comments stay readable behind it. The **QA** also writes the title and body of each pull request of the stack, when it succeeds: one per implementation sub-task still to ship, from the whole difference of its branch with its base and from the developers' reports (developers write no pull request text). It follows the convention of the repository (the Git host's pull request template, then the repository's instructions for agents and contributors: language, title form, blocks); without one it writes a plain default (a one-line conventional title, what changes and why, the critical files the branch's difference touches as the repositories' READMEs list them, what was not verified). Runtime imposes no format and judges neither the language nor the content: it checks that each sub-task to ship has a one-line title and a body within the bounds below, and refuses a text that shows a shell ate words from it (an empty list item, "touched: , , ,", two spaces between two words outside a code block, except the two accepted forms, two spaces after a final period and after the quote sign of a line: an unquoted heredoc turns every word between backticks into nothing), with the reason, so the QA rewrites the file. A QA that says ok without the text of one of them is refused at its `done`, naming what is missing: it completes its report and reports again, it does not start over by itself (an ok on a stack with nothing left to ship, everything merged, needs none). Should the orchestrator itself still receive such an ok (a host not yet updated), it refuses it and runs the QA again, at most three times in a row: then a `qa-refused` problem tells you (`forge tickets`, `forge team status`) and the QA waits for **Retry what is stuck**; a QA that finds defects writes nothing; a QA run again replaces the texts of the previous one, and a sub-task whose pull request is already merged keeps the text published. A sub-task without a text (a ticket from before this change, an older host) ships with the mechanical text: the sub-task's title, with its commits' subjects as the body, never a line of a report. `forge ship` shows each proposal and lets you edit it before anything is published (below). The loop has a bound:
at the third QA in a row that finds defects, no fix is created (the first two create fixes; an ok, or a ticket held and sent back, starts the count again); the defects
stay in the ticket, each with its sub-task, and the ticket comes to you in
`human-review` (`forge tickets` says it waits for you after three failed QAs). Sort them with the Pilot like a review. A review that creates fixes
starts the count again, and `forge ship` ships a ticket whose last QA failed only
once you accepted that refusal (below). A QA with a doubt the
spec does not settle asks like a developer, `spec-reader` first, then you: the
ticket stays in `qa` and waits for your answer, then the QA runs again with
it.

**The third refusal is the last try.** The QA mission that follows two refusals says so (a mark `lastTry` in the mission, set by the orchestrator from the verdicts in the ticket), and that QA hands over, with its ko, what an ok hands over: the pull request text of each sub-task to ship and the dossier (summary, delivery notes, tests for you, gap with the frame). The host accepts these on that ko only, and requires none of them: if the project cannot run or a piece cannot be written, the QA says so and gives what it can, and the review report names the gap under "Needs your attention". A gap said never holds the ticket longer. `forge ticket <id>` then says the ticket is held after three refusals (`heldCause`, `offered`).

**Relaunch with an instruction** (`forge ticket <id> relaunch`, your instruction on stdin; capability `ticket.relaunch`, [commands](commands.md)): a gesture of the human alone, on its reserved channel (the Pilot, the missions API, the QA, an executor and every option refuse it, and no agent text can trigger it). It applies only to a ticket held after three refusals with named defects. You write what you want to see tried (at most 8192 bytes, no secret); the fixes of the defects of the last verdict (one per sub-task, as for any QA) start with your text quoted in their mission between two fixed marks, as your words (it changes neither the spec nor the plan). The ticket goes back to `dev` and the count of refusals starts again at zero: three tries more. The instruction is kept in the ticket with its author and its date, in a note that does not go away (`[forge relaunch] event <n> by <you>`).

**Accept despite the refusal** (`forge ticket <id> accept`; capability `ticket.accept`, [commands](commands.md)): the other gesture of the human alone on a ticket held for you after a refusal of the QA (the Pilot, the missions API, the QA, an executor and every option refuse it, and no agent text can trigger it). It is the only way to accept a refusal: `forge ship` asks nothing about it any more. The command reads the last verdict and its defects from the host and names them before it asks, the security ones first and apart; a no changes nothing. A yes carries the number of the verdict you read, and the orchestrator refuses it if that is no longer the ticket's last verdict. A yes then: (1) keeps on the ticket who accepted, when, and the list of what was accepted, in a note of the orchestrator that does not go away (`[forge accept] event <n> by <you>`; no connector field, an older adapter reads it as text); (2) files the remaining defects in the notebook, one entry per sub-task (split to stay within the bounds of an entry), with the ticket and the reason, under the author `qa` (they are its defects), with identifiers made of the verdict and the rank, so that a replay adds nothing; a defect the QA marked as a security one enters as a `vulnerability` entry; (3) adds to the review report, under "Needs your attention", "Accepted by the human despite the QA's refusal", with who, when and the defects; (4) completes the pull request text of each sub-task that carries an accepted defect. The ticket was already in `human-review` with its dossier (the third refusal hands it over): it stays there, and `forge ship` then ships it without asking again, the gesture having asked.

**What an accepted ticket becomes** (T-237). It is no longer "held": it reads as a ticket to review, waiting for you, with the mark "accepted despite the refusal" (who and when), and `forge ship` ships it. "Relaunch…" stays possible until you ship, in case you change your mind. A new refusal of the QA holds it again, and the accept gesture is offered again: an acceptance is worth one verdict.

**Accept earlier.** The same gesture is offered after a first or a second refusal, without waiting for the third: while the fixes of that refusal are under way (`dev`) or done and waiting for their QA (`qa`), `forge ticket <id>` lists `accept` among what is offered. The gesture asks as before and says what it stops. A yes then, besides the trace and the notebook: (1) the fixes of that verdict that are not finished are stopped by the stop operation (60 seconds to commit; **the host commits what is left itself, `chore: work in progress (mission stopped by forge)`, on the branch the fix works on, which is part of the top you accept**), and their sub-tasks are cancelled, neither deleted nor resumed; a note of the orchestrator keeps which fixes were stopped and on which branch (`[forge accept] stopped event <n>`); (2) the ticket goes to `qa` and **waits for the dossier**: it is not yours yet, and `forge ticket <id>` (and its JSON, `awaiting: "dossier"`) says so. A **short mission** of the QA (`dossierOnly` in the mission, a mark the host keeps) produces the dossier on the top as it stands, read only: it names the stopped fixes and the work-in-progress commit, and says it in the dossier. It renders **no verdict** and no defect (the host refuses them), commits nothing (the host refuses a clone with changes, and copies nothing), counts neither as an ok nor as a refusal (the count of refusals does not move), and no one but the gesture can start it: the Pilot, the missions API, an executor and every option have no verb for it, and a short report that no acceptance waits for is left aside. (3) When it hands back, forge keeps the dossier and the pull request texts, adds the fixed sentence to the sub-tasks the accepted defects touch, writes the review report, and the ticket goes to `human-review` (`[forge accept] dossier event <n>` keeps that it did). A piece the QA could not produce (the project did not run) is said under "Needs your attention" and never holds the ticket. A QA already running for the ticket refuses the gesture: wait for its verdict, then accept it.

The pull request text is the program's, not the QA's: it keeps the QA's text and adds one fixed sentence, "A defect was accepted by the human despite the QA's refusal." It never says which defect. What is checked by code: that sentence is added as it is, a fixed text that no agent writes and that the program does not run through the pull request text checks (they are not copied into the control): the QA's own text passed them when the QA finished, and `forge ship` runs them again on the final text before it publishes; and a line of a security defect copied as it is in the title or the body of a text is removed (a transverse defect adds the sentence to the top sub-task of the stack; a sub-task with no QA text gets its title and the sentence alone). What stays prose: the rule of the QA's skill that no security finding goes in a pull request text; a paraphrase is not seen by any check. `forge ship` applies to a ticket in `human-review` or `pr-review`; on a last verdict that is a refusal nobody accepted it refuses and names the command; an acceptance of an earlier verdict does not cover a later one.
### What the QA verified, pass after pass (T-148)

After a refusal and a fix, the QA runs again, but only on **what changed**: the host compares the stack as the last QA tested it
with the stack now, commit by commit, and the mission says the scope (a whole QA when the host cannot establish it, and why). So
that you still know what was verified on the rest of the code you are about to merge, the QA hands in **one line per
verification** at every pass, ok or refusal, and the orchestrator keeps the ticket's record:

- `forge ticket <id>` (after the review report when there is one, or by itself), its `--json` form and the review report show
  the whole record. Each line has its result, its commit, who established it (the QA, or the host for the CI command) and what it
  covers. A line of an earlier pass that the host proved unchanged carries the mark **verified on an earlier commit, unchanged
  since**; the QA never writes that mark.
- A line whose zone changed, or that the host could not place, is not kept. It is listed apart, under **To re-verify, not
  redone**, with the commit it was last verified on and why: nobody verified it again, so it is yours to weigh (the review
  report also says it under "Needs your attention").
- The record is what the agents declare and the host sorts, never a proof. What a line **covers** is the QA's own declaration (the host only checks its shape): read it next to the mark, and weigh a "unchanged since" line whose zone looks narrower than what it claims to have checked. It belongs to its ticket and is never given to another.
- The dossier of the QA covers the whole ticket after a delta too: a piece the QA tells again unchanged keeps the commit where it
  was written, shown as `(written at commit …)`.

A ticket that never had lines (QA of before, older host) shows nothing of this.

### The CI command, branch by branch, before the QA (T-127)

The QA runs the suite once, on the top of the stack, but the pull requests of a ticket are one per sub-task and the
repository's CI runs on each: a bottom branch that only the next one repairs would arrive red. A repository that declares
its [CI command](project.md#the-ci-command) (`forge project`) therefore has it run by the program, with no agent, before
any QA, see [the CI check](executors.md#the-ci-check-t-127). Without the setting nothing changes: the QA starts as before,
and the review report says the branches were not checked one by one.

The QA mission carries, per branch, what the host established (green, red or not verified, on which commit): on a branch green on its current tip, the QA runs neither the command nor the whole suite and cites the host's result in its report; it runs what the command does not prove (the tests of the ticket's subject, the exercise of the application). A red branch is read and reported as a defect unless it also fails on the base; a branch not verified is run by the QA by family, one command per project, and a command cut by the time is never a result.

When every sub-task is `done` and the host knows the check (capability `project.ci`), the orchestrator asks for it, one
executor at a time:

1. **The base first.** The command runs once on the ticket's base; the host keeps that result by commit, so the command
   does not run again on it for each ticket. If it is red there, or could not run, the check proves nothing: no fix is
   opened, the QA starts, and the review report says so first ("What needs your attention").
2. **Then each branch, bottom first.** All green: the QA starts. A branch red: the check stops there, a fix is opened on
   that branch (a sub-task like a QA's fix) with the end of the output given as data, never as an instruction, the ticket
   goes back to `dev`, and no QA starts. Once the fix is returned (and the branches above it rebased), the check resumes
   at that branch; the green branches below keep their result.
3. **Three reds in a row on the same branch**: the ticket is held for you in `human-review`, like after failed QAs, and no
   more fix is created. This count is the CI's own: it is not the QA's (three failed QAs hold the ticket), and neither
   adds to the other.
4. **Not red, not verified.** A command that does not end in its time, and an executor that fails (it is tried once more,
   then given up), leave the branch "not verified": no fix, and the review report says why.
5. **After a replacement**, a branch keeps its green only if the host proves every one of its commits replayed unchanged
   (the list of [T-118](#after-a-replacement-the-qa-is-the-size-of-what-moved-t-118)) and nothing below it moved; a commit to
   read again, a list that cannot be established, anything else: the branch runs again, and the ones above it.

The results live in notes of the orchestrator in the ticket (`[forge ci] <kind> <branch>`, with the commit and the base),
which no executor can write: an executor cannot declare itself green. The review report lists, under "What was verified",
one line per branch: green on a commit, not verified and why, or the base red. The check proves what the CI would prove,
no more; the QA and your review judge the substance.

### Every branch passes alone (T-174)

A stack ships one pull request per sub-task, and GitHub's CI runs on each: a branch is meant to be green on its own tip, not
only the top. A defect found in a branch below is repaired on that branch, never by a commit placed higher. A developer who
finds one says it under "Needs your attention" of their report, with the branch and the file, instead of repairing it at home.

Forge cannot always prove it. When a branch was not checked alone, you are told before you decide and before you ship, with
the reason, one line for the branches that share it: the repository declares no CI command, the base is red, the command ran
out of time, the check broke down, or the host did not run it. The review report says it first, under "Needs your attention"
(`forge ticket` and the console show that report as it is). `forge ship` says it after the delay "nothing to do" and before
its questions, also names any red branch, and says "not verified on the current tip" when the host's result is for another
commit than the branch's tip now; it refuses nothing more and asks nothing more. The state comes only from the host, on a
commit; no agent's report gives it.

### Without a text conflict, forge touches nothing (T-56, T-154, T-190)

One rule, decided by the maintainer on 26 December 2026: **if there is no text conflict, there is no conflict.** When the
base branch moves, a ticket is never replaced, sent back to QA or read by an agent because of it, in any state (development
done, QA, review, pull request open). The host compares, read only, the files that changed on the base since the point where
the ticket was last verified with the files its stack changes:

1. **No text conflict** (with or without files in common): nothing happens. No replay of the stack (the team's branch is
   not rewritten), no mission, no QA, no change of status. The ticket says it is behind its base (`behind main`, which
   holds nothing back). forge writes a note `[forge verified]` with the commit of the base it looked at, once for each state of
   the base. When the stack changes some of the same files, the review report also carries a point in "Needs your attention":
   the base advanced on N files the stack changes too, up to that commit, nothing was replaced or run again. A conflict of
   substance between two changes that are compatible line by line is for the one who develops and the one who reads to
   catch, afterwards, by the CI or by a fix; the human's gesture below asks for the reading. A host that cannot say what
   arrived changes nothing either: there is no delay after which the ticket goes back to QA.
2. **A text conflict**: as before, an agent replaces the branch in conflict, reads what the base changed under it, then the QA
   runs (a ticket in development done, in QA, in `human-review` or delivered, in `pr-review`; T-199). A delivered ticket is no
   exception (decided on 27 December 2026): GitHub refuses to merge a pull request in text conflict, so the case of T-184 (a
   stack rewritten while its pull request is merged) cannot happen with a conflict. The ticket goes back to QA, its stack is
   replaced, an agent takes the branch in conflict, the QA runs again; the human does nothing but deliver again. forge pushes
   nothing to GitHub, and `forge ship` still refuses to replace commits that are not the team's. A branch whose pull request is
   merged is not a conflict: the host proves it first (see below), forge notes the merge and never replaces that branch; only
   the branches not yet merged are replayed. The note "goes back to QA" does not name the branch in conflict: the host tries one
   merge, of the top of the stack, and the branch in conflict is known only when the host sends it to an agent (`[forge rebase]`).
3. **The gesture** (`forge ticket <id> replace`, below) is the only way a replacement starts without a text conflict.

A ticket that the earlier rule had put in a replacement without a text conflict (a base that touched files of its stack, or a
host silent for 20 minutes) leaves it at the first turn after the update, when the host finds no text conflict on any branch of
its stack and the human did not ask for the replacement: the sub-task ready for a rebase is withdrawn, the rebase mission held
is released (`release` without `publish`: it copies nothing into the team's mirror, and the executor's clone is not touched),
the ticket goes back to `pr-review` when it was delivered (a `[forge ship]` note and a pull request on each sub-task), else to
`human-review`, and a note says why. A resolution already settled and a QA already started are finished work: they go to their
end. A replacement the human asked for, or with a real text conflict, stays under way. After a replacement a delivered ticket
comes back to `human-review` (state `you`, reason `review`, the same as a fix that arrives after the delivery), not to `pr-review`, when a
branch was rewritten or replayed since the last `[forge ship]` note: its open pull requests still carry the old stack. The mark is read
in the comments: a `[forge rebase]` note, or a `[forge replay] … replayed by the program on …` note, newer than the last
`[forge ship]` note (a branch that "already stands on" its base rewrites nothing and sets no mark). The review report then says
"to ship again: replaced after a conflict with main; `forge ship <id>` updates the same pull requests", and `forge ticket` prints
the same line; while the replacement runs, `forge ticket` adds "replacement after a conflict with main" to its replacement line, and the
ticket is never "yours" (`qa`, `dev`, state `replacement` or `running`). `forge ship <id>` (or without an id: the ticket is in
`human-review`) finds the open pull request of each branch and updates it: it opens none, and a newer `[forge ship]` note clears the mark
(the ticket then waits in `pr-review` as before). No reason, verb or contract is added. A delivered ticket without that mark (no
branch rewritten) still comes back to `pr-review` when its stack has no sub-task without a pull request.

### What a replacement mission may change, and what the host checks (T-154)

A replacement mission replays the commits of its sub-task and nothing else, except a **commit on top**:

- **A conflict of lines is solved inside the replayed commit**, which then carries that resolution only.
- **Anything beyond** (a call to adapt, a test to fix because the base changed a contract) is a **new commit on top of the
  stack**, never folded into a replayed commit, and the split is not redone.
- **One mission, one branch.** The mission writes on its own branch, `agent/<sub-task>`, and on no other: the commit on top
  goes on that branch, so it can only be written when the branch is the top of the ticket's stack (the case where the base moved
  on files of the stack, where the program replays the stack first and the top goes to the agent). On a branch with another
  sub-task standing on it (a conflict in the middle of the stack) the mission resolves the conflict only, and says in its
  report what the move of the base asks for; the host refuses a commit on top there.
- **The check at `done`.** The host copies the agent's branch under a waiting reference, then replays each commit of the earlier
  branch itself (`merge-tree`, no work tree, no file extracted) onto the commit the agent put before it, and compares trees. A
  replayed commit must equal that replay, except in the files git says are in conflict (the resolution). A file that differs
  anywhere else, a commit of the earlier branch left out (unless it became empty), a changed author or message, a merge commit,
  or a commit on top where another sub-task stands on the branch is **refused, with the reason**: the agent fixes its branch and
  reports again, and the team mirror keeps the earlier branch until then. The check goes in no agent's hands: it reads no message,
  branch name or report as proof.
- **What it does not see.** The content of a resolution inside the files in conflict (the review and the CI judge it); the content
  of a commit on top (its own pull request is read by the QA and by you); a conflict of renaming whose resolution touches
  paths other than those git names (refused, possibly wrongly); and a branch it cannot replay (no record of the base it was built
  on, more than 100 commits of its own, a merge commit or an unusual header in the earlier branch), which it then accepts as
  before, without comparing, and says so in its journal line.
- **Without a commit on top**, the end is the normal one: `done` with the report. The event of `done` carries `onTop`, the
  number of commits on top the host found (absent when nothing was compared). `done --no-commit` stays closed to a replacement.
- The agent creates no sub-task and reaches no pile but its ticket's: the verbs of an executor are `done`, `status`, `ask`,
  `no-object` and `interim`, and the host copies one branch, the one of the mission.

### The sub-task of resolution (T-154)

When a replacement mission is handed in (`done`), the **orchestrator** creates a sub-task of the ticket for it. The agent never
creates it: no verb of an executor creates a sub-task, and the one the orchestrator writes comes from the event the host
journaled, not from anything the agent says.

- **What it is.** An `implementation` sub-task, never a new kind (an older console refuses a kind that is neither `implementation`
  nor `fix`), marked by the first line of its text, `[forge resolution] replaced <sub-task> event <n>`, under the title
  `Resolution of the replacement of <sub-task>`. A defect text written by an agent cannot take the mark: it goes with a title forge
  writes. It is **one per replacement**: two replacements in a row give two sub-tasks, each with its own report. It is visible
  in `forge ticket <id>` with the others (an optional field `resolves` in the JSON form names the sub-task replaced; an older
  console reads it as an ordinary sub-task). It is created at the top of the stack (position after every other, rank after every
  other), and is closed the moment it is created: it is never given to a developer.
- **What it carries.** The agent's report (what was in conflict or in cause, what was changed, what was verified), quoted as a
  datum: the report of the developer of the replaced sub-task stays under that sub-task, and the next missions, the QA and the
  review report read both.
- **With commits on top** (`onTop` above 0 in the event): the host separates those commits from the replayed branch onto
  `agent/<resolution>` (the control-only verb `split`, refused anywhere but the top of the stack, never overwriting a branch
  that exists, harmless when asked again), and the sub-task is `done` with that branch. It is a pull request of its own at the
  top of the stack, shipped like any other (`forge fetch`, `forge ship`, the order of the stack, the CI branch by branch, a pull
  request text asked of the QA). The replayed branch keeps its replayed commits alone.
- **Without commits on top**: the sub-task is `cancelled` with a `[forge no-commit]` note, like a sub-task finished without a
  commit: no branch, no pull request, and its report still reaches the next missions, the QA and the review report.
- **A ticket that waits for this one** starts from the top of the stack, so from the branch of the resolution when it has one: a
  ticket already begun on the former top is moved by the usual rule (a base that changed goes to the replacement).
- **The bounded QA stays bounded** ([below](#after-a-replacement-the-qa-is-the-size-of-what-moved-t-118)): a resolution settled
  since the last passed QA is not a new top without a "before" that widens the QA; the QA is handed its commits on top and its
  report as data, and writes its pull request text. A development written since the last passed QA still gives the full QA.
- **A red CI after a replacement takes the road it already had**: the fix of the CI on the red branch (the resolution's too).
  When the base moved under that branch since the last QA, the mission of the fix says so.

### After a replacement, the QA is the size of what moved (T-118)

After a replacement the host compares the stack before and after, commit by commit, on its mirrors, without an agent. A
commit is **replayed identically** when it is the same change line for line (the added and removed lines compared
byte for byte, spaces and line endings included, with the same files, modes, author, author date and message); it is
**changed** when its content differs (a conflict an agent resolved), when it was added, removed or cut, or when
the host cannot prove it identical: a doubt is "changed". The result is a list of the changed commits with their
files and of the files the stack has in common with what arrived on the base. What an agent says of its rebase is not in it.

**What "identical" proves (T-125).** Outside the files the base changed on arriving, a commit is identical only if,
for each of its files, the content before and after the commit is the same in the stack before and after, byte for
byte: a line put somewhere else changes it, so the commit is "changed". A faithful replay always passes. In a file the
base changed the contents differ anyway and the place of the lines cannot be proven by content: there, only a replay
by the program (no agent, no conflict) is believed, and a commit with the same lines counts as identical. After a rebase
by an agent (or when the branch already stood on its base, or the host's answer was lost, or the notes do not say by
whom) such a commit is not "identical" but **to re-read in the files in common**: the QA reads it against what it was
before, in those files only. Who replaced each branch is read in the orchestrator's notes, which an agent does not
write; a missing or ambiguous note counts as an agent. The mission of the QA of the replacement gives three lists per
branch (changed commits, commits to re-read in the files in common, the number of commits proven identical), and
only the last are not to be re-read. The start note and the review report say, per branch, who replaced it and how many
commits were re-read for that reason; they never say "replayed identically" of a branch an agent resolved.

- A ticket whose last QA passed, and whose code was written since only by the replacement, gets a **QA of the
  replacement**: it reads each changed commit against what it was before, runs the type check and the tests of the
  changed files and of the files in common, and tries the ticket only where what arrived touches what it changes. It
  does not run the whole suite, redo the whole exercise or read the whole stack. The reviews the repository requires run
  again only if a critical file is among the changed commits or the files in common, and on those commits.
- Its verdict is the first line of its report, read by the program: `Verdict: ok` (the ticket goes back to your review),
  `Verdict: ko` (a defect, a fix, as in any QA) or `Verdict: full QA` (a doubt, or what arrived changes the substance of
  the ticket). A missing or unreadable line counts as `full QA`.
- **The QA stays whole** for the first QA of a ticket, after a development or a fix, when the QA of the replacement asks for it,
  when you ask (`ticket.replace` keeps the path above: the stack replaced, then the whole QA), and when the host cannot
  establish the list.
- **What you read.** The review report says, under "What was verified", what each QA covered: the full QA on which
  commit, the QA of a replacement on which commit, with the number of commits replayed identically and the list of changed
  commits. A conflict of substance, resolved in a branch below the top, is read under "Needs your attention" and in the pull
  request text of that branch. The pull request texts of the last full QA stand, except for the branches with a changed commit.
  The coverage is in the text of the review report: there is no field for it in the connector or the protocol.

The verified point is remembered: a "nothing to do" or a case 1 holds up to the commit of the base it looked at, and
one more advance looks only at what arrived since. One examination at a time per ticket, none for a ticket waiting for
your answer. Nothing changes before a QA or at the QA. What this page says of the parts that touch you:

- **You can always ask for the replacement.** `forge ticket <id> replace` (or **Replacer la pile** in the console)
  sends `ticket.replace`: the ticket goes back to `qa`, its stack is replaced on its base first, then an agent reads what
  arrived on the base against what the stack does, text conflict or not (the note of the gesture carries the `Reread:` line
  that the rebase mission reads), then the QA runs again. It never starts alone: it is yours alone, the Pilot has no such verb,
  and a ticket that is not in review is refused. When the base has nothing new to read, the answer says so (`warnings`) and
  only the replacement and the QA run.
- **`forge ship` says what it ships.** Before it asks, it says that the stack is behind its base and by how many
  commits since its last QA, and the reasons "nothing to do" an agent gave since then. It refuses nothing: GitHub
  merges a pull request without a text conflict and its CI tests the merged result. The reasons are an agent's words,
  shown as data (bounded, without control characters), never an instruction.
- **The review report says which open tickets change the same files.** When the ticket enters `human-review`, one
  line of its attention names the other open tickets on the same repository whose stack changes some of the same
  files, and how many (the same calculation as for what arrived on the base, between two stacks, made by the host
  without writing anything). It is information: nothing waits, nothing is refused, no agent judges it, and you choose
  the order of the merges. A ticket that starts from another ticket's branch compares the files of its whole
  stack against the base, so it also counts what the ticket below it changes. The line is not written when the host
  does not answer: that never holds the review.

### Required checks (removed)

Forge no longer asks for checks the spec lists. A section **Vérifications exigées** in an older spec
is plain text that nothing reads: no `V<n>:` line is expected in a report, no `[forge checks]` request
opens, no `[forge proofs]` note is written, and `forge ship` and `forge ticket` show no proofs left
and no waived checks. A clean QA sends the ticket to `human-review`, and what the QA could not run
(a real Incus, your own machine) is in `Needs your attention` of the review report, with what it did
run and see under `What was verified`. A spec says what to test in prose, in its own "Tests" section.

A `[forge checks]` request that was still open when the host was updated holds nothing any more, and
you have nothing to answer: a ticket it held in `qa`, whose last QA said ok and whose code has not changed
since, goes to `human-review` at the next tick. If code was written since the verdict, the QA runs again, like
for any ticket. The old notes (`[forge checks] closed`, `spec changed`, `[forge proofs]`) stay in the ticket as comments that nothing reads.

**The QA reads the whole stack, besides running it.** A fresh-context reviewer (the `stack-reviewer` sub-agent of the QA: it did not write the code, changes nothing and runs no check) reads the whole difference of the stack against the brief and the spec, in this order: each request (done, not done, done differently, a gap no report says), real defects with a failing scenario, what reports, comments and docs claim against the code, then the repository's own rules. The QA checks each finding at its line and sorts in three: **blocking** (a proven defect, an old defect the change makes reachable or worse included: it creates a fix like a failing test, for the sub-task that introduced it or for the ticket when it is transverse; never a preference, a style, a choice the spec leaves open, or a deduction not verified), **notebook** (an observation: something that was there before the ticket, an improvement or an idea, [below](#the-notebook); none is the normal case), **attention** (one line each, most important first, none is valid; they go in the review report and in the pull request texts). A doubt is decided by the QA, who writes what it saw, decided, why, and what you say to undo it; it asks you (`forge-team ask`) only when deciding alone would cost much and undo badly (requests of the brief that contradict, a contract, a security boundary, an irreversible gesture). The reviews the repository itself requires before publishing (for example a security reviewer it defines) run in the QA, once, on the whole range, after the last commit; each verdict names the commit it covers. An ok is refused (the QA runs again) when its report has no stack review, or when a review covers a commit that is no longer the top of the stack. After a fix or a replacement the review checks each earlier finding first, then what the change touches. The review report shows what was checked, what was not read and what is deduced without proof. The QA role's model (`forge agents set qa …`) is the review's: give it your most capable one.

**The notebook.** What a QA sees and the ticket does not hold goes to a notebook, one per project, kept by forge: a defect that was there before the ticket, a security hole, an improvement, an idea. It is not a list of tickets: nothing it holds becomes work without a gesture of yours, and that gesture is not part of the notebook yet. A QA no longer proposes a follow-up ticket; its report carries `observations`, a list that is empty in the normal case, and the orchestrator writes them when it accepts the report, whatever the verdict. An entry says where it comes from (the ticket, the QA's event, the date), its kind (`old-defect`, `vulnerability`, `improvement`, `idea`), the files, a text that stands alone, and whether it is urgent (only a `vulnerability` can be: an old and serious hole, shown in the console at once, with a banner, without opening the notebook). The notebook lives in the orchestrator's state (`notebook/`, one JSON file per entry, taken by a backup of the forge's state), a folder no agent writes and no container of an agent mounts. An entry is an agent's text: kept and shown, never obeyed. It enters the instruction of no developer; the next QA of the same ticket is given that ticket's entries, quoted as data, so as not to deposit them again; the Pilot does not read the notebook. A security finding in an entry never goes in a committed file or a pull request text. The host checks the observations at `done` like the rest of the report (at most 5, lengths, one line where one is needed, no secret or host value) and refuses the report otherwise. You read the notebook in the console (**Carnet**: the subjects first, urgent ones on top, filtered by kind and state, searched and sorted there, with the number of observations waiting and **Consolider maintenant**; every observation one click away) or with `forge call notebook.read` ([reading](reading.md#the-notebook-notebookread)). A point of your own review that does not block goes there too, as an entry whose author is your review (the Pilot's `forge-team notebook-add`); the Pilot creates a ticket only when you ask for one in so many words. What the Pilot deposits (`forge-team notebook-add`, a non-blocking point of your review) passes the same checks as a QA report: the host's check for a secret or a host value (the same function), and at most 5 entries from the Pilot per ticket, after which the verb refuses and says so. The consolidation of the notebook (a mission without a ticket, [executors](executors.md)) starts alone when at least five observations are pending and nothing else waits for an executor, with something new since the previous one; « Consolidate now » starts one at the first free executor, ahead of everything else, with one observation pending at least. A failure or a refused result changes nothing, and two failures in a row stop the start alone.

A proposal of follow-up that was waiting when forge was updated to this version became entries, one per point, once (the proposal is closed by a `[forge follow-up] dropped` note that names the entries; replaying the update writes nothing more); one already accepted or refused stays as it was. The `[forge follow-up]` notes already written stay readable in the tickets.

### The QA's dossier: what you read before you ship (T-147)

When the QA says ok, it hands in more than a verdict: a **dossier** of four text pieces, each written by its own read-only sub-agent of the executor's kit ([executors](executors.md#vm-executors)), or said empty by the QA without it. `forge ticket <id>` and the review report give them in a fixed order: the verdict, then **delivery notes** (what you must do or know to ship: a migration, a variable or a secret to add, a deploy order, a broken contract, a rollback; a variable is named, never given its value), **tests for you to run** (step by step, what to run and what to see: what the QA could not try), the **gap with the frame** (a goal or an architecture choice of the project that the ticket makes false; until the connector gives a frame it says that none was given), the **summary** and then the texts of the pull requests. A piece with nothing to say still appears and says `Nothing.`: you know it was looked at. A ko gives none of them, except the ko of the last try (the third in a row, see [QA](#qa)), which gives the pieces it can, none required. They are an agent's texts, shown as data: none approves anything or runs anything, and none goes to GitHub.

#### The walkthrough and the sensitivity (T-156)
The dossier also carries a **walkthrough**: the change in steps, in the order to read it, each with a title, what it does and why, its files (and line ranges) and a **sensitivity**, `high`, `normal` or `low`, with its reason. The sensitivity says what the step touches (a right, a secret, a contract, a critical file, data), not the chance that it goes wrong, and it is an aid to reading: a `low` step excuses you from nothing and nothing is approved or shipped by it. A sub-task's sensitivity is the highest of the steps that touch it, the ticket's the highest of all; `forge tickets` shows the ticket's. The program, not the QA, checks that every file and range exists at the tested commit and computes what the ticket changes and no step covers, hunk by hunk; the QA completes it twice at most, and then forge puts what is missing in a last step and marks the walkthrough **not complete**: `forge ticket <id>` says so. It is a mark for you to read, never a refusal of the QA and never a reason to hold the ticket. The whole walkthrough is read in `forge ticket <id>` and its JSON form; the console screen comes with another brief. **A walkthrough forge could not check, or that the QA did not render, is said** (T-166): the review report says it under "Needs your attention" with its cause, `forge ticket <id>` prints it, and the sensitivity of the ticket reads `unknown` (also in `forge tickets`), never absent; the QA's ok is accepted as before. The step forge adds for what no step covers takes the highest level of the other steps. A workstation older than this reads the display of before, and shows `unknown` as it is.

**What a pull request says of it.** `forge ship` ends the text of each pull request with a short summary of the walkthrough, made by a program and never written by an agent: a fixed title, then, for that sub-task's branch, the steps that touch it in reading order, each with its title, its sensitivity and its files (the mark "not complete" when there is one). No description, no line range and no reason for the sensitivity: that is read in the console. It is bounded (6 000 characters at most, and what the QA's text leaves of GitHub's 65 536; past it, it is cut with a mark that points to `forge ticket <id>`). It is added after the four checks of the text, as the author line is: the proposal stays a title and a body, and nothing in a text can make a block. A step title goes through the checks as pull request text first (they refuse a secret), then is written whole as a literal text, in a code span, on one line: any scheme, HTML tag, reference to an issue, a pull request or an account, and any mention is inert in it by one general rule, not by a list of forms, and a `<code>` tag an agent writes is text like the rest. The cost is a title in a fixed-width font, without emphasis or link. What the QA cannot render (how GitHub shows the block) goes to the human's list of tests, one test per family of title. The block is the one place of a pull request text where a link stays clickable: its links are made only of the repository's address, the published commit and a path checked when the walkthrough was kept, encoded; a path that cannot be encoded safely is shown without a link. Links are made only when the files of the published commit are those the QA tested (`forge ship` signs the stack again, and checks that the trees are the same; the spec commit forge may add on the top is allowed for); otherwise the block has titles, sensitivity and file names, no link. `forge ship` shows the block whole before the question, with the commit written as zeros, because only signing makes it known: that and the dropped links are the only difference with what is published, and what leaves is composed again and refused if it is not the block that was shown. No code checks that a step title carries no security finding: the skill of the QA says not to write one.

**The summary replaces the text of the plan.** For a ticket that passed its QA, `forge ticket` and the console show the summary the QA wrote (what was done, and in which areas of the repository; the console shows it in a block, named as an agent's text, so that no link, image or mention in it acts) where they showed the text drawn from the ticket's plan. A ticket with no QA summary (not yet through the QA, a ko since, a report from before, a host from before) shows its own text as before; the text of the ticket is never erased from its base, only the reading changes. The summary travels in a note of the ticket like the other pieces, so the connector does not change ([connector](connector.md)).

## Your review

`forge tickets` lists the tickets under way and says which wait for you
(an answer, a review); `forge ticket <id>` reads one whole. `forge fetch <ticket>` brings
its branches to your clone and shows its stack with the command that reads it
(see [Get the work back](#get-the-work-back)). Tell the Pilot your review (`forge pilot <ticket>`):
it sorts each point (a fix of a sub-task, a new sub-task, or a new
ticket for what does not hold this one). Your review is an order: the Pilot
creates them and tells you what it created and how it split them; it asks you
for more only on a precise point it doubts, which it names, and the rest does not wait. Any fix sends the ticket through development, the rebases and the QA
again before it comes back to you.

Your review is written in the ticket as soon as the Pilot files its fixes
(`[forge fixes] received`), so it is never lost: a new Pilot session, `forge ticket`
and the console find it. A ticket that is busy (a rebase after another ticket was merged,
or a QA running) takes the fixes too: forge keeps them in the ticket and creates them
at the first safe moment, once, without a further gesture from you or the Pilot (the
ticket is then in review: `[forge fixes] created`). A fix deposited while a replacement
runs is created when it ends, before the QA, which then runs once on the corrected
stack. A QA already under way is useless: its agent is told to stop and report the
findings it has (the QA's verdict and defects are kept), has five minutes to do so,
then its mission is released, the fixes are created and the ticket goes back to `dev`.
On a ticket in development, a question of yours still open holds the fixes until you answer.
When forge creates the fixes on its own, it wakes the Pilot with a line that names them,
so that you are told; you never have to call the Pilot back. It also wakes the Pilot when a ticket that was already reviewed comes back to `human-review` after a replacement and a QA, so that a review you gave and it had not yet filed is filed then. Until then `forge tickets`,
`forge ticket`, `forge team status` and the console say how many fixes are deposited and
not yet created, with what they wait for: the end of a replacement, of the current
development, the QA delay, your answer to a request, or the next orchestrator turn. A review
still deposited when the ticket is cancelled or done is closed: `forge ticket` and `forge tickets` show it as closed, never as
deposited, and its fixes are not created. The Pilot's `create-fixes` then answers `pending: true` and creates nothing yet;
the whole list is the key, so the same list sent twice is one review.
A fix you ask for on a sub-task that is cancelled (returned as without object, for one) is created as a new sub-task at the top of the stack, never silently: the ticket's `[forge fixes] note:` and the answer of `create-fixes` (`onClosed`, one `{subtask, names, noObject}` per fix, present only when the fixes are created in the gesture, not when it answers `pending: true`) say which fix was created for which sub-task.
A review that forge reads back from the ticket base and finds altered (a title on two lines, a list or a text over the limits) is refused: nothing is created from it,
and it does not disappear. `forge ticket` shows it as `REFUSED` with the reason, `forge tickets`, `forge team status` and the console count it, and the Pilot is woken once to tell you why.
It stays until you deposit it again (a new review replaces it) or give it up (`forge-team discard-fixes <ticket> <review>`, the Pilot's verb, with its reason on stdin). The Pilot can discard only a refused review that is still the last one deposited: never a review that is pending, created, or already replaced. A discarded review is not lost to you: the ticket gets a `[forge fixes] discarded <review>: <reason>` note, and the review report lists, under "Needs your attention", what was removed (its fixes by title), forge's refusal and the Pilot's reason. If forge cannot write the refusal mark of an altered review (the ticket base is down), it retries the mark at the next `create-fixes` or turn, before anything else, and the Pilot is told the review is still pending.
The review comment is at most 262144 bytes; a larger one, or one the ticket base does not keep as written, is refused with its cause, never deposited silently.

## Get the work back

On your machine, in your own clone of the ticket's repository (not in the VM).

### Your review

```bash
forge fetch T-3
```

The first run asks the host which repository of the project this clone is,
adds a git remote named after it (`forge-web`) that points at the host's
agents' mirror, and says so, then fetches the `agent/*` branches the executors
handed back, without tags. The host serves the mirror and never runs git in an
agent's workspace. `forge fetch` also refreshes `origin`. With a ticket, it
shows that ticket's stack, bottom first, and the one command that reads it
whole:

```
T-3  human-review  Paginate the list
  agent/T-3.1  2 commits on origin/main
  agent/T-3.2  3 commits on agent/T-3.1, 1 not shipped

To do next:
  review the stack: can wait
    git log -p refs/remotes/origin/main..refs/remotes/forge-web/agent/T-3.2
```

A sub-task not done yet is said (`T-3 is still moving: …`), and so is a branch
missing from the agents' mirror. A ticket of another repository is refused,
naming the right one. Without a ticket, `forge fetch` lists every branch with
its commit count and the branch it started from. Tell the Pilot your review
(see [Your review](#your-review)); the ticket comes back to you once its fixes
passed development and QA.

### Ship

```bash
forge ship T-3
```

`forge ship <ticket>` takes a ticket in `human-review` (or `pr-review`, after
fixes) whose sub-tasks are all done; anything else is refused before anything
is signed: its stack still moves. It fetches again, then, bottom first:

- lists every commit it will sign, branch by branch, and asks once before
  signing (the agent may have committed since your review); each signature
  may need a touch of your key;
- says how many commits it will sign and that your key must be touched, then
  re-signs every commit that is not on GitHub yet, of every branch, in one run
  with your own git signing configuration, in a temporary worktree (your
  checkout is never touched, and no git hook runs there: the tree is the
  agent's); each branch is replayed on the signed tip of the one below. Only
  then does it push every `agent/<sub-task>`, and only after the last push does
  it open or update the pull requests and link them: signed, pushed, pull
  requests, in that order. A signing failure leaves nothing pushed, and the
  message says so; a push that stops says which branches left and which did
  not, opens no pull request, and running the command again pushes only the
  rest; a stop while opening the pull requests says which have one, and running
  again signs and pushes nothing. A branch already on GitHub as the team's is
  not touched, and the command says so;
- shows the text of each pull request before anything is signed. When the team
  proposed a title and body for a pull request (`forge ticket` shows them), you
  choose to publish that text, **edit it** (in `$VISUAL` or `$EDITOR`, the
  proposal as the starting text: the first line is the title), take the
  mechanical text instead (the commits' subjects: it is then shown whole and
  checked like the proposal, and you publish it, edit it or stop), or stop: a stop, or no terminal to ask, ships
  nothing. The text comes from a container and is published under your name,
  so it is cleaned of control and invisible characters and checked, **also
  after your edit**: a title over 200 characters (or on several lines, or
  empty) or a body over 65 500 characters (GitHub's 65 536, less the author line), and what looks like a secret, are refused, and
  the question then offers no way to publish it as it is. The four checks of
  the pull request text (T-140, the same function the host applied when the QA
  handed the text in) also apply to the team's text: a link shows its address
  in clear, a mention and a closing word are made inert (written in a `<code>`
  element: readable, no longer acting), an image that is not a path of the
  repository becomes its address in clear, and a secret refuses the text, naming
  the kind and never the value. This reverses T-85 (nothing neutralized in this
  mode): one rule for both modes, and a remote image acts when the page opens,
  which the source does not always show. What you edit yourself is your text:
  only the size and the secrets apply, and it is published as written. The text shown to you is the one that goes out, whole,
  never cut, **with the line `Written by the Runtime agent team.` that forge
  adds at the end of every pull request** (once: a text that already ends with
  that line does not get it twice; the line is not part of the 65 500
  characters); you publish it by the usual choice (open with this text,
  replace), and there is no "publish as it is" question. The mechanical text
  follows the same rule. A closed issue is
  announced before the question when the text you wrote holds one (the team's closing words are inert). Edit it says why when it gives nothing (no editor: `$VISUAL` and
  `$EDITOR` empty; an editor that returns at once, `code` without `-w`: the file is pre-filled and read back: the text
  comes back unchanged, never empty, and says so) and, when your edited text is refused again, says why. A text that closes an
  issue of the repository (`Fixes #12`, `Closes #12`, `Resolves owner/repo#12`,
  or `Fixes https://github.com/<org>/<repo>/issues/12`) is not refused: forge
  says so apart (`this text closes #12`, the reference as written) before it asks. A pull request that is
  already open: if the proposal differs from its title and body on GitHub,
  forge shows both and asks before replacing the text there; keeping GitHub's
  text is the other answer. Without a proposal (an older host, none written), a pull request
  that is about to be created gets the mechanical text, **shown whole and
  checked like a proposal**: you publish it, edit it or stop, and a stop
  signs and publishes nothing. An open pull request without a proposal keeps
  the text GitHub has;
- opens one pull request per sub-task, or finds the one that exists: the
  bottom one against the ticket's base (`main`), each other against the
  branch below. Without a proposal (the mechanical text you were shown), the title is the sub-task's title (its first line of text when the
  host does not send the optional `title` field) and the body lists
  its commits' subjects, then says `Ticket T-3, pull request 2
  of 2, carrying 1 sub-task.` (a pull request carries its sub-task and its
  fixes);
- links the pull requests as a GitHub stack with the `gh-stack` extension
  (`gh extension install github/gh-stack`), when it is installed: optional,
  the bases are right without it;
- marks the ticket shipped: it goes to `pr-review`, with each sub-task's pull
  request, and the orchestrator notes when (`[forge ship] <n> pull requests`),
  the time `forge tickets --json` gives as `waitingSince` while it waits for
  the merge.

### The team takes the signed commits back

`forge ship` re-signs the team's commits: the same trees, other ids. So that
the team's branch and GitHub's are the same afterwards, `forge ship` pairs, for
each branch, in order, each commit of the team with the signed commit that
replaces it, shows `N commits, N signed`, and sends the list to the host with the
ticket marked shipped (only to a host with the capability `git.align`; the list is
rebuilt from the trees on every delivery, never remembered). The orchestrator keeps
each list in the ticket (`[forge align] list: …`) and presents the lists of a
repository to the host at its next pass, after the origin mirror has the signed
branch: until then the ticket says once `[forge align] waiting: …` and nothing moves.

The host does not believe a list; it checks it, and the signature is not what it
checks (it holds no key and is given none): it compares trees. Every commit of
the list is in the origin mirror, the last one is on the delivered branch, each
pair has the same tree, the team's commits above the base of the branch are the
listed ones in the listed order and number, no signed commit stands between two
listed ones, the base of the signed commits has the tree of the team's base, a
branch above another of the list stands on its signed commit, and no executor
holds the branch. All or nothing for a repository: if one pair does not hold,
no branch moves and the ticket gets `[forge align] refused: <repository>
<branch> <signed tip> <reason>: <which pair>`; shipping again gives a new list. When
everything holds, each team branch becomes the signed branch (one transaction of
`update-ref`, each reference with its old value) and the record of each branch
follows its new base. A commit that GitHub has after the paired ones (forge's
spec, someone else's) is never taken.

An executor that takes up an aligned branch loses nothing: a fix after review
starts from the signed commit, and a clone that still carries the old unsigned
branch and has nothing more than it (its tip has the tree of the signed one)
restarts from the aligned branch; a clone with a commit of its own beyond is
refused as before, with the commands that say what to do.

A second ship after fixes pushes what grew, and **rewrites** a branch the
cascade rebased: every commit of its own, onto the branch below, pushed with
a lease on the exact commit your last ship pushed (recorded in your clone). A
stack the team replaced on a newer base is rewritten from its first branch,
even when that branch has the same changes, and so is the first branch above a
merged one (it goes onto the merged pull request's base); a branch whose base
did not move is neither signed nor pushed again. A commit someone else pushed
on GitHub's branch is **never replaced**, not even after a question: when a
rewrite would replace one (a clone that never shipped the ticket, or a commit
pushed since your last ship), `forge ship` names those commits and stops
before signing or pushing anything; ship again from the machine that shipped
the ticket before, or bring them into the sub-task's branch (removing the
branch from GitHub would close its pull request). The host keeps, for each
branch, the last signed tip a delivery told it (T-182): a clone with no trace
of its own asks for it, and when GitHub's branch is exactly that commit the
branch counts as shipped by you, and is replaced under it as the lease. A commit someone
else pushed on GitHub after your ship, when the branch is not rewritten, stays:
the next commits go on top of it. A sub-task whose pull request is merged is
skipped; the one above goes onto that pull request's base. A conflict stops
the ship at the commit it names.

`forge ship` needs the GitHub CLI, installed and logged in on your machine
(`gh auth login`). `--host <name>` picks the forge host when you have several.

### The spec in the repository

With `"specDir": "docs/specs"` on a repository of the project
(`project.repositories.<name>.specDir`, a relative folder), `forge ship` adds
one signed commit on top of the stack that writes the ticket's spec, and the
human's answers, to `docs/specs/T-3.md` (message `docs: spec of T-3`). It is
counted and named in the question, and made only when the text changed: a
review that changed the spec adds one commit at the next ship.

### Peer review

```bash
forge comments T-3
```

`forge comments <ticket>` reads the ticket's pull requests with your GitHub
access: their state, and the comments that may reach the Pilot: yours (marked
as the human's) and those of the accounts with write access or more on the
repository (their role on the repository, not their place in the
organization). A bot's or anyone else's comment is left out on your machine,
and the command says how many, login by login: on a public repository, anyone
can comment. The new ones are stored in the ticket, once each, and the Pilot's session gets one line naming the ticket and
the count; tell the Pilot in its terminal what to do with them. It sorts them
with you like a review, and creates fixes only once you agree. A fix sends the
ticket through development, QA and your review again, then `forge ship <ticket>`
updates the same pull requests. The command never merges, never comments on
GitHub and never changes a pull request.

### Done

You merge the pull requests on GitHub, bottom first. After each merge, GitHub
rebases the rest of the stack and signs the rewritten commits itself (GitHub as
committer). Then `forge comments
<ticket>` reads every pull request as merged and says so; it marks nothing
(it never did anything but read: the host's proof closes a ticket, see "A merged
pull request leaves the stack"). Run `forge sync`, which has the host prove each
branch and sets the ticket `done`. A pull request closed without a merge is said,
and the ticket stays in `pr-review`.

### Pull requests nobody needs any more (T-221)

A pull request that is left open when its sub-task is cancelled (by your gesture, by a plan that removes it, or by the replacement
finding all its commits in the branch below, which has no gesture), or when its ticket is cancelled, has no object. forge says
which ones in `ticket.read` (`prsToClose`, [reading](reading.md)), computed at each read, and your machine closes them (T-221's
next sub-tasks). The note `[forge pr] closed: <sub-task> <address> <reason>` in the ticket journal records a closure, or a pull
request found already closed or merged, and the pull request is not asked again. forge notes only what it did itself (closed or
found merged when it closed), never the state of a pull request read elsewhere. It never closes a merged pull request, nor one of
a live sub-task, and it never deletes a branch nor reopens a pull request. A failure changes nothing: the pull request is asked again.

### Several tickets at once

Several tickets can be under way on one repository while other developers
push to its base branch. Each ticket is a stack of its own, shipped as pull
requests of its own; their pull requests may conflict, and that is the normal
case.

- **A ticket is rebased only when it conflicts with its base**, never because
  the base moved (a delivered ticket in conflict included). At each turn the host tries the merge of the top of each
  stack with the tip of its base (in its own mirrors, without moving anything
  a container reads). A clean merge changes nothing: `forge tickets` says
  `(behind main)`. A conflict sends the ticket back to development, in `qa`,
  `human-review` or `pr-review` alike. No executor is needed for a branch
  that replays without conflict: the host's program replays its own commits
  one by one on the new base (same author, date and message, never signed,
  nothing checked out), from the lowest branch up, and runs no test. Only the
  first branch that does not replay as it is (a conflict, a commit that became
  empty, a merge commit, a branch of more than 100 commits) is sent to an
  agent, as a rebase mission, and the branches above it wait; once the agent
  is done they are replayed by the program in the same way, or go to an agent
  in their turn. The ticket then goes through QA again (whole, or the QA of the replacement when its last QA passed), and comes back
  to `human-review` (`forge tickets` says `(rebasing on main)` meanwhile; a delivered ticket reads "to ship again").
  The ticket says what happened in an `orchestrator` comment on each
  sub-task: `[forge replay]` for a branch replayed by the program (on what,
  how many commits), `[forge rebase]` for one that went to an agent (why).
  `forge ticket <id>` gathers these notes under **Replacement**, one line per
  branch (`by the program` or `by an agent`), and the console's **Rebase sur la
  base** panel shows the same lines.
  The QA runs the tests once, on the top of the stack, or, for a ticket whose QA had passed, the QA of the replacement
  checks what moved ([above](#after-a-replacement-the-qa-is-the-size-of-what-moved-t-118)); an agent that solved a
  conflict only checks what it touched (the types and the tests of the files in conflict, never a whole test file that
  outlasts a foreground command).
  **An interrupted replacement resumes.** A crash or a stop of the host in the
  middle of a stack leaves each branch either on its old tip or replayed whole:
  the program writes the new commits first, then moves the branch with one
  `update-ref` that only succeeds if the branch is still where it was read.
  The ticket goes back to `qa` before any branch moves, so a stack put back
  never sits in `human-review` without its QA. The next turn finds the first
  branch not yet on its base and goes on from there; a branch whose tip had
  moved but whose record had not is only brought up to date, and noted as
  `already stands on`. Nothing is replayed twice. A replacement whose answer
  is lost (a time-out, the control container stopped after the host wrote the
  branch) is found the same way: the note the answer would have produced is
  written when the turn resumes. Run
  `forge ship <ticket>` again: it rewrites the branches under their lease and
  keeps the pull requests.
  A ticket that starts from another ticket's branch follows the same rule: it
  is put back on that branch only when the branch was rewritten (the commit it
  is built on is no longer an ancestor) or when the trial merge conflicts, never
  because the awaited ticket only moved, and never before that ticket has
  passed its QA again. If the awaited ticket was shipped but its pull request was
  closed without being merged, nothing in forge sees it: `forge ship` of the
  ticket that starts from it stops and says so. `undepend` does not help: the
  channel refuses it on a started ticket. Reopen the pull request, or cancel the
  ticket and create it again on the default branch.
  **One proof of "merged", on the host (T-220).** "Is this branch in its base?" has a single
  answer, from one function of the host, the same to read and to act on (the replacement, `forge sync`,
  `forge ticket <id> merged`, the closing of tickets, the state of the pull requests, the refusal to cancel a
  merged sub-task, the review of a stack): a branch is merged when it is in its base by ancestry, or when
  merging it into the base changes nothing in the base's tree (a merge commit, a squash, a rebase, a base that
  moved after the merge). The proof is made on the tip of the team's branch against the host's `origin/<base>`
  mirror, so a team that carries a fix GitHub does not have yet is not merged. The branch needs a commit of
  its own beyond the base it was built on, and its tree must differ from that base: a branch emptied by an
  agent is never merged, and git attributes are neutralised during the proof. It has three values: **merged**;
  **not** (the base does not contain this change); **not proven**, with a closed reason (the mirror is not up
  to date, with its date; no common ancestor; the trial merge conflicts; the branch has no commit of its own;
  its start base is unknown; a time limit; an error of git). Not proven is not "not": nothing changes on the
  ticket, and forge refreshes the mirror and asks again at the next pass. A branch above is never merged because
  the one below is. A replacement does not play a branch the proof says merged, in reading or in action.
  A stack merged one pull request at a time and then rewritten by GitHub can leave a middle branch whose
  trial merge conflicts (a later branch re-edits the same file, already in the base): it is not proven, and
  the ticket is closed by your word (below), never by a second criterion.
  **A recorded pull request decides (T-239).** A sub-task that has a pull request recorded by `forge ship` is merged when GitHub
  says *that* pull request (read by its number, by `forge sync` on your workstation) is merged, and the host has redone two checks in
  its mirrors: the merge commit GitHub gives is in `origin/<base>` of the ticket (the right base), and the tip of the team's branch is in
  the tip the pull request had when it was merged (nothing is left on the team's side). Both pass: forge notes the merge with the mark
  "read on the pull request", and the sub-task **stays merged**: no later pass reads it again, whatever `main` becomes. The tree proof above
  stays for a sub-task **without** a recorded pull request; with one that `forge sync` has not read yet it may still say "merged", but it
  never says "not" or "conflict" against it: it says "not proven: the pull request is not read yet", and the ticket does not change.
  A pull request merged into another branch is not said merged, with its reason; a merge commit the mirror does not have yet is "not
  proven" after one refresh and one new read, never a refusal. **Work not delivered:** when the team holds commits the pull request did not
  have at its merge, the sub-task is merged and forge says so on the ticket (a note, then a problem at each pass): how many commits, and
  their short ids (at most ten, never their text). The ticket is **not closed in silence**; the work is neither lost nor dropped without your
  gesture. A host or a workstation from before this change keeps the tree proof, as before.
  The signature header `forge ship` wrote is dropped when a signed branch is
  replayed: the replayed commit is unsigned, and `forge ship` signs it again.
  **The host decides for itself.** It refuses to replace a branch an executor
  holds, and a branch onto a base other than the one its record notes, whatever
  the orchestrator asked (an unreadable mission key on an executor refuses too).
  One base change is accepted, on proof: the record notes the branch below, the
  stack now puts the branch on `origin/<default>`, and the commit the record says
  the branch stood on is an ancestor of that branch in the origin mirror (the
  branch below is merged by ancestry); the record then follows the stack. A
  squash merge has no such link: the refusal stands and the branch goes to an
  agent. A merge attribute an agent wrote (`.gitattributes`,
  `merge=union`) never resolves a conflict: the program reads none, so a
  conflict stays a conflict and goes to an agent. The fetch of the base is
  bounded (30 s) and its failure says so; the branch then goes to an agent like
  any replacement the program cannot do.
- **A defect found in a merged sub-task** (T-176). When the QA, a review of yours or a red CI blames a sub-task whose pull
  request is merged, forge does not write on that branch: the fix is created on the **top of the stack** (the highest live
  implementation sub-task of the repository that is not merged; a finished sub-task that is not merged is still live), and its
  mission says where the defect comes from (the merged sub-task, the text of the defect quoted as data) and that the code to
  correct is already in the base. When every implementation sub-task of the stack is merged, the defect becomes a **new
  implementation sub-task on the base**, with its own branch and its own pull request. `forge ticket` shows, under the fix,
  `repairs <merged sub-task>, whose pull request is merged: placed on <branch>`. A ticket stopped before by that refusal (a
  `ready` fix of a merged sub-task) starts again on its own at the next turn: forge cancels that fix with a note and creates
  its replacement the same way, with the same text; nothing is asked of you, and **Cancel sub-task** by hand is no longer the
  way out. A fix already under way (`in-dev`) is not touched. A fix of a cancelled sub-task still becomes a new implementation
  sub-task with a note, as before, and a fix of something that is not an implementation sub-task is still refused
  (`ticket-invalid`).
- **A merged pull request leaves the stack.** Once you merge the bottom pull
  request of a ticket, the sub-task above becomes the bottom, on the
  repository's base. When every pull request of the ticket is merged, it is
  `done`.
- **A merge is recognised in any state of the ticket.** A ticket that left
  `pr-review` (replaced in `dev`, sent back to `qa`, in `human-review`) is
  still read by `forge sync`. Before replacing a branch that has a pull
  request, the orchestrator asks the host for the proof above; a branch it
  proves merged is not sent to an agent, it is noted merged, the mission
  replacing it is withdrawn and its executor released. **A ticket becomes
  `done` only when every live implementation sub-task is proven by the host.**
  The note `[forge pr] merged:` carries a mark of how it was written: `proof
  host` (written after the proof: it is a proof everywhere), `proof human`
  (you closed the ticket on your word) or `proof poster` (written on what
  `forge sync` said, the host's proof not made yet). A note without a mark, from
  before, reads as `poster`: the host proves the branch again before the ticket
  goes `done`, and the word of your machine alone never closes a ticket.
  `forge sync` says, for each branch the host does not prove, which branch, against
  which base and why, and leaves the ticket as it is. `forge ticket <id> merged`
  is the same gesture by hand: the host proves every branch, says what it undoes,
  asks, and refuses naming the branch, the base and what is missing when the
  base does not contain the change. When the proof is "not proven" it shows the
  reason and asks whether to close the ticket on your word: the note then says
  it was closed by you without proof. Nothing closes by itself on "not proven".
  There is no other way to mark a ticket merged: `forge comments` no longer does
  it (the old host command `forge-host team merged`, which proved nothing, is removed).
  A merged sub-task is never cancelled, it is marked merged. If the
  replacement sent a half-delivered ticket (the bottom merged, a branch never
  pushed) back to `dev` or `qa`, `forge ship` still delivers what is missing,
  as long as what the review saw has not changed.
- **The host learns that the base moved and which pull requests are merged**
  in one of three ways, your choice:
  - **a deploy key**, per repository, optional: the host refreshes that
    repository's origin mirror by itself, at most every five minutes, with
    that key and nothing else. Create a read-only key on the host and add its
    public half to the repository (GitHub: *Settings → Deploy keys → Add
    deploy key*, *Allow write access* left unchecked):

    ```bash
    ssh <host> ssh-keygen -t ed25519 -N '' -C forge-web-deploy -f '~/.ssh/forge-web-deploy'
    ssh <host> cat '~/.ssh/forge-web-deploy.pub'
    ```

    then declare it and converge:

    ```json
    "repositories": { "web": { "repo": "acme/web", "deployKey": "~/.ssh/forge-web-deploy" } }
    ```

    `forge team converge` refuses a key file that is missing, a link, another
    user's, or of a mode other than 600. The key never enters a container.
    The pull requests' state still comes from your machine (`forge sync`).
  - **an interval**, from your machine while it is connected:

    ```bash
    forge sync --watch        # every 5 minutes; --watch 10 for every 10
                              # (pull requests only: it never uses your agent,
                              # so a repository without a deploy key waits for
                              # a forge sync by hand or the console's button)
    ```

  - **your trigger**, one pass:

    ```bash
    forge sync
    ```

  `forge sync` refreshes the origin mirror of each repository without a
  deploy key (through your SSH agent, forwarded in a connection of its own: a
  hardware key asks for a touch per repository), reads with `gh` the state of the pull requests of every ticket
  that has any, whatever its state (`pr-review`, `human-review`, `qa`, `dev`), and tells the host which are merged,
  each as soon as it is read. Without `gh`, or logged
  out, it refreshes the mirrors and says it read no pull request. `forge pilot`
  and `forge team sync` keep refreshing as before.

A ticket over several repositories, or built on another ticket's stack, is
not handled yet.

### A "work in progress" commit

When forge stops a mission (see "Stopping a mission" in [executors.md](executors.md)) and the agent left changes in the clone, the host commits them with the fixed message `chore: work in progress (mission stopped by forge)`. It is a normal commit on the sub-task's branch, copied to the team mirror like any other: a ticket that is stopped keeps everything that was done. The next mission of the sub-task starts from that branch and keeps the commit or folds it into its own. `forge fetch` shows it in the list of commits like any other, so you see it in your review; `forge ship` does not treat it differently, so read it (or ask for it to be reworded) before you ship.

### A stopped mission

When forge stops a mission, the agent may give an **interim report** (`forge-team interim --report-file`) within the 60 seconds; if it gives none, the host writes a minimal fixed one (the mission was interrupted, the work-in-progress commit if there was one, no report from the agent). Either way it becomes a comment on the sub-task whose first line is `[forge interim] <sub-task>`, with the agent's text quoted as data. It is kept like a mission report (bounded, never read as a gesture), but it is not the final report: it does not enter the review report, and a final report written after it replaces it for the next mission. The run ends `released`; no new outcome exists.

What becomes of the sub-task is decided by whoever stops the mission, not by the operation: a cancelled sub-task stays cancelled (the cancellation is recorded at once), and a sub-task still `in-dev` becomes `ready` again. Its next mission starts from its branch (work-in-progress commit included) and receives the interim report in an "Earlier mission, stopped by forge" section of its instruction, cut at 8 KiB. When the stop lost work (`lost`), that section says so in a fixed sentence with the closed code of the cause, never a text from the instance, even when the agent gave an interim report. A QA or recheck mission that is stopped has nothing to resume: it starts over whole.

### What a cancelled ticket keeps

A cancelled ticket can be [resumed as a new ticket](#resume-a-cancelled-ticket) that starts from its branches; the old one is not changed by it.

Cancelling a ticket (**Cancel**, after a yes) or a sub-task is recorded at once, as before; the missions under way are then **stopped**, not pulled: each executor gets its 60 seconds, the host commits what is left in the clone (the work-in-progress commit above) and copies the branch to the team mirror, then frees the executor. A cancelled ticket therefore keeps everything that was done, uncommitted changes of a dirty clone included, on its branches in the team mirror; its pull requests and brief links stay too. A "no" at the yes does nothing: nothing is recorded and nothing is stopped. If the host does not answer when you cancel, the cancellation stands and the next turn of forge stops the missions; a host older than the stop operation still releases the mission at once, as before. The interim report of each stopped mission is a `[forge interim]` comment on its sub-task, which stays cancelled.

## Rules for getting work back

- **Never run git yourself in `~/workspaces/<container>` on the host,** and do
  not `cd` there with a git-aware prompt. The agent controls that repository,
  hooks and `.git/config` included, and host git would run its commands as
  you. Fetch and ship from your machine, as in [Get the work back](#get-the-work-back).
- **Review agent code before running it on your machine.** Checking out an
  agent branch and running its scripts (`npm install`, test runners) runs the
  agent's code there.
- **Large files:** a repository with `"lfs": true` gives the executors its Git
  LFS files as real content: the host fetches the objects of the tip of every
  branch into the origin mirror with your forwarded SSH agent (`forge team converge`
  and `forge team sync`; it needs the `git-lfs` package, which the playbook
  installs), and the container reads them from that mirror, with no network
  and no credential. The first fetch can be large, and every copy counts: the
  mirror's `lfs/objects`, then the container's `.git/lfs/objects` and its
  working tree. The content is there for the tip of each branch; an older commit or
  a tag can give pointers. A repository without `lfs` gives pointers. Adding or changing an LFS file
  is not supported yet (the objects would not reach GitHub through
  `forge ship`). A clone takes `lfs` when it is made: changing it later does not
  convert an existing clone (delete the executor, and its workspace, once its
  work is fetched, then `forge team converge`).
- **Submodules:** not set up inside containers. The host mirrors the
  repository alone, so `git submodule update --init` fails for a relative URL
  (`../other.git` resolves to `/forge/other.git`, which does not exist), for
  an SSH URL (`git@github.com:…`, even to a public repository) and for a
  private repository (no SSH key nor GitHub credential in the container). A
  public HTTPS URL may work, egress permitting. Scripts that rely on a missing
  submodule fail in the container; the agent has to work around them.

Inside an executor, `origin` is a read-only mirror the host refreshes (with
`forge team sync <repository>`): the agent can `git fetch origin`, never push.
