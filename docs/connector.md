# Writing a ticket connector for forge

forge runs teams of Claude Code agents that work from tickets. It reads and
writes those tickets through a **connector**: one interface, twenty-three
operations and five optional ones. The connector that ships with forge is a folder of Markdown files
(the *Markdown base*). This page tells you how to write a connector for
another ticket manager (Linear, Jira, your own) as an **adapter**: a program of
your own, in any language, that forge runs.

**Reading the changes.** A change to the connector is **optional** or
**required** for an adapter. An optional one (a new operation, a new field) is
one your adapter can ignore: it keeps working, and forge behaves as it did
before; this page says what forge does without it. A required one, or a change
that breaks an existing adapter, is never made without the maintainer's
approval. To see what changed, read the `Contracts` lines of the merged pull
requests of the repository: each says whether the connector changed, and how.

## Plugging it in

On the forge host, in `~/.config/agent-forge/config.json`:

```json
{
  "project": {
    "tickets": {
      "adapter": {
        "command": "/opt/tickets/my-adapter",
        "credential": "~/.config/agent-forge/my-adapter-token"
      }
    }
  }
}
```

- `command`: the absolute path of your executable on the host: one file, run
  with no argument (a script with a shebang, or a binary). What it needs to
  run (an interpreter) must be in the orchestrator's container's image (the base image).
- `credential`: optional, the path of the file holding your ticket manager's
  token on the host.

Then `forge team converge` (or `forge team up` from your machine). It copies
both into the orchestrator's container, under `/var/lib/forge-orch/adapter` (mode
`0700`, owned by the orchestrator's user): the executable in mode `0700`, the
credential file in `0600`. The agents' user cannot read either. The
orchestrator then reads and writes the tickets through your adapter instead of
the Markdown base, which is neither created nor mounted. Without `adapter`,
forge uses the Markdown base, as before. A change of the executable or of the
token on the host reaches the container at the next converge. Moving a project
to an adapter unmounts its Markdown base from the orchestrator's container (the folder
stays on the host, and converge says so); removing the adapter from the config
removes its folder from the container, the credential file with it. In both
cases the orchestrator stops before the old source goes, and restarts on the
new one at the end of the converge. Both files must be readable by the forge
user on the host: converge refuses otherwise, before touching the container.

## What an adapter is

- **An executable.** forge runs it once per operation, with the argv it was
  configured with, and waits for it to exit.
- **One request on stdin**: one line of JSON, ended by a newline. Then stdin
  is closed.
- **One response on stdout**: exactly one line of JSON (a final newline is
  allowed, a second line is not). Anything on stderr is ignored.
- **Exit code 0.** Any other exit code is a failure, whatever stdout holds.
- **30 seconds.** Past that, forge kills it and the operation fails.
- **Where it runs**: in the orchestrator's container, as the orchestrator's user
  (`forge-orch`), with the credential of your ticket manager. The agents'
  user (`aiuser`) neither runs nor reads it. Only the orchestrator calls it:
  what an agent or the Pilot writes reaches it through the orchestrator's
  operations, never directly.

### The request

```json
{"op": "getTicket", "args": {"id": "T-12"}}
```

`op` is one of the operations below; `args` is always an object, with
the fields of that operation.

### The two responses

```json
{"ok": true, "result": <the operation's result>}
{"ok": false, "error": "ticket not found: T-12"}
```

forge checks every result field by field against the shapes below. A result
that does not match is a failure (`invalid result for getTicket: …`), and so
is a response that is neither of these two.

**The error message** is shown to the human (in `forge team status`, in the
orchestrator's problems). forge keeps its first 500 characters and replaces
every control character (C0, DEL, C1, and the line and paragraph separators)
with a space. Write it for a person: what is wrong, and with what. Never put a
secret or a stack trace in it.

A refusal (`ok: false`) is the normal answer to a request that cannot be
served: an unknown ticket, a status outside the vocabulary, an answer to a
request already answered. forge reports it and carries on with other tickets.

### The credential

When forge is configured with a credential file for your adapter, it passes
the file's path in the environment variable **`FORGE_ADAPTER_CREDENTIAL_FILE`**.
Read your token from that file at each run. The credential never travels in a
request. The file belongs to the orchestrator's user, mode `0600`.

### The example

`containers/control/src/markdown-adapter.ts` serves the Markdown base as an adapter:

```bash
mkdir -p /tmp/tickets
echo '{"op":"createTicket","args":{"title":"Try it","description":"","repositories":[{"name":"api","base":"main"}]}}' \
  | node containers/control/src/markdown-adapter.ts /tmp/tickets
# {"ok":true,"result":{"id":"T-1","title":"Try it","description":"","status":"todo","priority":0,"repositories":[{"name":"api","base":"main"}],"updatedAt":"2026-12-03T08:43:15.425Z","gesture":null,"createdBy":null}}
```

It reads one line, calls `serveLine` (`containers/control/src/tickets/adapter-protocol.ts`) on the
base, prints the one line `serveLine` returns, and exits 0.

## The records

Every field is required in a result; a value that may be absent is `null`.
forge refuses a result that lacks one: an adapter written for an older forge
must be updated before forge is, or the orchestrator can read no ticket. The
fields and records an older adapter lacks: `updatedAt`, a request's `at`, a
comment's `subtask`, a sub-task's `title` and the runs (lot 3); a request's
`context`, `revision`, `answeredAt` and `answeredBy`, a comment's `gesture`
and `by`, the preparation and the versions (lot 4); a ticket's `gesture` and
`createdBy` (a ticket created from a screen).

**Ticket**

| Field | Type |
|---|---|
| `id` | a ticket id: `^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$`, for example `T-12` or `PROJ-3` |
| `title` | string, one line |
| `description` | string |
| `status` | a ticket status (below) |
| `priority` | integer 0 to 4: 1 the most urgent, 4 the least, 0 none |
| `repositories` | list of `{name, base}`: `name` is a repository name of the project, as the host accepts it: `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` (`web`, `api-2`); `base` is a branch name (`main`), or `stack:<ticket id>` (the top of another ticket's stack) |
| `updatedAt` | string, an ISO 8601 date: the time of the ticket's last change, as your manager keeps it (a change of the ticket itself, or of what it holds: a sub-task, a request, a comment, a mission file, a run) |
| `gesture` | string or `null`: the identifier of the screen's gesture that created it, 1 to 64 characters of `[A-Za-z0-9._-]`; `null` for a ticket not created by a screen. forge finds a ticket by it, to create it once |
| `createdBy` | string or `null`: the name the screen gave, one line of 64 bytes at most without control characters; `null` when none was given |
| `sprint` | optional, `{name, state}` or `null`: the sprint your manager put it in (`name` one line of 200 bytes at most, `state` a lower-case word such as `active` or `planned`), `null` outside any sprint. Leave it out when your manager has no sprints |
| `dependsOn` | optional, a list of ticket ids without duplicates, never the ticket's own: the tickets it waits for. Leave it out when the ticket waits for nothing, and always when your manager does not keep the data (see [what a ticket waits for](#what-a-ticket-waits-for-optional)) |
| `parked` | optional, `{by, at}`: the pause of the ticket ([pause a ticket](tickets.md#pause-a-ticket)), set by the human; `by` and `at` as for `chain`. Leave it out when the ticket is not paused, and always when your manager does not keep it. It is not the pause of an executor |
| `resumes` | optional, a ticket id: the cancelled ticket this one resumes ([resume a cancelled ticket](tickets.md#resume-a-cancelled-ticket)). Left out by an adapter that does not know it |
| `changing` | optional, `{by, at, file, revision}`: the open change of the ticket ([change after the launch](tickets.md#change-the-spec-or-the-plan-after-the-launch)), set by the human: `by` and `at` as for `chain`, `file` `spec` or `split`, or `brief` when a changed brief opened it (then `revision` is the number of the change of the briefs), `revision` the version they saw (an integer from 1). Leave it out when no change is open, and always when your manager does not keep it |
| `pass` | optional, `{by, at, interrupted?}`: the "pass now" mark of the ticket ([the order of the queue](queue-order.md#pass-now-the-gesture-of-the-human)), set by the human; `by` and `at` as for `chain`, `interrupted` (optional) the mission the gesture stopped for it, `{ticket, subtask, mission}` (`subtask` a sub-task id or `null`, `mission` one of `dev`, `rebase`, `qa`, `recheck`: no mission of the last kind is written any more (T-154), a reading of a state stored before still carries it and must pass). Leave it out when the ticket is not marked, and always when your manager does not keep it |
| `chain` | optional, `{by, at}`: the "chain" option of the ticket ([tickets](queue-order.md#chaining-an-option-of-the-ticket)), set by the human; `by` one line of 64 bytes at most without control characters, `at` an ISO 8601 date. Leave it out when the option is not set, and always when your manager does not keep it |
| `rank` | optional, string or `null`: its rank in your manager's backlog order, 1 to 255 visible ASCII characters, compared byte by byte between the tickets of your manager only. Leave it out when your manager has no such order |
| `studio` | optional, `{key, title, priority, status}`: what the manager the ticket comes from says of it now, beside the ticket's own fields, which are forge's copy: `key` its key there, `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,8}$` (`PLAN-14`); `title` one line of 800 bytes at most without control characters, or `null`; `priority` an integer 0 to 4, or `null`; `status` `{name, category}`, `name` one line of 200 bytes at most and `category` `^[a-z][a-z_-]{0,31}$` (`in_progress`), or `null`. forge shows it to the Pilot (`forge-team ticket`) and decides nothing from it. The Markdown base fills it from the `studio-` lines of a ticket that comes from Le Studio; leave it out otherwise |

**Sub-task**

| Field | Type |
|---|---|
| `id` | `<ticket id>.<n>`, `n` from 1, for example `T-12.3` |
| `ticket` | the ticket id |
| `repository` | one of the ticket's repository names |
| `position` | integer ≥ 0: its place in the repository's stack, bottom first |
| `rank` | integer ≥ 0: its place in the ticket's order of work |
| `status` | a sub-task status (below) |
| `kind` | `implementation` or `fix` |
| `fixes` | for a `fix`, the id of the sub-task it fixes; `null` otherwise |
| `reason` | `rebase` or `null` |
| `branch` | a git branch name or `null` |
| `pr` | string (a pull request URL) or `null` |
| `title` | one line, not empty: the name of the sub-task in lists; `null` only for a sub-task your manager kept before titles existed |
| `text` | string: what the developer does |

**Request** (a question for the human): a developer's, about its sub-task, or
the Pilot's, about the whole ticket while it prepares it on a screen

| Field | Type |
|---|---|
| `id` | `^[1-9][0-9]{0,8}$`, unique in the ticket |
| `ticket` | the ticket id |
| `subtask` | the sub-task id it is about, or `null` for a question of the Pilot about the whole ticket |
| `text` | string: the question |
| `recommended` | string or `null`: the answer the developer or the Pilot recommends |
| `type` | optional: `functional`, `technical` or `security`, or `null`; absent, the question has no type |
| `answer` | string or `null`: the human's answer, `null` while it waits |
| `at` | string, an ISO 8601 date: when the request was opened |
| `context` | one line saying why it is asked, or `null` (a developer's request) |
| `revision` | integer: 0 while it has no answer, one more at each answer |
| `answeredAt` | string, an ISO 8601 date: when it was last answered; `null` while it has no answer, or when your manager kept no time for an answer from before |
| `answeredBy` | the name given with the last answer (a label, below), or `null` |

**Comment**

| Field | Type |
|---|---|
| `id` | six digits, `^[0-9]{6}$`, increasing in the ticket (compared as strings) |
| `ticket` | the ticket id |
| `author` | string |
| `kind` | `answer`, `qa-report`, `link`, `note`, or one of the human's texts on a screen: `detail` (a precision added to the ticket), `message` (something told to the Pilot), `change-request` (a change asked on a version) |
| `subtask` | the id of the sub-task it is about (one of the ticket's), or `null` for a comment about the whole ticket |
| `at` | string, an ISO 8601 date |
| `text` | string |
| `gesture` | the identifier a screen gave to the gesture that wrote it, `^[A-Za-z0-9._-]{1,64}$`, or `null` |
| `by` | the name a screen gave (a label), or `null` |

**Run** (one executor's work on one sub-task, from the assign to its end)

| Field | Type |
|---|---|
| `id` | `^[1-9][0-9]{0,8}$`, unique in the ticket |
| `ticket` | the ticket id |
| `subtask` | the sub-task id it works on (for a QA, the top of the stack it tests) |
| `executor` | the executor's name, `^[A-Za-z0-9._-]{1,64}$` (`agent-executor-2`) |
| `kind` | `dev`, `rebase` or `qa` |
| `startedAt` | string, an ISO 8601 date: when the run was opened |
| `endedAt` | string, an ISO 8601 date, or `null` while the run is open |
| `outcome` | `done` (handed in), `released` (the orchestrator took the mission back), `asked` (handed back with a question for the human), or `null` while the run is open |

**Preparation** (every ticket that was opened: by the Pilot's `open`, or by the
human's gesture on a screen; a ticket never opened has none, and a `spec` ticket
that has none, opened before T-133, gets one at its next `open`)

| Field | Type |
|---|---|
| `ticket` | the ticket id |
| `phase` | `interview`, `spec-writing`, `spec-review`, `splitting`, `split-review` or `launched` |
| `at` | string, an ISO 8601 date: when it entered this phase |
| `openedBy` | the name given when it was opened (a label), or `null` |
| `interviewEndedAt` | string, an ISO 8601 date: when the Pilot last said it has no more questions; `null` otherwise |
| `pilotReadAt`, `pilotWroteAt` | string, an ISO 8601 date: when the Pilot last read the ticket, and last wrote on it; `null` before the first |

**Version** (a numbered version of a ticket's spec or split)

| Field | Type |
|---|---|
| `ticket` | the ticket id |
| `file` | `spec` or `split` |
| `revision` | integer from 1, per file |
| `text` | string, the Markdown of a spec; `null` for a split |
| `items` | for a split, a list of at least one `{repository, title, text, covers}`, in the order of the stack: `repository` one of the ticket's, `title` one line not empty, `text` a string, `covers` a list of lines (the points of the spec it covers, each one line not empty); `null` for a spec. **Optional** (T-146): an item of the plan of a ticket that has started may add `subtask` (a sub-task id of the ticket) and `fate` (`keep`, `redo` or `remove`), both or neither: the fate of that sub-task when the version is approved. An adapter that keeps only the four fields loses the fate; a version that depends on it is then refused when it is deposited or approved, never half applied |
| `note` | one line, not empty: the Pilot's word on this version |
| `at` | string, an ISO 8601 date: when it was added |
| `approvedAt` | string, an ISO 8601 date, or `null` while it is not approved |
| `approvedBy` | the name given with the approval (a label), or `null` |

**A label** is a name a screen gives (`by`, `openedBy`, `answeredBy`,
`approvedBy`): one line without a control character, 64 bytes at most. forge
keeps it and proves nothing by it; it is never an `author`.

**Every time is your manager's**: a request's `at` and `answeredAt`, a
comment's `at`, a version's `at` and `approvedAt`, the preparation's times
come from the same clock, which forge compares.

**Mission** (the ticket's mission files): `{spec, answers, split}`, each a
string or `null` (not written yet).

**Problem**: `{id, message}`, two strings: a ticket that could not be read,
and why.

> The replacement only when needed (T-56) adds nothing to the connector either: the
> verified point and the examination are notes (`addComment`) the orchestrator reads
> back, and the shared files come from the host. An adapter that knows nothing of
> them works as before.

> The required checks of #380 are gone (T-115): the orchestrator no longer reads a spec section or `V<n>:` lines, and a request it opened with the context `required checks` holds nothing any more. The connector did not change; an adapter keeps such a request as any other, and forge ignores it.

## The twenty-three operations, and five optional

### Read

| `op` | `args` | `result` |
|---|---|---|
| `listTickets` | `{status?: [<ticket status>…]}` | `{tickets: [Ticket…], problems: [Problem…]}`: the tickets of those statuses (all without `status`), sorted by priority 1, 2, 3, 4, then 0, then by the number of their id. A ticket you cannot read goes in `problems`, and the others are still listed |
| `getTicket` | `{id}` | Ticket |
| `listSubtasks` | `{ticket}` | `[Subtask…]`, sorted by `rank` |
| `listRequests` | `{ticket, open?: true}` | `[Request…]` by id; with `open: true`, only those without an answer |
| `listComments` | `{ticket, after?: <comment id>}` | `{comments: [Comment…], cursor}`: the comments of id greater than `after`, oldest first. `cursor` is the id of the last comment returned; when none is returned, it is `after` (or `null` without `after`) |
| `readMission` | `{ticket}` | Mission |
| `listRuns` | `{ticket}` | `[Run…]` by id |
| `getPreparation` | `{ticket}` | the Preparation, or `null` when the ticket has none |
| `listRevisions` | `{ticket}` | `[Version…]`: the spec's by revision, then the split's |

### Write

| `op` | `args` | `result` |
|---|---|---|
| `createTicket` | `{title, description, priority?: 0-4, repositories: [{name, base}…], gesture?, by?}` | the new Ticket, status `todo`, priority 0 when none is given; `gesture` and `createdBy` (from `by`) `null` when not given, and kept through every later write |
| `setTicketStatus` | `{id, status}` | the Ticket |
| `createSubtask` | `{ticket, repository, position, rank, kind, fixes?, title, text}` | the new Subtask: status `ready`, `reason`, `branch` and `pr` null. `fixes` is given for a `fix`, and only for a `fix`; it names a sub-task of the same ticket. `title` is one line, not empty |
| `setSubtaskStatus` | `{id, status, reason?: "rebase"}` | the Subtask; `reason` is set when given, cleared (`null`) when not |
| `setSubtaskLinks` | `{id, branch?, pr?}` | the Subtask; only the fields given change |
| `openRequest` | `{ticket, subtask?, text, recommended?, context?, type?}` | the new Request, `answer` null, `revision` 0; without `subtask`, a question about the whole ticket |
| `answerRequest` | `{ticket, id, text, by?}` | the Request with its answer, `answeredAt` now, `revision` one more. A developer's request (with a `subtask`) already answered is refused, and keeps its first answer; a request without a `subtask` takes the new answer in place of the old one |
| `addComment` | `{ticket, author, kind, subtask?, text, gesture?, by?}` | the new Comment, dated now; `subtask` (a sub-task of the ticket) when the comment is about one, `null` when it is not given; `gesture` and `by` `null` when not given |
| `openRun` | `{ticket, subtask, executor, kind}` | the new Run, `startedAt` now, `endedAt` and `outcome` null |
| `closeRun` | `{ticket, id, outcome}` | the Run, `endedAt` now. A run already closed is refused, and keeps its first outcome |
| `writeMission` | `{ticket, file: "spec" \| "answers" \| "split", text}` | the Mission, all three files, after the write |
| `setPreparation` | `{ticket, phase?, openedBy?, interviewEnded?, pilotRead?, pilotWrote?}` | the Preparation. The first call creates it, and must give `phase`. `at` is set now when `phase` changes; `interviewEnded: true` sets `interviewEndedAt` now and `false` clears it; `pilotRead: true` and `pilotWrote: true` set their time now (`false` changes nothing); a field not given is kept |
| `addRevision` | `{ticket, file, text?, items?, note}` | the new Version, numbered after the last of its file, `at` now: a spec gives `text` and no `items`, a split `items` and no `text` |
| `approveRevision` | `{ticket, file, revision, by?}` | the Version, `approvedAt` now. A version that does not exist, or already approved, is refused; the first approval stays |

There is no deletion. A ticket leaves the work by its status (`done`,
`cancelled`).

### Optional

| `op` | `args` | `result` |
|---|---|---|
| `briefWritten` | `{set, path, text}` | anything (ignored) |
| `setTicketChain` | `{id, chain: {by, at} \| null}` | the Ticket, with its new `chain` (left out when `chain` is `null`) |
| `setTicketDependsOn` | `{id, dependsOn: [<ticket id>…]}` | the Ticket, whose `dependsOn` is now exactly that list (left out when the list is empty) |
| `setTicketOptions` | `{id, options: {<option>: {by, at}}}` | the Ticket, whose `options` is now exactly that object (left out when it is empty) |
| `setTicketParked` | `{id, parked: {by, at} \| null}` | the Ticket, with its new `parked` (left out when `parked` is `null`) |
| `setSubtaskText` | `{id, title, text}` (optional) | the Subtask, with its new title and text |
| `setTicketResumes` | `{id, resumes: id \| null}` (optional) | the Ticket, with its `resumes` (left out when `null`) |
| `setTicketChanging` | `{id, changing: {by, at, file, revision} \| null}` | the Ticket, with its new `changing` (left out when `changing` is `null`) |
| `setTicketPass` | `{id, pass: {by, at, interrupted?} \| null}` | the Ticket, with its new `pass` (left out when `pass` is `null`) |
| `setTicketPriority` | `{id, priority: 0-4}` | the Ticket, with its new `priority` |

forge calls `briefWritten` when the Pilot writes a brief (a Markdown file of a
brief set, `path` inside the set `set`), with its whole text. Do what you want
with it: attach it to the tickets in your tool, store it, or nothing. The
Markdown base does nothing with it, since the brief store already holds the
file. An adapter that does not know the operation answers
`{"ok": false, "error": "unknown op \"briefWritten\""}`, and forge carries on:
a brief is never lost because a connector ignores it. Any other failure is
logged by the orchestrator, and the brief stays in the store.

### Options and how a version was approved (optional, T-133)

Three options may be ticked on a ticket ([preparation](preparation.md)): `approve-spec`, `approve-plan`, `launch`. A Ticket may carry `options`, an object whose keys are the options that are ticked, each `{by, at}` (who, when, an ISO date); an option left out is unticked, and an unknown key is an invalid Ticket. `setTicketOptions` replaces the object as a whole. Approving a version (`approveRevision`) takes an optional `optionBy`: who had ticked the option, given when `by` is the reserved name `forge-auto`; a Revision may then carry `optionBy` (a name or `null`).

All of it is **optional for an adapter**. An adapter that does not know it leaves `options` out of every Ticket and answers `{"ok": false, "error": "unknown op \"setTicketOptions\""}` to the write; it may ignore `optionBy`, and the reading then says that a version was approved by forge without saying who ticked. For such an adapter nothing is ticked, forge behaves as it did before (nothing is approved or launched alone), ticking an option is **refused** with a message that says the ticket base does not keep options, and the options of a brief are not applied to the tickets created from it (the orchestrator's log says it).

### What a ticket waits for (optional)

A ticket may wait for other tickets: the list is the ticket's `dependsOn`, and
`setTicketDependsOn` replaces it as a whole. A ticket waited for is satisfied
once it is `done`; nothing else is enough.

The data is **optional for an adapter**. An adapter that does not know it
leaves `dependsOn` out of every Ticket and answers
`{"ok": false, "error": "unknown op \"setTicketDependsOn\""}` to the write.
For such an adapter no ticket waits for anything, and forge behaves as it did
before the data existed. A request to make a ticket wait (the Pilot's, or the
human's `forge ticket <id> depend <ticket>`) is **refused**, with a message
that says the ticket base does not keep what a ticket waits for; it is never
ignored in silence.

Nothing is added to the connector for a ticket that starts from the branch of the
ticket it waits for ([tickets](tickets.md#starting-from-the-branch-of-the-ticket-it-waits-for)):
forge reads `dependsOn`, the status, the sub-tasks and the comments of the ticket it waits
for, as it does for any ticket. An adapter without `dependsOn` has no ticket that waits, so
none that starts from another branch.

The refusals of the rule (a ticket that does not exist, a ticket that waits for
itself, a loop, directly or through several tickets, a cancelled ticket) are
made by forge before it calls your adapter, so you do not have to repeat them;
the Markdown base makes them too. A ticket that is launched (`dev` or later)
does not change what it waits for.

### The "chain" option (optional)

A ticket that starts from the work of another waits, by default, until the review of
that other ticket is validated (it is delivered: `pr-review` or `done`). The human can
set the "chain" option on the ticket, and then it starts as soon as the QA of the other
passes ([the order of the queue](queue-order.md#chaining-an-option-of-the-ticket)).
`setTicketChain` writes it: `{by, at}` sets the option (the name the human gave, the time
of the gesture), `null` removes it; the Ticket returned carries `chain` or leaves it out.
Only the human's reserved channel carries the gesture, with its author; the Pilot and the
executors have no verb that sets it.

The operation is **optional for an adapter**. An adapter that does not know it leaves
`chain` out of every Ticket and answers `unknown op "setTicketChain"` to the write. For such
an adapter the option is never set and forge does what it does by default: a ticket that
starts from another waits for its delivery. The human's gesture is **refused**, with a
message that says the ticket base does not keep the option; it is never ignored in silence.

### The "pass now" mark (optional)

The human can tell forge that a ticket goes first, now ([the order of the queue](queue-order.md#pass-now-the-gesture-of-the-human)).
`setTicketPass` writes the mark: `{by, at}` sets it (the name the human gave, the time of the gesture), and
`interrupted` is added in a second write when the gesture stopped a mission to give the ticket an executor;
`null` removes it. The Ticket returned carries `pass` or leaves it out. The mark holds until the ticket is `done`
or cancelled; forge ignores the mark of such a ticket and does not remove it. Only the human's reserved channel
carries the gesture, with its author; the Pilot and the executors have no verb that sets it.

The operation is **optional for an adapter**. An adapter that does not know it leaves `pass` out of every Ticket
and answers `unknown op "setTicketPass"` to the write. For such an adapter no ticket is marked, the queue keeps its
order by rank, and the human's gesture is **refused**, with a message that says the ticket base does not keep the
mark; it is never ignored in silence and nothing is stopped.

### Pausing a ticket (optional, T-145)

`setTicketParked` writes the pause of a ticket: `{by, at}` sets it (the name the human gave, the time of the gesture), `null`
removes it. The Ticket returned carries `parked` or leaves it out. While it is there forge hands nothing out for the ticket
(no development, fix, QA, replacement, examination or CI check) and plays nothing automatic for it; the ticket reads `you`
with the reason `paused`. Only the human's reserved channel carries the gesture, with its author; the Pilot and the
executors have no verb that sets it.

The operation is **optional for an adapter**. An adapter that does not know it leaves `parked` out of every Ticket and
answers `unknown op "setTicketParked"` to the write: no ticket is paused, forge behaves as before, and the human's gesture
is **refused** with a message that says so, never ignored in silence.

### The text of a sub-task (optional, T-146)

`setSubtaskText` `{id, title, text}` replaces the title and the text of an existing sub-task and returns the Subtask. forge calls it when the human approves a version of the plan that **redoes** a sub-task. The operation is **optional**: an adapter that does not know it answers `unknown op "setSubtaskText"`, and forge refuses the approval of a version that redoes a sub-task (before approving it); versions that keep, remove or add sub-tasks do not need it.

### The open change of a ticket (optional, T-146)

`setTicketChanging` writes the open change of a ticket (one that has started, or, for a changed brief, one that has not): `{by, at, file, revision}` sets it, `null` removes it. `file` is `spec`, `split` or `brief`.
Ticket returned carries `changing` or leaves it out. While it is there forge holds the ticket's transitions (no sub-task handed out,
no QA, no passage to review, no shipping) and stops no mission; the ticket reads `you` with the reason `change`. The text of the
request is a `change-request` comment, which a connector already carries. Only the human's reserved channel carries the gesture, with
its author; the Pilot and the executors have no verb that sets it. For a changed brief, forge writes the mark again with the new number and time when the brief is sent again, and removes it by itself when the spec and the plan written after the last sending are approved by a person and no sub-task had started; an adapter that does not keep it holds nothing, as before.

The operation is **optional for an adapter**. An adapter that does not know it leaves `changing` out of every Ticket and answers
`unknown op "setTicketChanging"` to the write: no change is open, forge behaves as before, and the human's request for a change after
the launch is **refused** with a message that says so, never ignored in silence. A changed brief on such an adapter only leaves its note (outcome `noted`): nothing is held.

### The ticket a ticket resumes (optional, T-146)

`setTicketResumes` `{id, resumes}` sets (`resumes` the number of another ticket) or removes (`null`) the link of a ticket that resumes a cancelled one, and returns the Ticket, which carries `resumes` or leaves it out. forge writes it once, when the human resumes a cancelled ticket ([tickets](tickets.md#resume-a-cancelled-ticket)): the ticket is created, linked, and its first sub-task starts from the top of the cancelled ticket's stack. It is not `dependsOn`: nothing waits for the old ticket.

The operation is **optional for an adapter**. An adapter that does not know it leaves `resumes` out of every Ticket and answers `unknown op "setTicketResumes"`: the gesture is **refused** before it creates anything, and every other behaviour is as before.

### Changing a ticket's priority (optional)

forge calls `setTicketPriority` when the human or the Pilot changes a ticket's
priority after its creation (`forge ticket <id> priority`, the console,
`forge-team priority`), from 0 (none) to 4, 1 being the most urgent. Change the
priority in your manager, change nothing else, and answer the whole Ticket;
refuse a priority outside 0 to 4 and an unknown ticket with an error. The
Markdown base writes it in the ticket's header. An adapter that does not know
the operation answers `{"ok": false, "error": "unknown op \"setTicketPriority\""}`:
forge then refuses the gesture, and says that the priority is changed in the
ticket manager itself. It never makes the operation mandatory: without it, the
priority stays whatever `createTicket` was given.

### The review report and the pull request text (no operation)

forge keeps the review report and the proposed title and body of each pull request (written by the successful QA of the ticket only) as notes the orchestrator writes with `addComment` (kind `note`, author `orchestrator`), recognised by their first line: `[forge review] <ticket>`, `[forge pr] <sub-task>`, `[forge pr-head]` (T-244: the goal and the short topic the QA handed in once for the ticket, as JSON under the first line, the last note that gave a field winning; the host reads them as `prGoal` and `prTopic`), `[forge dossier] <event>` (T-147: the pieces of the QA's dossier as JSON under the first line, written by an ok QA, ignored once a ko follows; its `summary` replaces, in `forge ticket` and the console, the ticket's `description` read from the connector, which is neither changed nor written: a connector that knows nothing of it keeps working, and a ticket with no summary shows its description as before), and the `[forge follow-up]` notes of the follow-up proposals a QA made before the notebook ([tickets](tickets.md#the-notebook)): `proposed <event>` (the proposal, as JSON under the first line), `accepted <comment> <ticket>`, `refused <comment>`, `added <origin> <proposal>` (points added to a `todo` ticket, a note of the author `qa-proposal`), `withdrawn <comment>` and `dropped <event or comment>` (points left out of a proposal, or a proposal that was waiting when the notebook replaced it, then closed with the entries written, a JSON `{"entries": [...]}` under the first line). Forge no longer writes `proposed`, `accepted`, `refused`, `added` or `withdrawn`; it still reads those already in a ticket, and the notebook itself is not in the connector. Nothing is added to the connector: an adapter that keeps notes keeps them, one that drops them gives the mechanical text of before. Do not rewrite or reorder them.

## The vocabulary of statuses

forge knows a closed set of statuses. Map your manager's own statuses onto
it: that mapping is the adapter's job. A status outside the set is refused, in
a request as in a result.

| forge's ticket status | The common status | Who works on it |
|---|---|---|
| `todo` | To do | not opened with the Pilot yet |
| `spec` | In preparation | the Pilot, with the human: the spec and the split |
| `dev` | In progress | execution containers, one sub-task after another |
| `qa` | In test | one execution container, on the top of the stack |
| `human-review` | To validate | the human reviews the branches |
| `pr-review` | In review | peers, on the pull requests |
| `done` | Done | — |
| `cancelled` | Cancelled | — |

A sub-task is `ready` (To do), `in-dev` (In progress), `done` (Done) or
`cancelled` (Cancelled): a sub-task that never started and no longer holds,
after a brief changed. forge leaves a cancelled sub-task out of its stack, of
the QA and of what it ships; your tool only needs to store and return the
status.
"Waiting for the human" is not a status: it is an open request on the
sub-task, or, for a ticket prepared on a screen, a question of the Pilot or a
version to approve.

## The invariants the types do not say

The conformance suite checks each of them:

- `listTickets` sorts by priority 1 to 4, then 0, then by the id's number;
  `listSubtasks` by `rank`.
- `setTicketPriority`, when you have it, changes the priority and nothing else
  of the ticket, and the next `listTickets` sorts by the new one.
- **A text is read back to the byte**: a sub-task's text, a comment, a
  request and its answer, a mission file, a description. The final newline is
  kept (and none is added), blank lines and leading spaces too, and a line
  such as `status: done` inside a text is text, never a field.
- `listRequests({open: true})` holds a request until it is answered, not
  after. A developer's request is answered once; a request without a
  sub-task takes a new answer, which replaces the old one, and its
  `revision` counts the answers.
- `listComments` with `after` returns only the later comments, and its
  `cursor` as described above.
- **A comment comes back as forge wrote it**: its `author`, its `kind` and its
  text, verbatim. forge reads its own comments back by these fields: the
  orchestrator's QA verdicts (author `orchestrator`, kind `note`, a first line
  `[forge qa] …`) bound the QA/fix loop (spec decision 36), and its note of
  the commit the human previewed (same author and kind, `[forge preview] <ticket>
  at <commit> in <repository>`) is what `forge ship` compares. Nothing new is asked of an
  adapter: these are comments like the others. A comment written
  by someone in your ticket manager must never come back under an author forge
  writes as (`orchestrator`, `pilot`, `peer`, `human`, an executor's name).
  A comment's `gesture` and `by` come back as they were given. The same goes
  for the human's review, deposited by the Pilot (T-26): an orchestrator note whose
  first line is `[forge fixes] received` and whose rest is the JSON list of fixes, then
  `[forge fixes] created <comment id>: <sub-tasks>` once they are created. This needs no
  new operation: a connector that keeps comments verbatim keeps the review too.
  A connector that does not keep a comment as written (it trims, reformats or
  truncates it) loses the deposit: after writing the review, forge reads it back, and
  when it does not come back as written it refuses `create-fixes` with that cause
  and creates nothing, instead of answering `pending`. The comment is bounded to
  262144 bytes (the JSON list of fixes included); a larger review is refused, with the
  size, before anything is written. A review read back from the base is checked again
  against the same bounds (at most 20 fixes, a one-line title of at most 200 bytes, a text
  of at most 65536 bytes) before its fixes are created; one that does not fit, or that was
  refused at the deposit, is marked by `[forge fixes] refused <comment id>: <reason>` and
  never created. Nothing new is asked of the connector: it is one more note.
- A sub-task's `title`, a comment's `subtask` and a request's `at` come back
  as they were given or set; a ticket's `updatedAt` never goes back after a
  write of the ticket.
- `closeRun` closes a run once: a second close is refused. `listRuns` gives the
  runs by id, open ones included.
- A version's text and each item's text are read back to the byte, and its
  number follows the last of its file; `approveRevision` approves a version
  once. A preparation is created by its first `setPreparation`, which gives
  its phase; `at` moves only when the phase changes.
- `setSubtaskStatus` without `reason` clears the reason; `setSubtaskLinks`
  touches only the fields it is given (not the status, not the text).
- **An unknown ticket, sub-task, request, run or version is a refusal** (`ok: false`),
  for every operation, a read included: never an empty list, never a crash. A
  comment or a run on a sub-task of another ticket is refused too.
- A status, kind, reason, mission file, priority, run kind, run outcome,
  preparation phase or version file outside the vocabulary is refused, and so are a title that is empty or more
  than one line, a `fixes` on an `implementation`, a `fix` without `fixes`, and
  a sub-task in a repository its ticket does not list. Nothing is written by a
  refused request.

## Who writes what, and whom to trust

**Who writes** (spec §6.3). The human creates the tickets, in your ticket
manager. The Pilot (forge's session with the human) deposits the questions, the spec and the split as
versions, and writes a mission file only after the launch (a spec that a review changes); it creates a ticket only for a
non-blocking point of a review. The sub-tasks are created by forge, from the split the human approved, at the human's launch. The orchestrator writes statuses, requests and
comments, and opens and closes runs. For a ticket prepared on a screen, the
orchestrator also writes, on the Pilot's behalf, its questions and the versions
of the spec and the split, and, on the human's, the answers, the approvals and
the human's texts (comments of author `human`). forge never deletes anything.

**The source is trusted** (decision 24). What comes from the ticket manager (a
sub-task, an answer) is treated as coming from the team. Making sure of who may
write in the tickets, and in whose name, is the connector's job: forge does
not check it. The orchestrator reads only the structured fields; the free
text of a ticket is information for the agents, never an instruction for the
orchestrator.

## Testing your adapter

The conformance suite is `tests/lib/connector-conformance.ts`, and
`tests/tickets-conformance.test.ts` runs it three times: on the Markdown base,
on the same base through `containers/control/src/markdown-adapter.ts`, and on your adapter. From a
clone of this repository (Node 24):

```bash
pnpm install --frozen-lockfile
FORGE_ADAPTER="/path/to/your-adapter --its-flags" \
FORGE_ADAPTER_CREDENTIAL_FILE=/path/to/a/token-file \
  node --test tests/tickets-conformance.test.ts
```

`FORGE_ADAPTER` is your adapter's argv, split on spaces (no quoting).
`FORGE_ADAPTER_CREDENTIAL_FILE` is optional. Without `FORGE_ADAPTER`, the
external run is skipped.

**The suite creates tickets and never deletes them**, nor anything else: point
your adapter at a test space (a test project, a test team), never at your real
backlog. It does not assume that space is empty: it looks only at the tickets
it created. It uses repositories named `api` and `web`, and the ticket id `T-999999999`
as one that does not exist.

## Two notes of forge for the preparation (T-152)

No operation or field changes. The orchestrator writes, with `addComment`, two notes under the author `orchestrator` (kind `note`, no sub-task) that it reads back with `listComments`: one whose first line is `[forge asked]` (when `ask` publishes a question) and one whose first line is `[forge spec-without-question]` (when it receives a spec in an interview ended with no question). An adapter that keeps comments with their author and text keeps them; one that loses them only makes the Pilot's deposit without a request more permissive for that ticket (the list of requests is still read), never less safe for an answered question.

## The sub-task of resolution of a replacement (T-154)

The connector learns nothing: the sub-task that records a replacement is created with `createSubtask`, as an `implementation`,
and marked by the first line of its `text` (`[forge resolution] replaced <sub-task> event <n>`) and its `title`. An adapter
that does not know the mark stores and returns it as any other sub-task, and a console older than this change lists it with
the others. Its report is a `note` comment under its id, and, when it ends without a commit on top, it is `cancelled` with a
`[forge no-commit] <id>` note. The word `recheck` stays readable in the unions that carry it.
