# The state of a ticket's pull requests — design

Lot 5 of la-fabrique-ai/runtime#240. A short design: the change is one
reading on the human's machine.

## 1. Intent

A screen shows a ticket from its first line to its delivery. Once a ticket is
shipped, the human wants to see where each pull request is: open, merged or
closed, each of its checks, and what still blocks its merge (a review to get,
a conflict, a base that moved). Today `prs` gives URLs only, and
`forge sync --json` only counts the merged ones of the tickets in `pr-review`.

It is for the human to see, nothing more. What makes a ticket advance (a
merged sub-task leaves its stack, a ticket all merged is `done`) is already
done by `forge sync`, and does not change.

**Goals.**

- One command gives, for a ticket, each pull request with its state, its
  checks one by one, its review and whether it can merge, read at that moment.
- Nothing new on the host: no credential, no stored state.

**Non-goals.**

- The state of the pull requests in the list of tickets.
- Who reviewed and what they wrote: `forge comments` imports the comments.
- The log of a check, or the message of its error.
- Acting on a failing check: no fix is created, no status changes.

**Anti-goals.** A GitHub token on the host. A text that comes from a check
(its name, its log, its message) anywhere a session can read it: on the host,
in a ticket, in a container.

## 2. Approaches

The maintainer first decided (2 December 2026) that forge could read GitHub
itself, with a consent asked at installation. Asked what the state is for, he
took it back: it is for the screen, which runs on the human's machine, where
`gh` is already logged in. A deploy key cannot read it anyway (it serves
`git fetch`, not the API), so the host would have needed a token.

1. **A command of its own, per ticket (chosen).** `forge ticket <id> prs`
   reads the ticket on the host, then asks `gh` for each pull request. The
   existing readings do not change and stay fast; `gh` out of order breaks no
   other reading.
2. **In `forge sync --json`.** It already passes over the tickets in
   `pr-review` with `gh`. But the reading would live in a command that writes
   (it tells the host which sub-tasks are merged), and a screen could not
   refresh one ticket.
3. **In `forge ticket --json` and `forge tickets --json`**, as the console
   first asked. Every reading would depend on `gh` and on the network, and
   the list would call GitHub once per pull request.

## 3. The command

**Decision 99: the state of the pull requests is read on the human's machine,
at the moment it is asked, and kept nowhere.**

`forge ticket <id> prs [--json] [--host <name>]`

1. It reads the ticket on the host, as `forge ticket <id>` does: its
   repository (`owner/name`) and its implementation sub-tasks that are not
   cancelled and have a pull request.
2. For each, it asks `gh` on this machine, one call per pull request.
3. It prints one entry per pull request, in the order of the stack.

```json
{"version": 1, "ticket": "T-12", "pullRequests": [
  {"subtask": "T-12.1", "url": "https://github.com/o/web/pull/40", "state": "merged", "draft": false,
   "ci": "passing", "checks": [{"name": "cli", "state": "passing", "required": true}],
   "review": "approved", "merge": null, "error": null},
  {"subtask": "T-12.2", "url": "https://github.com/o/web/pull/41", "state": "open", "draft": false,
   "ci": "failing",
   "checks": [{"name": "cli", "state": "failing", "required": true},
              {"name": "ansible-lint", "state": "passing", "required": true},
              {"name": "CodeQL", "state": "pending", "required": false}],
   "review": "required", "merge": "blocked", "error": null}]}
```

- `state`: `open`, `merged` or `closed`; `draft` says an open one is a draft.
- `checks`, those of the pull request's last commit, one entry each: its
  `name`, its `state` (`passing`, `failing`, `pending` or `skipped`), and
  `required`, whether the branch's rules ask for it (`null` when GitHub does
  not say).
- `ci`, the checks in one word: `failing` when one failed, else `pending` when
  one has not ended, else `passing`; `none` when there is no check.
- `review`: `approved`, `changes-requested`, `required` (a review is asked
  for and not given yet) or `none` (the repository asks for none).
- `merge`, for an open pull request, what GitHub says of merging it: `ready`,
  `blocked` (a required check or a review is missing), `conflicts`, `behind`
  (its base moved and the rules want it up to date) or `unknown` (GitHub has
  not computed it yet); `null` for a merged or closed one.
- A ticket with no pull request answers an empty list, whatever its status.
- A pull request `gh` could not read keeps its entry, with `error` saying why in
  one line and every other field of its state `null`; the others are still read, and
  the exit code is 0.
- `gh` not installed or logged out: the command fails before any call, with
  the sentence `forge sync` says today and the code `failed`.

Without `--json`, a table: the sub-task, the state, the checks in one word,
the review, the merge, the URL; under a pull request whose checks do not all
pass, one line per check that fails or has not ended.

## 4. Security

**Decision 100: what is read of a pull request stays on the human's machine.**
Nothing of it is sent to the host or written in a ticket: the Pilot and the
executors cannot read what this command read.

- **Of a check, its name and its state, never its log.** A log may hold a
  secret; the command reads none, and prints no message of an error. For the
  detail, the screen opens the pull request on GitHub, where the human is
  logged in.
- **A check's name is a text anyone can influence** (a pull request, a
  dependency's workflow). It is shown to the human, who sees the same on
  GitHub, passed through `printableText` and cut at 100 characters; a screen
  shows it as data. It is the reason it never reaches a session.
- A URL read from the host is checked before `gh` sees it: it must be
  `https://github.com/<owner>/<name>/pull/<number>` of the ticket's own
  repository. `gh` is called with the repository and the number, never with a
  text of the host. Another URL gives that entry an `error`.
- `error` is forge's own sentence or `gh`'s first line, passed through
  `printableText`; it stays on the human's machine.

**If a failing check ever reopens work** (not in this lot): it will be a
gesture of the human's machine on the reserved channel, and what enters the
ticket will be a fact of a fixed form, "the checks of the pull request of
`<sub-task>` fail". Never the log. The executor finds the error by running the
tests in its container, as for a QA defect.

## 5. Delivery

One pull request: the command, `docs/reading.md` (a section of its own),
`docs/commands.md`, `CLAUDE.md`.

Left to the builder: the `gh` calls and how their answer becomes the words
above (GitHub has more states than these: each goes to the nearest one, and
the mapping is written in `docs/reading.md`), how `required` is read, the
wording, the table, and the tests (light, with a fake `gh`: one pull request
of each state, the four words of `ci`, a blocked and a conflicting one, a URL
of another repository refused, `gh` logged out).
