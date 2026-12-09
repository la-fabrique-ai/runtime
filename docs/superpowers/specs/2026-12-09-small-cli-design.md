# A small CLI: one guided entry, fed by the protocol

Third of four pieces of work (the protocol of a screen, the split into
sub-projects, a small CLI, lighter tests). The first two are on `main`:
`docs/superpowers/specs/2026-12-06-host-rpc-design.md` and
`docs/superpowers/specs/2026-12-08-sub-projects-design.md`.

## 1. Why

`forge --help` lists 34 commands on about a hundred lines, and 14 more under
`forge help internal`. Nobody remembers them, the maintainer included: his only real use
so far is `install` and `update`. Runtime has not yet been used on a real
project, and the console (Herdr App, macOS) is the tool of daily work.

The CLI therefore has two jobs, and only two:

1. **Set a forge up and keep it running**: rare commands, typed with the
   guide open.
2. **Be the first client of every new step**, before the console follows: a
   way to try a gesture the day the host knows it. It must be cheap to
   extend, more than polished. Polishing its ergonomics now, with no real
   use, would be guessing.

## 2. Goals, non-goals, anti-goals

Goals:
- `forge`, typed alone at a terminal, opens a loop of menus that starts with
  what waits for the human.
- A gesture the host offers appears in the menu with no code in the CLI.
- `forge --help` fits on one screen.
- Fewer commands, fewer tests, less code than today.

Non-goals:
- A full-screen interface, a live refresh, a build step (decided with the
  maintainer on 2026-12-06: a loop of menus, a complement to the console).
- Any change to the protocol, to what the host or the control does, or to
  the security architecture. Only sentences change there (§7).
- A regular grammar for every command (`commander`): see §3, approach C.
- The guided set-up commands' content (`init`, `install`, `project`): only
  the way they ask changes (§7).

Anti-goals (a failure even if it works):
- A second console to maintain.
- A CLI that works the ticket's state machine out again.
- A new gesture that cannot be tried without writing CLI code.

## 3. Approaches

- **A. Tidy only.** A short help, the rest under `forge help all`; the
  prompts move to `@clack/prompts`; no command changes. Cheap, but no guided
  loop, and the 14 screen commands stay.
- **B. A menu fed by the protocol (chosen by the maintainer, 2026-12-09).**
  `forge` opens the loop; a ticket's menu shows the actions the host already
  returns with its reading; the CLI asks for what each action lacks. The
  one-gesture commands go. The help is tidied as in A.
- **C. Rewrite everything on `commander`.** One grammar, generated help and
  completion. The most coherent and the largest: every command, test and doc
  page moves, for an ergonomics no use has validated yet. Possible later,
  once Runtime runs a real project.

B gives the most for the least: one entry, little code, and each new thing
of the host visible at once.

## 4. What the protocol already gives

Nothing is added on the host.

- `tickets.list` returns, per ticket, `awaits` (`answer`, `review`, `merge`,
  `question`, `spec-request`, `spec-approval`, `split-approval`, or null; the
  list may grow), `waiting` (the count of developers' requests without an
  answer), `waitingSince` (may be null) and `problems` (`docs/reading.md`).
  The schema only guarantees `id`, `title` and `status`: a field that is
  absent reads as "nothing waits", and an `awaits` the CLI does not know is
  shown as it is.
- `ticket.read` returns `actions`: `{verb, params}` for each gesture the
  ticket accepts now, the known parameters filled in
  (`host/src/workstation-api/actions.ts`). The host checks every gesture
  again when it receives it.
- `shared/src/workstation-api/verbs.ts` holds each verb's parameter schema
  (zod), its kind (`read`, `write`), its deadline and its error codes. The
  workstation already imports it.
- `pilot.messages` and `pilot.send` read and write the Pilot's conversation;
  `pilot.start` starts its session without a ticket.
- `brief.read` reads a set or a file; `forge briefs push` and `pull` stay
  commands (archives, not JSON).

## 5. The loop

Everything is in English, as the rest of the CLI.

```
$ forge
┌  forge-recette
│
◆  Waiting for you
│  ● T-18  Recette de la borne de la QA     your review, 10 days
│  ○ T-21  Export CSV                       1 question, 2 hours
│  ○ T-24  Quotas                           stuck: no free executor
│  ─────────
│  ○ All tickets (5)
│  ○ New ticket
│  ○ Briefs
│  ○ Pilot
│  ○ Quit
└

┌  T-18 · Recette de la borne de la QA · human-review
│
◆  What do you want to do?
│  ● Read the ticket
│  ○ Fetch its stack
│  ○ Ship it
│  ○ Cancel the ticket
│  ○ Back
└
```

**The host.** `--host <name>` as today. With several installed hosts and no
`--host`, the first screen is the choice of the host; with one, it is
skipped.

**Home.** One `tickets.list`. First the tickets that wait for the human, one
entry each, so that picking one is saying "I take this": those with a
non-null `awaits`, then those with `problems`, each ordered by
`waitingSince`, the oldest first, a null date last, then by ticket id. Each line says what it waits for and since
when. Then the fixed entries: all tickets, new ticket, briefs, Pilot, quit.
With nothing waiting, the section says so in one line. The orchestrator's
own problems (`problems` of the list) are printed above the menu.

**One ticket.** One `ticket.read`. The entries, in this order:
1. *Read*: the ticket as `forge ticket <id>` prints it; then, when they
   exist, the spec, the split (their last version, `ticket.revision`), each
   developer's request without an answer (`requests`) and each open question
   of the Pilot (`preparation.questions`).
2. *The host's actions*: one entry per element of `actions`, in the host's
   order (§6).
3. *The local actions*, added by the CLI because they run on this machine,
   by status: `human-review` → fetch, preview, ship; `pr-review` → comments,
   ship. They call the existing commands' functions, unchanged.
4. *Back*.

After any action the ticket is read again and its menu shown again.

**Pilot.** `pilot.messages`, the last ten messages printed, then: write to
the Pilot (`pilot.send`, bound to the conversation just read), refresh,
start the Pilot when its session is not running (`pilot.start`: the loop
never hands the terminal over; `forge pilot <ticket>` stays the command
that attaches to it), back. After a send, the conversation is read again.

**Briefs.** The sets; one set's files; one text file; push a folder (asked,
the project's briefs folder proposed); pull. Push and pull call the existing
commands' functions.

**New ticket.** A title, a body, the repository when the project declares
several; `ticket.new` with a fresh gesture id.

## 6. Running an action without knowing it

For an action `{verb, params}` of `ticket.read`:

- **Its label.** A small table in the workstation maps a verb to a label,
  which uses the filled parameters ("Approve the spec, version 3"): the host
  may return the same verb twice (a change of the spec and a change of the
  split, during the split's review). A verb absent from the table is shown
  by its name and its parameters (`ticket.spec-request`). The table is
  polish, never a condition.
- **A verb this checkout does not know** (absent from its `verbs.ts`: the
  host is newer) has no schema: its entry says that this forge is older
  than the host and names `forge update`.
- **What it lacks.** The keys of the verb's parameter schema that the action
  does not fill. `id` is the ticket; `gesture` is a fresh UUID. The others
  are asked by their type: a string → a line of text; a boolean → yes or no;
  an enum → a choice. An optional key is not asked. A required key of
  another type makes the entry say that this action is not available here
  and name `forge call <verb>`.
- **A question first.** A `write` verb for which nothing was typed asks "yes
  or no" before it is sent (`ticket.approve`, `ticket.cancel`,
  `ticket.prepare`, `ticket.spec-request`). When a text was typed, typing it
  was the decision (`ticket.note`, `ticket.tell`, `ticket.request-change`).
  The label table may waive the question for a verb that changes nothing a
  human could regret: `ticket.retry`.
- **One exception, written by hand**: `request.answer`, whose unfilled keys
  are all optional (the generic rule would ask nothing). Its entry shows the
  text of the request or of the question and the recommended answer when
  there is one. A question of the Pilot (the action carries `revision`) may
  be accepted as recommended, or answered by a typed text; a developer's
  request (no `revision`) only takes a typed text: the host refuses `accept`
  for it.
- "New ticket" is written by hand too: `ticket.new` is never an action of a
  ticket, and its `repository` is optional in the schema.
- **The answer.** A success prints one line: what was done, `already` when
  the gesture was a replay, whether the Pilot was told, each warning. A
  refusal prints its code and its message. `phase` and `stale` mean the
  ticket moved: it is read again. `outcome-unknown` says so, and the ticket
  is read again before anything else is offered.

A new gesture is therefore: its verb in `verbs.ts`, its rule in
`actions.ts`. It appears in the menu.

## 7. The commands

**They stay**, as commands:
- set-up: `init`, `start`, `install`, `update`, `project`, `connect studio`,
  `add`, `agents`, `team up`, `hosts`, `remove`, `destroy`, `cloud`;
- readings, for a glance and for scripts: `tickets`, `ticket <id>` (and
  `prs`), `briefs`, `briefs show`, `team status`;
- what moves files or git: `briefs push`, `briefs pull`, `fetch`, `preview`,
  `ship`, `comments`, `sync`;
- `pilot [<ticket>]`, which opens a ticket with the Pilot;
- the human's hand on an executor, under `forge help all`: `team assign`,
  `team release`, `team sync`;
- for scripts and for Herdr App: `call`, `hc-via`, `team summary`,
  `completion`.

**They go**: `answer`, `cancel`, `retry`, and the gestures of a screen:
`ticket new`, `prepare`, `ticket note`, `tell`, `spec request`,
`request-change`, `approve`, `ticket <id> revision`, `pilot send`, `pilot
messages`. Each is an entry of the loop; a script uses `forge call <verb>`.
Before a command is removed, its callers are searched for in the whole
repository (the console's engine, `init`, `start`, the tests of other
commands); a caller that remains is reported to the maintainer, not worked
around.

**The texts that name them** are reworded, to point at the loop ("open the
ticket in `forge`") or at the entry's label; nothing else changes in those
files (decided with the maintainer, 2026-12-09):
- the control: the orchestrator's problem that names `forge retry`
  (`containers/control/src/orchestrator/tick.ts`, and the test that asserts
  it), the channel's refusal that names `forge prepare` (`channel.ts`), the
  Pilot's prompt (`containers/control/pilot-prompt.md`), the help of
  `containers/common/forge-team`, and the comments beside them;
- the workstation: the hints of `forge ticket <id>` ("answer it: forge
  answer …") and of `forge project` ("forge cancel <ticket>").
A search of the whole repository for each removed command's name closes the
step: no text a human reads names a command that no longer exists.

**The help.** `forge --help` shows about fifteen lines, in three blocks: the
loop (`forge`), set-up (`init`, `start`, `install`, `update`, `project`),
work at a glance and delivery (`tickets`, `ticket`, `briefs`, `pilot`,
`fetch`, `ship`, `comments`, `hosts`). `forge help all` shows every command
of the workstation; `forge help internal` and `forge help host` stay.

**Without a terminal** on stdin (a script, CI), `forge` alone prints the
short help and exits as today. Nothing is ever asked.

**The questions.** The workstation's commands ask through one small
interface (a choice, a line of text, a secret, yes or no), implemented with
`@clack/prompts` and written on stderr as today. About twenty files of the
workstation ask through `ctx.prompt`, which `shared/` builds: the
workstation's entry (`forge.ts`) puts its own implementation in the context,
so that neither `shared/` nor the console's engine (which imports workstation
services without the launcher) ever imports clack. The two places that read
the terminal directly (`init.ts`, `answer.ts`) go through it or go away.
What each command asks does not change. `shared/src/system/prompt.ts` stays
for the host, which has no dependency but zod. Ctrl-C at a question leaves
the loop, or the command, without sending anything.

## 8. The dependency

`@clack/prompts`, pinned to an exact version (1.9.0 was the latest on
2026-12-09, published on 2026-11-09), declared by `workstation/package.json`
only. The host's release holds `host`, `containers` and `shared`: nothing
new is installed on a host. No pnpm setting is loosened
(`minimumReleaseAge`, `trustPolicy`, empty `allowBuilds`, frozen lockfile);
a version that does not pass is reported, not worked around.
`shared/launcher.sh` checks today the dependencies `shared` declares; for
`forge` it also checks those of `workstation` (a `forge)` case of its
project list, and its case in `shared/tests/test-forge-shim.sh`), with the
same sentence when one is missing. `CONTRIBUTING.md` (rules 6 and 8) and
`workstation/README.md` say that the workstation may import clack.

## 9. Tests

Light, as the project's rule says. Each of these protects a choice:
- what an action lacks, from its schema: asked, skipped (optional), refused
  (a type the loop cannot ask);
- a `write` verb asks before it is sent, and a no sends nothing;
- an unknown verb appears by its name;
- the home's order: what waits first, the oldest first;
- one nominal walk with fake answers and a fake host: home, a ticket, an
  action, the ticket read again;
- one refusal: `stale` reads the ticket again.

No test of how a screen looks. The tests of the removed commands go with
them. A root test that checks both sides through a removed command
(`tests/pilot.test.ts`, `tests/pilot-messages.test.ts`) keeps what it proves
of the host, called through the protocol's client, and loses the rest.

## 10. Left to the builder

- The file layout under `workstation/src/commands/` and
  `workstation/src/ui/`, within the rules of `CONTRIBUTING.md` (one file per
  sub-command, what commands share in `services/` or `ui/`).
- The exact wording of each line and label.
- The repository names of "New ticket": the project kept in the local
  `hosts.json`; without it, the host's refusal names the parameter and the
  repositories.
- `by` is not sent by the loop.
- How a long text is typed (one line is enough to start).
- The pages to update: `README.md` and `README.en.md` together,
  `docs/commands.md`, `docs/tickets.md`, `docs/reading.md`,
  `workstation/README.md`, `workstation/CLAUDE.md`.

## 11. Decided with the maintainer

- A loop of menus with `@clack/prompts`, a complement to the console
  (2026-12-06).
- Approach B (2026-12-09).
- The loop opens on what waits for him: the pending questions and the
  tickets waiting for him, a summary he picks from (2026-12-09).
- `answer`, `cancel`, `retry` and `prepare` go, and the texts that name
  them are reworded rather than the commands kept (2026-12-09).
- His real needs at a terminal, in his order: tickets, briefs, talking and
  answering to the Pilot, shipping; and install and update.

*My calls, shown to him and not contradicted; to check while reading:*
- Fetch, preview, ship and comments are added to a ticket's menu by the CLI.
- The Pilot at the terminal: the last messages, then a line to write.
- The loop is in English.
- No `commander`, contrary to what the protocol's design had pencilled in
  (its §11).
- Every `write` asks first, save three verbs where the text is the decision.
- A verb with no label is shown by its name.
