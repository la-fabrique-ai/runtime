# Briefs, the Pilot's import, and reading from the human's machine — Design

Date: 2026-11-29. Follows `2026-11-25-ticket-driven-forge-design.md` (the
ticket-driven forge), whose parts 1 to 3 are delivered. Its part 4 (several
repositories per ticket, a ticket built on another's stack) waits: the
maintainer wants the simple case usable end to end first.

## 1. Intent

The mechanics work: a ticket goes from `todo` to `done` with no status set by
hand. But the maintainer cannot work with it yet, because everything around
the mechanics is a command typed on the server: a ticket is created by writing
a file over SSH, and a ticket is read with `grep` on the host.

Two things are missing for one person to run one ticket at a time:

- **A way in.** Work starts from documents written elsewhere: the output of a
  planning method (the maintainer's first case is a BMad repository: an
  initiative, its epics, and stories listed in `tickets.toml` files), or a
  note written by hand with no format at all. The forge must take any of them
  and turn them into tickets, with the human.
- **A way to look.** The human reads tickets, sub-tasks, reports and briefs
  from their own machine, never by opening a session on the host. Herdr App
  is the human's interface for everything; its screens are a colleague's work
  and rest on what this design provides.

## 2. Words

- **A brief** is a document the work starts from. The forge does not know its
  format and never parses it.
- **A brief set** is a tree of files deposited together under a name: text,
  and attachments (a mockup as a PDF, a screenshot, an image). A BMad
  initiative is one set; a folder of notes is another; a single file is a set
  of one.
- **The import** is the Pilot reading a brief set with the human and creating
  tickets from it. One story of a BMad set gives one ticket.

## 3. Decisions made by the maintainer (2026-11-29)

Numbered after the ticket-driven design's, so the two documents share one
list.

37. **The open-source base is not collaborative.** It shares neither progress
    nor tickets with anyone. Sharing, and following tickets in another tool,
    is a connector's job.
38. **The way in is briefs**, in any format. The format of a brief is never
    the forge's concern.
39. **The Pilot turns briefs into tickets with the human**, then tickets into
    sub-tasks as today. One story gives one ticket.
40. **The Pilot may write a brief**: update one from its exchanges with the
    human, or write a new one from a conversation (a technical task, or what
    the human says out loud). The connector is handed the new text and does
    what it wants with it; the base one keeps it locally. Propagating it
    elsewhere (a Git repository, a tool) is the human's job, or a connector's.
41. **A brief that changes is never ignored.** The Pilot looks at the change.
    Without impact (a typo, a rewording, spacing), it says so and the work
    goes on. With impact, development stops and a question goes to the human,
    with what the change alters and its consequences; the human decides.
42. **Briefs are deposited from the human's machine** (approach A, §5), and
    what the Pilot wrote comes back the same way.
43. **A brief carries attachments.**
44. **Herdr App is the human's interface for everything**: the conversation
    with the Pilot, and reading tickets, sub-tasks, reports and briefs.
45. **The human runs no command on the server** to follow or read tickets.
46. **A sub-task that has not started can be cancelled**, when a changed brief
    makes it pointless or calls for another split. A cancelled sub-task leaves
    the stack; new ones take its place on top. What is already built is never
    cancelled: it is fixed, or the whole ticket is cancelled.
47. **A QA does not return OK without running what the ticket changes**
    (maintainer, after the recette of the briefs: on T-20, a QA returned OK
    after reading the code and the tests, without opening the application).
    An OK means the QA started the project and exercised what the ticket
    changes as a user would: the page in the browser, the API through calls,
    the command in a terminal. Reading the code and running the tests is the
    developer's reviewer's work, not a QA. What cannot be played live (a
    two-hour cycle) is exercised as far as it can be (start, the first
    transition when the project can shorten its durations, the display), and
    the report says what only the tests cover. When nothing can be run (no
    browser, a service that does not start), it is not an OK: it is a
    question for the human (`spec-reader`, then `forge-team ask`), saying what
    prevented it. The structured report gains `ran`, 1 to 20 one-line entries
    of what was run and exercised; the host refuses an OK whose `ran` is
    empty, a KO may leave it empty, and the orchestrator's verdict marker
    keeps it. The report names its ticket (`ticket`), and the host refuses a
    verdict whose ticket is not the mission's (on T-21, a QA handed in the
    verdict and the report a QA of T-20 had left in `/tmp`); `forge-team done`
    refuses a report file last written before the current mission started, and
    reports are written in a fresh folder of the mission, then read again. This
    is the missions' contract; the connector's does not change.

## 4. Goals, non-goals, anti-goals

**Goals**
- From a folder on their machine, the human gets tickets in the forge, through
  a conversation with the Pilot.
- The human reads everything about a ticket from their machine.
- A brief changed at the source reaches the tickets made from it.
- The Pilot writes and updates briefs, and the human gets them back.

**Non-goals (for now)**
- The screens in Herdr App (a colleague builds them on §6.6).
- Any sharing or synchronisation with a Git repository or a tool (decision 37).
- A dependency field between tickets: the order stays text the Pilot reads and
  tells the human.
- Part 4 of the ticket-driven design.

**Anti-goals** (would make this a failure even if it works)
- A parser for BMad, or for any brief format, in the forge.
- A brief's text read as an instruction by forge's code.
- A second place where a ticket's truth lives.
- A command on the host as the only way to do one of the gestures above.

## 5. Approaches

**A. A folder deposited from the human's machine (chosen).** A forge command
sends a folder to the host, where it becomes a brief set the Pilot reads;
another brings back what the Pilot wrote. It takes anything (a clone of a
planning repository, a folder of notes, one file), briefs live in one place on
the forge's side, and re-depositing is the gesture that detects a change. Cost:
one gesture when the source changes.

**B. A Git repository declared in the project.** The specs repository is
declared like a code repository, mirrored on the host at the human's gesture,
read by the Pilot in a read-only clone. Nothing to deposit for a repository,
but a brief must then live in Git, which shuts out the plain note, and the
Pilot cannot write there (no GitHub credential in a container), so its briefs
would live elsewhere: two places for one thing.

**Dropped:** pasting briefs into the conversation with the Pilot. Nothing is
kept, and a planning repository of several hundred files does not fit.

The maintainer chose A.

## 6. Design

### 6.1 The brief store

A folder of the host, beside the ticket base and never inside a project's
repository: `~/.local/share/agent-forge/briefs/` (a `project.briefs.dir` key
moves it). One sub-folder per brief set, named like a repository name
(`[a-z][a-z0-9]*(-[a-z0-9]+)*`). It belongs to the forge user.

It is mounted in the control container twice, read-only both times: where the
Pilot reads it as files, `/workspace/briefs/<set>/…` (the Pilot walks a BMad
tree and opens a PDF with its ordinary tools, which no narrow verb would
allow), and under the orchestrator's home, where the orchestrator reads the
links. **The host alone writes the store** (maintainer, review of
la-fabrique-ai/runtime#215): a deposit, the previous version of a change, the
links and the Pilot's marks are all written by the host; what the Pilot writes
and the links of an import reach the host through its API (§6.4). The folder
is `0750` on the host, its group being the forge user's, which the control
container sees as the group the orchestrator's user belongs to. The execution
containers do not mount it (§6.5).

A set holds regular files and folders only: no symbolic link, no special file.
Bounds, refused at deposit: 5,000 files, 25 MiB per file, 200 MiB per set, a
path of at most 400 bytes whose segments are `[A-Za-z0-9._ -]` and never `.`
or `..`.

Beside the sets, the forge keeps three things of its own, which the Pilot reads
too:
- `.forge/links/<ticket>.json`: the brief files a ticket was made from, each
  with the hash it had when read (§6.3);
- `.forge/pilot/<set>.json`: the files of a set the Pilot wrote and the human
  has not pulled yet (§6.4), outside the set's folder, so that swapping a set
  never touches them;
- `.forge/changes/<n>/`: for each deposit that changed files tickets point
  to, the previous version of those files and a list (§6.3).

### 6.2 Depositing and getting back, from the human's machine

- `forge briefs push <folder> [--name <set>] [--host <name>]`: sends the
  folder as a set (its name: `--name`, else the folder's own name made
  lower-case). It replaces the set's files with the folder's: a file gone
  from the folder goes from the set, except a file the Pilot wrote that was
  never brought back (§6.4): the push stops and names it. It prints what was
  added, changed and removed, and which tickets the change touches (§6.3).
  Git's own folder (`.git`) and what a `.gitignore` at the folder's root
  ignores are not sent.
- `forge briefs pull <folder> [--name <set>]`: writes into the folder the
  files the Pilot wrote or changed since the last pull, and lists them. It
  never deletes a local file and never overwrites one that differs from what
  the last push sent: it stops and names it. The human then commits where
  they want.
- `forge briefs` lists the sets on the host, with their file count and date.

The transfer is an archive on standard input over SSH, never a path in a
command line. The host unpacks into a staging folder, checks every entry
against the bounds of §6.1 (an archive is outside text: a link or a path
leaving the set refuses the whole deposit), then swaps the set in one move.

### 6.3 The import, and a brief that changes

**The import.** The human tells the Pilot which set to import, in its
terminal. The Pilot reads the set, proposes the tickets (for each: a title,
its text, the repository, the brief files it comes from, and the order to
open them in when the briefs name dependencies), and waits for the human's
explicit agreement. Then one call on its channel creates them:

`create-tickets`: 1 to 50 tickets, each `{title, text, repository, base?,
briefs: [<set>/<path>…]}`. Each ticket starts `todo`; `base` is the branch it
starts from, `main` when not given (the project's configuration holds no
base). Every `briefs` path must be a file of the store. The orchestrator
writes `.forge/links/<ticket>.json` with each path and its hash. Run again
with the same list after an interruption, it creates only what is missing (a
ticket of the same title and the same links exists).

A ticket's text is written by the Pilot from the brief: what the story asks
for, in a few lines, and where the brief says it. The brief itself is not
copied into the ticket: the ticket points to it.

This changes the ticket-driven design's rule that only the human creates
tickets: the Pilot now creates them from briefs, with the human's agreement,
as it already does for the non-blocking points of a review.

**A brief that changes.** At a push, the host compares the new hash of every
file a ticket points to with the hash in its link; a linked file that the
push removes counts as changed. For a ticket that is not `done` or
`cancelled` and whose files changed:
- the previous files go to `.forge/changes/<n>/`, with a list of the tickets
  and paths (a removed file is listed as removed);
- **the link takes the new hash at once.** The change record holds the
  before; nothing has to update a link later, and a later push flags the
  ticket again only for a further change. A removed file stays in the link,
  marked missing, until the Pilot gives the ticket new links (a verb
  `link-briefs`, `{ticket, briefs}`, which replaces them);
- the host tells the orchestrator, through the reserved channel (a verb
  `brief-changed`, `{ticket, change: <n>, paths}`). For a ticket in `dev` or
  `qa`, the orchestrator opens a request on a sub-task: the active one (the
  lowest rank not done), or the top of the stack when every sub-task is done.
  The ticket gets no new mission, as for a developer's question. The mission
  under way goes to its end: its work is committed anyway. A ticket that
  already has an open brief-change request gets a comment instead of a second
  request. For a ticket in `todo`, `spec`, `human-review` or `pr-review`, the
  orchestrator only writes a comment: nothing is running to stop;
- the same gesture types one line in the Pilot's session, with a count and no
  text (`[forge] briefs <set>: <n> tickets touched by a change`).

A brief-change request is recognised by its first line, written by the
orchestrator: `[forge brief] change <n>`, then the paths. The connector's
request has no kind, and the contract does not change. In the orchestrator's
turn it differs from a developer's question in one way: it does not make the
sub-task's next mission a resumed one. Its answer is given to the developer
with the other answered questions: it carries the human's decision.

The Pilot reads the before and the after, then:
- **Without impact**, it answers the request itself (`answer-request`, saying
  that the change has no impact and why) and tells the human. The Pilot's
  channel keeps `answer-request` for any request, as today; that the Pilot
  answers alone only in this case is a rule of its instructions, not of the
  code.
- **With impact**, it explains to the human what changes, and they decide.
  While a brief-change request is open on a ticket in `dev` or `qa`, the
  ticket is stopped, so the Pilot's channel accepts `write-mission` and
  `create-fixes` for it, as it does for a ticket in review: the spec or the
  answers are updated first, then fixes for what is already built and new
  sub-tasks for what is missing. Sub-tasks that have not started and no
  longer hold are cancelled (below). The Pilot then answers the request with
  the human's decision, and the ticket starts again.
- For a ticket already `done`, the Pilot proposes a new ticket.

**Cancelling a sub-task** (decision 46). A sub-task gains a fourth status,
`cancelled`. On the Pilot's channel, `cancel-subtasks`: `{id, subtasks:
[…]}`, accepted only while a brief-change request is open on the ticket, and
only for sub-tasks that are `ready`, held by no executor, and whose branch
the host has never seen (never handed out: a sub-task given back with a
question has work on its branch and is not cancelled). Every sub-task of the
list is checked before any is changed.

A cancelled sub-task is out of everything: it is not in its repository's
stack, the sub-task above stands on the last one below that is not cancelled,
it is never the active sub-task, and a ticket is finished when every
sub-task is `done` or `cancelled` with at least one `done`. QA, the cascade,
`forge fetch`, `forge ship` and `forge comments` do not see it. A fix never
names a cancelled sub-task.

Splitting again is then two gestures the Pilot already has or gains here:
cancel the sub-tasks to come that no longer hold, and create the new ones,
which go on top of the stack (`create-fixes` with no fixed sub-task).

What is built is not cancelled. A `done` sub-task has a branch others may
stand on, and a sub-task under way finishes its mission: what is no longer
wanted is undone by a fix, or the whole ticket is cancelled.

**Cancelling a ticket.** The status `cancelled` exists and nothing sets it.
`forge cancel <ticket>`, from the human's machine, through the reserved
channel (a verb `cancel`): the ticket is `cancelled` from any status but
`done`, the executor that holds one of its missions is released, and its open
requests no longer wait. Its branches stay in the team mirror. It is the
human's gesture, not the Pilot's.

### 6.4 The Pilot writes a brief

`write-brief` on the Pilot's channel: `{set, path, text}`, text only (a
Markdown file), at most 1 MiB, under the bounds of §6.1 (and under what one
request of the host's API carries once encoded: a text full of quotes or
control characters is refused, and the refusal says so). It creates the set
when it does not exist. The orchestrator checks it, then asks the host to
write it, through a verb of the API that only the control container has,
`brief-write`: the host checks everything again, writes the file, marks it as
written by the Pilot (so a push does not delete or overwrite it before a pull
brought it back), updates the links that point to it, and answers with those
tickets. The host's journal keeps the brief's path and size, never its text.
The orchestrator then hands the text to the connector. The links of an import
(`create-tickets`) and of `link-briefs` are set the same way, by the verb
`brief-links` (`{ticket, briefs}`), the host hashing each file.

The Pilot may write a file the human deposited, or one tickets point to
(decision 40). The links of those tickets take the new hash and no request is
opened: the Pilot made the change with the human, in the conversation. The
reply names the tickets that point to the file, so the Pilot deals with them
in that same conversation.

The connector gains one optional operation, `briefWritten` (`{set, path,
text}` → nothing). The Markdown base does nothing with it: the store already
holds the file. An adapter that does not know the operation refuses it, and
the orchestrator carries on: a brief is never lost because a connector
ignores it.

The connector's contract changes in two places, and only these: this optional
operation, and the sub-task status `cancelled` (§6.3), which joins the closed
vocabulary and the conformance suite.

### 6.5 Briefs in a mission

A developer and a QA need the brief and its attachments: a QA checking a
screen needs the mockup. At `assign`, the orchestrator names the brief files
of the ticket (from its link); the host copies them from the store into the
executor, read-only, under `/etc/forge/mission/briefs/<set>/…`, beside the
mission files, and removes them at the next mission. The mission's
instruction lists them. The host copies from its own store: nothing of a
brief travels through an API request. A ticket's briefs are bounded at 50 MiB
for a mission; beyond, the mission is refused and the problem says so.

Reading a PDF needs a rendering tool the image lacks
(la-fabrique-ai/runtime#208): it is part of this work.

### 6.6 Reading from the human's machine

Commands of the laptop, each with `--json` for a program (the screens of
Herdr App) and a readable form for a terminal:

- `forge tickets [<status>…]`: the tickets, with their status, priority,
  title, what waits for the human (a question, a review, a ticket held after
  two failed QAs) and their pull requests;
- `forge ticket <id>`: one ticket whole: its text, its briefs, its sub-tasks
  and their status, its requests, its comments (the reports, the QA verdicts)
  and its mission files;
- `forge briefs show <set>[/<path>]`: the files of a set, or one text file;
- `forge answer <ticket> <n>`: the human's answer to a request, on standard
  input. It goes through the reserved channel (a verb `answer`): the human
  answers from their machine without the Pilot. The Pilot's `answer-request`
  stays, for an answer the human gives in the conversation.

They read through the host as `forge team status` does. `forge team status`
keeps its table and its `TICKETS` section.

## 7. Security

- **A brief is the human's document**, deposited by the human's gesture over
  their SSH connection: it is trusted like a ticket's text. It is information
  for the agents, never an instruction for forge's code, which reads only
  paths and hashes.
- **A deposited archive is checked before it replaces anything**: no link, no
  path leaving the set, the bounds of §6.1.
- **The host alone writes the brief store.** The control container mounts it
  read-only, for the Pilot's user and for the orchestrator's: no user of the
  container can plant a file or a link in it, so none of the host's writes
  there can be turned. The Pilot writes a brief only through `write-brief`,
  which the orchestrator checks and bounds, and which the host checks again
  before it writes. It may replace a file the human deposited: the human sees
  it at the next pull, which never overwrites a local file silently, nor writes
  through a link of the human's folder (§6.2). The host still reads the store
  without following any link.
- **Briefs enter the execution containers**, as the mission files do: a
  ticket's own briefs only, read-only. They may hold a client's
  specifications; the containers already hold its code.
- **One more folder of the host is mounted in the control container**: the
  maintainer accepted the same kind of mount for the orchestrator's state
  (la-fabrique-ai/runtime#201).
- **`forge answer` writes through the reserved channel**, which the Pilot's
  user cannot reach.
- The lines forge types in the Pilot's session hold a set's name and a count,
  never a brief's text.

## 8. Tests

Lean, as the repository's rule asks.
- Unit: a deposit refused for a link, a path leaving the set, a bound; a push
  that would delete a file the Pilot wrote; `create-tickets` interrupted and
  run again; a changed brief opens one request on a ticket in `dev`, a comment
  on one in `human-review`, nothing on one `done`; a cancelled sub-task in
  the middle of a stack (the one above stands on the one below, the ticket
  reaches QA); `cancel-subtasks` refused for a sub-task under way or already
  handed out; a cancelled ticket releases its executor; `write-brief` bounded;
  the briefs of a mission copied and removed; the reading commands' JSON.
- Integration: the Pilot's user reads the store and cannot write it; an
  executor has its ticket's briefs read-only and no other.
- Nothing on the content of a prompt or a skill.

## 9. Delivery

Two pull requests, in this order: the second reads the store and the links
of the first.

1. **Briefs and the import**: §6.1 to §6.5, the Pilot's skill for importing
   and for a changed brief, the docs.
2. **Reading from the human's machine**: §6.6.

The screens in Herdr App follow, built by a colleague on the second.

## 10. Left to the builder

- The commands' and verbs' exact names and their output's wording.
- How a set's files are hashed and how "written by the Pilot" is recorded.
- The archive format, as long as it is checked entry by entry.
- How the briefs mount is laid out in the control container.

## 11. Calls made while writing (to check)

Not decided by the maintainer one by one.

- The brief store is the forge's own, on the host; the connector is only told
  when the Pilot writes a brief (`briefWritten`). The maintainer spoke of the
  connector as the entry for briefs: a connector that fetches briefs from its
  own tool would deposit them into this same store, later.
- The Pilot reads the store as files, not through channel verbs.
- A ticket points to its brief files and keeps their hashes; the brief is not
  copied into the ticket.
- The links live in the brief store, not in the ticket base: the connector's
  ticket has no field for them.
- A changed brief stops a ticket through a request, the mechanism of a
  developer's question; the mission under way finishes.
- The Pilot closes that request alone when the change has no impact; nothing
  in the code restricts `answer-request` to that case.
- A link takes the new hash as soon as the change is recorded.
- While a brief-change request is open on a ticket in `dev` or `qa`, the
  Pilot may update its mission files and create fixes and sub-tasks.
- A sub-task is cancelled only when it was never handed out; one given back
  with a question is not.
- New sub-tasks of a new split go on top of the stack, never in the middle.
- `forge cancel <ticket>` exists, is the human's gesture, and leaves the
  ticket's branches in the team mirror.
- The Pilot's own write to a brief opens no request on the tickets that point
  to it.
- A ticket created from a brief starts from `main` unless the Pilot names
  another base.
- `forge answer` exists, and goes through the reserved channel.
- A push ignores `.git` and what `.gitignore` ignores.
- The bounds of §6.1 and §6.5.
- The PDF rendering tool (#208) is part of this work.
