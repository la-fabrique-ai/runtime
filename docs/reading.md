# Reading the tickets from your machine

This page is for whoever builds screens on forge (the Herdr App screens, a
script, a status bar). From the human's machine, forge reads the tickets,
briefs and current Pilot conversation, can write the human's answer to a
question, and a few more commands are the gestures of a screen that prepares a ticket
([The gestures of a screen](#the-gestures-of-a-screen)). None needs a session on the host: each runs one command
on it over the SSH connection `forge install` set up. The commands that read
or write a ticket, a brief, the agents' settings or the Pilot's conversation
send one request of the protocol, `forge rpc` on the host
([the design](superpowers/specs/2026-12-06-host-rpc-design.md)); each verb is
described once, in `shared/src/workstation-api/verbs.ts`, and `forge call <verb>`
sends any of them by hand.

## The commands

| Command | Reads | Verb of the protocol |
|---|---|---|
| `forge tickets [<status>…] [--json] [--host <name>]` | the tickets, with what waits for the human | `tickets.list` |
| `forge ticket <id> [--json] [--spec\|--answers\|--split] [--host <name>]` | one ticket whole | `ticket.read` |
| `forge briefs show <set>[/<path>] [--json] [--host <name>]` | a set's files, or one file | `brief.read` |
| `forge briefs [--host <name>]` | the brief sets on the host, as values | `briefs.list` |
| `forge briefs entries <set> [--host <name>]` | a set's entries and where each stands | none of its own: `brief.read`, `tickets.list` |
| `forge project --json [--host <name>]` | the project and the size of the forge, without any key | `project.read` |
| `forge call notebook.consolidate` | « Consolidate now » ([below](#the-notebook-notebookread)): asks for a consolidation of the notebook; no `forge` command of its own | `notebook.consolidate` |
| `forge call capture.read --params-file <file\|->` | one capture of the last QA folder of a ticket (`{id, capture}`), as bytes in base64 ([below](#the-qas-captures-captures-of-ticketread-and-captureread)); no `forge` command of its own | `capture.read` |
| `forge call notebook.read` | the notebook, urgent entries first ([below](#the-notebook-notebookread)); no `forge` command of its own | `notebook.read` |
| `forge call notebook.read` with `offset` and `limit` | the next page of observations, and the text of every pending one ([below](#the-notebook-notebookread)) | `notebook.read-page` |
| `forge agents [models] [--json] [--host <name>]`, `forge agents set\|unset …` | the agents' settings, or a change of one | `agents.read`, `agents.write` |
| `forge call launch.read`, `forge call launch.write --params-file <file\|->` | the launch list of one repository of the project (`{repository}`, `{repository, launch}`), kept on the host (`launch.json`, one list per repository), or a change of it (`null` removes it); `not-found` for a repository the project does not declare; the console's **Paramètres** page uses the same verbs. The list of a project from before becomes its first repository's, without a gesture. A console from before, which names no repository, is refused (`usage`) and writes nothing | `launch.read`, `launch.write` |
| `forge call preview-env.read`, `forge call preview-env.write --params-file <file\|->` | the preview's environment variables of one repository (`{repository}`, `{repository, env}`; `env` is `{files: [{path, vars}], vars}`, `null` removes them), kept on the host (`preview-env.json`, mode 600), with, per file location, whether git ignored it at the last launch (`ignored`); `not-found` for a repository the project does not declare, `usage` for a location that leaves the repository (`..`, `.git`, a leading or empty segment) or a name that is forge's own. Values are test values and are shown to the human only: no container but the preview's reads them, for one launch. The console's **Paramètres** page uses the same verbs. An older console never calls them, and a console from before talking to an older host sees an unknown verb and shows no variables | `preview-env.read`, `preview-env.write` |
| `forge call contributor.state`, `contributor.link`, `contributor.key`, `contributor.check`, `contributor.set`, `contributor.remove` (`--params-file <file\|->`) | the steps of the [contributor mode](contributor.md) journey, one verb each, so that a screen can walk it: `contributor.state` says where the host stands (`{relay, key, appId, problem?, repositories: {<name>: {repo, base, contributor}}}`: the relay container, whether it holds a key and the App's id, each repository's flag; never the key itself), `contributor.link` (`{organisation, hostName}`) the pre-filled App creation link and the name it proposes, `contributor.key` (`{key}`, the PEM text in the request on the host's input, never an argument; answers `{installed: true}` and never repeats the key, in an answer or an error; it replaces a key already held, so a screen that reads `key: true` in `contributor.state` skips it), `contributor.check` (`{repository: "<owner>/<name>", branch?, appId?}`) the readiness question with each refusal's `cause` and `remedy`, `contributor.set` (`{repository, action: "on"\|"off", appId?}`) the per-repository setting (asked again for a repository already set, it does nothing more), and `contributor.remove` (`{confirm: true}`), which erases the key and puts every repository back to delivery by the human: without `confirm: true` it is `usage` and nothing is done, so the screen asks first. `refused`: the relay container is missing or incomplete (the message says what to do); `not-found`: a repository the project does not declare. The five scripted subcommands of `forge project` stay the non-interactive form; each verb has a capability of its own name | the same six |
| `forge call preview-env.orphans`, `forge call preview-env.forget --params-file <file\|->` | the repositories the host keeps preview variables for although the project no longer declares them (`{}` gives `{orphans: [{repository, files, vars}]}`: counts only, never a name or a value), and the removal of one of them (`{repository}` gives the counts that left, and its git verdicts with it). `forget` touches only a repository the project no longer declares: a declared one is `refused` (clear its variables with `preview-env.write`, `null`), one with nothing kept is `not-found`. Nothing else removes these values. `forge preview forget <repository>` is the command that asks first | `preview.env-forget` |
| `forge` (the loop, at a terminal) | what waits for the human, a ticket and the gestures it accepts now, the Pilot's conversation, the briefs | `tickets.list`, `ticket.read`, `ticket.revision`, `pilot.messages`, `brief.read`; then the verb of each gesture ([below](#the-gestures-of-a-screen)) |
| `forge call status` | each container of the team with its session, as `forge team status --json --quick`; with `pilotStale: true` when an update kept the Pilot's session on its old instructions (it was at work, or in an exchange with the human): optional, absent when it is not, and from an older host, which a console reads as no offer to restart (the console's **Relancer le Pilote** is then not offered for that reason). With the host capability `pilot.restart-note` it also carries `pilotRestart` (optional, `pilotStale: true` is unchanged): `pending` is the note, `{ reason, at, since? }` with `reason` a fixed word (`instructions-changed`), `at` the date the host wrote it (`null` for the empty note an older host left: date unknown), and `since` only once the note is more than an hour old (the date it counts from); `last` is the time of the host's last fresh start of the Pilot, by any way. The host restarts the Pilot by itself, never cutting, once it is at rest, nothing waits for it and you did not speak to it in the last 30 minutes; past the hour nothing is forced, the reading only says `since`. With the host capability `status.host-alerts` it also carries `hostAlerts` (T-225.1, optional): `{ lines, computedAt }`, the host's alert lines as the host service keeps them (see [the host alerts](#the-host-alerts-t-224)), and `computedAt` the instant of that result (ISO 8601). When the kept result is absent, unreadable or too old, `lines` starts with the line `host monitoring: …` (never an empty list in its place; the last kept lines of a too old result follow it) and `computedAt` is `null` unless a too old result has one. It is a field of its own: `problems` stays what it was. A host without the capability leaves it out, and a station then reads the alerts in `problems`. With the host capability `host.update-lock` (T-241.2) it also carries `updateLock` (optional): `{ station, kind: "update"|"install", since, until }`, the small lock that says an update or an install is under way from that computer (`station` is that computer's name, plain text, never a key or a path; `since` is the host's time; `until` the end of its two-hour lease, after which the lock no longer counts; a command killed without being able to give it back, by SIGKILL for example, keeps the host for that time, from every computer, the same one included). Absent when none holds, and from a host without the capability, which has no lock at all | `status` |
| `forge call executor.prepare-output --params-file <file\|->` | the whole output of the project's [preparation script](executors.md#the-preparation-script-t-169) in one executor (`{executor}`), as a read: `forge project prepare output <executor>` shows it ([commands](commands.md)), and the console's **Suivi** reads it for an executor out of service ([below](#the-preparation-script-of-the-executors-executorprepare-output)) | `executor.prepare-output` |
| `forge call <verb> [--params-file <file\|->] [--by <name>] [--host <name>]` | any verb of the protocol, by hand or from a script: its answer line | any |
| `forge update [--force]`, and the "To do next" block of `forge attach` and `forge sync` | the commit of the host's forge (`hello`'s `commit`, optional: a host that does not give it is treated as before, by the commit this machine deployed) | `hello` |
| `forge hosts [--json]` | the hosts of this machine and their project, without connecting | none |
| `forge fetch <ticket> [--json] [--host <name>]` | fetches a ticket's stack into its working clone, then says which commits it reviewed | none |
| `forge team abandon <executor> <branch> [--repository <name>] [--host <name>]` | what an executor's clone carries on a branch, then, after a yes, drops it ([below](#forge-team-abandon-executorbranch-executorabandon)) | `executor.branch`, `executor.abandon` |
| `forge ticket <id> prs [--json] [--host <name>]` | the state of each pull request of a ticket, read with `gh` on this machine ([below](#forge-ticket-id-prs---json)) | `ticket.read` |

`<status>` is one of `todo`, `spec`, `dev`, `qa`, `human-review`,
`pr-review`, `done`, `cancelled`. Without one, `forge tickets` lists every
ticket that is not `done` or `cancelled`. `--host` picks one of the installed
hosts; without it, the only one, or a menu.

### Exit codes

- `0`: done.
- `1`: refused: an unknown ticket, a request already answered, a bad argument,
  a gesture outside its phase or on a version that is no longer the last.
  Without `--json`, the reason is on standard error.
- `2`: the host, or its control container, does not answer, or a write's
  outcome is unknown (the protocol's `unreachable`, `outcome-unknown`,
  `timeout`, `connector`, `control-unreachable`, `internal` and the
  `pilot-*-unconfirmed` codes): read the ticket again before you retry.
  Without `--json`, nothing is printed on standard output, so a screen never
  mistakes an error for data.

These are `forge call`'s, for the commands on the protocol as for the others.

### The diagnostic on standard error

For the commands that are not on the protocol (`hosts`, `fetch`, `ticket <id>
prs`, `sync`, `project`, `init`): with `--json`, a command that fails ends its standard error with one JSON line,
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

### The protocol's answer line

With `--json`, a command on the protocol prints the protocol's answer line,
as `forge call` does, a refusal included:

```json
{"v": 1, "ok": true, "data": {"tickets": [], "problems": []}}
{"v": 1, "ok": false, "error": {"code": "stale", "message": "T-1: the last spec is revision 2, not 1: read it again", "current": 2}}
```

`data` is the verb's result, described below for each command; `error.code`
is one of the protocol's codes (§3 and §4 of [the design](superpowers/specs/2026-12-06-host-rpc-design.md)),
`current` comes with `stale`. A command line forge refuses before any request
is answered the same way, on standard output: `usage` (exit 1). A reader
ignores a field it does not know. The
`version: 1` lines these commands printed before the protocol, on standard
output and on standard error, no longer exist.

### The lines of the other commands

With `--json`, a command that is not on the protocol prints one line: an object whose `version` is `1`.
The schemas below identify optional fields. Other fields use `null` for a
missing value or an empty array for an empty list. A field is never renamed or removed without changing the
version: a reader that meets another version should say that forge must be
updated, on the machine or on the host, and show nothing else. Texts (titles,
descriptions, comments, briefs) are carried as they are, JSON-escaped; they
may hold anything, escape sequences included, so a screen must not write them
raw to a terminal.

### `pilot.messages`

`data`:

```json
{"session":"idle","conversation":"00000000-0000-4000-8000-000000000001","accepts":true,"truncated":false,"messages":[{"who":"human","at":"2026-01-02T03:04:05.000Z","text":"Which ticket is next?"}]}
```

The optional `conversation` field identifies the Claude session that produced
the messages. It stays the same across reads, including an empty first journal.
Starting a fresh session with `forge pilot --fresh` (or `forge pilot <ticket> --fresh`) or restarting the
Pilot gives it a new UUID even if hc reuses its terminal address. Typing
`/clear` in the Pilot terminal also starts a new conversation. Using `/resume`
there switches to the UUID of the conversation you resume.
`forge` omits the field when it cannot identify the session. Older v1 readers
can also omit it. Keep the UUID with the host and the draft, then pass that
same value as `pilot.send`'s `conversation`.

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

The optional `actions` field says what the Pilot did with its tools. It has one
group per message, in the same order: the tool calls that follow that message,
up to the next one, in the journal's order. A call the Pilot made before the
text of the same journal line follows the message above. Each action has a `kind` from a
closed list (`read`, `write`, `command`, `search`, `agent`, `web`, `other`).
A `read` or a `write` also has a `path` when its file exists in the workspace:
the path relative to the workspace, at most 200 Unicode code points. Nothing
else of a tool call leaves the control: no tool name, command, search pattern,
subagent prompt, address or result, and no time.

```json
{"version":1,"session":"working","conversation":"00000000-0000-4000-8000-000000000001","accepts":true,"truncated":false,"messages":[{"who":"human","at":"2026-01-02T03:04:05.000Z","text":"Open T-3"}],"actions":[[{"kind":"read","path":"src/a.js"},{"kind":"command"}]]}
```

The reader maps each tool to its kind by exact name; any other tool is
`other`. It takes a path only from the field that names the file of a `Read`,
`Write`, `Edit`, `MultiEdit` or `NotebookEdit` call. It follows links on the control's disk
and gives the path only for a regular file whose real location is inside the
workspace. A file not written yet, a directory, a link that leaves the
workspace or an unreadable path gives the kind alone. It keeps the 200 most
recent actions of a reading, and leaves those older than the oldest message
returned.

The same holds whichever tool runs the Pilot. With Codex, an action is a call
written in its journal before the tool runs (a `response_item` that asks for a
tool): its output, its end and a shell command the human ran are not actions,
so a call that failed counts too. The kind comes from the call's type or, for
a call in Codex's default space, its exact name; a call in a space of its own
(an MCP server's, `web`) is `other`. Only `view_image` gives a path, and only
when the call names no other environment than the Pilot's own; a patch gives
`write` alone. A call follows the message above it in its own turn only. With
OpenCode, an action is a tool part of an assistant's message, by its exact
name; `read`, `write` and `edit` give the path of `state.input.filePath`, a
patch gives `write` alone. A shell command the human ran themselves is not an
action, and neither is one whose request cannot be read.

The host and the laptop check each action again. A reading whose
actions do not fit this description, or carry any other key, is passed on
without the field. So is a
reading from an older host, which does not send it.

An explicit missing terminal returns `session: "none"`, `accepts: false` and
an empty list. A newly started session may also have an empty history.
A stopped control (`control-unreachable`, exit 2), a failed session lookup, an
eligible session with no readable launcher PID or identifiable Claude child, or
an unreadable journal is an error, with no data. When a host answers but cannot
verify the active conversation, the code is `pilot-session-unverified`.

### `forge tickets --json` (`tickets.list`)

`data`:

```json
{"tickets": [{"id": "T-3", "title": "Cart", "status": "dev", "priority": 2,
              "waiting": 1, "held": false, "heldReason": null, "lastQa": null,
              "prs": ["https://github.com/o/web/pull/12"],
              "subtasks": {"ready": 1, "inDev": 1, "done": 2, "cancelled": 0},
              "base": "behind", "baseBranch": "main", "repository": "o/web",
              "repositories": ["web"],
              "awaits": "answer", "waitingSince": "2026-11-30T09:12:00.000Z",
              "updatedAt": "2026-11-30T09:40:00.000Z", "createdBy": null,
              "sprint": {"name": "Sprint 12", "state": "active"}, "rank": "0|hzzzzz:",
              "briefs": ["shop/stories/1.2.md"],
              "working": [{"subtask": "T-3.3", "executor": "agent-executor-1", "kind": "dev"}],
              "preparing": null, "pilot": null,
              "problems": [{"code": "branch-missing",
                            "text": "T-3: assign T-3.2 to agent-executor-1: web has no branch main: push it, then run forge sync from your machine",
                            "retryAt": "2026-11-30T10:05:00.000Z"}]}],
 "problems": ["T-9: header line 1 is not \"key: value\""]}
```

| Field | Type | Meaning |
|---|---|---|
| `id`, `title`, `status` | string | the ticket |
| `priority` | integer 0 to 4 | 1 the most urgent, 4 the least, 0 none; the number is the datum, the words of the readings (`urgent`, `high`, `normal`, `low`, `none`; the console says `urgente`, `haute`, `normale`, `basse`) only name it |
| `waiting` | integer | its requests (questions) without an answer |
| `held` | boolean | in `human-review` after a QA loop the orchestrator stopped: its defects wait for the human. T-237: `false` once you accepted that last refusal (`accepted` is then given): the ticket reads as an ordinary review, a new refusal holds it again |
| `heldReason` | `"two-kos"`, `"no-defect"` or `null` | why it is held: `two-kos`, three QAs in a row found defects (the word is from when the bound was two); `no-defect`, the QA said ko without naming a defect; `null` when it is not held, and `null` once its last refusal is accepted (T-237) |
| `heldCause` | `"three-refusals"` or `null` (optional) | T-155: one more field to say why a ticket is held, so that `heldReason` keeps its two values (a new value in that closed list would make an older workstation refuse the reading): `three-refusals` when the QA refused three times in a row naming defects; absent from an older host |
| `offered` | list of words, optional | T-155: the gestures of the human this state offers (`relaunch` after three refusals, `accept` on a ticket held for the human whose last refusal is not accepted (after the acceptance only `relaunch` stays, `heldCause` keeping its meaning), or after a first or second refusal while its fixes are under way or done); `[]` when none; absent from an older host |
| `awaiting` | `"dossier"` or `null`, optional | T-155: `dossier` while the ticket waits for the short QA that produces the dossier of a refusal you accepted early (it is in `qa`, not held, not yours yet); `null` otherwise; absent from an older host (capability `ticket.accept-early`). `tickets.list` carries it too |
| `accepted` | object or `null`, optional | T-155: what the human accepted of the last refusal of the QA: `{event, by, at, defects: [{subtask, text, reason?, security?}]}`; `null` when nothing; absent from an older host (capability `ticket.accept`). `forge team ticket` (read by `forge ship`) carries `accepted: {event, by, at}` or `null` |
| `prsToClose` | list, optional | T-221 (capability `tickets.pr-closing`): the pull requests of this ticket that forge closes **from your machine** because nothing is left to deliver in them, computed at each read from the sub-tasks and the notes of the ticket, absent when there is none; never written when something is cancelled (so every path that cancels is covered, the human's gesture, the cancellation of a ticket, a plan that removes a sub-task and the closing of a sub-task "without object" by the replacement, which has no gesture). Each is `{subtask, url, branch, reason, carriedBy?}`: `reason` is `subtask-cancelled` or `ticket-cancelled`, `branch` is always `agent/<subtask>` and `url` the address `forge ship` noted on the sub-task; `carriedBy` (a sub-task id of the form `T-n.m`, optional) names the live sub-task that now holds its content, when forge knows it (the replacement found all its commits in the branch below). The rule: an implementation sub-task that carries a pull request and is cancelled, or any one of a cancelled ticket; of a `done` ticket only the cancelled ones; never a pull request noted merged or closed, and never one whose branch or address a live sub-task of the live ticket has. The host only says: it never closes anything, and the workstation checks again on GitHub before it does. Absent from an older host, whose workstation closes nothing |
| `ci` | list, optional | T-174: in the answer of `forge team ticket` only (read by `forge ship`, not a field of `ticket.read`): for each branch of the stack, `{branch, state: green|red|unverified, tip, reason}` as the host established it on a commit (`tip`), `reason` one of a closed list (`no-setting`, `base-red`, `base-unverified`, `timeout`, `breakdown`, `not-run`, `other-tip`, `red`) or `null`; absent from an older host, and `forge ship` then says nothing more. It is only shown, never a reason to refuse |
| `pendingFixes` | integer | the fixes of a human review deposited and not yet created (T-26): 0 when none wait, and 0 on a cancelled or done ticket (the review is closed); absent from an older host |
| `refusedFixes` | integer | the reviews that forge refused (altered in the ticket base, T-45) and that the human neither redeposited nor discarded: 0 when none, and 0 on a cancelled or done ticket; absent from an older host |
| `pendingWait` | string or `null` | what those fixes wait for: `replacement` (a rebase not finished), `development` (the current development), `qa` (the QA delay), `answer` (the human's answer to a request), `creation` (the ticket is in review: the next orchestrator turn creates them) or `closed` (the ticket is cancelled or done); `null` when no review is deposited; absent from an older host |
| `lastQa` | `"ok"`, `"ko"` or `null` | the last QA verdict, `null` before any |
| `prs` | strings | the pull requests of its sub-tasks |
| `prGoal`, `prTopic` | text, optional | T-244 (capability `tickets.pr-head`): the **goal** of the ticket (a few lines: what it brings and why, at most 600 characters and 8 lines) and its **short topic** (half a line, at most 36 characters, one plain line) as the last QA that wrote each one handed them in with its ok, after the checks of the pull request text (below). Each is absent when no QA wrote it; a QA run again that leaves one out keeps the one of the QA before. They are an agent's texts, to be shown as data. `forge-host team ticket` (the read of `forge ship`) gives the same two fields under the same names. A host without the capability leaves them out, and a station that does not know them reads the ticket as before: with no topic, the topic of the pull request titles is the title of the ticket, cut |
| `prsToCloseCount` | integer, optional | T-221 (capability `tickets.pr-closing`): how many pull requests the workstation has to close for this ticket (see `prsToClose` of `ticket.read`); absent when none, and from an older host or control. It is what lets `forge sync` read a `done` or `cancelled` ticket only when there is something to close there |
| `subtasks` | object of integers | its sub-tasks by status |
| `base` | `"current"`, `"behind"`, `"rebasing"` or `null` | the bottom of its stack against its base's tip in the host's origin mirror: on it, behind it, or a rebase under way (a stack behind its base that conflicts with it is sent to a rebase at the orchestrator's next turn once its QA is under way or done); `null` before a branch exists |
| `baseBranch` | string or `null` | the base branch of its repository |
| `repository` | string or `null` | its repository, `owner/repo`: that of its first declared repository, with or without a stack (T-221: a `done` or `cancelled` ticket has none, and `forge sync` still needs the repository to close its pull requests); `null` when the project does not declare it. With no stack, `base` and `baseBranch` stay `null`. From a control that does not name the ticket's repository, only a ticket with a stack has one |
| `repositories` | strings | its repositories, by their name in the project |
| `awaits` | `"answer"`, `"review"`, `"merge"`, `"question"`, `"spec-request"` (no longer produced, T-165: accept it, never expect it), `"spec-approval"`, `"split-approval"`, `"launch"` or `null` | what it waits for from the human, by the rule of [What "waits for the human" means](#what-waits-for-the-human-means): `review` when held or in `human-review`, the four of a ticket prepared on a screen, `answer` for a developer's request without an answer, `merge` in `pr-review`; `null` when it waits for nothing from the human. The list may grow: show a value you do not know as it is, never refuse the ticket for it |
| `waitingSince` | string or `null` | since when it waits for the human (ISO 8601), by `awaits` ([since when](#since-when)); `null` when it waits for nothing, or when forge wrote no such time |
| `stage` | string | where the ticket stands, one word of the host: `request`, `need`, `spec`, `plan`, `ready`, `development`, `qa`, `review`, `pull-request`, `done`, `cancelled` ([the stages](stage-and-state.md#the-stages)). `ready`: the spec and the split in progress are approved and nothing is launched (T-133). Absent from an older host, and for a status this host's forge does not know. The list may grow: show a word you do not know as it is |
| `state` | string or `null` | who must act, one word: `you`, `replacement`, `waiting`, `running` ([the states](stage-and-state.md#the-states)); the pause of a ticket is the reason `paused` of `you`, not a state. `null` for a ticket that is done, cancelled, or still only a request; absent from an older host. Show a word you do not know as it is |
| `stateReason` | `{code, id?}` or `null` | why it is in that state: a `code` of a closed list ([the reasons](stage-and-state.md#the-reasons)) and at most one `id`, of a ticket (`ticket`) or of an executor (`executor-paused`), never a text an agent wrote; `null` when `state` is `running` or `null`; absent from an older host. A station checks the form (a lowercase word, an `id` of a ticket or an executor) before showing it and refuses the answer otherwise; a code it does not know is shown as it is |
| `stateSince` | string or `null` | since when, as `waitingSince` says it, when `state` is `you`; `null` otherwise and when nothing says it; absent from an older host |
| `preparing` | string or `null` | the phase of a ticket prepared on a screen until its launch (`interview`, `spec-writing`, `spec-review`, `splitting`, `split-review`); `null` for a ticket never opened, and once launched |
| `pilot` | `{state, on, since, queued?, rank?}` or `null` | who owes the next step of a ticket prepared on a screen, as in `forge ticket --json` ([the preparation](#the-preparation)); `null` for a ticket never opened. A ticket that waits for a deposit of the Pilot says `queued: true` and its place `rank` in [the Pilot's queue](#the-pilots-queue); both are absent from an older host, and from a ticket that waits for no one |
| `updatedAt` | string or `null` | the time of its last change, as its ticket manager says it (ISO 8601) |
| `options` | list, possibly empty | the options the human ticked (T-133): `{option, by, at}` for each of `approve-spec`, `approve-plan`, `launch`; absent from an older host (capability `ticket.options`) |
| `createdBy` | string or `null` | the name a screen gave when it created the ticket (`ticket.new`'s `by`); `null` for a ticket created otherwise, or without a name; absent from an older host |
| `sprint` | `{name, state}` or `null` | the sprint its ticket manager put it in (the Studio bridge): `state` `active`, `planned`, or a newer word to show as it is; `null` outside any sprint, or when the manager says nothing of sprints; absent from an older host |
| `rank` | string or `null` | its rank in its manager's backlog order: sort by it byte by byte (`<` in JavaScript), and only between tickets of one host; `null` when the manager gives none; absent from an older host |
| `dependsOn` | list of `{id, status, satisfied}` | the tickets it waits for ([a ticket waits for other tickets](tickets.md#a-ticket-waits-for-other-tickets)): each ticket's status, and `satisfied`, true when it is `done` (its pull requests merged), nothing else; `[]` when it waits for nothing, and when its ticket base does not keep the data; absent from an older host |
| `retained` | boolean | `true` for a ticket ready to launch but held back: `dev`, nothing handed to an executor yet, and a ticket it waits for not satisfied. It has no executor and awaits none: forge launches it when the last one is `done` and the mirror is refreshed (a waited ticket that is `cancelled` is a problem of the ticket instead, and the human removes the wait or cancels). Tell it from a `dev` ticket that waits for an executor by this field; also `true` for a ticket whose waits are all satisfied but whose repository mirror lacks the merged work (`mirrorWait`); absent from an older host |
| `mirrorWait` | string or `null` | why a ticket is `retained` with every wait satisfied: its repository mirror does not hold the merged work yet, with what lifts it: the host refreshes it by itself (deploy key), within the delay the text gives, or `forge sync` from your machine (no deploy key; the orchestrator then lists it as a problem too). `null` otherwise; absent from an older host |
| `startsFrom` | `{ticket, branch}` or `null` | the ticket whose branch it starts from, and that branch (`agent/<last sub-task>`): a ticket that waits for one ticket of its repository, once that ticket has passed its QA ([starting from its branch](tickets.md#starting-from-the-branch-of-the-ticket-it-waits-for)). It is not `retained` then. It is read at each answer from the sub-tasks of the waited ticket that are not merged: it is the branch the ticket is placed on, not a candidate, and it turns `null` once every pull request of the waited ticket is merged, when the ticket is placed on the default branch (a ticket already started stays built on those commits: `forge ship` signs only its own, whatever the way the other was merged). `null` otherwise, and for a ticket that waits for several tickets or for a ticket of another repository; absent from an older host, which keeps `retained` |
| `briefs` | strings | the brief files the ticket comes from, as `<folder>/<file>` paths, as `forge ticket --json` gives them (without their hashes); `[]` for a ticket without any, or whose links file is damaged (`forge ticket` says so); absent from an older host: a client keeps it absent, never reading it as no brief |
| `working` | list of `{subtask, executor, kind}` | who works on it: each mission an executor holds on it (`kind` `dev`, `rebase`, `qa`, or `recheck` for a mission of before T-154: no mission of that kind is written any more, the word stays readable; a QA names the sub-task at the top of the stack it tests), then each `in-dev` sub-task no executor holds (`executor` `null`, as when the host could not say) |
| `resumes`, `resumedBy` | `{ticket, branch}` or `null`; a list of ticket ids | the link of a **resumed ticket** (T-146; capability `ticket.resume-cancelled`): `resumes` names the cancelled ticket it resumes and the branch it starts from (`agent/<sub-task>`, `null`: the base of its repository), `resumedBy` the tickets that resume this one; the same fields in `ticket.read`; absent from a host without the capability |
| `changing` | `{by, at, file, revision}` or `null` | the **open change** of the ticket (T-146): who asked for a change of the spec or the plan after the launch, when (ISO 8601), the file (`spec` or `split`, or `brief` when a brief changed: `revision` is then the number of the change of the briefs) and the version they saw; `null` without one, and from a ticket base whose adapter does not keep the mark; absent from an older host (capability `ticket.change`). While it is open the ticket's transitions are held and no mission is stopped. A ticket in that state reads `state: "you"`, `stateReason: {"code": "change"}`, `stateSince` the time of the request, and `waitingSince: null`. A paused ticket reads `paused` first |
| `parked` | `{by, at}` or `null` | the **pause of the ticket** (T-145): who paused it and when (ISO 8601); `null` without a pause, and from a ticket base whose adapter does not keep the mark; absent from an older host. It is a gesture of the human on the whole ticket, and not the pause of an executor, which is the field `paused` below. A ticket in that state reads `state: "you"`, `stateReason: {"code": "paused"}`, `stateSince` the time of the pause, and `waitingSince: null` (a ticket held back does not count in the time a ticket waits for you). In the `dependsOn` lines of a ticket that waits for it, the line of the paused ticket carries `parked: true` (absent otherwise) |
| `paused` | list of `{executor, subtask, by, since}` | the missions of the ticket that wait behind an executor's pause (T-30): who holds it, the sub-task, who paused it (`human` or `preview`) and since when (ISO 8601); absent when no executor of the ticket is paused, and from an older host. Since T-223 it is the control's, given as it is by `tickets.list` and `forge team status`; the host reads no pause mark for it |
| `problems` | list of `{code, text, retryAt}` | what keeps it from moving at the orchestrator's last turn: what the human must do ([the codes](#the-codes-of-a-problem)), the orchestrator's line, and the time of its next try (ISO 8601) when a refused mission waits, else `null`; **Retry what is stuck** (`ticket.retry`) tries at once |
| `problems` | strings | one line each, and only what comes from the control (T-225.4): the tickets the base could not read, and the control's other problem lines. **The host's alerts are no longer here**: the memory over its limits, a disk or inodes at 90 %, a pause that lasts, a VM that holds a mission and stays stopped because it does not fit, and the line `host monitoring: not read …` are read in `status` (`hostAlerts`, capability `status.host-alerts`, see [the host alerts](#the-host-alerts-t-224)). A station that finds the capability reads them there; one that does not (a host older than T-225.1) keeps reading them in this list, where that host still puts them. When the host announces the capability but `hello` or `status` cannot be read (or `hostAlerts` is malformed), a station shows one line, `The host's alerts could not be read (status did not answer).`, in place of the alerts, and tries again at its next read in the console engine, after 30 seconds in `forge tickets` and the loop (T-225.5). An **older station** in front of a new host sees no host alert any more: it reads `problems` only, which no longer carries them (update the station). The read does not read the host's kept result at all |

**A ticket accepted despite the refusal (T-237).** One host calculation says "held": the QA held the ticket for the human **and** that verdict is not accepted. Once accepted, `held` is `false`, `heldReason` is `null`, and the state is `you` with the reason `review` (a code every workstation knows: no new value, no capability); `offered` keeps `relaunch` and loses `accept`; `accepted` (who, when, the defects) stays. A newer refusal holds the ticket again and offers `accept` again. An older workstation in front of a newer host shows an ordinary review (it can ship it; it does not show the mark). A newer workstation in front of an older host shows "held" as before: the workstation never recomputes it, the host decides what it says.

The tickets are sorted by priority (1, 2, 3, 4, then 0), then by number. `awaitingReview` (integer, optional, next to `tickets` and `problems`) is how many of the listed tickets await the human's review (`awaits` `review`, a ticket held after three failed QAs included, and one accepted despite the refusal), counted by the host on the tickets it lists (a list filtered by status counts only those); absent from an older host, which a client reads as unknown, never as zero.
`base`, `baseBranch`, `repository`, `repositories`, `heldReason`, `awaits`, `working`,
`waitingSince`, `updatedAt`, `problems`, `preparing`, `pilot`, `dependsOn`, `retained`, `startsFrom`, `paused`, `stage`, `state`, `stateReason` and `stateSince` are absent from an older host's answer. A station that finds no `stage` keeps its own reading of `awaits`, `held`, `waiting` and the status: nothing here replaces them.
`proofsLeft` (the proofs left to the human) and, in the answer of `forge-team ticket`, `dispensed` (the checks the human waived) left the answers with T-115: read neither. An older host still sends them, and a station ignores them.
`waiting` counts a developer's requests only: the Pilot's questions are not requests (decision 95). The answer's own `problems` holds every line of the
orchestrator, those of a ticket included, and the tickets the base could not
read. `forge ticket <id> --json` gains the same `problems` list for its ticket.

#### The codes of a problem

Each problem of a ticket has a `code`, by what the human must do; `text` says
the rest. A problem's `code` is absent from an older host's answer.

| `code` | What to do |
|---|---|
| `branch-missing` | the repository has no commit, or not its base branch: push it, then `forge sync` |
| `repository-refresh` | the host could not refresh a repository with its deploy key: check the key (`forge project`) or run `forge sync` |
| `executor-failing` | the host could not prepare an executor's clone (a git running there for more than 10 seconds, a git that timed out, a lock it could not clear; a young git that may be a read by forge is not counted and is not the 15-minute set-aside; 3 such cuts in a row on one executor skip it for 5 turns, then it is tried once more, and one line says so; another cut skips it 5 more turns; the count ends at a turn without such a cut, a successful preparation or a real failure). The mission went to another executor; after three missions in a row the executor is set aside for 15 minutes (one line for the executor, none per ticket) and then gets a single trial mission. The text says what to do: wait for the git to end, or clear the clone by hand, then wait for its trial mission |
| `executor-down` | a free executor whose state is unknown gets no mission: `forge team up`, then `forge team status` |
| `session-blocked` | an agent waits for an answer on its screen: `hc read <machine>/agent` |
| `session-silent` | a session announces nothing for minutes: read its screen |
| `executor-aside` | an executor that loses its missions (T-183; the orchestrator counts, per executor, the missions lost on an error or a quit session, and the exit checks that failed: `unreturned`, `idle` and `stalled` are agent behaviours and do not count). Two in a row set it aside: it gets no mission, its two losses are set aside on their tickets (they no longer count against their sub-tasks), the mission goes to another executor and the host redoes it. Redone, the loss of its first mission sets it aside for the human. The line says which: *set aside, the host redoes it*, *set aside for the human* (`forge team remove`, then `forge team converge`), or *the host cannot redo it* (an older host: the human's, who restarts the orchestrator once the machine is fixed, since `forge team remove` refuses an executor of the config without a `failed` mark). It also says when **every** executor that received a mission since the first loss lost its last one, or the executor is alone in the project: that is not one broken executor (the provider, the network or the host may be down), so nothing is redone and no executor is set aside. The counts are in the orchestrator's memory (a restart starts them again: the set-aside comes later, never sooner); what the host marked stays marked |
| `session-stalled` | a session had been `working` on the same sub-task for over 90 minutes (the host reports no sign of progress, so only the duration counts; nothing is read of its screen): forge stopped it with the stop operation and gives its sub-task (or its QA) again once; it is a lost mission of kind `stalled`, so the second time is `mission-lost-twice`. The line is for information and no longer makes the ticket yours by itself. The timer is in the orchestrator's memory: a restart of the orchestrator starts it again, the count of losses is in the ticket |
| `session-idle` | a session was `working` but consumed no tokens for 30 minutes (the host's `usage` total did not move, read at most every 5 minutes), forge typed one fixed line to the agent (look at background commands, stop those that wait, finish the mission), and 15 minutes later nothing had moved: the mission was released by the same path as an error (the committed work is published) and the sub-task is given again once; the second time it is set aside as `mission-lost-twice` (**Retry what is stuck** lifts it). An episode ends as soon as the consumption moves; a paused executor or a session in `error` is outside the rule. The state is in the orchestrator's memory |
| `no-object-repeated` | a sub-task that carries pending fixes or a pull request was returned as having no object after you had already sent it back twice (each time by answering forge's question, which opens with the line `[forge no-object] <sub-task>`: only the human answers it, by their gesture, and an agent's `ask` that starts with that line is kept as `Question: …`): forge no longer gives it out, and no question is opened. Cancel it yourself (`ticket.cancel-subtask`, which names what goes with it) or choose **Retry what is stuck**. The count is in the orchestrator's memory for the set-aside, the questions it counts are in the ticket |
| `agent-silent` | an agent's turn ended while its development, rebase or QA mission was still held (session `done` or `idle`, no question or hand-in sent). forge types one reminder line, once per mission, after 2 minutes, and the problem shows from then on (the host types it to the session holding any mission of the ticket; a QA's line says to hand in its verdict with `forge-team done --qa-report-file` or to ask, and never mentions commits or `no-object`); if the session is finished again 10 minutes after it, the mission is released, a note says so in the ticket, and the sub-task is given again once (commits not yet handed in are first copied to the team mirror, so the next executor starts from them; uncommitted tracked changes stay in the old clone, which refuses a new mission until they are committed or discarded; a command the agent left running in the background is not seen, and ends with the session if it outlasts the 10 minutes). A release that fails three times in a row (refused, or no answer within the client's delay) is no longer tried: the mission stays held and this problem says so. A second loss releases it and sets the sub-task aside as `mission-lost-twice` (the count is the ticket's, not the orchestrator's memory). A session that quit is a lost mission too. A session stopped on an error (hc's structured `error` status, whatever the cause: connection lost, overload, rate limit) is shown by the same problem, saying since when and how many relaunches of 3 were made: forge relaunches the same mission on the same executor, with a line that says it resumes after an error, after 2, then 5, then 10 minutes of error; a QA is not relaunched in place and is released after the first 2 minutes. An error after the third relaunch releases the mission as above (commits copied, note in the ticket, sub-task given again once, then `mission-lost-twice`); the relaunches themselves are not losses, their failure is one. A paused executor is never relaunched. The counts are in the orchestrator's memory |
| `agent-crashing` | no longer written (T-138): a session that quits is a lost mission, see `mission-lost-twice`; the code stays in the list for a reader that knows it |
| `mission-lost-twice` | a mission was lost twice (T-138): its session quit, its turn ended without handing in, its session consumed nothing, or an error that the relaunches did not clear stopped it, or the QA of the ticket did so. The first time forge gives it again alone, from its last commit; the second time it releases the executor, gives nothing out and the ticket is yours. The text says each loss: its kind (`session-lost`, `unreturned`, `idle`, `error`), its executor and its time. The count is the ticket's (`[forge lost]` notes, below): a restart of the orchestrator does not forget it. **Retry what is stuck** (`ticket.retry`) resets it |
| `ticket-invalid` | the ticket breaks a rule of its stack (a fix of something that is not an implementation sub-task, every sub-task cancelled, several repositories, a sub-task whose rank comes before the one below it in the stack): fix it with the Pilot |
| `base-error` | the ticket base, or its adapter, could not read or write the ticket: check it, then **Retry what is stuck** (`ticket.retry`) |
| `studio-import` | the Studio bridge reports an import or publication problem. Read the affected ticket or the line at the end of `forge tickets` for the permission, task identity, receipt or retry delay |
| `qa-refused` | a QA said ok without the pull request text of a sub-task to ship, three times in a row (each refusal is a note in the ticket): forge no longer restarts it. Read the QA's last report, then **Retry what is stuck** (`ticket.retry`) gives it three more tries |
| `mission-refused` | the host refused a mission; it is tried again at `retryAt`, or at once with **Retry what is stuck** (`ticket.retry`) |
| `host-error` | the host's API failed: `forge team status` |
| `internal` | a bug of forge: report it |
| `notice` | nothing to do: an event ignored, an executor released |
| `other` | none of the above |

The list is open: a console reads a code it does not know as `other`.

**Clone reads are kept for 5 seconds.** The host reads a free executor's clones with
one `git status` each (for the orchestrator's `status` and for `forge team status`). A
clone read clean less than 5 seconds ago is served again, and a read already running is
shared, so a caller waits no longer than its own read would. The kept value lives in the memory
of one host program: the orchestrator's calls share it, while `forge team status`, which runs
as its own program, always reads again.
Only `clean` is kept; a dirty or unreadable clone is read again. A mission's preparation,
its hand-in (`done`, `ask`) and a release never use a kept value: they read the real state.
No field is added to the protocol: the age of a kept value stays inside the host, and a
reader that sees a free executor's state sees at most a 5-second-old `clean`.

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
neither does nor checks it. `manual` appears with `--watch` only, for a
repository without a deploy key: a watch never forwards your agent, so
`refreshed` is `null` and `error` says why; `forge sync` by hand refreshes it. `tickets`: those in `pr-review`, with how many of
their sub-tasks' pull requests are merged (a sub-task whose branch has a newer
pull request open does not count); `done` when every one is, and the ticket
became `done`. `tickets` is `null` when `gh` could not read the pull requests,
and `ticketsError` says why. Exit code 2 when the host does not answer.

### `forge ticket <id> --json` (`ticket.read`)

`data`:

```json
{"ticket": {"id": "T-3", "title": "Cart", "description": "…", "status": "dev", "priority": 2,
            "repositories": [{"name": "web", "base": "main"}], "updatedAt": "2026-11-29T11:05:00.000Z",
            "createdBy": null},
 "held": false, "heldReason": null, "lastQa": null, "awaits": null, "waitingSince": null,
 "base": "current", "baseBranch": "main", "repository": "o/web",
 "briefs": [{"path": "shop/stories/1.2.md", "hash": "…", "version": 3, "present": true}],
 "subtasks": [{"id": "T-3.1", "repository": "web", "position": 1, "rank": 1, "status": "done",
               "kind": "implementation", "fixes": null, "reason": null,
               "branch": "agent/T-3.1", "pr": null, "title": "The cart's API", "text": "…",
               "runs": [{"id": "4", "executor": "agent-executor-1", "kind": "dev",
                         "startedAt": "2026-11-29T09:00:00.000Z", "endedAt": "2026-11-29T10:00:00.000Z",
                         "outcome": "done"}]}],
 "requests": [{"id": "2", "subtask": "T-3.2", "text": "…", "type": null, "recommended": null, "answer": null}],
 "comments": [{"id": "000004", "author": "agent-executor-1", "kind": "note", "subtask": "T-3.1",
               "at": "2026-11-29T10:00:00Z", "text": "[forge report] T-3.1\n\n…"}],
 "mission": {"spec": "…", "answers": null, "split": "…"},
 "preparation": null,
 "dossier": {"deliveryNotes": [{"kind": "variable", "text": "Add FORGE_X to the host configuration."}],
             "humanTests": [{"run": "forge tickets", "expect": "a new column"}], "frameGap": "Nothing.", "summary": "…"},
 "reviewReport": {"id": "000009", "at": "2026-11-29T11:30:00Z", "text": "[forge review] T-3\n\n## Needs your attention\n…"},
 "prProposals": [{"subtask": "T-3.1", "title": "feat: …", "body": "…", "comment": "000008", "at": "2026-11-29T10:00:00Z"}],
 "qa": [{"verdict": "ko", "event": 7, "outcome": "fixes", "at": "2026-11-29T11:00:00Z",
         "subtask": "T-3.2", "ran": ["npm test"],
         "defects": [{"subtask": "T-3.1", "text": "…"}, {"subtask": null, "text": "…"}],
         "fixes": ["T-3.4", "T-3.5"], "reportId": "000006"}],
 "actions": [{"verb": "request.answer", "params": {"request": 2}}]}
```

- `dossier` (T-147, optional: an older host leaves it out): what the QA of the ticket handed in with its ok, one field per piece, always in this order, the order the human reads them in: the verdict (`qa`), then `deliveryNotes` (`[{kind, text}]`, what to do or know to deliver; `kind` is `migration`, `variable`, `deploy-order`, `breaking-contract` or `rollback`; a note names a variable or a secret, never its value), `humanTests` (`[{run, expect}]`, step by step what to run and what to see), `frameGap` (a text: a goal or an architecture choice of the project that the ticket makes false, or that there is no frame), `summary` (what the ticket did and in which areas of the repository), then `prProposals`. A piece with nothing to say is present and marked: an empty list, or the text `Nothing.` for `frameGap`; a field is `null` only when the report of that QA did not give it (a report from before). The whole `dossier` is `null` for a ticket with no dossier (never passed an ok QA, or a ko since), and a ko never has one. They are an agent's texts, to be shown as data: none approves anything or runs anything. The review report carries the same pieces, after what needs your attention and before what was done: `## Delivery notes`, `## Tests for you to run`, `## Gap with the frame`, `## Summary of the ticket`. The orchestrator keeps them in a note `[forge dossier] <event>` (JSON under the first line), so no connector changes ([connector](connector.md)). The text `forge ticket <id>` (without `--json`) and the console show for a ticket is its `dossier.summary` when there is one, and its `ticket.description` otherwise; the JSON form gives both as they are (`ticket.description` is never replaced), so a reader of the protocol that ignores `dossier` reads what it read before.
- `tour` (T-156, optional: an older host leaves it out): the walkthrough of the last ok QA, `null` without one (a ticket never OK'd, a ko since, a report from before) and for a ticket whose QA gave none. `{commit, complete, sensitivity, subtasks, steps}`: `commit` the tested top the paths are checked at; `complete` `false` when the program had to put what no step covered in a last step or drop a step that failed its checks (`true` otherwise); `sensitivity` the ticket's, the highest of its steps (`high`, `normal`, `low`, or `null` for no step); `subtasks` the sensitivity of each sub-task a step touches (computed by the host with git: a step cites a file the sub-task's branch changes); `steps` in the order of reading, `[{title, text, files: [{path, ranges?: [{from, to}]}], sensitivity, reason, subtasks?, generated?}]` (`generated` marks the step the program made). Its texts are an agent's: shown as data. A word of sensitivity that a newer host adds is kept and shown as it is. The sensitivity of the ticket is also `sensitivity` on each line of `tickets.list` (absent without a QA ok, and from an older host). **`tourState`** (T-166, optional, next to `tour`, which keeps its meaning: the checked walkthrough or `null`): `{state, cause}` when the host could not check the walkthrough (`unchecked`) or the QA rendered none (`none`), `null` otherwise. Both words are of closed lists the host alone writes, never a text and never an agent's: `unchecked` has the causes `timeout`, `too-large`, `unreadable-diff`, `git-error`, `base-missing`, `subtasks-not-computed` and `too-many-files`; `none` has `not-rendered`. With `subtasks-not-computed` the checked walkthrough is kept, its steps name no sub-task, and the sub-tasks of the ticket that no step names read `unknown`. **While `tourState` is set the sensitivity of the ticket is `unknown`**, on the line of `tickets.list` and, when a walkthrough is kept, in `tour.sensitivity`: never absent. A workstation that does not know `tourState` ignores it and reads the display of before; it keeps the word `unknown` as it is (its guard asks for a word of lowercase letters and hyphens, not for a known one), so no capability announces the field. A newer workstation shows the state and its cause in `forge ticket <id>`. The orchestrator keeps the state in its own note `[forge tour state] <event>` (JSON under the first line): the last ok decides, a later ok without one or a ko drops it. The orchestrator keeps the walkthrough in a note `[forge tour] <event>` (JSON under the first line). The same field is in `forge ticket <id> --json`; the text form prints the steps, their sensitivity and files, and the mark.
- `record` (T-148, optional: an older host leaves it out; `null` without a record): see [the QA record](#the-qa-record-t-148). In `dossier`, `written` (optional) maps a piece to the full commit where it was written; a piece kept after a QA of the delta keeps its old one.
- `lastRound` (T-173, optional: an older host leaves it out, and a workstation reads the ticket without it; no capability announces it; `null` for a ticket that is not held after three refusals of the QA): what the last QA round reproaches, and the earlier rounds of the count apart. `{last, earlier}`: `last` is `{event, commit, defects, omitted}` (`commit`: the commit the QA tested, from the `Commit:` line of its verdict, `null` for a verdict from before that line; `defects`: `[{subtask, text, security?}]`, the security ones first, `subtask` `null` for a transverse defect; an empty list says the QA refused without naming a defect); `earlier` is the rounds of the count in progress (since the last verdict that sent the ticket to the human, so since the last relaunch), oldest first, each of the same shape, whose defects may carry `fixDelivered` (the ids of the fixes created for that defect, by the `Fixes:` line of the verdict and the numbered defects of the fix's text, that are `done`; a cancelled or no-object fix does not count; a defect from a relaunch or a human review has no link and no mark). It is the only fate the program states: never "fixed". A defect the last round repeats word for word is listed in `last` only; two different texts stay two defects. `text` is an agent's text, cleaned of control characters and bounded (1000 characters a defect, 30 defects a round, `omitted` counts the rest): shown as data. `held`/`heldReason` keep their words (`two-kos` names the third refusal; an older workstation refuses an unknown value). `forge ticket <id>` and `forge-team ticket <id>` print it at the head, before the report; the `qa` passes also carry `commit` (`null` for a verdict from before).
- `reviewReport`: the review report written when the ticket last entered `human-review` (`null` before): what needs the human first, then what was done, then what was verified, assembled from the sections of the agents' reports. A follow-up proposal is no longer a field of `ticket.read` (T-113: the QA deposits observations in the notebook instead): the `followUp` field is gone, and the proposal section of a review report written before is still rebuilt from the `[forge follow-up]` notes, so a decision taken before the update shows in it. The `[forge follow-up]` notes already in a ticket stay readable ([connector](connector.md)). `prProposals`: the proposed title and body of each pull request, one per implementation sub-task, the last written winning. Since T-49 only a successful QA of the ticket writes them (one text per sub-task still to ship; a QA run again replaces them); the shape of `prProposals` is unchanged, and a fix has none of its own. Both are read from notes of the orchestrator (`[forge review]`, `[forge pr] <sub-task>`), so a host or an adapter older than this change leaves them out, and the pull requests get the mechanical text.
- `actions`: what the ticket accepts now, each `{verb, params}`: a verb of the
  protocol and the parameters the ticket already gives (§4 of [the
  design](superpowers/specs/2026-12-06-host-rpc-design.md)), so that a screen
  never works the ticket's state machine out again.
  For `ticket.cancel-subtask` the parameters filled in are `subtask`, and, when
  they apply, `confirm` (`true`: the sub-task has others stacked on it, or a
  pull request), `stacked` (the ids stacked on it, comma-separated), `partial`
  (the fixes under way, whose commits stay on the branch they fix) and `pr`
  (the pull request of a delivered sub-task, which leaves the stack without
  being closed). The extra ones, `stacked`, `partial` and `pr`, are not
  parameters of the gesture: a screen reads them to word its confirmation and
  forge drops them before the gesture is sent (`run-action`). An older host's answer has
  no `pr`.
- `held` and `heldReason`: as in `forge tickets --json`; `heldReason` is
  absent from an older host's answer.
- `dependsOn` and `retained`: as in `forge tickets --json`; absent from an older host's answer.
- `pendingFixes`: the fixes of a human review deposited and not yet created, one entry per
  review `{review, wait, fixes: [{fixes, title}]}` (`review` is the id of the ticket's comment
  `[forge fixes] received`; `wait` is one of the `pendingWait` values of `forge tickets --json`,
  and `closed` says the ticket is cancelled or done, so the review will never be created);
  an empty list when none wait; absent from an older host's answer.
- `refusedFixes` (T-45): the reviews refused and neither redeposited nor discarded, one entry per review
  `{review, reason, fixes: [{fixes, title}]}`; `reason` is the refusal (the `[forge fixes] refused` note); an empty list
  when none, and on a cancelled or done ticket; absent from an older host's answer.
- `startsFrom` (T-23): `{ticket, branch}`, the awaited ticket and `agent/<id>`, the candidate branch: the top of the waited ticket's whole stack, announced as long as that ticket exists (its stack merged, squash included, the ticket moved onto the base, or the waited ticket rewritten change nothing); `null` for a ticket that waits for none, several, or one of another repository. It does not say the ticket sits on it: the maintainer's machine decides the limit (`forge ship`, `fetch`, `review`); absent from an older host's answer.
  In `forge tickets --json` and here, `retained` is false for a ticket placed on the awaited ticket's stack (it is no longer held back); the console then says it starts from that ticket's branch.
- `ticket.options` (T-133): what the human ticked in advance, and by whom; each version of `preparation.spec` and `preparation.split` carries `approval` (T-133): `null` when not approved, `{kind: "gesture", by, at}` for a gesture, `{kind: "automatic", by: "forge-auto", at, optionBy}` for an option, with a `notice` that says nobody read the text; an older host leaves them out.
- `depositedInReview` (T-162), on a version of `preparation.spec.revisions` or `preparation.split.revisions`: `true` when the Pilot deposited that version during the review (`spec-review`, `split-review`); read from a note of forge on the ticket (`[forge review-deposit] <file> <revision>`, written under the orchestrator's name), never from the Pilot's own note; absent for any other version, and from an older host. `forge ticket`, the loop of `forge` (the review of a version) and the console say so. The key is optional and no host capability announces it: a screen that does not know it ignores it, and the approval is unchanged (it still names the version).
- `preparation.spec.withoutQuestion` and `preparation.spec.notice` (T-152): present (`true`, and a line of forge's) only when the spec was deposited with no question ever asked and no request of the human; read from a note of forge on the ticket, never from the Pilot's own note. An older host leaves them out.
- `ticket.updatedAt`, `ticket.createdBy`, `awaits` and `waitingSince`: as in `forge tickets
  --json`; absent from an older host's answer.
- `parked` (T-145): as in `forge tickets --json`; `ticket.read` gives it too, and `waitingSince` is `null` for a paused ticket.
- `changing` (T-146): as in `forge tickets --json`; `waitingSince` is `null` while a change is open. The `actions` offer `ticket.request-change` (on the last spec and the last plan) to a ticket that has started, and `ticket.withdraw-change` when a change is open.
- `stage`, `state`, `stateReason` and `stateSince` (T-131): as in `forge tickets --json`, the same calculation for the same ticket
  ([stages and states](stage-and-state.md)); absent from an older host's answer.
- `base`, `baseBranch` and `repository`: as in `forge tickets --json`, the
  bottom of its stack against its base, read the same way; absent from an
  older host's answer.
- `briefs`: the brief files the ticket comes from; `hash` is `null` and
  `present` is `false` for a file gone from the store; `version` is the number
  the host gave the file's brief when the link took this hash (T-41), absent
  for a link made before versions: a client keeps it absent, never reads it as 0.
- `subtasks`: `status` is `ready`, `in-dev`, `done` or `cancelled`; `kind` is
  `implementation` or `fix` (then `fixes` names the sub-task it fixes);
  `reason` is `"rebase"` for a sub-task waiting for a rebase, else `null`.
  `title`: one line, written by the Pilot when it split the ticket or created
  the fix, or by forge for a fix from a QA defect (`Fix of T-3.2: …`); `null`
  for a sub-task created before titles existed. `text` is the Pilot's text,
  never a title.
- **The sub-task of resolution of a replacement** (T-154) is an ordinary `implementation` sub-task in `subtasks` (`forge ticket <id>`
  and `ticket.read`), `done` with its own `branch` when the agent put commits on top, `cancelled` without one (its report stays in
  `comments`, under its id). Its text begins with `[forge resolution] replaced <sub-task> event <n>`; the optional `resolves` of
  a sub-task of the reading names the sub-task replaced (absent from the others and from an older host). A station that ignores
  it reads a sub-task like any other. The control-only verb `split` of the host (`{op, repository, branch, to, onTop}` ->
  `{ok, kept, tip, already}`) separates the commits on top onto the branch of that sub-task; an executor cannot call it.
- **A fix placed for a merged sub-task** (T-176). A fix is never written on a branch whose pull request is merged: forge
  places it on the top of the stack of the repository (the highest live implementation sub-task that is not merged), or, when
  all of them are merged, creates a new implementation sub-task on the base. Either way `fixes` of the fix names the sub-task it
  sits on (a new implementation has none), and the optional field `repairsMerged` of a sub-task in `subtasks` (`forge ticket
  <id>`, its `--json` form and `ticket.read`) is `{repairs, branch}`: the merged sub-task whose defect it carries, and the
  branch it is placed on (`agent/<top>`, or its own branch). The program writes it from a note of the orchestrator
  (`[forge fixes] on merged: <sub-task> repairs <merged sub-task>`), never from an agent's text. The field is absent from the
  other sub-tasks and from an older host; a station that ignores it reads a sub-task like any other. No capability is declared:
  the field is read-only information, and nothing the station does depends on it.
- **What a sub-task waits for while its ticket is replaced on its base** needs no
  field of its own: `forge ticket` and the console read it from `status`, `reason`,
  `position` and `runs` (`shared/src/ticket/replacement.ts`), so that an older host
  works too. The replacement goes branch by branch, lowest first. A `ready`
  sub-task with `reason` `"rebase"` waits for an executor to replace its branch (a
  ready sub-task is then not work to do); `in-dev` with that reason is being
  replaced; a `done` sub-task above it waits for its turn; once every branch is
  replaced and the ticket is still in `dev` or `qa`, the QA checks the stack again;
  a `ready` sub-task with no reason and no run was never started. The ticket's own
  line says which branch is replaced, which is next, and that it waits for an executor.
- A sub-task returned as without object (by its agent, or by forge because its commits were already in its base) is `cancelled`, its reason in a note `[forge no-object] <sub-task>` among the ticket's comments; one you cancelled has its reason in a note `[forge cancelled] <sub-task>`. No field is new.
- A sub-task's `runs`, oldest first: each mission an executor held on it,
  from the orchestrator's records. `kind` is `dev`, `rebase` or `qa` (a QA
  run is on the sub-task at the top of the stack it tested); `startedAt` when
  the host accepted the mission; `endedAt` and `outcome` `null` while it
  runs, then `outcome` is `done` (handed in, a QA verdict included), `asked`
  (handed back with a question for the human) or `released` (taken back:
  a lost session, a cancelled ticket, `forge team release`). A sub-task worked
  on before runs existed has none. `title` and `runs` are absent from an
  older host's answer.
- `requests`: a developer's requests; `answer` is `null` while the human has
  not answered; `type` (T-133) is the type the executor gave its question
  (`functional`, `technical` or `security`), `null` without one, absent from an
  older host. In `preparation.questions` the Pilot's questions carry it the same way,
  and so does the `inbox` of the Pilot. The Pilot's questions on a ticket prepared on a screen are
  never here: they are in `preparation.questions`.
- `comments`, oldest first: `kind` is `note`, `qa-report`, `link`,
  `answer`, or one of the human's texts on a screen (author `human`):
  `detail` (a precision), `message` (said to the Pilot), `change-request`
  (a change asked on a version, whose first line is `[forge change] <file>
  <revision>`); `gesture` and `by` are the gesture id and the name the
  screen gave, `null` for any other comment (absent from an older host's
  answer); the orchestrator's QA verdicts are notes whose first line starts
  with `[forge qa]`, followed by the sub-task tested, the fixes created, what
  the QA ran and the defects; `qa` gives the same, already read.
- Lost missions (T-138): each time a mission is lost (its session ended, a turn finished without handing in, a session consuming nothing, an error that its relaunches did not clear), the orchestrator writes a note whose first line is `[forge lost] <sub-task or qa> <kind> <executor> <time>` (author `orchestrator`; `kind` is one of `session-lost`, `unreturned`, `idle`, `stalled` (a frozen session, stopped then given again) and `error`; `time` is ISO 8601). Nothing else is in it: a code, an executor and a time, never a word of what an agent wrote or of a session's screen, transcript or status line. **Retry what is stuck** (`ticket.retry`, only the human's reserved channel: the Pilot's channel has no such verb, and an executor's has none) writes `[forge lost-reset]`, and only the losses after the last reset count; nothing is written when nothing counted, and the `cleared` of the answer counts those losses with the waits forgotten. Only a note of the author `orchestrator` counts: the same line from the Pilot, a peer or the human is read as a plain note. A host refusal (`mission-refused`) is not a lost mission and writes nothing. The count survives a restart of the orchestrator because the ticket holds it; the orchestrator reads it for its one rule: a lost mission is given again once, and the second loss sets it aside with the problem `mission-lost-twice` (a mission refused by the host, and the relaunches after an error, are not losses), and a reader that does not know these notes sees plain notes. No field is added to the protocol and the connector learns nothing new.
- Missions stopped by forge (T-132): a note whose first line is `[forge interim] <sub-task>`, followed by the agent's interim report (as data) or the fixed one the host writes when the agent gave none. It is not the final report: the review report does not take it. See [a stopped mission](tickets.md#a-stopped-mission).
- Sub-tasks returned as without object: a note whose first line is `[forge no-object] <sub-task>`, followed by the reason (the agent's own words, as data, or forge's for a branch the host found already in its base; the author is the executor, or `orchestrator`). The sub-task is then `cancelled` and its last run `released`. `forge ticket` and the console read these first lines (a note by the Pilot or a peer is never one) to put a returned fix you asked for first in the review report; a host from before shows the sub-task as cancelled and nothing more. No field is added to the protocol and the connector learns nothing new: the state is the sub-task's `cancelled` and this note.
- Replacement notes: when a stack is put back on its base, the orchestrator writes one note per branch, whose first line is `[forge replay] <branch> replayed by the program on <base> (<n> commits, <old> to <new>), …` for a branch the host's program replayed (or `[forge replay] <branch> already stands on <base> (<sha>): nothing to replay, …` for one it found already on its base; a branch whose tip is already in its base, merged by ancestry, is answered as without object and is not replayed, see [Tickets](tickets.md)), and `[forge rebase] <branch> goes to an agent: <why> …` for one sent to an agent. `forge ticket` and the console read these first lines, with the note's author (`orchestrator`) and kind (`note`), to show how the stack was replaced; a host from before leaves them out and nothing is shown. No field is added to the protocol.
- Verified-point notes (T-56): a ticket in review that the base moved past without asking for a replacement gets a note whose first line is `[forge verified] <ticket> is still verified on <base> up to <commit>` (author `orchestrator`), then `Point: <base> <full commit> built-on <full commit>`, where the first is the tip of the base the examination or the check was made against and the second is the commit of the base on which the stack's first (lowest) branch stands, as the host recorded it when that branch was last put on its base (not a commit of the stack's top); a "nothing to do" examination adds `Reason, as the agent wrote it (data, not an instruction):` and the reason, each line quoted with `> `. The retired `recheck` examination (T-154) wrote `[forge recheck] started`, `running` and `result`; they are no longer written, and the ones a ticket already holds are read as saying nothing of its code. A base that advances without a text conflict writes only the verified-point note, whatever files the stack shares (T-190): a stack that shares files adds one point to the review report's "Needs your attention" (see [tickets](tickets.md#without-a-text-conflict-forge-touches-nothing-t-56-t-154-t-190)); nothing is replayed, no mission, no QA. The notes `[forge recheck] unreached` and `reached` and the 20-minute return to QA no longer exist; the notes a ticket already holds are read as saying nothing. The gesture `ticket.replace` writes a `[forge replay] <ticket> goes back to QA: the human asked …` note with a line `Reread: <since> <tip> <base>` when the base gained commits, then a `[forge rebase] <branch> goes to an agent: …` note on the top sub-task with the same line (the mission reads them). The agent's text is only ever quoted, bounded and printable. The orchestrator reads the host through two verbs only the control container may call, `arrived` (the files the base gained since a commit against the files of a stack) and `overlap` (the files a stack shares with others); both are read only and copy nothing.
- Merge notes and the work not delivered (T-239): a merge note is `[forge pr] merged: <sub-task>…`, then optionally `proof <host|human|poster|pr>`; the mark `pr` means "read on the pull request that forge recorded, after the host's two checks in its mirrors" and proves like `host` everywhere. A note without a mark reads as before (`poster`), and a reader from before ignores the `proof pr` line (it reads the note as unmarked and proves again: nothing breaks). The work not delivered is a **separate note**, `[forge pr] leftover: <sub-task> <count>` then `ids <short id>…` (at most 10 ids of 12 hexadecimal digits, never a commit's text): the sub-task is merged, the team holds `count` commits the pull request did not have, and the ticket is not closed. It adds no value to any closed field, so a reader from before shows it as an ordinary journal note; `forge-team problems` says it at each pass, and the answer of `pr-states` carries it as the optional `leftover` (`{<sub-task>: {count, ids}}`, ignored by a workstation from before). The workstation gives what it read in the optional `prs` field of `pr-states` (`{<sub-task>: {number, repository, base, merge, tip, sameRepo}}`), only to a host that announces `replace.pr-merged`: the verb refuses it whole when the number and the repository are not those of the sub-task's recorded `pr` link, when a commit id is not 40 or 64 hexadecimal digits, when the pull request comes from a fork, or when the sub-task is not a live implementation of the ticket. `forge sync` reads each recorded pull request by its number, in one GraphQL call per ticket (`number state baseRefName headRefOid isCrossRepository mergeCommit.oid`), sends `prs` only after `hello` lists `replace.pr-merged` (otherwise the old form, without guessing from the text of an error), never sends a pull request of a fork, and does not read again a sub-task that a merge note marked `pr`, `host` or `human` already proves.
- A comment's `subtask`: the sub-task it is about, or `null` for one about
  the whole ticket, as its ticket manager keeps it. The orchestrator gives it
  when it writes the comment, never from the comment's text: a developer's
  report (the sub-task handed in), the QA's `qa-report` and its verdict (the
  sub-task tested), a rebase note (the sub-task sent back), a replay note (the sub-task the program put back on its base), a merge note on one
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
  third ko in a row, `to human review`); `at` when (ISO 8601); `subtask` the
  sub-task it tested (the top of the stack); `ran` what the QA ran; `defects`
  each defect with its sub-task (`null` for a defect of the whole ticket) and, when the QA gave one, its `reason` (`unmet`, `introduced` or `aggravated`: why it blocks; absent from a defect of before, and from an older host);
  `fixes` the sub-tasks created from them; `reportId` the id of the
  `qa-report` comment of the same pass (the QA's own report, in `comments`),
  `null` when there is none. A verdict written before these
  fields has `subtask` `null` and empty `fixes`, its `defects` only when it
  was held, and as `reportId` the last `qa-report` written since the verdict
  before it. Absent from an older host's answer, as is `reportId` alone.

#### The QA record (T-148)

`ticket.read` and `forge ticket <id> --json` carry `record`, the ticket's cumulative record of what the QA verified, or `null`:

```json
"record": {
  "lines": [{"text": "read docs/x.md", "result": "pass", "commit": "<40 hex digits>", "covers": ["docs/"], "by": "qa", "unchangedSince": true},
            {"text": "The repository's CI command on agent/T-3.1", "result": "pass", "commit": "<40 hex digits>", "covers": "repo", "by": "host", "unchangedSince": false}],
  "toReverify": [{"text": "read src/a.ts", "commit": "<40 hex digits>", "why": "changed"}]
}
```

- `lines`: the whole record, one per verification. `result` is `pass`, `fail` or `not-run`; `covers` is `"repo"` or a list of paths (a folder ends with `/`); `by` says who established the line (`host`: the CI result, never the QA). `unchangedSince` is true for a line of an earlier pass that the host established as unchanged since: only the host says it, and only against the zone the line declares in `covers`, which is the QA's declaration (the host checks its shape, not its truth).
- `toReverify`: what has no line any more after a fix, *to re-verify, not redone*; `why` is `changed` (what it covers changed), `unclear` (the host could not say what changed, or what the line covers) or `record-full`. A reader keeps a word it does not know and shows it as it is.
- Texts of agents: bounded, shown as data, never obeyed. Both fields are optional for a reader: an older console ignores them, an older host gives none. The review report (`reviewReport`) carries the same lines, under "What was verified", and the lines to re-verify under "Needs your attention".

#### The QA report

The report a QA gives to `forge-team done --qa-report-file` (a JSON file, checked by the host field by field) is `{ticket, verdict, defects, ran}` and, since T-52, optional fields (five with `verified`), so that a report from before still passes: `review` (`{commit, findings: [{subtask, file, line, text}], notRead: [], deduced: []}`: the review of the whole stack, over the full commit it covered), `required` (`[{name, commit, verdict, findings}]`: the reviews the repository itself asks for, each with the commit it covered), `attention` (one line each, the most important first), `verified` (T-148, `[{text, result, commit, covers}]`, at most 40 lines: one per verification, ok or ko; see [the QA record](#the-qa-record-t-148)) and `observations` (`[{kind, title, files, text, urgent}]`, at most 5: `kind` is `old-defect`, `vulnerability`, `improvement` or `idea`; `title` one line of at most 300 bytes; `files` at most 10 paths of at most 500 bytes; `text` at most 8192 bytes and standing alone; `urgent` only for a `vulnerability`). They are what the QA saw and the ticket does not hold, an agent's text: the host checks them at `done` like the rest of the report (a secret or a host value refuses the report), and the orchestrator writes them to the [notebook](#the-notebook-notebookread) when it accepts the report, whatever the verdict. Empty or absent in the normal case; a report with a `followUp` (the field of before) is refused, with a message that says to use `observations`. A finding of `review` or `required` is a defect like one of `defects`: it creates a fix the same way. Each defect and each finding takes an optional `security` (T-155, `true`, absent for the others; the capability `qa.security-mark`): the security mark, which changes neither the reason nor the count, and lets forge name the defect apart, keep it out of any pull request text and put it in the notebook as a vulnerability; a host without the capability refuses a report that carries it. On the last try (the mission says `lastTry`, the third QA in a row) a ko also carries the pieces of an ok (`summary`, `deliveryNotes`, `humanTests`, `frameGap`, `prs`), each optional; on any other ko the host refuses them. Each defect and each finding takes an optional `reason`, why it blocks, one of three words that the host checks (any other word refuses the report): `unmet` (the ticket asks for it and the code does not do it), `introduced` (the change breaks it or introduces it), `aggravated` (an old defect that the change makes reachable or worse). A report without it is accepted as before; the verdict kept on the ticket writes it at the start of the defect's line (`- <sub-task>: [<reason>] <text>`), and `forge ticket --json` gives it in each defect of `qa`. Since T-147 an ok report also carries its dossier, four fields the host checks by fixed rules at `done`, with no agent: `summary` (a text of at most 4096 bytes, never `Nothing.`), `deliveryNotes` (at most 20 `{kind, text}`, `kind` one of `migration`, `variable`, `deploy-order`, `breaking-contract`, `rollback`, any other word refuses the report; `text` at most 1024 bytes), `humanTests` (at most 20 `{run, expect}`, each at most 1024 bytes) and `frameGap` (a text of at most 4096 bytes). An ok without one of them is refused naming it; a piece with nothing to say is given empty (`[]` for the two lists, `Nothing.` for `frameGap`), never left out. A piece that holds a secret (one of the recognized forms of a pull request text, or a value the host handed out) is refused with the kind and never the value. Outside the last try a ko gives none of them and is refused if it does. The refusal comes back to the QA in its session, which gives the report again. With the pieces the report stays far below the 2 MiB bound of a request (about 90 KB at most for them). An ok without `review` is refused, and so is an ok whose `review` or `required` covers a commit that is not the top of the stack at `done` (the host compares the full commit, not a phrase); the QA runs again. A ko keeps its findings whatever commit they covered. What the review checked, did not read and only deduces reaches you through the QA's own sections of the review report.

Since T-244 an ok report (and the short mission's) may also carry `goal` and `topic`, two optional texts given **once for the ticket**, at the top of the report next to `ran`: `--pr-texts-file` stays the array of `{subtask, title, body}` it was, so a file from before is valid as it is. The host runs on them the checks of the pull request text (T-140, the one function `forge ship` runs again before it publishes): a secret or a value the host handed out refuses them, and so does a link (written or bare), a mention or email, a reference (`#12`, a commit id), a closing word, a heading, HTML or hidden markup, which the body would only make inert or leave to GitHub (in the goal; the topic is stricter); a `topic` must also be one plain line with no control character, no markup and no conventional prefix (`fix:`) that would change the shape of a title. The refusal gives the reason, never the value, and the field is not kept. A ko gives none (except on the last try, like the texts). The orchestrator keeps them in a note `[forge pr-head]` (JSON under the first line, author `orchestrator`; no change to the connector) and the last QA that wrote a field wins; its event decoder lists them as optional fields, so a report without them is read as before. The host announces the read with the capability `tickets.pr-head` (`prGoal` and `prTopic` of `ticket.read`).

Since T-156 an ok report may also carry `tour`, the walkthrough: `{commit, steps: [{title, text, files: [{path, ranges?: [{from, to}]}], sensitivity, reason}]}` (see [executors](executors.md#vm-executors) for the host's checks: bounds, no secret, a regular file at the tested commit, what the ticket changes covered hunk by hunk, at most two returns to the QA, then the program completes it and marks it not complete). The host adds `subtasks` to each step, `generated` to the step it makes, and `complete: false` for the mark; the QA writes none of the three and a report that does is refused. A ko that gives `tour` is refused. A report without it passes as before. The orchestrator reads the event with an exact list of fields, and `tour` is one of its optional ones. **The QA cannot send `tourState`** (T-166): the host sets it, from what it could check, on an ok report only, and a report that carries it is refused as an unknown field; it is another optional field of the orchestrator's list. A QA's ok is accepted whether the walkthrough was checked, not checked or absent.

The report of the **short mission** (T-155: `dossierOnly` in the mission, a ticket whose last refusal the human accepted after the first or the second one; capability `qa.dossier-only`) is `{ticket, ran?, attention?, prs?, summary?, deliveryNotes?, humanTests?, frameGap?}`: the dossier of the top as it stands, each piece and each pull request text optional and checked like an ok's, and **no `verdict`, `defects`, `review`, `required` or `observations`: the host refuses them**. The mark is the host's, set from the mission it holds and never from the file: the host hands the orchestrator the report with `dossierOnly: true` (the `verdict` it carries, `ok`, is not one), and the orchestrator writes no verdict line for it, so it counts neither as an accord nor as a refusal and the count of refusals does not move. The mission is read only, like any QA: the host refuses a clone with changes and copies nothing.

### `forge ticket <id> prs --json`

The state of a ticket's pull requests, read at the moment it is asked, kept
nowhere. The command reads the ticket on the host, as `forge ticket <id>`
does, then asks `gh` on this machine, once per pull request. Nothing it reads
of GitHub goes to the host or into a ticket: the Pilot and the executors never
see it.

```json
{"version": 1, "ticket": "T-12", "pullRequests": [
  {"subtask": "T-12.1", "url": "https://github.com/o/web/pull/40", "state": "merged", "draft": false,
   "ci": "passing", "checks": [{"name": "cli", "state": "passing", "required": true}],
   "review": "approved", "merge": null, "error": null},
  {"subtask": "T-12.2", "url": "https://github.com/o/web/pull/41", "state": "open", "draft": false,
   "ci": "failing",
   "checks": [{"name": "cli", "state": "failing", "required": true},
              {"name": "CodeQL", "state": "pending", "required": false}],
   "review": "required", "merge": "blocked", "error": null}]}
```

- One entry per implementation sub-task that is not cancelled and has a pull
  request, in the order of the stack. A ticket with none answers an empty
  list.
- `state`: `open`, `merged` or `closed`; `draft` says an open one is a draft.
- `checks`: those of the pull request's last commit, its `name` and its
  `state` only, never a log or a message. The name is a text anyone can
  influence: forge removes its control characters and cuts it at 100
  characters; show it as data. `required`: whether the branch's rules ask for
  it, `null` when GitHub does not say. The first 100 checks are read.
- `ci`: `failing` when one check fails, else `pending` when one has not
  ended, else `passing`; `none` without a check. A skipped check neither fails
  nor waits: checks that are all skipped give `passing`.
- `review`: `approved`, `changes-requested`, `required` (a review is asked
  for and not given yet) or `none` (the repository asks for none).
- `merge`, for an open pull request: `ready`, `blocked`, `conflicts`,
  `behind` or `unknown` (GitHub has not computed it yet); `null` for a merged
  or closed one.
- `error`: why the pull request could not be read, one line (forge's own
  sentence, or `gh`'s first line), the other fields of its state `null`. The
  other pull requests are still read, and the exit code is 0. A URL that is not
  `https://github.com/<owner>/<name>/pull/<number>` of the ticket's repository
  is never given to `gh`: its entry says `not a pull request of <owner>/<name>`.
- `gh` missing or logged out: the command fails before any call, with the
  sentence `forge sync` says, and the code `failed`.

Without `--json`, a table (the sub-task, the state, the checks in one word,
the review, the merge, the URL), and under a pull request one line per check
that fails or has not ended.

#### From GitHub's states to these words

| Field | GitHub | Here |
|---|---|---|
| `state` | `OPEN`, `MERGED`, `CLOSED` | `open`, `merged`, `closed` |
| a check run's `state` | not `COMPLETED` (queued, in progress, waiting, requested, pending) | `pending` |
| | `COMPLETED` with `SUCCESS` or `NEUTRAL` | `passing` |
| | `COMPLETED` with `SKIPPED` | `skipped` |
| | `COMPLETED` with `FAILURE`, `TIMED_OUT`, `CANCELLED`, `ACTION_REQUIRED`, `STARTUP_FAILURE`, `STALE`, or a value forge does not know | `failing` |
| a commit status's `state` | `SUCCESS` | `passing` |
| | `PENDING`, `EXPECTED` | `pending` |
| | `FAILURE`, `ERROR`, or a value forge does not know | `failing` |
| `required` | the check's `isRequired` for this pull request | `true` or `false`; `null` when absent |
| `review` | `reviewDecision`: `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, none | `approved`, `changes-requested`, `required`, `none` |
| `merge` | `mergeable` `CONFLICTING`, or `mergeStateStatus` `DIRTY` | `conflicts` |
| | `mergeStateStatus` `CLEAN`, `HAS_HOOKS`, `UNSTABLE` (only checks that are not required fail) | `ready` |
| | `BLOCKED`, `DRAFT` | `blocked` |
| | `BEHIND` | `behind` |
| | `UNKNOWN`, or a value forge does not know | `unknown` |

### The Pilot's queue

What waits for a deposit of the Pilot is calculated from the tickets at each reading, never kept: a ticket
prepared on a screen, not done, not cancelled and not paused, for which the Pilot owes questions, the spec, the
split, or the new version of a spec or a split after a change you asked. The order is the ticket's own priority
first (1 the most urgent, 0, none, the last), then the oldest of what it waits for, then its number; it comes
from the tickets and never from what the Pilot says. `rank` 1 is the next one. The same calculation is in
`forge-team tickets` and `forge tickets` ("waits for the Pilot, rank 2"), in `forge ticket <id>`, and in the
console (the ticket's situation). `tickets` also gives it in the reading of the control (`queueRank` in `ticket`, `null`
when the ticket is not in the queue). Reading the queue never marks a reading of the Pilot (`pilotReadAt`):
only `forge-team inbox <id>`, refused outside its phase as before, does. This reading adds no verb and no
capability: a station that does not know `queued` and `rank` ignores them.

#### When a line is typed to the Pilot (T-161.2)

The line that tells the Pilot to read a ticket is typed by the host, never by a gesture, and **only when the Pilot's
session is at rest**, for **one ticket at a time**: the head of the queue. The orchestrator (its turn, and an immediate
pass after each gesture of yours that wakes the Pilot: the control's verb `pilot-pass`) names the head; the host
reads the session and types, or says why not. A gesture never waits for it: it is applied at once, and the line goes
as fast as before when the session is at rest and nothing is ahead; otherwise it waits its turn.

- *At rest* is `idle` or `done`, as `hc` reads it from the Pilot's tool, **and** 60 seconds after the last line forge typed
  (the state only updates a moment after a line). `working`, `blocked` and an unreadable session (`unknown`) are not at
  rest: nothing is typed. An absent session is started first (its clones brought up to date), as before, then told.
- The line is a fixed text written in the host: `[forge] T-1: the human acted; read it with forge-team inbox T-1`. It
  carries a ticket id the host has checked (`isTicketId`) and nothing else: no text of an agent, of a brief or of a
  ticket. What you type by hand in the terminal is never delayed nor filtered; forge's line waits while the session works.
- A request **without a deposit** (no verb that writes arrived for that ticket since its line, read from the ticket,
  never from what the Pilot says) is given again once the session has been at rest for **10 minutes without a break**:
  the first line plus two repeats at most, three lines. The count is a note of the orchestrator on the ticket
  (`[forge pilot] asked`, written only for a line really typed); a deposit of the Pilot, a new gesture of yours on the
  ticket, or a relaunch of the Pilot (`forge pilot --fresh`, or a session that starts: the control's verb `pilot-relaunched`, human channel only, no argument) starts it again from zero
  (`[forge pilot] reset`). After the third line and 10 more minutes of rest without a deposit, the ticket is
  **to you** with the reason `pilot-silent` ("the Pilot did not answer"), the note `[forge pilot] gave up silent`, and forge
  goes on to the next ticket.
- A session that stays **blocked** (it waits for you) or **unreadable** for **30 minutes without a break**, while tickets
  wait for the Pilot, gives the head of the queue back: **to you** with the reason `pilot-stuck` ("the Pilot waits for you
  or does not answer"), the note `[forge pilot] gave up stuck`. No line is typed for that and the count of repeats does
  not go up. One ticket per delay: the next one becomes the head and its 30 minutes start from zero. A return to rest or
  to work, or an absent session, resets the delay. The host keeps the time from the state of the session alone (a file of
  its own), so an orchestrator that restarts does not reset it. These two reasons approve nothing and launch nothing.
  Your next gesture on the ticket, or relaunching the Pilot, takes the reason away and puts the ticket back in the queue.
- The host's answer to the control's `tell` with `what: "pilot-request"` carries `told` (the line was typed), `started`,
  `settling` (kept by the 60-second guard), `state` (`rest`, `working`, `blocked`, `unknown`, `absent`, `failed`), `restMs`
  and `stuckMs`: `told` alone says nothing of why. The request carries the ticket (`null` to only look), `type`,
  `minRestMs` and `resetStuck`; a text is never part of it. An older host refuses the verb; the orchestrator then asks nothing.
- `ticket.tell`, `ticket.approve` and the other gestures keep their result: `pilot` is `told` or `started` when a line was
  typed or the Pilot started, `null` when the line waits its turn (not a warning), and `not told` with the warning
  `pilot-not-told` only when the pass itself failed.

#### The other lines of forge (T-161.3)

Every other line forge types to the Pilot follows the same rule: **none is typed into a turn in progress**. They all go
through **one queue of lines**, a file of the host (`pilot-pending-notices`, the one that already held a line kept during a
restart; no queue more), and the host types **one line at a time**, only when the session is at rest (the same definition
as above, with the 60-second guard between two lines), and **only after the request lines**: a request that waits for a
deposit holds you back, a notice does not. The orchestrator therefore lets a notice through only when no ticket waits for
the Pilot: its pass then asks the host with `drain: true` (the request of `tell` with `what: "pilot-request"`, `ticket: null`,
`type: false`; a pass with no line waiting costs the host no read of the session). An absent session is never started for a
notice (a Pilot that returns reads its inbox); only the opening of the Pilot (`forge pilot`, `forge init`) starts it.

| Line | Who asks for it | What it carries |
|---|---|---|
| `[forge] review <ticket>: the ticket is back in human-review…` | the orchestrator, `tell` `returned` | a ticket id |
| `[forge] review <ticket>: forge created the fixes…` | `tell` `fixes-created` | a ticket id, sub-task ids |
| `[forge] review <ticket>: forge refused a review…` | `tell` `fixes-refused` | a ticket id |
| `[forge] briefs <set>: <path> arrived from the Studio` (or changed, removed) | `brief-sync` of the Studio, when the brief's text changed (a write that only changes the file's `studio-` header answers `same` and sends no line), or `brief-file`, for a PDF or an image, only when tickets are touched | a set name (`isSetName`), a brief path (`isBriefPath`), two numbers |
| `[forge] ticket <id>: <n> new peer comments…` | `forge comments` (`forge team peer-comments`) | a ticket id, a number |
| `[forge] briefs <set>: <n> tickets touched by a change (…/changes/<n>/)` | `forge briefs push` | a set name, two numbers |
| `[forge] ticket <id>: the human opens it with you`, `[forge] brief <set>/<path>: the human wrote…` | `forge pilot`, `forge init` | a ticket id, or a brief name (`isSetName`, `isBriefPath`) |
| `[forge] brief <set>/<path>: the human asks you to create the tickets of this brief…` | `briefs.request-tickets` (T-214) | a brief name (`isSetName`, `isBriefPath`), and, after `human note: `, the human's note: one line, 300 characters at most, cleaned |
| `[forge] memory: killed pid <n> (<size>)…`, `…the kernel killed <n> processes…` | `forge notify` for the control | numbers and sizes only: the name of the killed process, which comes from the container, is **not** in the line for the Pilot (an executor still gets it, cleaned and cut) |
| `[forge] <id>: the human paused this ticket…`, `…resumed this ticket…` | `forge team pause-ticket`, `ticket.pause`, `ticket.resume` | a ticket id |

Each line is a fixed text written in the host, and the only values that enter it are checked by a fixed schema before it
is written (`pilot-lines.ts`): a ticket id or a sub-task id, a whole number, a set name, a brief path. A value that is not
one is refused and the line is not written. No text of an agent, of a brief or of a ticket is ever part of a line. The one exception is the human's note of `briefs.request-tickets`, one line of 300 characters at most, cleaned, after `human note: `.

The queue is **bounded and deduplicated**: at most 20 lines wait (the oldest gives way to the newest), each of at most 600
characters on one line, and the same line never waits twice. A line is taken out of the queue only once it is typed (or its
typing was not confirmed, and it is not typed again). What you type by hand in the terminal, and the line forge keeps during
a restart of the Pilot, are never delayed by it.

`pilot.open` (and `forge pilot`, `forge init`) no longer confirm that the Pilot can receive its opening line: the session is started
if it is absent, then the line is queued, so the refusals `pilot-session-absent` and `pilot-session-blocked` are no longer raised for
a Pilot that already runs.

The receipts do not change: a line accepted by the queue is `told` (it will be typed once, as a line kept during a restart
is), `not running` when the session is absent (nothing is kept), `not told` only when the queue refuses a line. The
answer of `tell` for `returned`, `fixes-created` and `fixes-refused` carries `told: false` and `queued: true` when the line was accepted; an older
orchestrator reads `told` alone and ignores `queued`.

### The preparation

`preparation` in `forge ticket <id> --json`: `null` for a ticket prepared in
the terminal (absent from an older host's answer), else:

```json
{"phase": "spec-review", "since": "2026-12-04T09:12:00.000Z", "openedBy": "Ada",
 "interviewEnded": true,
 "pilot": {"state": "waiting", "on": "spec", "since": "2026-12-04T09:12:00.000Z", "queued": true, "rank": 2},
 "questions": [{"id": "1", "text": "How many rows per page?", "context": "The brief names no size.", "type": "functional",
                "recommended": "20", "answer": "20", "revision": 1, "at": "2026-12-04T08:50:00.000Z",
                "answeredAt": "2026-12-04T09:00:00.000Z", "answeredBy": "Ada"}],
 "spec": {"revisions": [{"revision": 1, "writtenAt": "2026-12-04T09:12:00.000Z", "note": "From your two answers.",
                         "approvedAt": null, "approvedBy": null}],
          "text": "…"},
 "split": {"revisions": [], "items": null}}
```

- `phase`: `interview`, `spec-writing`, `spec-review`, `splitting`,
  `split-review` or `launched`; `since`: when it entered it. `openedBy`: the
  name given with `ticket.prepare` (its `by`), `orchestrator` for a ticket the Pilot created from a brief (opened by `create-tickets`, no gesture), or `null`. `interviewEnded`: the Pilot said it has no
  more questions.
- `pilot`: who owes the next step, computed from the ticket, never told by a
  session. `state` is `waiting` today for every ticket and has no third value
  (`working` is kept in the type for the one ticket whose line was given to a
  Pilot at work; nothing in this reading says it yet). When the Pilot owes a
  deposit (the human wrote since the older of the Pilot's last read and last
  deposit, or the phase is `spec-writing` or `splitting`, or the interview goes
  on with no question waiting (`on` is `questions` until the Pilot ends it, then
  `spec`: T-165, nothing asks the human for the spec any more), or a change asked after the launch has no new
  version yet), `queued` is `true`, `on` is `questions`, `spec` or `split`,
  `rank` is its place in [the queue](#the-pilots-queue) and `since` is the
  oldest of those debts still open. A read of the Pilot (`inbox`) is not a
  deposit: it does not take the ticket out of the queue, and it does not make
  it `working` either. Otherwise (the human owes, or the ticket is launched,
  paused, done) `on` is `null`, there is no `queued` or `rank`, and `since` is
  the later of the Pilot's last write and the phase's `since`. An older
  station ignores `queued` and `rank` and reads `waiting`: it shows the
  ticket as waiting, never as "the Pilot works".
- `questions`: the Pilot's questions, oldest first. `revision` counts the
  answers (0 without one); `answer` is replaced by a new one until the spec
  is asked for. A name is a label the screen gave, never checked.
- `spec` and `split`: every version of each, oldest first, and the `text` of
  the last spec, the `items` of the last split (`{repository, title, text,
  covers}` each, in the order of the stack; after the launch, an item of a version deposited for an open change may also carry `subtask` and `fate` (`keep`, `redo`, `remove`), the fate of that sub-task: optional, absent from an older host, see the capability `ticket.plan-fates`). `ticket.revision`
  (`{id, file, revision}`) reads another one whole; its `data`:

```json
{"ticket": "T-3", "file": "split", "revision": 1, "text": null,
 "items": [{"repository": "web", "title": "The pager", "text": "…", "covers": ["20 rows per page"]}],
 "note": "Two steps.", "at": "2026-12-04T09:40:00.000Z", "approvedAt": null, "approvedBy": null}
```

### The gestures of a screen

On a ticket, the human acts by these verbs: an entry of a ticket's menu in
the loop of `forge`, a button of a screen, or `forge call <verb>` from a
script. Each takes `by` (one line, 64 bytes at most, kept with what it writes
and never checked; the loop sends none). One name is reserved: `orchestrator`, the name forge answers under when it closes a request itself; an answer sent with that `by` is refused, so a human answer is never taken for forge's.

| Verb and its parameters | Phase | What it does |
|---|---|---|
| `ticket.new` `{title, text, gesture, repository?, base?}` | none: no ticket yet | creates a `todo` ticket, priority 0, on the repository's default branch or `base`; `repository` is required when the project declares several. The base is checked by the host first: a repository the project does not declare, an empty one, or a branch the origin mirror does not have is refused with the sentence that says what to do, and nothing is created |
| `ticket.prepare` `{id}` | ticket `todo` | sets it `spec` and opens its preparation in `interview`; brings the Pilot's clones up to date from the host's mirrors, without your key |
| `ticket.note` `{id, text, gesture}` | ticket `todo`, or before `launched` | adds a precision (`detail`) |
| `request.answer` `{id, request, accept? \| text?, revision?}` | `interview` for a question of the Pilot (until the spec is deposited, even once the interview is ended) | answers a question of the Pilot (its proposal with `accept`, or a `text`; `revision` is the question's `revision` the screen saw), or a developer's request (a `text`, no `revision`) |
| `ticket.tell` `{id, text, gesture}` | before `launched` | tells the Pilot something (`message`) |
| `ticket.comment` `{id, text, gesture}` | any status, a ticket that is paused, `done` or `cancelled` too (T-145; capability `ticket.comment` of `hello`) | leaves a comment of the human on the ticket: a text kept with its author (`by`), as a `detail` (one kind: the precision and the message of `ticket.note` and `ticket.tell` are one here), that the Pilot reads (`forge-team inbox`, `forge-team ticket`) and the reads show among the ticket's `comments`. It stops nothing, enters no mission, lifts no pause and is never read as a gesture: whatever it says, nothing else changes. The text is bounded like the other texts of the channel, and kept once per `gesture`. `ticket.note` and `ticket.tell` stay accepted, with their phases, for a screen that does not know the comment yet. Reserved to the human: the Pilot's channel has no such verb |
| `ticket.pause` `{id}` / `ticket.resume` `{id}` | `pause`: any status but `done` and `cancelled`; `resume`: any status (T-151; capability `ticket.pause` of `hello`, and the two verbs in `hello`'s `verbs`) | puts the pause of a ticket on it, or lifts it (T-145): the same path as `forge-host team pause-ticket` and `resume-ticket`, the reserved channel of the human and its two operations; the orchestrator is not changed, and the Pilot's channel and the missions' API have neither verb. The answer is a gesture's, with `already` (replayed, it puts nothing more), and the fields of the channel: `parked` (`{by, at}` or `null`) and `stopped` (`[{executor, subtask, mission}]`, the missions the pause stops: 60 seconds to commit, the work kept). `pilot` is `told` when the running Pilot was typed the fixed line, `not told` when it could not be (the gesture stays done, and no warning `pilot-not-told` is given), `null` for a replay or a Pilot whose session is not running: these verbs never start the Pilot. A `done` or `cancelled` ticket refuses the pause (`phase`). The actions of `ticket.read` offer `ticket.pause` to an open ticket that is not paused, and `ticket.resume` to a paused one |
| `ticket.chain` `{id, on, confirm?}` / `ticket.pass` `{id, on, confirm?}` | `chain`: any status but `done` and `cancelled`; `pass`: the same (T-160; capabilities `ticket.chain` and `ticket.pass` of `hello`, and the verbs in `hello`'s `verbs`) | the "chain" option of a ticket and the mark "pass now", `on` setting (`true`) or removing (`false`) it: the same path as `forge-host team chain-ticket` and `pass-ticket`, the reserved channel of the human, with the same rule and the same refusals (an adapter that does not keep the option or the mark says so: `refused`). Two steps: without `confirm`, a read that changes nothing and says what the gesture would do (`effect`, and `price` and `waits` for the chain, `interrupts`, the mission it would stop, and `resumes` for the pass); with `confirm: true`, the write. Both answers carry `ticket`, `already` and `confirmed`. The orchestrator is not changed. The actions of `ticket.read` offer `ticket.chain` to an open ticket that waits for another (or already has the option), and `ticket.pass` to a ticket in `dev` or `qa` (or already marked), with `confirm: true` filled and `on` set to the opposite of the mark the read shows |
| `ticket.merged` `{id, confirm?, word?}` | `dev`, `qa`, `human-review`, `pr-review`; a ticket already `done` answers `already` (T-160; capability `ticket.merged` of `hello`, and the verb in `hello`'s `verbs`) | "this ticket is merged": the same path as `forge-host team merge-ticket`. The host proves every branch of the ticket in its own repository with the one proof of "merged" (T-220: its tip is there, or merging it into the base changes nothing in the base's tree, whatever the commit ids; read-only, never written), except a branch whose merge note was written after that proof or on the human's word; a note written on the workstation's word is proven again: the word of the workstation is never taken. It refuses (`refused`, naming the branch, the base and what is missing) when the base does not contain a branch. A branch the host cannot prove (`unproven`: the mirror out of date, a conflict of the proof, …) does not refuse the read: the answer carries `unproven` (`[{subtask, branch, base, reason, detail}]`, optional, none from a host from before), and `confirm: true` alone is then refused, naming the reason, so a menu with `confirm` filled never closes on it; `word: true` with `confirm: true` (sent after the human read the reason) closes the ticket on the human's word, and the note written says it was closed by the human without proof. Two steps as the chain: without `confirm`, the read says what it undoes (`undoes`, `merged`) and writes nothing; with `confirm: true`, the write (the merge notes, the missions removed, the executors released, the ticket `done` with no QA). Its budget is 110 s (the channel keeps 100 s for the reading of the branches). The actions offer it, with `confirm: true` filled, in the four statuses |
| `ticket.spec-request` `{id}` | any | **retired** (T-165): no longer offered in `actions`. Still accepted, for an older workstation: it answers `already` without error, writes no file and changes neither the phase nor anything else, whatever the interview's state, and stays on the human's channel only. It will be removed once no known workstation sends it; no date. The spec is now deposited by the Pilot once the interview is ended and no question is open, and forge writes `answers.md` then |
| `ticket.request-change` `{id, file, revision, text, gesture}` | `spec-review`, `split-review`; the spec in `splitting` too; and, after the launch (T-146; capability `ticket.change` of `hello`), a ticket in `dev`, `qa`, `human-review` or `pr-review` | asks for a change on the last version; the phase goes back to writing it. After the launch the phase stays `launched` and the change is **open**: the ticket gets its `changing` mark and a `change-request` comment, its transitions are held (no sub-task, no QA, nothing shipped) and no mission is stopped; the reply carries `changing` and `wake: true` (the Pilot deposits the new version). Refused with `refused` when a change is already open or the ticket base does not keep the mark, `phase` on a `done` or `cancelled` ticket, `stale` on a version that is not the last |
| `ticket.resume-cancelled` `{id, gesture}` | `cancelled` (T-146; capability `ticket.resume-cancelled`) | creates a new ticket that resumes the cancelled `id` (refused with `phase` on another status, `refused` when a live ticket already resumes it, when it has several repositories or when the adapter does not keep the link): the answer's `ticket` is the new one; its spec and its plan are first versions to approve, it starts from the top of the old stack; replayed by `gesture`, nothing is created twice |
| `ticket.decide-brief` `{id, decision, file?, revision?, text?, gesture?}` | a ticket that is not `done` (T-146; capability `ticket.brief-change`) | the human's decision on a changed brief: `continue` lifts a `brief` mark (`phase` refusal for another change, `already: true` without one), `change` is `ticket.request-change` (`file`, `revision`, `text`, `gesture` required there) and replaces the mark by that request, `cancel` is `ticket.cancel`. `gesture` counts only for `change`: with `continue` or `cancel` the channel ignores it (it does not refuse it; a client that still sends it is not refused), and `file`, `revision` and `text` stay refused there. The reply is that of a gesture. Reserved to the human: the Pilot's channel has no such verb |
| `ticket.withdraw-change` `{id}` | a ticket with an open change (T-146; capability `ticket.change`) | withdraws the request: the mark falls and the transitions resume, nothing else changes. Without an open change it answers `already: true` and writes nothing. Reserved to the human: the Pilot's channel has no such verb |
| `ticket.approve` `{id, file, revision}` | `spec-review`, `split-review`; and, after the launch (T-146; capability `ticket.plan-fates`), a ticket with an open change | approves the last version. After the launch it is the version deposited since the change was opened (refused with `refused` when it is older, `phase` with no change open): the spec writes `spec.md`; the plan applies the fate of each sub-task (`subtask` and `fate` of its items), writes `split.md`, closes the change and sends a changed stack back to development. Extra params `discard` (sub-task ids, with `confirm: true` or the refusal says what would be set aside). Before the launch: The spec's approval writes `spec.md` and goes to `splitting`. The split's approval keeps the plan and **creates nothing**: the phase stays `split-review` and the ticket is `ready` (stage `ready`, reason `launch`). A version that is no longer the last is refused with `stale` |
| `ticket.launch` `{id}` | `split-review` with the spec and the split in progress both approved (T-133; capability `ticket.launch` of `hello`) | the third gesture: writes `split.md`, creates the sub-tasks of the approved split, sets the ticket `dev` and the phase `launched`. Refused with `phase` while the spec or the split in progress is not approved (or the phase moved back for a change). Played again, it finishes what a cut launch left (the stack created, the ticket gone on, the phase not yet `launched`) and creates nothing twice; a ticket already launched answers `already` with its sub-tasks. Nothing asks for a confirmation (the console, `forge ticket <id> launch` and the loop of `forge` send it at once): a launched ticket is paused or cancelled. Reserved to the human: the Pilot's channel has no such verb |
| `ticket.option` `{id, option, on}` | before `launched`, a ticket `todo` or `spec` (T-133; capability `ticket.options` of `hello`) | ticks (`on: true`) or unticks one of `approve-spec`, `approve-plan`, `launch`, with who and when (`by`); ticked already, it answers `already` and keeps its first author. An approval option approves the version the Pilot deposits next, then unticks itself; `launch` ticked on a ticket already `ready` launches it (`autoLaunched`). Refused with `refused` by a ticket base that does not keep options, and with `phase` after the launch. The name `forge-auto` is refused as `by`. Reserved to the human: no verb of the Pilot or an executor ticks an option |
| `ticket.cancel` `{id}` | any status but `done` | cancels the ticket; whoever sends it asked the human first. The missions under way are stopped (T-132), not released at once. A `done` ticket is refused with `phase` |
| `ticket.cancel-subtask` `{id, subtask, reason, confirm?}` | ticket `dev`; a sub-task not `done`, and not merged (T-72: one whose pull request is noted merged, or whose branch the host finds in the base, is refused with `refused`, naming `forge ticket <id> merged`) | cancels one sub-task, under way or not: `reason` is written on the ticket, the mission of the executor holding it is stopped (T-132: 60 seconds, its commits copied to the team mirror, then the executor is freed; a host from before releases it at once), the ticket goes on (it goes to `qa` when nothing is left to do). A sub-task with others stacked on it (the ones after it in its repository's stack, its live fixes) is refused with `refused`, naming them, until `confirm: true`; so is a delivered sub-task (it has a pull request: it leaves the stack, forge does not close it); the last live sub-task of the ticket is refused with `refused` (cancel the ticket instead); its fixes are cancelled with it, and an open question of a developer on the sub-task no longer holds the ticket (a request written by forge, a changed brief or a wait on a cancelled ticket, stays open and keeps holding it). The answer carries `already` (true for a sub-task already cancelled), `released` (the executor whose mission is stopped, or null), `dependents` and `phase`. A fix under way (the one cancelled or one that goes with its target) may have left commits on the branch it fixes: the action carries `partial` (its ids, for the confirmation to say they stay), and the ticket gets a `[forge cancelled-kept]` note of the orchestrator; nothing is undone. When the host could not stop the executor, the next turn of the orchestrator stops it. The reason is read back only from a note of the human's channel. Refused with `phase` outside `dev` or for a `done` sub-task, `not-found` for a sub-task of another ticket. Only the human's reserved channel carries it: the Pilot has no verb that cancels a sub-task |
| `ticket.depends-add` `{id, on}`, `ticket.depends-remove` `{id, on}` | `todo` or `spec` (not launched); a started ticket (`dev`, `qa`, `human-review`, `pr-review`) only while it waits for a cancelled ticket, and then it can add only a ticket that passed its QA and that is of the ticket's own repository (the replacement starts from the top of its stack: a ticket of another repository is refused with `refused`, the message naming both); once the cancelled one is gone the ticket is rebased onto its new base | makes the ticket wait for the ticket `on`, or stop; refused with `refused`: an unknown ticket, the ticket itself, a loop, a cancelled ticket, a ticket base that does not keep the data; `already` is true when the wait was already there (or already gone), and nothing is written then |
| `ticket.priority` `{id, priority}` | any status but `done` and `cancelled` | sets the priority, an integer from 0 (none) to 4 (1 the most urgent); it counts at the next distribution, a mission under way is never taken back. Refused with `phase` on a `done` or `cancelled` ticket, with `refused` for a value outside 0 to 4 or when the connector's adapter does not take priority changes |
| `ticket.replace` `{id}` | `human-review`, `pr-review` (T-56) | the human asks for a reviewed ticket to go back on the path forge keeps for a stack that moved: the orchestrator writes its replay note (`[forge replay] … goes back to QA: the human asked …`), then sets the ticket to `qa`; the next turn replaces the stack on its base, branch by branch, lowest first (the program replays the branches without a text conflict, an executor takes the others), then an agent reads what the base gained against what the stack does, text conflict or not (the note carries the `Reread:` line the rebase mission reads; T-190), and only then does the QA run again on the new top. It is the only way a base that moved without a text conflict is replaced: forge never starts it alone (a text conflict is replaced without it, delivered or not; T-199). It changes no branch itself. When the host cannot say, or the base has nothing new to read, the reply carries a `not-read` warning and no agent reads. When the host says the stack is up to date on its base, the gesture does not refuse: nothing is replaced, only the QA and the review run again, and the reply carries a `not-behind` warning (`warnings: [{code, message}]`). The warning is absent when the host is silent or the stack cannot be read (the check never refuses and invents nothing). `forge ticket <id> replace` prints it (`warning: …`, on stderr); the console does not show it yet Reserved to the human: the Pilot's channel has no such verb. Any other status is refused with `phase`; a ticket already in `qa` answers `already` and writes nothing |
| `ticket.retry` `{id}` | any | the orchestrator forgets its waits for the ticket, resets the count of its lost missions kept in the ticket (`[forge lost-reset]`), and tries again at its next turn |

`ticket.read` lists, in `actions`, the gestures a ticket accepts now, their
known parameters filled in. Each answers a gesture's `data`:

```json
{"ticket": "T-3", "already": false, "phase": "splitting", "wake": true, "pilot": "told", "warnings": []}
```

`already` is `true` when the same gesture was applied before: sending it twice
does no harm. A gesture that names a version or a revision is refused with
`stale` when it is not the current one, an approval of a version that is no
longer the last included; one in the wrong phase with `phase`
([the answer line](#the-protocols-answer-line)). A gesture that adds
(`ticket.note`, `ticket.tell`, `ticket.comment`, `ticket.request-change`) carries `gesture`, 1 to 64
characters of `[A-Za-z0-9._-]` the screen chooses: a comment that already
carries it is not added again. `wake`: the Pilot owes the next step, and
`pilot` says what forge did: `told` (one line typed in its session, the
ticket's id and nothing you wrote), `started` (its session was not running:
started, then told), or `null`; `warnings` says what did not follow
(`pilot-not-told`: the gesture is applied, the Pilot was not told). `told` is
what the host reports for the line it was asked to type (`tell`): `true` only
when the line was typed; `false` when nothing was typed (no session, or an
executor that does not hold the QA, or a Pilot that did not finish within the host's 20 s bound, under the orchestrator's 30 s: told is `false` and typing is not confirmed; a line still waiting behind another is kept and typed once by the next session found; the orchestrator does not replay these wake-ups, they are best effort), and then the host's journal records the
call as `refused`, with the reason, no longer `ok`; the answer itself stays ok,
the wake being best effort. A wake that names more than 50 sub-tasks is sent in
batches of 50, and an error of the host is reported by the turn instead of being
dropped; it is not retried, the fixes being created and their review marked. The answer adds `request` (`{id, revision}`)
to `request.answer`, `comment` to a gesture that adds one, `subtasks` to the
split's approval.

`ticket.new` carries `gesture` too, kept on the ticket: a
ticket that already carries it, whatever its status, is answered with
`"already": true` and its id, and nothing is created. Its line names the
ticket created, and nobody is woken (a `todo` ticket waits for its
preparation or `forge pilot`):

```json
{"ticket": "T-7", "already": false, "phase": null, "wake": false, "pilot": null, "warnings": []}
```

`ticket.replace` answers the same `data` (`already`: the ticket was in `qa`), and `warnings` may carry `not-behind` or `not-read` (see the verb's row).
`ticket.cancel` and `ticket.retry` answer the same `data` (`by` is taken
and not kept), and never wake the Pilot: `already` is `true` for a ticket
already cancelled, or when nothing was waiting; `ticket.retry` adds
`cleared`, the number of waits forgotten.

### An executor's pause (`paused`, T-30)

`forge team status --json` gives each executor's `session`. `paused` means the host stopped the executor's instance
(`forge team pause`, or a preview that needed its memory), or is waiting for its rest to do it. The member then also
carries `pause`:

```json
{"name": "agent-executor-2", "session": "paused", "pause": {"state": "paused", "by": "human", "since": "2026-12-14T10:01:00.000Z"}}
```

- `state`: `paused` (the instance is stopped), or `pausing` (the mark is set, the executor gets no new mission, and the
  pause waits for its rest).
- `by`: `human` or `preview`. The mark an instance carries is its config key `user.forge.paused`
  (`{"at", "session", "by"}`; `by` is `human` or `preview:<pid>@<boot id>/<start time>`, the identity of the preview's process; the pause asked for and not yet done is
  `user.forge.drain`, an ISO date for the human or `{"at", "by"}` for a preview). A mark without a readable owner is the human's.
- The pause of the human is never lifted by the host: only `forge team resume`. The pause of a preview ends with the
  preview: when its process no longer holds the preview's lock, the host resumes the executor on its own, at the start of
  its service, when the next preview starts, and every minute (a preview counts as gone when no live process holds its lock; a pid reused by another process after a host reboot has another boot identity, so it is not the preview and the pause is lifted). A session that is gone (exited, lost or absent) is at rest:
  its pause is done at once, with no conversation to resume, and the orchestrator starts its mission again as for a lost session.
- A pause too long: a `paused` executor whose `by` is `preview` for more than two hours is a line of the `problems`
  of `status` (`hostAlerts`), naming the mission that waits. Nothing resumes it by force. So is a `pausing` mark
  (asked, executor not yet stopped: a Ctrl-C or a long wait left it) older than one hour, with its age.
- A pause of the human asked while the executor is marked or paused by a preview takes the mark over (`by` becomes
  `human`): the end of the preview no longer lifts it, and the command and the API journal say so.
- Only `forge team resume` starts a paused executor (a pause is atomic: the marks go before the agent starts, and a
  failure leaves it stopped and marked or free without a mark). The read `executor.branch` of a paused executor is
  refused (`refused`), and a converge leaves it stopped.
- A sub-task held by a paused executor shows on its ticket line: `paused` of `tickets.list`, `forge tickets`, `forge team status`
  and the screens. Since T-223 the host does not compute it: it comes from the control's list (the control files it, see below), and
  the host puts nothing on the state when it reads.

### An executor to redo or being rebuilt (T-184)

Capability `executors.rebuild-state` of `hello`. A host without it says none of what follows; a workstation that does not know the field
reads the member as before (it ignores what it does not know), and a console shows no rebuild.

- **The member's state** (`status`, `forge team status --json`): an executor that is removed or being created again has `rebuild`:
  `{state: "rebuilding", step, since}`, `step` one of `removed`, `created`, `packages`, `script`, `clones`, `token` (or null when the host
  does not know it) and `since` an ISO 8601 date (or null); its `session` reads `unknown`, never free, and the table says `rebuilding since …`.
  An executor marked to redo and free that waits for the queue has `{state: "queued", behind, since}`: `behind` is the executor being
  redone (null when it is its turn). One that holds a mission, a CI check or a pause stays « to redo » in `prepare`/`aside` only. Optional:
  absent from every other executor and from an older host.
- **The orchestrator's read** (the control container's socket, not a workstation verb): `status` accepts `marks: true`, and then each executor
  may carry `redo`: `marked` (the host holds it to redo, whatever the reason) or `rebuilding`. The orchestrator asks only after the host
  announced the capability in a previous answer; the answer to `status` lists `capabilities` (it carries `executors.set-aside` and
  `executors.rebuild-state`). No other field is accepted, and nothing in the request changes anything: no verb of the container API, of the
  Pilot or of a ticket text marks, releases or redoes an executor.
- **The refusal** of `assign` for an executor that is not ready carries the code `executor-not-ready` (the field `code` of a refusal): the
  orchestrator gives the mission to another executor, without a delay for the sub-task and without a problem.

### An executor that runs a CI check (T-189)

Capability `executors.ci-state` of `hello`. A host without it says none of what follows; a workstation that does not know the field reads the
member as before (a free executor that runs a check reads free), and a console shows no check. It is another field and another request than
those of T-184 above: no value is added to `redo` (an orchestrator of T-184 would refuse the whole read).

- **The member's state** (`status`, `forge team status --json`): an executor that runs the repository's CI command (the host's own call, not a
  mission) has `ci`: `{repository, branch}`, read from the host's mark `user.forge.ci` while its deadline has not passed. It gets no mission, and
  the table says `CI check of <branch>` where it said `free`. Optional: absent from every other executor and from an older host.
- **The orchestrator's read** (the control container's socket): `status` accepts `ci: true`, apart from `marks`, and then each executor that runs a
  check carries `ci`, the same two texts. The orchestrator asks only after the host announced the capability in a previous answer (the answer
  lists `capabilities`, now with `executors.ci-state`); a host without it knows no `ci`, and the strict reader of an older orchestrator never
  receives the field. The orchestrator takes such an executor out of the ones it can offer a mission to, whatever it remembers (a restart
  forgets its own table); without the capability, its table (at most 45 minutes) stays the fallback.
- **The refusal** of `assign` for an executor that runs a check carries the same code `executor-not-ready` as T-184, and the sentence still says
  `… runs a CI check of <branch>: the next tick retries`: an older orchestrator reads the sentence and writes the problem as before, a newer one
  gives the mission to another executor, without a delay for the sub-task and without a problem. When no executor is free, the mission waits.

### The pause an executor is in, for the orchestrator (T-223)

Capability `executors.pause-state` of `hello`. A host without it says none of what follows: the orchestrator knows no pause of an executor.

- **The orchestrator's read** (the control container's socket): `status` accepts `pause: true`, apart from `marks` and `ci`, and then each executor
  whose pause is **done** (the mark `user.forge.paused`, above) carries `pause`: `{by, since}`, `by` being `human` or `preview` and `since` an ISO 8601
  date. Nothing else is in it: the owner and the date go through the readers of the marks, so a mark edited by hand with a free text, an unreadable owner
  or a date that is not one reads `human` and `1970-01-01T00:00:00.000Z`, never the text. The orchestrator asks only after the host announced the
  capability in a previous answer (the answer lists `capabilities`, now with `executors.pause-state`); without `pause` in the request an older
  orchestrator receives the shape it had.
- **What it is not**: a pause only asked for (`user.forge.drain`, the executor waits for its rest) and the stop of a mission carry no `pause`, though
  their `session` already reads `paused`. The field says the pause done, and nothing more: it gives the orchestrator no verb, the pause stays the
  gesture of the human or of a preview, written by the host alone.
- **What the control does with it**: from that one `status` read (the one that already says who holds which mission) it files, per ticket, each paused
  executor that still holds a mission of it (`{executor, subtask, by, since}`, the shape of `paused` on a line), and computes the ticket's state with
  them: `waiting` for `executor-paused`, by the shared display rule. The control's `tickets` list puts `paused` on a line that has some, and its `ticket`
  op returns the same `paused` (one `status` read for that ticket), so the Pilot reads it in `forge-team ticket --json`; its text output does not change.
  A host that does not answer, or has no capability: no pause, as before. The control has no pause verb.
- **What the host does with it** (T-223.3): `tickets.list` and `forge team status` give the state and `paused` of each line as the control computed them, and
  `ticket.read` computes its state from the control's `paused` (the `ticket` op of the control returns it, and the host's read of the control passes it on).
  The host reads no pause mark of the executors for any of these; the alert of a pause that lasts is a host alert, read in `status` (T-225), not in the list. The contract seen from a station does not change: `paused`, `stage`, `state` and `stateReason` have the same shape.

### An executor that loses its missions (T-183)

Capability `executors.set-aside` of `hello`. A host without it knows none of what follows, and a workstation offers nothing of it.

- **The member's state** (`status`, `forge team status --json`): an executor that the orchestrator set aside has `aside`:
  `{state, reason, since}`. `state` is `redo` (marked to be redone: it takes no mission, and the host redoes it as soon as it is
  free, never while it holds a mission, a CI check or a pause), `redone` (redone for that reason and not yet proved by a mission
  that ended normally: if it loses its first mission it is set aside for the human) or `human` (set aside for the human: no mission,
  no new attempt; the way back is `forge team remove <executor>`, then `forge team converge`). `reason` is `lost-twice` or
  `lost-after-redo` (a closed set, never a text); `since` an ISO 8601 date. Optional: absent from an executor that is not set aside
  and from an older host, which a console reads as no offer. The same facts are in `prepare` (`redo` or `failed`) as for a script that
  changed, and the table of `forge team status` says `set aside, to be redone`, `redone, on probation` or `waiting for the human`.
- **The verb `aside`** is a verb of the orchestrator's channel to the host (the control container's socket), not of the workstation
  protocol: `{op: "aside", to: "<executor>", action: "redo"|"human", reason: "lost-twice"|"lost-after-redo"}`, answered
  `{ok: true, effect}` with `effect` one of `marked`, `redone`, `human`, `unchanged`. No executor, no Pilot, no workstation verb and no
  ticket text can send it; a free text or another field is refused. `redo` writes the « to redo » mark and lets the host's timer redo
  the executor (the same code as a changed script, with the same guard under the missions lock); `human` writes the out-of-service mark
  and removes nothing. An executor already set aside for the human is never brought back by `redo`.
- **The orchestrator's reading.** The answer to `status` carries `capabilities` (a list of names, optional: absent from an older
  host). The orchestrator sends `aside` only to a host that names `executors.set-aside`; without it the executor is still set aside
  (it gets no mission from the orchestrator) and the problem `executor-aside` says that redoing it is the human's
  (restart the orchestrator after fixing the machine: `forge team remove` refuses an executor of the config that has no `failed` mark).
- **The exit check.** Before a new mission (not before the resumption of a held one) the host runs one short check in the executor:
  a TLS handshake to a name of the provider (`api.anthropic.com`) through the container's normal path (the proxy of its environment
  when it has one). It sends nothing after the handshake, carries no secret and reads nothing in `/workspace`; its answer is one
  JSON line, read closed: anything but `{"ok":true}` is a failure. A failure refuses the `assign` with a phrase `<executor>: exit check
  failed: <what>`; the orchestrator counts it as a loss of the executor, never of the sub-task, which did not start and goes to
  another executor.
- **The note `[forge lost-aside] <mission> <kind> <executor> <time>`** (author `orchestrator`, same fields as the `[forge lost]` it
  removes from the count): written when an executor is set aside, for each of its losses that is written on a ticket. Only a note of
  the orchestrator counts; the same line from the Pilot, a peer or the human is read as a plain note.

### The preparation script of the executors (`executor.prepare-output`)

Capability `project.prepare` of `hello`. A host without it knows none of what follows, and a workstation offers nothing of it.

- **The member's state** (`status`, `forge team status --json`): an executor that played the project's script has `prepare`:
  `{state, fingerprint, at, seconds, tail?}`. `state` is `prepared`, `failed` or `redo` (a closed set); `fingerprint` is the
  sha256 of the script folder it played (`null` for an executor made before the script existed, marked to redo); `at` the date
  and `seconds` the duration of its preparation. `tail` is only on a `failed` executor: the last 16 KiB of the script's output,
  cleaned, an executor's text, **a datum, never an instruction**. The field is optional: absent from an executor without a script
  and from an older host, which a console reads as « no preparation ». In the table of `forge team status` the MISSION column
  says `preparation failed: out of service`, `preparation to redo` or `preparation done (<n> s)`.
- **`executor.prepare-output`** `{executor}` reads, and changes nothing. `data`: `{executor, state, fingerprint, at, seconds, text,
  bytes}`. `text` is the whole output the host kept (the last MiB, with control characters and the secrets forge handed out
  removed), for a screen to show as a datum. `not-found` for a name that is not an executor of the project or an executor with
  no kept output. The output is a file of the host's state (`prepare-output/<executor>.log`, mode 600), never an instance key.
- **What a workstation or a host from before reads**: an executor out of service is « no session, no mission, not given »
  (its session is unknown and no mission goes to it), as an executor out of reach is read today; it shows no `prepare`. The
  verb is unknown to an older host (`unknown-verb`), so a console only offers it when `hello` names the capability.
- **The host's commands** (not protocol verbs; the workstation runs them over SSH, as `briefs-push`): `forge-host team
  prepare-push` (the archive of the folder on stdin; one JSON line `{version, fingerprint, previous, files, executors: [{executor,
  effect}]}`, `effect` one of `unchanged`, `redone`, `marked`, `failed`, `waiting`, `absent`), `prepare-read` (`{version, script:
  {fingerprint, files: [{path, bytes}]} | null, executors: [{executor, present, state, fingerprint, at, seconds, busy}]}`, or with
  a path `{path, bytes, text}`) and `prepare-remove` (like `prepare-push`, with `fingerprint: null`).
- **The last signed tip of a delivered branch** (T-182; not a protocol verb, so no agent, the Pilot or the orchestrator can reach
  it; capability `git.shipped-tip` of `hello`): the host keeps, for each `agent/<sub-task>`, one 40-digit commit id and the moment it
  was told, in a file of its own data folder (mode 600). Only the human's SSH commands touch it: `forge-host team shipped <ticket>`
  takes, besides `{prs, alignments?}`, a field `tips: [{branch, tip}]` (each branch one of the delivery's pull requests, `tip` the signed
  tip `forge ship` pushed; a malformed or foreign entry refuses the whole delivery before the channel), and `forge-host team shipped-tips` reads a JSON array of `agent/<sub-task>` branches on its
  standard input and answers one line `{"tips": {"<branch>": {"tip", "at"}}}` with the branches it knows. `forge ship` sends the field and
  asks the read only to a host that names the capability (asked through `hello`, never guessed); an older host, a host that does not
  answer and an answer of another form (anything but that shape and 40 lowercase hexadecimal digits) are the same as no answer.
  Since T-198 (capability `git.shipped-tip-on-refusal` of `hello`) the tips are kept **whether the channel accepts or refuses
  the delivery** (or does not answer): GitHub carries what was pushed either way. The payload may be `{tips}` alone (no `prs`, or
  an empty list; no `alignments`): the channel is then not called, and each branch must be an `agent/<sub-task>` of the ticket
  in the command. When the payload carries `tips`, the command answers one more line on its standard output, `{"marked": true|false,
  "tips": <n>}`: `marked` says whether the channel accepted the delivery (false on a refusal, on no pull requests and on a
  channel that did not answer; the exit code stays 1 or 2 as before), `tips` how many tips the host kept (0 when the write failed,
  which is said on the error output). A tip is still one per branch, replaced by each call. A host without the capability keeps
  tips only for an accepted delivery and answers nothing more; a workstation without it sends as before.
- **The admission of a mission** (`assign`, a CI check) refuses an executor `failed` or `redo`, with the reason, as it refuses one
  that waits for a restart.

### `forge team abandon` (`executor.branch`, `executor.abandon`)

The way out of an assignment the host refuses with « has commits that
`team/<branch>` does not have, and the reverse »: the branch of the clone holds
work the team mirror never received, and the host will not overwrite it by
itself. (An interrupted *replacement* — a rebase mission stopped, or finished
and not handed back — resumes alone and never reaches this refusal; it is
about new work of a development or fix mission.) The refusal names the
command. Two verbs, so that a screen shows what goes before it acts:

`executor.branch` `{executor, repository, branch}` reads, and changes nothing
(the host only fetches the team mirror). `data`: `tip` (the branch's tip in the
clone), `commits` (its commits the team mirror does not have: what the gesture
abandons), `behind` (the mirror's it does not have), `onBranch`, `dirty`
(tracked changes in the clone), `marked` (the branch is the interrupted
replacement of a rebase mission) and `held` (the sub-task the executor holds,
or `null`).

`executor.abandon` `{executor, repository, branch, tip}` writes, and is
**irreversible**: the commits are no longer on any branch of the clone (its
reflog keeps them for a while, nothing more). It moves the branch onto the
team mirror's tip and clears the host's marks on it; the next assign of the
sub-task starts from the mirror. `tip` is the one `executor.branch` gave: a
branch that moved since is refused `stale`, and the screen reads again. A
screen shows `commits` and the branch, asks, and sends this verb only after a
yes; a no sends nothing. `data`: `abandoned` (the commits dropped) and `tip`
(the one the branch had). Refused (`refused`) when the executor holds a
mission (release it first: `release` alone never abandons a branch), when the
clone has tracked changes, when the branch has no commit beyond the mirror, or
when the mirror never had the branch (an assign resumes it as it is);
`not-found` for an executor or repository the project does not have, or a
branch the clone lacks. A rebase stopped in the clone is aborted first. Each
call is journaled under the caller `human`, refusals included.

`forge team abandon` runs both: it reads, says the branch, the executor and the
number of commits, asks, then sends the tip it showed (`--repository` may be
left out when the project has one).

### `forge briefs show <set> --json` and `<set>/<path> --json` (`brief.read`)

`data`, a set or a file:

```json
{"set": "shop", "files": [{"path": "mockups/cart.pdf", "bytes": 48213, "text": false, "modified": 1766800000000}]}
{"path": "shop/stories/1.2.md", "bytes": 912, "text": "…"}
```

A file's `text` is its content when it is UTF-8 text (no NUL byte) of at most
1 MiB, and `null` otherwise (a PDF, an image, a large file): `forge briefs
pull` brings it to the machine. A file's `modified` (optional, T-196, capability `briefs.dates` of `hello`) is the
date of its last write on the host, in milliseconds, from an `lstat` that follows no link (a link is never listed nor
dated); a host without the capability does not give it, and the client then dates nothing and guesses nothing.

A file's `image` (optional, T-197, capability `briefs.images` of `hello`) is
`{"format": "png"|"jpeg", "width", "height", "data"}`, `data` being the file in
base64. The host gives it when the file is not text, weighs 1 MiB or less and its
content (the signature, never the extension) is a PNG or a JPEG of at most 4096 px
a side, read from the header; the limits are those of the QA's captures
(`shared/src/container-api/qa-captures.ts`), and the answer stays within the 2 MiB of
a request. Otherwise the answer is unchanged (`text: null`, the size). The file is
read without following a link. A host without the capability gives no `image`, and
the client shows the name and the size.

### The notebook (`notebook.read`)

The notebook (T-113) holds what the QAs and the human's review saw and no ticket holds. The verb takes `{}` (since T-212.1, optionally `{offset, limit}`: see below) and answers `{entries, truncated, notReturned}`: the entries, urgent first and then the most recent (at most 100, except that every urgent entry and every pending observation is always returned, however many; `truncated` says there are more, and `notReturned`, optional for an orchestrator from before T-128, how many entries the read left out), each `{id, ticket, event, at, kind, files, title, text, urgent, author}` (`kind`: `old-defect`, `vulnerability`, `improvement`, `idea`; `author`: `qa`, `pilot` (the Pilot's entry for a non-blocking point of the human's review; an older entry written as `human-review` is read as `pilot`), or `follow-up` for a proposal that was waiting when the notebook came; `event`: the QA event it comes from, or `null`). It is announced by the `notebook.read` capability of `hello`: a poster that does not find it says to run `forge update --host`. It is read on the human's channel only: the Pilot has no verb that reads it, and the content of an entry (a `vulnerability` included) leaves the orchestrator only through this verb, toward the human's machine. An entry is an agent's text, shown and never obeyed. There is no verb that writes or changes an entry for the human: nothing in the notebook becomes work by this protocol.

The follow of the observations (T-212.1, capability `notebook.read-page`): `notebook.read` takes two optional inputs, `offset` (an integer from 0 to 100000, default 0) and `limit` (an integer from 1 to 100, default 100), and returns the page `[offset, offset + limit)` of the entries in the order above (urgent first, then the most recent; the order is the same from one page to the next) **plus**, whatever the page, every urgent entry and the text of **every pending observation** (so the « Pending » tab is right beyond 100 observations, and a search can cover the whole notebook). `truncated` and `notReturned` say what is still missing. Without the inputs the answer is the one from before, except that the pending observations beyond the 100th now have their text. A value out of bounds, or a field other than these two, is refused (the verb is strict: the host checks the schema before the channel does). The poster sends the inputs only to a host that announces `notebook.read-page`; a host without it keeps its answer from before, and the console then shows the first 100 observations with no gesture to follow.

The read also gives the second floor (T-128), every field optional for an orchestrator from before: `subjects` (urgent first, then by importance `high`, `medium`, `low`, then by how many times seen, then the most recent; at most 200, `subjectsNotReturned` says how many were left out), each `{id, title, kind, files, text, importance, urgent, state, observations, at, event}` (`state`: `open`, `retained`, `dismissed`; the number of times seen is the length of `observations`); `pending`, the identifiers of the observations no consolidation has read yet (their text is in `entries`; its length is their number); `setAside`, what a consolidation set aside, each `{observation, reason, ref, at, event}` (`reason`: `fixed`, `covered` with the ticket or the brief in `ref`, `vague`; at most 500, `setAsideNotReturned`); and `consolidation`, `{requested, running, failures, stopped, blocked}`: `requested` without `running` means the request waits for a free executor, and `stopped` that two consolidations in a row failed, so none starts alone any more (« Consolidate now » starts one again). `blocked` (T-137, optional: an orchestrator from before does not give it; `null` when nothing blocks) is a closed code saying why a consolidation that is due cannot start, and is given only while an observation waits: `instruction-too-large` (even the most reduced instruction does not fit the host's bound), `notebook-too-large` (more than 200 subjects, or the subjects already hold 2 000 observations: the host's bounds) or `no-repository` (no ticket names a repository). It is the answer of the last attempt, retried every five minutes; a request that merely waits for an executor has no code. No capability announces it: a console that does not know the field ignores it. The importance sorts and does nothing else: it starts no work and the urgency does not depend on it. The console's **Carnet** page ([console](console.md)) filters, searches and sorts these on the workstation, on what the read gave, and cleans every text of them (control and invisible characters) in its engine before drawing it.

`notebook.consolidate` takes `{}` and answers `{pending, running, already}`. It is « Consolidate now », announced by the `notebook.consolidate` capability, on the human's channel only (the Pilot has no such verb). It starts nothing by itself: the request is kept, and the orchestrator gives the consolidation mission to the first free executor, ahead of every other rank, at its next turn (one runs at a time: if one is running the request waits for it; with no free executor it waits and the read says so). The console sends it from « Consolider maintenant ». It is refused (`refused`) when no observation is waiting. Alone, a consolidation starts when at least five observations are pending, nothing else waits for an executor (it is the last rank), and one observation is new since the last one; a failure or a refused result leaves the notebook as it was, and two failures in a row stop the start alone. A consolidation whose session no longer advances is cut like an ordinary mission's, with the same delays (gone at once; finished or idle without a result after the grace of an unreturned mission, 2 minutes; in error or blocked on its screen after the first error delay, 2 minutes; working without finishing for 90 minutes): the executor goes back to the queue, the notebook is unchanged and one failure is counted, once, after the release (a release that failed counts nothing and is retried). An event replayed after a missed release counts nothing more, and a result already written (recognised by its event on the subjects or the set-aside observations) is not refused again. Its clones are detached and hold no commit, so cutting it loses nothing. A consolidation always starts, whatever the size of the notebook: what the instruction cannot carry is reduced by a fixed rule, a cut made by the program and never by an agent, in this order (the mission is told what was reduced): a retained or dismissed subject by its identifier and title only; the oldest open subjects, one by one, with their text cut to 300 characters (given back as shown, such a subject keeps its full text); the indexes of tickets and briefs cut down to what concerns the pending observations, then to identifier and title, then left out; then fewer pending observations, the urgent ones always first, then the oldest. The result is still checked in full, by the host and by the orchestrator, against the notebook as it is, not against the instruction.

### The QA's captures (`captures` of `ticket.read`, and `capture.read`)

The images a QA deposits with its dossier (T-181; the host keeps them outside git, [Executors](executors.md)) are read in two steps, announced by the capability `ticket.captures` of `hello`.

- **The field.** `ticket.read` gets an optional field `captures`: `null` when no QA round kept anything for the ticket, else the last round's folder `{round, at, items, refused, none}`. Each item is `{id, format, caption, subtask, bytes, width, height}`: `id` is the 24 hexadecimal characters the host drew (never a name or a path an agent wrote), `format` is `png` or `jpeg`, `subtask` is a sub-task of the ticket or `null`, `bytes` is at most 1 MiB and `width` and `height` are read from the image header. `refused` lists the images the host refused, each `{label, reason}`. `none` is `null` when there are images, else `{reason, note}` with `reason` one of `no-interface`, `no-tool`, `failed` or `not-given` (the QA said nothing): a folder without image always says why. The field is **optional**: a console from before ignores it, and a host from before does not send it (a console reads that as « the host does not give the captures yet »; it never guesses an old host from a code or a missing verb). The caption, the labels, the reason and the note are an agent's texts, already cleaned and bounded by the host; the console cleans them again and shows them as data, never as a label or a gesture.
- **The verb.** `capture.read {id, capture}` answers `{id, format, bytes, width, height, data}`: one image of the **last** folder by its identifier, `data` in base64. The identifier has a closed form (24 lower-case hexadecimal characters), checked by the schema before the host looks at anything: it picks a file the host named itself, it is never a path. The image is never decoded, resized or read for its metadata; it is bounded by the guard's weight (1 MiB, 1.4 MiB in base64: under the 2 MiB of a request line) and checked again before it is read. Codes: `capture-unknown` (no such image in the last folder, or a link where the file should be), `capture-too-large` (the kept file weighs more than the guard's bound: the channel does not carry it), `capture-erased` (the ticket is finished or cancelled and the host has erased its images, seven days after it first saw the ticket so), and the usual `usage`, `not-found`, `refused`, `timeout`, `internal`.
- **The mockup and the mark "screen not looked at" (T-232, capability `ticket.screens`).** Two optional fields, announced together; a host without the capability sends neither, and a console that does not know them reads the answer as before (the fields are optional and the decoder keeps unknown ones). An item may carry `mockup`: the file name of the brief's mockup the capture aims at. The QA writes it in `captures.json` (`{captures: [{file, caption, subtask?, mockup?}]}`); the host keeps it only when it is a plain file name equal to the name of one of the ticket's brief files (the links of the ticket in the brief store), at most 100 characters of letters, digits, space, dot, dash and underscore, without a leading dot. A path, a link, an unknown name or anything that is not text is ignored: the capture stays, without a mockup; an old `captures.json` without the field passes as before. The mark is `screenUnseen: true`, a field of `ticket.read` and of each line of `tickets.list` (absent otherwise): the host sets it when the stack **changes a screen** (a file of the diff against the base is under a folder of the repository's `screens` setting, [the project](project.md#the-screens-of-a-repository-t-232)) and the QA's last folder keeps no image (whatever `none` reason the QA gave: `no-tool` and `failed` are the honest ones, `not-given` is a QA that said nothing). It is never set when the diff touches no screen, never from a report's or a note's text, and it goes with the folder: the next round that takes the captures clears it. For such a diff the host refuses a QA whose `none` is `no-interface`, images listed or not (`done` is answered with the refusal; the QA reports again with captures, or with `no-tool` or `failed`); a diff the host cannot read refuses and marks nothing. The limit of 12 images a folder is unchanged.
- **Who reads.** The human's channel only (the SSH connection of the machine): the executors' API has no op that reads or lists the images (an executor on a QA mission only deposits, one image per request), and neither the control, the orchestrator nor the Pilot is asked anything: the host answers from its own files.
- **The console** keeps what it received in a cache of its machine, one file per image named after its identifier, bounded in number and weight and erased with the ticket ([the console](console.md#the-qas-captures)).

### `forge briefs` (`briefs.list`)

`data`: the brief sets of the host, by name, as values. The size is in bytes
and the date is ISO 8601, the screen formats them; `pilot` is the number of
files the Pilot wrote in the set that have not been pulled.

```json
{"sets": [{"set": "shop", "files": 12, "bytes": 482130, "modified": "2026-12-01T10:00:00.000Z", "pilot": 1}]}
```

Each set carries `actions` (T-160, optional: an older host does not send it): `[{"verb": "briefs.remove", "params": {"set": "shop"}}]`,
empty for the set Le Studio keeps in step (the host refuses to remove it). The host still reads the tickets under way at the removal.

`forge briefs --host` prints these values. A host older than this verb answers
`unknown-verb`; the client says it as `host-outdated` (`forge update --host <name>`).
Nothing is written and no agent is forwarded.

The state of each brief (`forge briefs`, below the sets): the client reads the version and file hashes of
each brief by the verb `briefs.versions` (T-160) when `hello` lists it with the capability `briefs.protocol`, and by
`forge-host team briefs-versions <set>` over SSH otherwise (the push and the pull, whose archives are not requests of
the protocol, stay on SSH), and joins them with what it recorded of its last push or pull. A host without that command (before versions) tells no state of
its side, and a push to it is refused with the remedy `forge update`; a client
before versions pushing to a host with them is refused by the host too
(`briefs-receive` is no longer taken): neither replaces a set it cannot see.

### Removing a brief, acknowledging a pull, reading the versions (`briefs.remove`, `briefs.sent`, `briefs.versions`)

T-160, capability `briefs.protocol` of `hello` (and the verbs in its `verbs`). Each does what its host command does, with the
same checks and bounds: `briefs.remove` `{set, brief?}` is `forge-host team briefs-remove` (`forge briefs remove`; the
yes is asked on the machine, before the verb), `briefs.sent` `{set, files: [{path, hash}]}` is `briefs-sent` (the last
step of `forge briefs pull`), `briefs.versions` `{set}` is `briefs-versions` (`{entries: {<brief>: {version, files}}}`;
a set that is not there has none).

- The names come from the machine: `set` is checked by `isSetName` and `brief` by `isBriefPath` (a file or a folder at the root of
  a set, never a deeper path) by the schema, and again by the host, which never uses either as a path before.
- `briefs.remove` refuses (`refused`) the set Le Studio keeps in step, a set a ticket under way comes from, and any set whose
  tickets it cannot read (nothing removed); `not-found` for a set or a brief that is not there; it renames under the briefs
  lock, raises a removed brief's number and drops its Pilot marks. Its answer: `{set, brief?, removed, tickets}`.
- `briefs.sent`: at most 5000 lines (`BRIEF_BOUNDS.files`), each a path of the set and a sha256, nothing else; and a request of the
  protocol holds 2 MiB. The machine takes the command instead when the acknowledgement would not fit. `not-found` for a set that
  is not there; the answer is `{set, files}`, the number of lines taken.
- Sending a set (`briefs-push`) and bringing it back (`briefs-send`) are not verbs: an archive of up to 200 MiB does not fit a
  request. They stay on SSH, with the same bounds.
- A machine uses a verb only when `hello` lists it with the capability; otherwise (an older host, or a host that does not
  answer `hello`) it runs the host command as before.

### Writing the columns of a brief (`briefs.columns`)

Capability `briefs.columns` of `hello`. `{set, path, values, expect?}`, a write (`forge briefs set-columns`): column values of a brief
filed in a database of Le Studio. `values` is a JSON object of 1 to 200 columns, 64 KiB at most, `null` to clear one; the
Studio judges what they mean. `expect` is the revision of the values the human read (`studio-properties-revision`): any other
in the Studio is `refused`, and nothing is written.

- The host refuses (`refused`) any set but the one Le Studio keeps in step, and hands the request to the orchestrator by the
  reserved channel (`brief-columns`): the Pilot's channel and the containers' API have no such verb.
- The answer: `{set, path, columns, ignored, reread, replaced}`. `columns` are the names the Studio took, `ignored` the
  automatic ones, which it does not write (a rollup is among `columns`, since the Studio answers with its computed value: it
  is not written either). `replaced` lists `{column, value}`, each value that was there and is gone, whole (a relation as JSON, line breaks kept), 64,000 characters at most;
  empty when nothing was lost. `reread` is true when the values had changed since the last sync.
- `refused`: values the Studio refuses (the message names each column, its reason, and the columns there are), a document
  that is in no database, a quota, or values that kept changing: nothing is written, nothing is sent again later.
  `not-found`: a file the sync does not hold yet, or a document gone from the Studio. `connector`: the answer to the write was
  lost, so the values may be written; sending the same request again writes the same values.
- A host without the capability has no other way: the command says so and sends nothing.

### A brief draft (`drafts.list`, `drafts.read`, `drafts.deposit`, `drafts.delete`)

Capability `briefs.drafts` of `hello` (T-262.3). Four verbs, by the human's channel only: the Pilot writes a draft by its own verbs (`write-draft`, `ask-draft`, `finish-draft`), and no agent, container or orchestrator verb deposits, reads or deletes one. A host without the capability has none of the four: a screen calls nothing and says the host is too old; it never infers it from an error text. A draft is not a brief: it lives under `.forge/drafts/<id>/` of the host's briefs folder and no list of briefs counts it. The text is an agent's: shown, never run. The contract is optional for the connector: `connector: none`.

- `drafts.list` `{}` (a read): `{drafts: [{id, title, state, revision, createdAt, updatedAt, idleSeconds, attachments}]}`, the most recently written first; no text. `idleSeconds` is the time since the last write, on the host's clock; `attachments` is a count (always 0 for now). A draft is never removed by age. `refused`: a draft file is damaged (the message says which).
- `drafts.read` `{id}` (a read): `{draft: {id, title, state, revision, createdAt, updatedAt, idleSeconds, text, attachments: []}}`. `id` is the identifier the host drew (a UUID: any other form is `usage`). `not-found`: no such draft.
- `drafts.deposit` `{id, revision, set?}` (a write): the revision the human read; `set` defaults to `briefs`. Answers `{outcome: "deposited", set, brief, version, replayed, draftKept}` (`replayed`: the brief was already written with the same text, only the draft was removed, `version` is then 0; `draftKept`: the Pilot rewrote the draft during the deposit, it stays) or, with no error code, `{outcome: "stale", draft}` when the revision moved: nothing is written and `draft` is the version to show. `refused`: an entry of the same name with another text exists (never overwritten), or the text no longer passes the checks; the message says what to do. `not-found`: no such draft.
- `drafts.delete` `{id, confirm?}` (a write, two steps): without `confirm`, a read: `{id, confirmed: false, already: false, effect, draft}` says what goes and changes nothing; with `confirm: true`, it deletes: `{confirmed: true, already, effect, draft: null}`. Sent again, it deletes once (`already: true`). A draft that cannot be read can still be deleted. `not-found`: the first step on a draft that is not there.

### « Create the tickets » of a deposited brief (`briefs.request-tickets`, `briefs.requests`, `briefs.request-withdraw`, `briefs.options-set`)

Capability `briefs.requests` of `hello` (T-214). Four verbs, by the human's channel only (no agent, no container, no deposit reaches them): a
read never sends a request, a request leaves only by `briefs.request-tickets`. A host without the capability has none of the four: a screen
calls nothing and says the host is too old. The contract is optional for the connector: `connector: none`.

- `briefs.request-tickets` `{set, entry, note?}` (a write): `entry` is a brief at the root of the set (the rule of `briefs.remove`). The host checks
  the name again (`isBriefName`), refuses (`not-found`) a brief it does not hold, refuses (`refused`) a brief that already has tickets (read from the
  control, every status, a ticket that cites the entry or a file under it) and a brief whose request waits or is under way. It then writes **the
  fixed line itself** and puts it in the Pilot's queue of lines (see [The other lines of forge](#the-other-lines-of-forge-t-1613)), on one line:
  `[forge] brief <set>/<name>: the human asks you to create the tickets of this brief, by a gesture of the console; read the brief and its attachments`,
  and, when there is a note, `. human note: <note>`. The note is the human's, and the only text that is not the host's: cleaned (control characters and
  line breaks become spaces, `<`, `>`, backticks and square brackets are dropped, spaces are folded) and **refused** with `usage`, never cut, above 300
  characters; `note` is at most 1200 characters before cleaning. No text of a brief, of a ticket or of the host is in the line. Answer
  `{set, entry, state: "queued", rank}`.
- The host keeps a small **record** of each request (`brief-requests.json` in the API's data folder, mode 600): set, entry, time of the send, the cleaned
  note, the line, and the time the line was typed. At most 200 records (the oldest gives way), one per brief (a new request replaces a finished one); a
  record that is not waiting in the queue goes after 24 hours. The record is the only link from a request to its brief: neither the Pilot's queue (tickets
  only) nor the queue of lines (text only) has one.
- `briefs.requests` `{}` (a read): `{requests: [{set, entry, at, note, state, rank?, waits?, ticket?, told?}]}`. `state` is `queued` (the line waits for
  the Pilot to be at rest; `rank` 1 is the next line; `waits` says what it waits for: `ticket`, the preparation of a ticket that waits for the Pilot, named in
  `ticket`, which goes before every line; `notices`, other lines before it; `pilot`, the Pilot busy), `running` (the line is typed, `told` says when; the
  Pilot reads the brief) or `done` (the Pilot is back at rest, 60 seconds after the line, or the line left the queue without being typed). The host does not
  know what the Pilot answered: a `done` request whose brief still shows no ticket is « no ticket created » for the screen. The record is removed when the
  control shows tickets that cite the brief (the screen then reads the tickets, `briefs.tickets`). Nothing is read from the session unless a line was typed.
- `briefs.request-withdraw` `{set, entry}` (a write): the host rebuilds the line from the record, checks it still waits in the queue, takes it out and removes
  the record: `{set, entry, withdrawn: true}`. A line already typed (or gone) answers `stale` (« already begun »), no record `not-found`.
- `briefs.options-set` `{set, entry, options}` (a write): `options` is some of `approve-spec`, `approve-plan`, `launch`, each once (the closed list; an empty
  list unticks them). The host writes them as `forge briefs push` does (`writeBriefOptions`), bound to the hash of the entry as it is now, under the name of
  the human's channel: one more version of the brief zeroes them (T-145), and `create-tickets` puts them on the tickets of its call once (T-139). It refuses
  (`refused`) a brief that has tickets: its options are then the tickets' own. The options reach the tickets by this link between the brief and its version,
  not by the request.

### The citations of a brief set (`briefs.citations`)

Capability `briefs.citations` of `hello` (T-215.1). One verb, a read: nothing is written, kept or sent, and every call computes again. A host
without the capability has no such verb: a screen ranks no brief as a reference and says why. The contract is optional for the connector: `connector: none`.

- `briefs.citations` `{set}`: which **entries** of the set other entries of the same set cite by their file name. An entry is a file at the root of the
  set, or a folder of the root (its name with the trailing slash, `design/`); the files of a folder belong to its entry. Unknown set: `not-found`.
- What counts: the **exact name** of an entry found whole in the text of another entry (not inside a longer name: `ref.md` is not in `xref.md`,
  `ref.md.bak` or `/ref.md`; a full stop that ends a sentence is not part of the name). A folder counts when `name/` is found. An entry does not cite
  itself. Nothing else counts: the text is data, never a pattern, a path or a command, and a name found opens only that brief's page. The host searches
  a trie built from the list of entries, in one pass over each text the set already shows in `brief.read` (a link is not followed; a file that is not
  UTF-8 text cites nobody).
- Answer `{set, computed: true, cited: [{entry, by, count}], skipped}`, `cited` sorted by entry. `by` is the sorted names of the citing entries, 50 at
  most; `count` is their real number. Every name is checked against the list of entries: no text of a brief leaves the host. `skipped` is the number of
  files above 256 KiB, which are not read (they can be cited, they cite nobody).
- Hard bounds, never a partial answer: more than 500 entries (`entries`), 2000 files (`files`), 8 MiB of text read in all (`bytes`), or 100 million
  steps of search (`work`) answer `{set, computed: false, reason}`. A screen then says the references are not computed and ranks no brief as one.
- Cost: about 0.2 s for a set of two hundred briefs of 25 KiB each on the machine the test runs on (its budget is 1 s); the reading is the same one
  `brief.read` does, without the hash of each file.

### `forge briefs entries <set>` (no verb of its own)

The entries of a set and where each stands are not a verb: the client reads
`brief.read` (the set's files) and `tickets.list` (each ticket's `briefs`) and
joins them by one rule, shared with the console (see [Working with
briefs](briefs.md#what-a-brief-is-in-a-set)). Nothing is added to the protocol,
so a console or a CLI newer than the host works on an older one: when the
tickets do not carry `briefs`, no state is told (never "no ticket"), and the
sets show as before.

### `forge project --json` (`project.read`)

`data`: the project as the host has it, from the same reading as
`forge team project-read`, without what a screen has no use for.

```json
{"project": {"repositories": {"web": {"repo": "acme/widgets", "deployKey": false, "base": null, "contributor": false}},
             "executors": {"count": 1, "memory": "4GiB", "kind": "container", "disk": null, "packages": []},
             "control": {"memory": "2GiB"}},
 "vm": false,
 "host": {"memoryBytes": 17179869184, "cpus": 4, "reserveBytes": 671088640, "rootDisk": "50GiB"},
 "bases": {"web": "main"},
 "read": {"web": true},
 "studio": null,
 "settings": {"repositories": {"web": {"lfs": false, "specDir": null}},
              "executors": {"strict": false, "egressExceptions": 0},
              "tickets": {"connector": "markdown", "prefix": "T", "gitIdentity": null},
              "briefs": {"dir": "~/.local/share/agent-forge/briefs"}}}
```

- `project`: `null` when the host has none (the verb answers without a
  project). A repository's `repo`, `deployKey` (a boolean: a key is declared,
  never the key, its public half or its path), `base` (the configured one,
  `null` for the default branch) and `contributor` (a boolean: the repository is in
  [contributor mode](contributor.md); optional, absent from a host older than the capability
  `contributor.setting`, read as false) and `ci` (`{command, timeoutSeconds}`, the command the repository's CI runs
  and its time in seconds, see [the project](project.md#the-ci-command); optional, absent when the repository has none or
  from a host older than the capability `project.ci`; the command is one line of at most 1000 bytes, the time 1 to 7200); `executors.count`, `memory`, `kind`, `disk`
  and `packages`; `control.memory`. A size is `null` when the profile's limit
  applies. A host older than VM executors gives no `kind`, `disk` or `packages`: a project of containers.
- `vm`: whether the host can start a VM executor (Incus's QEMU driver and
  `/dev/kvm`), probed at each read.
- `host`: the host's memory and CPUs, and what it keeps for itself
  (`reserveBytes`, the sum of its reserved slices), and `rootDisk`, the disk of the profile
  (`limits.rootDisk`), which a VM gets when the project sets none. A host older than this field
  does not give it: the guide then shows no figure for the profile's disk.
- `bases`: each repository's base branch, the configured or the recorded one,
  `null` when none is known yet.
- `read`: whether the host has read each repository once (its origin mirror
  exists). The host does not connect to GitHub to say it.
- `studio`: the Studio bridge (`origin`, `backlog`, `epic`, `repository`, and `organisation`, the slug of its token's organisation, when it names one), `null`
  without one; never the token file's path.
- `settings` (optional, announced by the capability `project.settings`; a host without it gives none, and a screen omits those
  lines rather than inventing a value), the project's settings, each field named one by one:
  `repositories.<name>` `{lfs, specDir}` (Git LFS, and the folder of the repository where `forge ship` copies the spec, `null`
  for none); `executors` `{strict, egressExceptions}` (the strict mode, and **the number** of domains the project adds to the
  closed egress list, never the list); `tickets` `{connector, prefix, gitIdentity}` (`connector` is `markdown`, `studio` or
  `adapter`, never the adapter's command or credential; `gitIdentity` is `{name, email}` or `null`); `briefs` `{dir, studio?}`
  (where the briefs come from: the host's folder, and, when the Studio's folder is kept in step, its `{folder, set}`).
  Never a token, a key, a path to either, or an egress entry. The last result of a repository's CI, the state of the
  Studio synchronisation and the date the preparation script was sent are not kept by the host: they are not in the answer.

Left out of the verb, which `forge team project-read` still gives the guide:
`version`, `kept` (the other keys of the project) and `publicKeys` (the public
half of the deploy keys the host created). The verb is a read, forwards no
agent and starts no connection.

### `project.ci-write`: the CI of one repository

The one write of the project that goes through the protocol (T-206.1, announced by the capability `project.ci-write`; the
capability `project.ci` says the field, not this verb, so a screen checks the new name). It sets or removes the CI command of
**one** repository, for the Project page of the console.

`params`: `{"repository": "web", "ci": {"command": "pnpm test", "timeoutSeconds": 900} | null, "from": {...} | null}`, nothing else.
`ci` is the new setting (`timeoutSeconds` is optional and defaults to 1800), `null` removes it. `from` is the CI the screen read
(`null`: none): the host writes only on what the maintainer saw.

`data`: `{"repository": "web", "ci": {"command", "timeoutSeconds"} | null}`, the CI read back from the host's config.

Refusals, each before anything is written:
- `usage`: the command is not one line of at most 1000 bytes without a control character (`isCiCommand`), or the time is not a
  whole number of seconds from 1 to 7200 (`isCiTimeout`). The host checks it, whatever the screen did.
- `not-found`: the repository is not one the host's config declares (it is read again at each call).
- `stale`: the CI of the repository is no longer `from` (someone ran `forge project` in between); the screen reads again.

It goes through the same function as `forge team project-write` with `ci` the only field changed: no deploy key is read, created
or written (the answer never carries one), and neither the other repositories, their bases, nor the executors move. It is on the
human's channel (SSH, `forge-host rpc`) only: no container's socket, neither the Pilot's nor the orchestrator's channel has it.
A host that does not list it in `hello`'s `verbs` answers `unknown-verb`, and nothing is written.

`forge team project-waits` reads the same shape on its standard input and writes
nothing: its line is `{"version": 1, "waits": ["WAITING: …"]}`, one line per
VM the host would make wait for memory (a container never waits), from the instances in place
(`[]` when all fits, or when the host has no project yet). `forge project`
prints them before asking to write; a host that does not know the verb gives
no preview.

`forge team project-write` reads the same shape on its standard input, a
`deployKey` being `true` (keep it), `false` (none) or `"create"` (create it
on the host); `kind`, `disk` and `packages` left out stay as they are on the
host, and `"kind": "container"` takes the disk and the packages out; a repository's `ci` left out stays as it is, `null` removes it,
`{command, timeoutSeconds}` sets it (`timeoutSeconds` defaults to 1800; announced by the capability `project.ci`); its line adds `"publicKeys"`, the public half of each key
created. `forge team repo-check <repository>…` checks each repository named,
in one call, and prints
`{"version": 1, "repositories": {"web": {"readable": true, "base": "main", "error": null}}}`.
For a repository pushed by your machine (see below) it reads nothing from GitHub: it answers from the
mirror the host has.

### `forge team receive` (level 2: a mirror pushed by your machine)

A repository without a deploy key can have its origin mirror pushed by your machine, which reads GitHub
with its own `gh` credential: the host receives git objects only and keeps no credential. The host verbs,
each named by a repository of the project and never by a path:

- `forge team receive init <repository>` creates the empty mirror, with the origin the host expects to
  read there, and notes the repository as pushed by your machine. Refused for a repository with a deploy
  key (level 1) and for one with `lfs` (a push of git carries no LFS object: it stays at levels 1 and 3).
  It prints `{"version": 1, "repository": "web", "mirror": "created"}` (`"kept"` when it was there). It also
  drops the `agent` and `agent/*` references a mirror kept from level 3, which a push cannot remove.
- `forge team receive pack <repository>` is what `git push --receive-pack` runs over SSH (git adds a path,
  which is ignored). It receives branches and tags of the remote repository, deletions included, and
  refuses every other reference, the branch `agent` and every `refs/heads/agent/*` (your machine leaves them out too); no hook of the mirror runs and the
  objects received are checked (`fsckObjects`), as the agents' mirror does.
- `forge team receive default <repository>` reads the remote's default branch on stdin (nothing for a
  repository with no commit), points the mirror's `HEAD` at it and records it as the base, where the host
  would otherwise ask GitHub. It prints `{"version": 1, "repository": "web", "base": "main"}`.
- `forge team receive end <repository>` drops the note: the repository goes back to level 1 or 3. Your machine
  calls it when `gh` is missing or logged out, or the clone is lost; not when GitHub is merely out of reach (a network
  cut, a timeout): the note stays and the repository is said late until the next pass.

Once noted, the host tries nothing for that repository: `forge team sync`, the converge and
`forge project`'s check neither read GitHub nor ask for the agent. `forge team repositories` says it, per
repository, with `"lfs"`, `"pushed": true|false` and `"pushedAt"` (the date of the last push the host received, or
`null`; a push counts only if the mirror accepted a reference or was already up to date, since `receive-pack` exits 0 even
when it refused every reference); all three are optional for a reader that does not know them. A note stops counting when the
repository gets a deploy key or `lfs`: the host then deletes it, so removing the key later does not bring
back the old dates (run `init` again). The note file (`pushed.json`) is updated under a lock, so
concurrent pushes lose no date.

`pack` puts **no size limit** on a push it receives: the host bounds neither the size of the pack nor the time it
takes. The bound is the disk of the host and the mirror's `fsckObjects` check; a push
that is too large is stopped by the machine that sends it (or fills the host's disk), not by the host.

### Not restarting the Pilot (`pilot.restart-drop`)

`pilot.restart-drop` (write, `{}`, answers `{ dropped }`) removes the note "the Pilot is to restart" and nothing else: the session is not touched and keeps its old instructions, and the host's last fresh start stays readable. `dropped` is false when there was no note. It is a verb of the human's protocol only, announced by the host capability `pilot.restart-note`: no verb of the control or of an executor writes or removes the note, and the folder that holds it is mounted in no container. A console offers it only when the host announces the capability.

### The Pilot's opening and the mirrors (`pilot.open`, `forge pilot <ticket>`)

Opening a ticket brings the origin mirrors up to date by level before the Pilot starts: your machine pushes the
level 2 repositories (`forge team receive`, no agent), the host reads the level 1 ones with their deploy key, and
your SSH agent is forwarded (the verb is marked `forwardAgent`) only when a repository has no other way (level 3).
A repository that cannot be brought up to date no longer refuses the opening: the answer's
`warnings` gets `{"code": "pilot-mirror-stale", "message": "web is not up to date: <why>; last refreshed <ISO date | never>"}`
for each one (an optional code: a reader that does not know it shows the message as any other warning). The opening is
refused (`refused`) only for a repository with no mirror at all: none on the host, or a level 2 repository of which
nothing was ever pushed. The date comes from the mirror's last read of GitHub or, for a level 2 repository, the last push
the host received.

### `hello` (what the host says of itself)

`data`: the protocol version, the commit the host runs, its verbs and, since the
capabilities, two optional fields. It reads nothing of the project and keeps the
access rules of every verb: the list describes, it grants nothing, and each
request is still validated and authorised as before.

```json
{"protocol": 1, "commit": "1a2b3c4d5e6f", "verbs": ["hello", "status", "tickets.list"],
 "capabilities": ["orchestrator.socket", "studio.write"], "commitDate": "2026-12-17T09:30:00+01:00"}
```

- `capabilities`: short, stable names (`domain.subject`, lower case), one for
  each novelty a machine may need to know before it sends: a new field of a
  verb, a new verb, a behaviour, or a command of the host outside the protocol
  (`forge-host team studio-write`, the capability `studio.write`, as long as the command
  exists; `forge-host team relay-key`, the capability `contributor.relay-key`, the App's key on stdin; `forge-host team contributor`, the capability `contributor.setting`, the per-repository setting: `{"action":"on"|"off","repository":"<name>"}` or `{"action":"remove"}` on stdin, one line `{version:1, changed, contributor, repository, ready?, refusals?, blocked?}` (or `{version:1, removed:true, repositories}`), and `contributor` in `project-read`, `repositories` and `team status --json` (`contributor: [<names>]`, absent when none); the verbs `contributor.state`, `contributor.link`, `contributor.key`, `contributor.check`, `contributor.set` and `contributor.remove`, each with the capability of its own name; `forge-host team relay-ready`, the capability `contributor.relay-ready`, the readiness question: `{"repository","branch"?,"appId"?}` on stdin, one line `{version:1, ready, repository, branch, refusals:[{code, detail?, cause, remedy}]}`; the capability `project.ci`, the optional `ci` of a repository in `project-read`, `project.read` and `project-write`; the capability `project.ci-write`, the verb `project.ci-write`; the capability `project.settings`, the optional `settings` of `project-read` and `project.read`; `forge-host team shipped <ticket>`, the capability `git.align`: besides the former JSON array of `{subtask, url}`, stdin may be `{"prs":[…], "alignments":[{"repository", "branch":"agent/<sub-task>", "pairs":[["<team commit id>", "<signed commit id>"], …]}]}`, the one-for-one list of each branch `forge ship` re-signed, bottom first, at most 100 pairs a branch; the control keeps each list in the ticket (a note `[forge align] list: <repository> <branch> <n>`, then one `<team> <signed>` line per pair) and, at its next pass, asks the host to take the signed commits back, see [Tickets](tickets.md#ship); a host without the capability gets the array alone, and `forge ship` says the team keeps its own commits; `forge-host team chain-ticket <ticket> on|off [confirm]`, the capability `ticket.chain`, the human's "chain" option of a ticket: it reads and, with `confirm`, does; one line `{ok, already, confirmed, chain, waits, effect: "starts-now"|"starts-at-qa"|"waits"|"none", price: "replaced-on-review"|null, phase}`; `chain` (`{by, at}` or `null`, optional) is read in `tickets.list` lines and in `ticket.read`, and means the option is set; `forge-host team relaunch-ticket <ticket>`, the capability `ticket.relaunch` (T-155), the instruction on stdin: one line `{ok, already, fixes: [<sub-task>…], phase, wake}`, the channel verb `relaunch-ticket` being in the human's set only; the capability `qa.last-try`, the optional `lastTry` mark of a QA mission, with which the host accepts on a ko the pieces of an ok; the capability `qa.security-mark`, the optional `security` boolean of a defect and of a review finding; `forge-host team pause-ticket <ticket>` and `resume-ticket <ticket>`, the capability `ticket.pause`, the human's pause of a whole ticket: one line `{ok, already, parked: {by, at}|null, stopped: [{executor, subtask, mission}], phase, pilot: "told"|"not told"|null}` (since T-151 the verbs `ticket.pause` and `ticket.resume` take the same path, under the same capability: a client that finds them in `hello`'s `verbs` uses them); `parked` is read in `tickets.list` lines and in `ticket.read`; `launch` answers `resumed` (true when it lifted a pause) and `pass-ticket` answers `resumes`; the capability `ticket.change`, the change of a ticket that has started: the verb `ticket.request-change` accepted at any stage after the launch (the ticket's transitions held, no mission stopped), the verb `ticket.withdraw-change` (reserved channel op `withdraw-change`), and the optional field `changing` of `tickets.list` lines and `ticket.read`; the capability `ticket.plan-fates`, `ticket.approve` after the launch with `discard` and `confirm`, and the optional `subtask` and `fate` of the items of a plan version; `forge-host team pass-ticket <ticket> on|off [confirm]`, the capability `ticket.pass`, the human's "pass now": it reads and, with `confirm`, does; one line `{ok, already, confirmed, pass, effect: "free-executor"|"interrupts"|"waits"|"running"|"nothing", interrupts: {ticket, subtask, mission}|null, phase}`; `pass` (`{by, at, interrupted?}` or `null`, optional) is read in `tickets.list` lines and in `ticket.read`, and means the mark is set, `interrupted` being the mission the gesture stopped for the ticket; `forge-host team merge-ticket`, the capability `ticket.merged`, the human's "this ticket is merged": it reads and, with `confirm`, does, after checking every branch in the host's repository; no verb of the protocol changes); `forge-host team briefs-remove`, `briefs-sent` and `briefs-versions`, the capability `briefs.protocol` (T-160: the verbs `briefs.remove`, `briefs.sent` and `briefs.versions` take the same path); the capability `briefs.dates` (T-196), the optional `modified` of each file of a set in `brief.read`; the capability `briefs.images` (T-197), the optional `image` of a file in `brief.read`; the capability `briefs.citations` (T-215.1), the verb `briefs.citations`; the capability `briefs.requests` (T-214), the verbs `briefs.request-tickets`, `briefs.requests`, `briefs.request-withdraw` and `briefs.options-set`. `forge-host team update-lock take|release|read`, the capability `host.update-lock` (T-241.2): `take` reads `{"station","kind":"update"|"install"}` on stdin and answers one line `{version:1, taken:true, token, lock}` or `{version:1, taken:false, held}` (a lock under way, even from the same computer, is never replaced; one past its lease is); `release` reads `{"token"}` and answers `{version:1, released}`, only the taker's token gives it back; `read` answers `{version:1, lock}`; the lock is also the optional `updateLock` of `status`. It is run over SSH by `forge update` and `forge install --host` before their first gesture on the host and given back at their end; no verb of the protocol, of the containers' API or of the Pilot's channel reaches it, and a host without the capability has no lock: the commands behave as before. Each is declared beside the code that carries it, in a
  `<code>.capabilities.ts` of the host; `hello` assembles the list, and no file
  lists them all. No version number is kept in the repository: the order of two
  versions is read in git.
- `commitDate`: the date of that commit (ISO 8601).
- Both are absent from an older host's answer, and a machine older than this
  change ignores them. A host that gives no capabilities, or that does not know
  `hello`, is treated as having none, never as an error. A capability this
  machine does not know blocks nothing: a command asks only for the ones it needs.

The client reads `hello` once per command and asks one function, "does this host
have this capability?" (`workstation/src/services/host/capability.ts`). When it
does not, the command falls back to the former behaviour and says so, or refuses
with one message: what the host lacks, its commit and date, and `forge update`.
The protocol and its client are critical files: a change to either is read by a human.

### `forge init --json`

```json
{"version": 1, "steps": [{"id": "node", "done": true, "detail": "embedded v24.24.0 in node/bin/node"}, {"id": "tools", "done": true, "detail": "12 present"}, {"id": "machine", "done": false, "detail": "none yet"}]}
```

The steps in order, `node`, `tools`, `machine`, `size`, `install`, `project`,
`team`, `console` (on macOS only), `brief`, each with whether it is done and
what was found. Nothing is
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
the commit the review starts from in that clone: the ticket's base (`origin/<base>`), or, for a ticket that starts from another ticket's branch, the top of that ticket's stack (the merge base of the review, not the repository's base), `headSha`
the commit at the top of its stack, `null` when that branch is not in the
clone (not in the team mirror yet). `unfinished` lists the sub-tasks not done:
while it is not empty, the stack is still moving. A screen that offers
`forge ship` after a review compares these two commits with the ones the
review read. A failed fetch prints nothing on standard output and exits with an error.
`--json` needs a ticket.

## What "waits for the human" means

`awaits`, in `forge tickets --json`, gives it per ticket. In this order of
precedence, the first that holds:

1. `held` is true: a ticket in `human-review` after three failed QAs, or a
   failed QA that named no defect (`heldReason` says which), its defects in the ticket (`awaits`: `review`).
2. A ticket prepared on a screen, by its phase: a question of the Pilot
   waits for an answer (`question`); a version of the spec or of the split
   waits for approval (`spec-approval`, `split-approval`); the spec and the
   split in progress are approved and the ticket waits for the gesture that
   launches it (`launch`).
3. `waiting` is more than 0: a developer's question waits for an answer
   (in the loop of `forge`, on a screen, or through the Pilot; `awaits`: `answer`).
4. `status` is `human-review`: the ticket waits for the human's review
   (`awaits`: `review`).
5. `status` is `pr-review`: its pull requests wait to be merged (`awaits`:
   `merge`).

A ticket you paused ([pause a ticket](tickets.md#pause-a-ticket)) is `you` with the reason `paused`, whatever else it waits for (a question included, since answering does not make it start again); the list above is what a ticket *not* paused waits for. `launch` and `paused` are what you hold back, the other reasons what forge asks of you ([the reasons](stage-and-state.md#the-reasons)).

### Since when

`waitingSince` gives, for the same `awaits`, a time forge wrote, never one a
developer wrote:

- `answer`: when its oldest request without an answer was opened;
- `question`: when the oldest question of the Pilot without an answer was
  asked; `spec-approval`, `split-approval`: when the version to approve
  was written; `launch`: when the split was approved;
- `review`: the time of the last QA verdict that sent it to `human-review`
  (`[forge qa] … to human review`, or `held for the human`);
- `merge`: the time of its shipping, the orchestrator's `[forge ship]` note
  written when `forge ship` moved it to `pr-review`.

A ticket that you hold back (paused, or `launch`) has no `waitingSince`: it is `null`, and the time of a pause is `stateSince`.

The verdict or the note counts only when it is forge's last step on the
ticket (a verdict or a shipping): one from an earlier cycle is not what put
the ticket where it is. `waitingSince` is `null` when `awaits` is, and when
that time was never written: a ticket set to `human-review` or `pr-review`
by hand, or shipped before forge wrote the note.

## Freshness and cost

Nothing is cached: each call reads the ticket base, the host and the brief
store as they are. `forge ticket <id> prs` also calls GitHub, once per pull
request: it counts against the human's API quota. Each call opens one command on the host over the shared SSH
connection, and reads several files of the ticket base: a screen that polls
should not ask more often than every few seconds.

## Cost of a call, and the session

A call costs the same few steps each time: the SSH channel on the alias's shared connection, the shell of the host,
the launcher (`shared/launcher.sh`: the Node check, the dependencies check), Node running `forge-host`, loading
its modules, and, for a verb that asks the orchestrator, either a connection to its socket (a host with the
orchestrator's container, [below](#the-orchestrators-socket-orchestratorsocket)) or, on a host not yet migrated,
`incus exec` into the control container, then the reserved channel's client. One thing shortens it on the host, not visible to a client:

- the launcher keeps Node's compile cache for `forge-host` (`$XDG_CACHE_HOME/agent-forge/node-compile`, or
  `~/.cache/agent-forge/node-compile`, mode 0700, the user's own; a directory it cannot make costs only the cache),
  and `forge-host` loads the code of a verb when that verb is asked (a `hello` loads no ticket code).

**A session** (`forge-host rpc --session`, optional: a host without it answers `Unknown option '--session'` and
exits 1; a client without it never sends it). The console's engine, which stays open as long as the console does ([console](console.md), « The engine that stays open »), keeps one SSH session per host and sends its
reads over it, many at once, instead of one SSH channel and one `forge-host` per read; a write is never sent over
it, and neither is a verb that needs the human's SSH agent (`pilot.open`: it forwards the agent for itself, on a
connection of its own). One request per line on the input, **with an `id`** of 1 to 64 characters, one answer line
per request with the same `id`, in the order they finish. What a session never changes:

- each line is a whole request, validated by its verb's schema and authorized by itself, as a request of its own:
  protocol version, known verb, params, `by`, the project the host has, the verb's budget. Nothing a line says is
  kept for the next one (`by` included);
- it runs as the same user and the same program, with no elevation, and no SSH agent (the client opens it with
  `ForwardAgent no`); a verb that needs the agent, and any write, is refused in it (`refused`): a session serves
  reads only;
- it closes by itself: no request or answer pending for 60 s, 10 minutes after it opened, after 200 requests (the
  201st is refused and ends it), a line longer than a request (answered `usage`, then it ends), or the end of its
  input. At most 16 requests run at once; one more is refused (`refused`), not queued. The client closes first
  (45 s, 9 minutes, 180 requests) so that it never sends a line the host is closing on;
- a request without an `id`, or that is not valid JSON, is refused alone: the session goes on.
- the session's process keeps nothing between reads: the host's alerts come from [the kept result of the host
  monitoring](#the-host-alerts-t-224).
- a read that outlives its budget is answered `timeout` and frees its place (one of the 16), but the work behind it is
  not cancelled: it may still run on the host until it ends, while another request takes the place. A session never
  holds more than 16 answers pending, yet a run of slow reads can leave more than 16 handlers running for a while.
  That costs time and memory, never a right: a session serves reads only, so a late handler writes nothing. The
  session itself ends within 10 minutes, and the process stops with it. A one-shot `forge-host rpc` stops its
  process as soon as it has written a `timeout`.

A client whose session fails (an older host, SSH refused, the session cut with a read pending) sends the read again
as a request of its own and does not try a session on that host for a minute: it costs nothing but the time. A
session counts as one channel of the shared connection (`MaxSessions`), where six reads at once counted six.
A session kept open across `forge update --host` still runs the old program: an answer of it that says `unknown-verb` or
`version`, or whose data does not fit the verb's schema, is not shown as `host-outdated`: the client closes that session
and sends the read again as a request of its own, which starts the new program. Only that answer counts. A session also notices the update itself: it reads the release's
`COMMIT` on each request and, when it is not the one it started with, answers that request with `version` and closes, so the
client opens a new session on the new program. A session already open on a host that runs a program from before this check
keeps its old program until its own end (at most 10 minutes); the update that installs the check is the last one that leaves them.

### Two identical reads at once are one

The console's engine (`workstation/console/engine/rpc.ts`, `call()`) keeps a table of the reads under way, and nothing else: the key is the host,
the verb, the parameters (their keys sorted) and whether the call is the Pilot's. A second identical read asked while the first has not come back
gets the first one's promise and sends no request. The entry goes when the read arrives, answer or error: it is not a cache, so the next read is sent.
Each asker has its own copy of the data and its own error (same message, same `protocol` and `hostMessage`). Only a read is joined: never a gesture,
never a verb that forwards the agent, and never a read the caller asks `fresh` (the engine's `issues.show` takes an optional `fresh`; the stores send it for
the reading they do before a gesture and the one that checks what it did), so that no read started earlier decides a gesture. The table is per process
and is emptied by `forgetEngineState()`. Nothing changes on the host, in the protocol or in `SPACING_MS`.

### The orchestrator's socket (`orchestrator.socket`)

On a host that has the orchestrator's container (`agent-orchestrator`), `forge-host` reads the tickets and sends
the human's gestures straight to the orchestrator's sockets, which the host holds in a folder only the forge user
opens (`human.sock` for the gestures, `pilot.sock` for the reads): no `incus list`, no `incus exec`, no `forge-team`,
no Node per read. What the container answers stays a text:

- one connection and one line per request; the answer is bounded (8 MiB, longer is refused as `control-unreachable`),
  read as JSON and checked against the shape the read expects (a ticket without its `subtasks`, a list without its
  `problems`, is refused the same way); nothing else of the answer leaves the host;
- each request has its own delay (15 s): an orchestrator that does not answer fails that request with
  `control-unreachable` and holds neither the host nor the other requests (each is its own connection). A connection
  closed without a line says so and does not retry: the request may have been carried out;
- a refusal keeps its `code` and its `current`, as before.

A host without the container (installed before it, not yet updated by `forge team up`) has no socket file: it reads the
control by `forge-team` as it always did. The protocol does not change, so a new console works with an old host and an old
console with a new host; the host says `orchestrator.socket` in `hello`, a capability that describes this path and
authorizes nothing. After `forge update`, each open session closes at its next request (see above, « A session kept open ») and
the console opens a new one by itself.

## The reading budget

The budget is for the console only (the terminal's commands keep one call per launch): **300 ms, hot, to read a ticket
and open its page**, from a machine against a remote host. "Hot" means the console is open, its engine has answered
once, and the host's connection is shared. The same 300 ms is the aim for **reading the list**: the script gives its
figure and does not judge it (before the orchestrator had its own container it was 600 to 750 ms, the figure of the table
below). The first read after the console opens may cost up to a second (it opens the session). The script checks the
page; a figure over its budget needs a reason said in the report, not a bigger budget.

**What the page of a ticket cost, and what it aims at** (T-207.1). Measured by the brief on 28 December, against a real host:
`hello` 12 ms, `ticket.read` 0.39 s, `status` 0.42 s, the two together 0.65 s, `tickets.list` 1.9 to 2.4 s, the list read 1.8 s,
and the page of a ticket with the engine open **3.0 to 3.7 s**: `issues.show` read the whole list of open tickets after the
ticket, only to compute the ticket's effective priority. It no longer does: the engine keeps, per host, the last list that
`issues.list` read (with or without `all`; the open tickets give the same effective priority as the whole list), and
`issues.show` takes the priority from it if it is **at most 60 s old** (`SHOWN_LIST_MS`). Without such a list (the engine has
just started, or one process per gesture) the page shows the ticket's own priority at once and **never waits for a list**,
nor starts one in the background; the next read of the page, 6 s later, completes it once the frame's list is in memory.
That memory only serves the display of the effective priority, never a gesture. **The aim: the page of a ticket, engine open,
under 1 s at the median** (`measure.sh <host-alias> --ticket <id> --rounds 5 --rest 0`); it has not been measured since the
change, the maintainer measures it against a real host. What the screen shows is as fresh as before (`ticket.read` and
`status` are read as often, at most 6 s behind the open page).

**To measure it**, on your machine, against your host, with its alias (the shared connection open: `forge connection open`):

```
workstation/console/measure.sh <host-alias> [--ticket <id>] [--rounds 5] [--rest 60] [--json]
```

It reads only: the engine's own read actions (`issues.show`, which is one `ticket.read` and one `status`, what opening a
ticket's page reads, and no `tickets.list`; and `issues.list`), and, on the host, `/proc/stat`. It sends no gesture and writes nothing on the
host; its temporary files are on your machine and are removed at the end. It reads each twice over:

- **cold**: one engine program per read (`engine.sh <action>`), what the console did before its engine stayed open;
- **hot**: the engine that stays open, spoken to through files as the console does; the first read after it started is
  given apart, then `--rounds` more (median, min, max), compared with the 300 ms of the page;
- **split**: each verb alone, over one kept session opened by the engine's own client (`hello`, which runs no program of
  the host's own and so is the floor of a read; `ticket.read`; `status`; `tickets.list`; and the page's two reads
  together), with the median, min and max of each, how many sessions it opened (expected 1) and how many reads left the
  session for an `ssh … -- <command>` program of their own (expected 0: only that counts). Two other programs the client
  runs around a session are not reads and are counted apart, under their own name: `ssh -O check <host>` (the gate's
  look at the shared connection, once each time a session opens, so 1 beside "sessions opened: 1" is normal) and
  `ssh-add -L` (the gate asking whether the agent holds a key that wants a gesture); the opening or closing of the shared
  connection itself is "other connection programs". The protocol gives no time spent on the host: it is the verb's time
  less the `hello` floor;
- **at rest** (`--rest <seconds>`, 0 skips it): the programs the host starts per minute, from the `processes` counter of
  `/proc/stat` over that time, less what the counting itself starts. **Leave the console open on a ticket page, and
  nothing else reading, while it runs**; run it again with the console closed to see the floor. The count is every program
  the host starts, forge's or not: the output gives the host's load per core after the rest, and says when it is busy
  (0.5 or more), because the executors' tests then drown the figure; measure the rest on a quiet host.

Send back the whole output (or `--json`), with the host's load at the time (the executors' tests running or not).

**Reads are not spaced over an open session.** The engine keeps a host's connections one second apart (`HostGate`,
fail2ban counts each SSH connection cut before authentication). That spacing is for starting connections: a read that goes
over the session already open starts none, and waits for nothing. Before T-54.4 it waited anyway, so a page (two reads)
paid at least a second whatever the host did, hot or cold. The first real run (page 1692 ms hot, 1426 ms cold) carried
that wait; the second, after the fix, confirms it (hot page 447 ms).

**The door, between processes.** `HostGate` is memory: it spaces nothing between the engine, `forge hc-via` (Herdr App's
machines) and the commands, which are separate processes. Every `ssh` by the alias (`remote.ts`, the engine's session,
`hc-via`) first asks the shared connection (`ssh -O check`); if it is gone, one process reopens it under the lock, the
others wait (bounded by their own timeout) and reuse it, and a failed open sets the next rung of T-6's ladder
(2, 5, 15, 60 s) in `~/.ssh/forge-cm/<host>.ladder` (0600), read by every process. A caller with no keyboard never opens
a connection that asks for a hardware-key gesture (T-10), and a command at the keyboard is not held by the ladder.
A connection that times out (not a refusal) is told apart by `ssh`'s text: on a public host the line says the firewall
may be blocking this address and to stop retrying.

**What was measured, and the budget is not held yet.** Two runs from the maintainer's machine against a remote host, on
18 December, from the copy of the branch at `013a9d4d`, then at `a28bbe6a`, the shared connection open, ticket T-52. The
host's three executors were working (a fix and two QA runs, most probably tests), so it was busy: load 9.5 then 16.3 on
8 cores (the 17 December reference was 8.7).

| Median (min to max), ms | Run 1 (`013a9d4d`) | Run 2 (`a28bbe6a`, load 16.3) | Budget |
| --- | --- | --- | --- |
| page, cold | 1426 (1401 to 1504) | 920 (889 to 1026) | |
| list, cold | 1139 (1072 to 1644) | 1234 (1094 to 1344) | |
| first read after the engine opens, page / list | 1344 / 1436 | 812 / 653 | up to 1000 |
| page, hot | 1692 (1477 to 1913) | **447** (377 to 595) | 300 |
| list, hot | 1343 (1158 to 1444) | **658** (595 to 1222) | 600 to 750 |

The split of run 2, over one kept session: opening the session and the first `hello` 586 ms; `hello` (the floor of the
machine and the network) 12 ms (11 to 16); `ticket.read` 343 (299 to 615); `status` 292 (263 to 440); `tickets.list` 677
(607 to 1029); the page's two reads together 468 (401 to 823). Sessions opened: 1 (expected 1); requests that left the
session: 0 (expected 0). A bare `ssh` round trip took 30 ms in run 1.

What this says. The engine holds one session and every read goes through it; the floor is 12 ms, so the workstation, the
network and the session cost nothing. What remains (about 330 ms for a ticket, 280 for the state, 665 for the list) is
the host's work, on a host twice as loaded as the reference day: each read still runs `incus list` and an `incus exec`
into the control container to call `forge-team` (the page's `status` also probes each project member). The page is two
reads started together and waits for the slower. **The hot page is over its budget (447 ms against 300) and the script
keeps its OVER verdict; the rest is on the host's side.** It is the object of the next parts of the design: the host's
session speaks to the orchestrator's socket directly, and the orchestrator moves to its own container, so a read starts
no `incus` and no `forge-team`. **The figures above are the "before" of that part**: the "after" are run by the maintainer,
on a migrated host, with this script, and are written beside them when they exist. The page is not yet shown after `ticket.read` alone (the state completed later): it would
gain at most the 125 ms between the two reads (468 against 343), and is left for those parts. The programs-per-minute
count of the first run (0 with the console open, 272 closed) was drowned by the host's own load and is not a figure of
the console's; the second run skipped it (`--rest 0`).

**What the host keeps for `tickets.list`, and what it does not (T-208, T-224).** A `tickets.list` read lists the Incus instances
once and shares that list with the members' state. It computes and reads no host alert any more (see
[the host alerts](#the-host-alerts-t-224); they are in `status`): the 5-second memory of the disk lines is gone. The members' state (a pause set between
two reads shows on the next one), the control's answer and the mirrors are read on every read, and no gesture reads this state to
decide. The verbs, fields and capabilities do not change. The aim for `tickets.list` is under 0.7 s in median, measured by the
maintainer against a real host with `measure.sh` (the split's `tickets.list`); the figures above are from before.

<a id="the-host-alerts-t-224"></a>
**The host alerts (T-224).** The lines about the host (the memory over its limits, an executor's disk or inodes at 90 % or more,
a pause too long) are computed in one place: the host service `forge api serve`, by a timer of its own (60 seconds, the first run at
the service's start, never two at once; a failed run is logged and the service goes on). After each run it writes, in the host's
data folder (`<data>/api/host-alerts.json`, mode 0600 in a 0700 folder, written whole then renamed), the alert lines as they are
rendered and the instant of the run, nothing else (no `df` output, no configuration). Texts and thresholds are those of before.

`status` (`hostAlerts`, T-225.1, capability `status.host-alerts`) and `forge team status` read that file and run no `df`, no `systemctl` and no
instance read for the alerts. `forge team status --quick` reads nothing of it. No mission is assigned on this result: it only informs
the display. When the file is **absent, unreadable, of an unknown version or older than 3 minutes**, the reading puts one line first:
`host monitoring: not read yet …`, `host monitoring: not read for N minutes …` or `host monitoring: its kept result is unreadable …`.
It never answers an empty list for a result it did not read, and the last kept lines of a too old result stay after that line.
The instant of the run is `hostAlerts.computedAt` in `status` and `host alerts computed N s ago` in `forge team status`. `tickets.list` carries none of them (T-225.4): its `problems` holds what comes from the control only,
and the list does not read the kept result.

**The trace of a `tickets.list` read (T-208.2).** Outside the protocol (no verb, field or capability), the host times its own
stages on every `tickets.list` and writes **one line** when the read lasts **1000 ms or more** (`TRACE_THRESHOLD_MS`). The line
holds only stage names, durations in milliseconds and whole numbers, never a ticket id or title, a path, an executor's name or
a piece of configuration:

```
tickets.list trace: total=2312ms control=1500ms mirrors=40ms members=300ms assembly=3ms executors=3 repositories=2 tickets=190 skipped=0
```

- `control`: the whole read of the control container, one figure (what happens in it, its call to `host.status` included, cannot be
  told apart from the host); `mirrors`: the git mirrors' tips; `members`: the instance list and the members' state; `assembly`: building the
  answer. The stages that run one after the other add up to `total` within a few ms.
- `executors` (running), `repositories` (mirrors read) and `tickets` (lines read) are counts; `skipped` is how many slow reads
  wrote no line since the last one, because **at most one line a second** is written.
- **Where it goes**: the host's journal for reads, which is `ctx.err` (the stderr of `forge-host rpc`; over `ssh` it goes back to the
  caller) and, so that someone can read it later, a file of the host, `~/.local/share/agent-forge/tickets-list-trace.log` (each line
  after its UTC time; it starts again from empty at 64 KiB).
- **To force it for a measure**, even under the threshold and past the one-a-second bound: create the file
  `~/.local/share/agent-forge/tickets-list-trace.force` on the host (`touch`), or set `FORGE_TRACE_TICKETS_LIST=1` in the
  environment of `forge-host rpc`; remove the file afterwards.
- **To read it**: `touch ~/.local/share/agent-forge/tickets-list-trace.force`, run
  `workstation/console/measure.sh <host-alias> --ticket <id> --rounds 5 --rest 0` from your machine, then
  `ssh <host-alias> tail -n 20 .local/share/agent-forge/tickets-list-trace.log` (the path is relative to the forge user's home;
  adjust if `XDG_DATA_HOME` is set), and `rm` the force file. The biggest figure says what weighs; the control's part is only
  touched after this measure.
- The durations have not been measured against a real host yet.

To look at a step apart: `time ssh <host> true` (the connection already shared: the SSH channel and shell),
`time ssh <host> -- forge-host rpc <<< '{"v":1,"verb":"hello","params":{}}'` (plus the launcher, Node and the
modules; run it twice to see the compile cache), the same with `status` (plus the control container), then the same
`hello` as two lines through `forge-host rpc --session` over one `ssh`.

## Measuring a write

A write gesture of the human (approve, answer, pause or resume, comment, priority, and the two-step « approve and start ») is
measured **on the gestures the human makes**, step by step; the measure tool never sends one. The engine times each step of the
gesture it runs, the screen times its own and gives it to the engine (the engine action `gesture.released`: the gesture's action
name and a number of milliseconds, nothing sent to a host). What is kept is one small file of this machine, `gesture-times.json`
in the console's folder (mode 0600, written in one go): **gesture names and numbers, nothing else** (no ticket text, no answer,
no comment, no host name), the **last 20 runs per gesture** (`KEEP_RUNS`), a duration being a whole number of milliseconds from
0 to 600 000; a value that is not such a number is ignored, when written and when read.

```
workstation/console/measure.sh --writes [--json]
```

It reads the file and prints, per gesture, the median and the largest of each step, with no host and no gesture sent. The steps
of a run, in the order they happen:

- **before**: the read before the write (the ticket and the team), taken by the engine only to accept a Pilot's proposal (an answer by
  its proposal): the page reads before a write itself, at most once, and not at all when its reading is fresh;
- **write**: the host's own answer to the write. The host wakes the Pilot before answering (until the host stops waiting for
  it), so this step holds that wake;
- **wake**: only when the host answered that it did not tell the Pilot: the engine's own `pilot.start` and the second send;
- **after**: the read after the write (the ticket and the team) that gives the page its new state, taken by the engine and given back
  in the reply (`read`) for the page to take as it is: the page does not read again;
- **release**: the screen's, from the click to the moment the button un-greys (the reads the screen makes itself around the
  write are in it).

Reading it: when `write` dominates, the host (and the wake of the Pilot) is the cost; when `before` and `after` dominate, the
reads around the write are; `release` minus the engine's steps is what the screen adds (its own reads, and the lists it waits
for after a priority).

## The only writes

The gestures above (through the orchestrator's reserved channel; `ticket.new`
the only one that creates a ticket), sent by the loop of `forge`, a screen or
`forge call`, and `forge sync` (the merged pull requests, through the same
channel) are the only writes of the machine to a ticket. No status is set from the machine. A gesture types one
fixed line in the Pilot's session, which names the ticket and nothing the
human wrote. To talk to the Pilot, send plain text with `pilot.send` and the
`conversation` of the latest `pilot.messages` reading (the loop's **Pilot**
entry does both). The message goes to that conversation. Answer a request with
`request.answer` to record the answer in the ticket.
`forge project` writes the host's configuration, never a ticket.
