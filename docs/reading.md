# Reading the tickets from your machine

This page is for whoever builds screens on forge (the Herdr App screens, a
script, a status bar). From the human's machine, forge reads the tickets,
briefs and current Pilot conversation, and can write the human's
answer to a question. None needs a session on the host: each runs one command
on it over the SSH connection `forge install` set up.

## The commands

| Command | Reads |
|---|---|
| `forge tickets [<status>…] [--json] [--host <name>]` | the tickets, with what waits for the human |
| `forge ticket <id> [--json] [--spec\|--answers\|--split] [--host <name>]` | one ticket whole |
| `forge briefs show <set>[/<path>] [--json] [--host <name>]` | a set's files, or one file |
| `forge pilot messages [--json] [--host <name>]` | the current Pilot session and recent conversation |
| `forge answer <ticket> <n> [--host <name>]` | writes the human's answer to request `n` (on stdin) |
| `forge hosts [--json]` | the hosts of this machine and their project, without connecting |
| `forge fetch <ticket> [--json] [--host <name>]` | fetches a ticket's stack into its working clone, then says which commits it reviewed |
| `forge cancel <ticket> [--yes] [--host <name>]` | cancels a ticket; `--yes` for a confirmation the screen asked itself |

`<status>` is one of `todo`, `spec`, `dev`, `qa`, `human-review`,
`pr-review`, `done`, `cancelled`. Without one, `forge tickets` lists every
ticket that is not `done` or `cancelled`. `--host` picks one of the installed
hosts; without it, the only one, or a menu.

### Exit codes

- `0`: done.
- `1`: refused: an unknown ticket, a request already answered, a bad argument.
  The reason is on standard error.
- `2`: the host, or its control container, does not answer. The message names
  which (`agent-control is not running: forge team up`). Nothing is printed on
  standard output, so a screen never mistakes an error for data.

### The diagnostic on standard error

With `--json`, a command that fails ends its standard error with one JSON line,
in place of its `Error: …` line (what it said before stays above it):

```json
{"version": 1, "error": {"code": "version-mismatch", "message": "forge-local answers version 2 of a list of tickets, not 1: update forge on this machine or on forge-local", "expected": 1, "received": 2}}
```

`message` is what forge says without `--json`. `code`, by what to do:

| `code` | Exit code | When |
|---|---|---|
| `usage` | 1 | the command line is wrong: an option with the wrong command, a missing or malformed argument |
| `version-mismatch` | 1 | the host answers another version of the reply; `expected` and `received` give both (`received` is `null` when the reply has none): update forge on this machine or on the host |
| `unreachable` | 2 | the host, or its control container, does not answer |
| `failed` | 1 | forge or the host refused or failed: an unknown ticket, a request already answered, a check that did not pass |
| `internal` | 1 | something forge did not expect: a bug, to report |

The list may grow: a console reads a code it does not know as `failed`, and
relies on the exit code. Without `--json`, standard error is unchanged. The
exit codes are the same with or without it.

## The JSON

With `--json`, a command prints one line: an object whose `version` is `1`.
The schemas below identify optional fields. Other fields use `null` for a
missing value or an empty array for an empty list. A field is never renamed or removed without changing the
version: a reader that meets another version should say that forge must be
updated, on the machine or on the host, and show nothing else. Texts (titles,
descriptions, comments, briefs) are carried as they are, JSON-escaped; they
may hold anything, escape sequences included, so a screen must not write them
raw to a terminal.

### `forge pilot messages --json`

```json
{"version":1,"session":"idle","conversation":"00000000-0000-4000-8000-000000000001","accepts":true,"truncated":false,"messages":[{"who":"human","at":"2026-01-02T03:04:05.000Z","text":"Which ticket is next?"}]}
```

The optional `conversation` field identifies the Claude session that produced
the messages. It stays the same across reads, including an empty first journal.
Starting a fresh session with `forge pilot <ticket> --fresh` or restarting the
Pilot gives it a new UUID even if hc reuses its terminal address. Typing
`/clear` in the Pilot terminal also starts a new conversation. Using `/resume`
there switches to the UUID of the conversation you resume.
`forge` omits the field when it cannot identify the session. Older v1 readers
can also omit it. Keep the UUID with the host and the draft, then pass that
same value to `forge pilot send --conversation <uuid>`.

`session` uses the team status vocabulary. `accepts` is true only for an
`idle`, `working` or `done` Pilot whose Claude session and live launcher PID were
verified during this read and whose hc terminal address is available.
A `blocked` Pilot needs an answer to a dialog in its terminal. If its launcher PID or conversation cannot be verified, the reply still reports `blocked`, with `accepts: false`, `truncated: false` and an empty message list. A recovered shell has `session: "lost"` and
`accepts: false`. Use a fresh observation before offering to send.

Each message has `who` (`human`, `pilot` or `forge`), its ISO 8601 timestamp
`at` and visible `text`. Inside the control, the reader selects plain string
prompts with Claude Code’s human input provenance, including a prompt queued during an active turn. It omits unmarked older
turns, wrapped command output, attachments, tool results and system reminders.
A verified prompt beginning with `[forge] ` is labelled `forge`. Only visible
text blocks from the Pilot's main conversation are included.

The reader runs as aiuser and checks the Claude child's parent, process
start time, workspace and session ID before and after reading. Each call
reads at most **1,179,648 bytes** of journal and identity data in total.
It scans the last 1 MiB of the workspace JSONL, with up to 64 KiB for
each of two identity checks. It drops a partial record at the window boundary.
It returns up to 100 visible messages, oldest first, and sets `truncated`
when the byte or message window omits earlier history. Each text is limited
to 4,096 Unicode code points including the final ellipsis when shortened.

An explicit missing terminal returns `session: "none"`, `accepts: false` and
an empty list. A newly started session may also have an empty history.
A stopped control, a failed session lookup, an eligible session with no readable
launcher PID or identifiable Claude child, or an unreadable journal exits
with an error and empty stdout. When a host answers but cannot verify the active conversation, `forge` exits 2.
Its diagnostic starts with `pilot_session_unverified:`. With `--json`, read that
prefix in `error.message` on the final stderr line. The laptop requests `--typed-only --checked-send` from the host. A version
that lacks queued input or verified sending rejects the request before reading the journal.
The console probes local forge with the same flags.

### `forge tickets --json`

```json
{"version": 1,
 "tickets": [{"id": "T-3", "title": "Cart", "status": "dev", "priority": 2,
              "waiting": 1, "held": false, "heldReason": null, "lastQa": null,
              "prs": ["https://github.com/o/web/pull/12"],
              "subtasks": {"ready": 1, "inDev": 1, "done": 2, "cancelled": 0},
              "base": "behind", "baseBranch": "main", "repository": "o/web",
              "repositories": ["web"],
              "awaits": "answer", "waitingSince": "2026-11-30T09:12:00.000Z",
              "updatedAt": "2026-11-30T09:40:00.000Z",
              "working": [{"subtask": "T-3.3", "executor": "agent-executor-1", "kind": "dev"}],
              "problems": [{"code": "branch-missing",
                            "text": "T-3: assign T-3.2 to agent-executor-1: web has no branch main: push it, then run forge team sync web",
                            "retryAt": "2026-11-30T10:05:00.000Z"}]}],
 "problems": ["T-9: header line 1 is not \"key: value\""]}
```

| Field | Type | Meaning |
|---|---|---|
| `id`, `title`, `status` | string | the ticket |
| `priority` | integer 0 to 4 | 1 the most urgent, 4 the least, 0 none |
| `waiting` | integer | its requests (questions) without an answer |
| `held` | boolean | in `human-review` after a QA loop the orchestrator stopped: its defects wait for the human |
| `heldReason` | `"two-kos"`, `"no-defect"` or `null` | why it is held: `two-kos`, a second QA in a row found defects; `no-defect`, the QA said ko without naming a defect; `null` when it is not held |
| `lastQa` | `"ok"`, `"ko"` or `null` | the last QA verdict, `null` before any |
| `prs` | strings | the pull requests of its sub-tasks |
| `subtasks` | object of integers | its sub-tasks by status |
| `base` | `"current"`, `"behind"`, `"rebasing"` or `null` | the bottom of its stack against its base's tip in the host's origin mirror: on it, behind it, or a rebase under way (a stack behind its base that conflicts with it is sent to a rebase at the orchestrator's next turn once its QA is under way or done); `null` before a branch exists |
| `baseBranch` | string or `null` | the base branch of its repository |
| `repository` | string or `null` | its repository, `owner/repo` |
| `repositories` | strings | its repositories, by their name in the project |
| `awaits` | `"answer"`, `"review"`, `"merge"` or `null` | what it waits for from the human, by the rule of [What "waits for the human" means](#what-waits-for-the-human-means): `review` when held or in `human-review`, `answer` for a request without an answer, `merge` in `pr-review`; `null` when it waits for nothing from the human |
| `waitingSince` | string or `null` | since when it waits for the human (ISO 8601), by `awaits`: the oldest request without an answer, the QA verdict that sent it to `human-review`, or its shipping; `null` when it waits for nothing, or when forge wrote no such time ([since when](#since-when)) |
| `updatedAt` | string or `null` | the time of its last change, as its ticket manager says it (ISO 8601) |
| `working` | list of `{subtask, executor, kind}` | who works on it: each mission an executor holds on it (`kind` `dev`, `rebase` or `qa`; a QA names the sub-task at the top of the stack it tests), then each `in-dev` sub-task no executor holds (`executor` `null`, as when the host could not say) |
| `problems` | list of `{code, text, retryAt}` | what keeps it from moving at the orchestrator's last turn: what the human must do ([the codes](#the-codes-of-a-problem)), the orchestrator's line, and the time of its next try (ISO 8601) when a refused mission waits, else `null`; `forge retry` tries at once |
| `problems` | strings | tickets the base could not read, one line each |

The tickets are sorted by priority (1, 2, 3, 4, then 0), then by number.
`base`, `baseBranch`, `repository`, `repositories`, `heldReason`, `awaits`, `working`,
`waitingSince`, `updatedAt` and `problems` are absent from an older host's answer. The reply's own `problems` holds every line of the
orchestrator, those of a ticket included, and the tickets the base could not
read. `forge ticket <id> --json` gains the same `problems` list for its ticket.

#### The codes of a problem

Each problem of a ticket has a `code`, by what the human must do; `text` says
the rest. A problem's `code` is absent from an older host's answer.

| `code` | What to do |
|---|---|
| `branch-missing` | the repository has no commit, or not its base branch: push it, then `forge team sync <repository>` |
| `repository-refresh` | the host could not refresh a repository with its deploy key: check the key (`forge project`) or run `forge sync` |
| `executor-down` | a free executor whose state is unknown gets no mission: `forge team up`, then `forge team status` |
| `session-blocked` | an agent waits for an answer on its screen: `hc read <machine>/agent` |
| `session-silent` | a session announces nothing for minutes: read its screen |
| `ticket-invalid` | the ticket breaks a rule of its stack (a fix of a merged sub-task, every sub-task cancelled, several repositories): fix it with the Pilot |
| `base-error` | the ticket base, or its adapter, could not read or write the ticket: check it, then `forge retry` |
| `mission-refused` | the host refused a mission; it is tried again at `retryAt`, or at once with `forge retry` |
| `host-error` | the host's API failed: `forge team status` |
| `internal` | a bug of forge: report it |
| `notice` | nothing to do: an event ignored, an executor released |
| `other` | none of the above |

The list is open: a console reads a code it does not know as `other`.

### `forge sync --json`

One line per pass, and nothing else on standard output (what it says goes to
standard error):

```json
{"version": 1, "at": "2026-11-30T10:00:00.000Z",
 "repositories": [{"name": "web", "refreshed": true, "by": "agent", "error": null},
                  {"name": "api", "refreshed": null, "by": "deploy-key", "error": null}],
 "tickets": [{"id": "T-4", "merged": 1, "total": 2, "done": false}], "ticketsError": null}
```

`by`: `agent` when the pass refreshed the repository through your SSH agent
(`error` says why it could not), `deploy-key` when the host refreshes it by
itself, at most every five minutes: `refreshed` is then `null`, since the pass
neither does nor checks it. `tickets`: those in `pr-review`, with how many of
their sub-tasks' pull requests are merged (a sub-task whose branch has a newer
pull request open does not count); `done` when every one is, and the ticket
became `done`. `tickets` is `null` when `gh` could not read the pull requests,
and `ticketsError` says why. Exit code 2 when the host does not answer.

### `forge ticket <id> --json`

```json
{"version": 1,
 "ticket": {"id": "T-3", "title": "Cart", "description": "…", "status": "dev", "priority": 2,
            "repositories": [{"name": "web", "base": "main"}], "updatedAt": "2026-11-29T11:05:00.000Z"},
 "held": false, "heldReason": null, "lastQa": null, "awaits": null, "waitingSince": null,
 "base": "current", "baseBranch": "main", "repository": "o/web",
 "briefs": [{"path": "shop/stories/1.2.md", "hash": "…", "present": true}],
 "subtasks": [{"id": "T-3.1", "repository": "web", "position": 1, "rank": 1, "status": "done",
               "kind": "implementation", "fixes": null, "reason": null,
               "branch": "agent/T-3.1", "pr": null, "title": "The cart's API", "text": "…",
               "runs": [{"id": "4", "executor": "agent-executor-1", "kind": "dev",
                         "startedAt": "2026-11-29T09:00:00.000Z", "endedAt": "2026-11-29T10:00:00.000Z",
                         "outcome": "done"}]}],
 "requests": [{"id": "2", "subtask": "T-3.2", "text": "…", "recommended": null, "answer": null}],
 "comments": [{"id": "000004", "author": "agent-executor-1", "kind": "note", "subtask": "T-3.1",
               "at": "2026-11-29T10:00:00Z", "text": "[forge report] T-3.1\n\n…"}],
 "mission": {"spec": "…", "answers": null, "split": "…"},
 "qa": [{"verdict": "ko", "event": 7, "outcome": "fixes", "at": "2026-11-29T11:00:00Z",
         "subtask": "T-3.2", "ran": ["npm test"],
         "defects": [{"subtask": "T-3.1", "text": "…"}, {"subtask": null, "text": "…"}],
         "fixes": ["T-3.4", "T-3.5"], "reportId": "000006"}]}
```

- `held` and `heldReason`: as in `forge tickets --json`; `heldReason` is
  absent from an older host's answer.
- `ticket.updatedAt`, `awaits` and `waitingSince`: as in `forge tickets
  --json`; absent from an older host's answer.
- `base`, `baseBranch` and `repository`: as in `forge tickets --json`, the
  bottom of its stack against its base, read the same way; absent from an
  older host's answer.
- `briefs`: the brief files the ticket comes from; `hash` is `null` and
  `present` is `false` for a file gone from the store.
- `subtasks`: `status` is `ready`, `in-dev`, `done` or `cancelled`; `kind` is
  `implementation` or `fix` (then `fixes` names the sub-task it fixes);
  `reason` is `"rebase"` for a sub-task waiting for a rebase, else `null`.
  `title`: one line, written by the Pilot when it split the ticket or created
  the fix, or by forge for a fix from a QA defect (`Fix of T-3.2: …`); `null`
  for a sub-task created before titles existed. `text` is the Pilot's text,
  never a title.
- A sub-task's `runs`, oldest first: each mission an executor held on it,
  from the orchestrator's records. `kind` is `dev`, `rebase` or `qa` (a QA
  run is on the sub-task at the top of the stack it tested); `startedAt` when
  the host accepted the mission; `endedAt` and `outcome` `null` while it
  runs, then `outcome` is `done` (handed in, a QA verdict included), `asked`
  (handed back with a question for the human) or `released` (taken back:
  a lost session, a cancelled ticket, `forge team release`). A sub-task worked
  on before runs existed has none. `title` and `runs` are absent from an
  older host's answer.
- `requests`: `answer` is `null` while the human has not answered.
- `comments`, oldest first: `kind` is `note`, `qa-report`, `link` or
  `answer`; the orchestrator's QA verdicts are notes whose first line starts
  with `[forge qa]`, followed by the sub-task tested, the fixes created, what
  the QA ran and the defects; `qa` gives the same, already read.
- A comment's `subtask`: the sub-task it is about, or `null` for one about
  the whole ticket, as its ticket manager keeps it. The orchestrator gives it
  when it writes the comment, never from the comment's text: a developer's
  report (the sub-task handed in), the QA's `qa-report` and its verdict (the
  sub-task tested), a rebase note (the sub-task sent back), a merge note on one
  sub-task (one on several has `null`), a member's comment on a sub-task's
  pull request. The Pilot's notes, a brief change and the shipping note have
  `null`, and so does every comment written before forge kept it. Absent from
  an older host's answer.
- `link` and `answer` comments: forge writes neither. The human's answers
  are in `requests` (`answer`), never in comments. A ticket manager behind an
  adapter ([docs/connector.md](connector.md)) may return either: a `link` is
  a link its manager keeps on the ticket (to another item, a document, a
  page), whose target is in `text`, in the manager's own form, and whose
  `subtask` is `null`. forge passes `text` as it is: show it as text, and
  never follow it without the human.
- `mission`: the ticket's three mission files, `null` when not written.
- `qa`, oldest first: one element per QA pass, read by the host from the
  orchestrator's verdicts. `verdict` is `ok` or `ko`; `event` the QA's event
  number; `outcome` what it decided (`fixes`, `held for the human` after a
  second ko in a row, `to human review`); `at` when (ISO 8601); `subtask` the
  sub-task it tested (the top of the stack); `ran` what the QA ran; `defects`
  each defect with its sub-task (`null` for a defect of the whole ticket);
  `fixes` the sub-tasks created from them; `reportId` the id of the
  `qa-report` comment of the same pass (the QA's own report, in `comments`),
  `null` when there is none. A verdict written before these
  fields has `subtask` `null` and empty `fixes`, its `defects` only when it
  was held, and as `reportId` the last `qa-report` written since the verdict
  before it. Absent from an older host's answer, as is `reportId` alone.

### `forge briefs show <set> --json` and `<set>/<path> --json`

```json
{"version": 1, "set": "shop", "files": [{"path": "mockups/cart.pdf", "bytes": 48213, "text": false}]}
{"version": 1, "path": "shop/stories/1.2.md", "bytes": 912, "text": "…"}
```

A file's `text` is its content when it is UTF-8 text (no NUL byte) of at most
1 MiB, and `null` otherwise (a PDF, an image, a large file): `forge briefs
pull` brings it to the machine.

### `forge project --json`

The project as the host has it, from `forge team project-read`:

```json
{"version": 1,
 "project": {"repositories": {"web": {"repo": "acme/widgets", "deployKey": false, "base": null}},
             "executors": {"count": 1, "memory": "4GiB"}, "control": {"memory": "2GiB"}},
 "kept": ["tickets.adapter", "repositories.web.specDir"],
 "host": {"memoryBytes": 17179869184, "cpus": 4, "reserveBytes": 671088640},
 "bases": {"web": "main"},
 "read": {"web": true},
 "publicKeys": {}}
```

- `project`: `null` when the host has none. Only the keys `forge project`
  changes: a repository's `repo`, `deployKey` (a boolean, never the key's
  path) and `base` (the configured one, `null` for the default branch);
  `executors.count` and `memory`; `control.memory`. A size is `null` when the
  profile's limit applies.
- `kept`: the other keys of the host's project, by their dotted path, never
  their value (an adapter's command or credential is a path of the host).
- `host`: the host's memory and CPUs, and what it keeps for itself
  (`reserveBytes`, the sum of its reserved slices), from which the size lines
  are built.
- `bases`: each repository's base branch, the configured or the recorded one,
  `null` when none is known yet.
- `read`: whether the host has read each repository once (its origin mirror
  exists). `forge init` counts the project as done only when every one is
  `true`; `forge project` checks the others again first.
- `publicKeys`: the public half of each deploy key the host created, so that
  the guide can show it again while the repository does not read.

`forge team project-write` reads the same shape on its standard input, a
`deployKey` being `true` (keep it), `false` (none) or `"create"` (create it
on the host); its line adds `"publicKeys"`, the public half of each key
created. `forge team repo-check <repository>…` checks each repository named,
in one call, and prints
`{"version": 1, "repositories": {"web": {"readable": true, "base": "main", "error": null}}}`.

### `forge init --json`

```json
{"version": 1, "steps": [{"id": "tools", "done": true, "detail": "12 present"}, {"id": "machine", "done": false, "detail": "none yet"}]}
```

The seven steps in order, `tools`, `machine`, `size`, `install`, `project`,
`team`, `brief`, each with whether it is done and what was found. Nothing is
asked and nothing is run; without a terminal, `forge init` prints the same
line.

### `forge hosts --json`

```json
{"version": 1, "hosts": [{"host": "forge-local", "projectName": "web", "repositories": ["web", "api"]}]}
```

Read on this machine alone, in the record `forge install` keeps: it never
connects, and answers even when no host does. `hosts` is in the order the
hosts were installed. `repositories` is the project's repositories, by their
name in the project, as `forge project` last read or wrote them on this
machine; a project has no name of its own, so `projectName` is the first of
them. Before `forge project` ran here, `repositories` is empty and
`projectName` `null`. `host` is what `--host` takes.

### `forge fetch <ticket> --json`

```json
{"version": 1, "ticket": "T-3", "clonePath": "/home/me/src/web",
 "baseSha": "6f1c…", "headSha": "a93e…", "unfinished": ["T-3.4"]}
```

Printed once the fetch succeeded, as the last and only line on standard
output; what the fetch says goes to standard error. `clonePath` is the
ticket's repository's working clone, where the stack was fetched; `baseSha`
the commit of the ticket's base in that clone (`origin/<base>`), `headSha`
the commit at the top of its stack, `null` when that branch is not in the
clone (not in the team mirror yet). `unfinished` lists the sub-tasks not done:
while it is not empty, the stack is still moving. A screen that offers
`forge ship` after a review compares these two commits with the ones the
review read. A failed fetch prints nothing on standard output and exits with an error.
`--json` needs a ticket.

## What "waits for the human" means

`awaits`, in `forge tickets --json`, gives it per ticket. In this order of
precedence, the first that holds:

1. `held` is true: a ticket in `human-review` after two failed QAs, or a
   failed QA that named no defect (`heldReason` says which), its defects in the ticket (`awaits`: `review`).
2. `waiting` is more than 0: a question waits for an answer (`forge answer`,
   or the Pilot; `awaits`: `answer`).
3. `status` is `human-review`: the ticket waits for the human's review
   (`awaits`: `review`).
4. `status` is `pr-review`: its pull requests wait to be merged (`awaits`:
   `merge`).

### Since when

`waitingSince` gives, for the same `awaits`, a time forge wrote, never one a
developer wrote:

- `answer`: when its oldest request without an answer was opened;
- `review`: the time of the last QA verdict that sent it to `human-review`
  (`[forge qa] … to human review`, or `held for the human`);
- `merge`: the time of its shipping, the orchestrator's `[forge ship]` note
  written when `forge ship` moved it to `pr-review`.

The verdict or the note counts only when it is forge's last step on the
ticket (a verdict or a shipping): one from an earlier cycle is not what put
the ticket where it is. `waitingSince` is `null` when `awaits` is, and when
that time was never written: a ticket set to `human-review` or `pr-review`
by hand, or shipped before forge wrote the note.

## Freshness and cost

Nothing is cached: each call reads the ticket base, the host and the brief
store as they are. Each call opens one command on the host over the shared SSH
connection, and reads several files of the ticket base: a screen that polls
should not ask more often than every few seconds.

## The only writes

`forge answer` (a request's answer, through the orchestrator's reserved
channel), `forge cancel` (a whole ticket; `--yes` skips its question, for a
screen that asked the human itself) and `forge sync` (the merged pull
requests, through the same channel) are the only commands of the machine
that change a ticket. To talk to the Pilot, send plain text on stdin with
`forge pilot send --conversation <uuid>` using the UUID from the latest
`forge pilot messages --json` reading. The message goes to that conversation.
Use `forge answer` to record an answer in the ticket.
`forge project` writes the host's configuration, never a ticket.
