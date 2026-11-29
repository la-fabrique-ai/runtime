# Briefs, plan d: reading from the human's machine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From their machine, the human lists the tickets, reads one whole, reads a brief and answers a question, without a session on the host. Each command has a JSON form: it is the contract the screens of Herdr App are built on.

**Architecture:** Laptop commands that run a host command over SSH, as `forge fetch` does. The host reads through the Pilot's channel as the Pilot's user (the way `forge team status` reads the tickets) and reads the brief store itself. The one write, the human's answer, goes through the reserved channel. No new state anywhere.

**Tech Stack:** TypeScript run by Node 24, `node:test`. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-29-briefs-and-local-reading-design.md` (§6.6, §7; decisions 44, 45). The plan of pull request 2, on the branch `agent/local-reading`, from `origin/main` once pull request 1 (plans a, b, c) is merged.

## Global Constraints

- Commit messages conventional and in French; code comments in French; messages shown to the human in English.
- **The JSON is a contract.** Each `--json` output is one line, an object with `"version": 1`, whose fields are those written below, all present (a value that may be absent is `null`). A field is never renamed or removed without changing the version. `docs/reading.md` describes it for the screens' builder.
- **Reading changes nothing**: no command here writes to the ticket base, the brief store or a session, except `forge answer`.
- A text that comes from the ticket base, a brief or an agent is printed through `printableText` in the readable form (never in the JSON, which carries it as it is, JSON-escaped).
- The human's answer travels on standard input, never in an argv.
- A command that cannot reach the host or the control container says which, exits 2, and prints nothing that looks like data.
- The connector does not change. Tests stay lean.

## Review Focus

1. **The control container stopped, or the orchestrator not answering**: exit 2 and a message that names it; `--json` prints nothing on standard output (Tasks 1, 2).
2. **A ticket whose title or comment holds an escape sequence**: the readable form shows it without the sequence; the JSON carries it escaped (Task 2).
3. **`forge answer` on a request already answered, or one that does not exist**: refused with the channel's message, exit 1, nothing written (Task 3).
4. **`forge briefs show` on a binary file** (a PDF, an image): it says what the file is and its size, and does not write its bytes to the terminal (Task 2).
5. **A ticket with no briefs, no sub-task, or no QA yet**: empty lists and nulls, never a missing field (Task 1).

---

### Task 1: The host answers with everything about the tickets

**Files:**
- Modify: `cli/lib/commands/team.ts`, `cli/lib/orchestrator/channel.ts` (the `tickets` reply), `container/forge-team`
- Test: `tests/team-command.test.ts`, `tests/orchestrator-channel.test.ts`

**Interfaces — Consumes:** the channel's `tickets`, `ticket` and `mission` verbs; `lastVerdict` and `heldForHuman` (`cli/lib/orchestrator/verdicts.ts`); `readLinks`, `listSet` (plans a and b). **Produces**, on the host, listed in the usage as "called by forge tickets, forge ticket and forge briefs":
- `forge team tickets-read [<status>…]` → `{"version":1,"tickets":[{"id","title","status","priority","waiting":<open requests>,"held":<boolean>,"lastQa":"ok"|"ko"|null,"prs":[urls…],"subtasks":{"ready","inDev","done","cancelled"}}…],"problems":[…]}`. Without a status, every ticket that is not `done` or `cancelled`. The channel's `tickets` reply gains, per ticket, `lastQa`, `prs` and the sub-task counts, so the host makes one call.
- `forge team ticket-read <ticket>` → `{"version":1,"ticket":{"id","title","description","status","priority","repositories":[{"name","base"}]},"held","lastQa","briefs":[{"path","hash","present":<boolean>}],"subtasks":[{"id","repository","position","rank","status","kind","fixes","reason","branch","pr","text"}],"requests":[{"id","subtask","text","recommended","answer"}],"comments":[{"id","author","kind","at","text"}],"mission":{"spec","answers","split"}}`.
- `forge team brief-read <set>` → `{"version":1,"set","files":[{"path","bytes","text":<boolean>}]}` and `forge team brief-read <set>/<path>` → `{"version":1,"path","bytes","text":<the content, or null for a file that is not UTF-8 text or is over 1,048,576 bytes>}`. The path is validated as a brief path; no link is followed.
- `forge team ticket` (plan 3d, read by `forge fetch` and `forge ship`) is left as it is.

- [ ] **Step 1: Write the failing tests**, with the fake `incus` and a store in a temporary folder: `tickets-read` lists a ticket in `dev` with one open request and a ticket held after two failed QAs, with their counts, and leaves a `done` one out; `ticket-read` holds the briefs, the sub-tasks, the comments and the three mission files, with `null` for a file not written; `brief-read` gives `text: null` for a file holding a NUL byte and refuses `../x`; with the control container stopped, each exits 2 and prints nothing on standard output.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: l'hôte rend la liste des tickets, un ticket entier et un brief, en JSON`.

### Task 2: `forge tickets`, `forge ticket`, `forge briefs show`

**Files:**
- Create: `cli/lib/commands/tickets.ts`, `cli/lib/laptop/reading.ts`
- Modify: `cli/forge.ts`, `cli/lib/side.ts`, `cli/lib/commands/briefs.ts`, `cli/lib/commands/completion.ts`
- Test: `tests/tickets-command.test.ts`, `tests/laptop-reading.test.ts`

**Interfaces — Consumes:** Task 1, `remoteExec` and `selectHost`. **Produces:**
- `reading.ts`: `readTickets`, `readTicketWhole`, `readBrief`, each calling its host command and validating the reply by hand, field by field (`<host> answered something that is not …`); a `version` other than 1 is refused with `update forge on this machine or on <host>`.
- `forge tickets [<status>…] [--json] [--host <name>]`. `--json`: the host's line as it is. Otherwise one line per ticket, by priority: `<id>  <status>  <title>`, then what waits, in this order of precedence: `(waits for you after two failed QAs)`, `(waits for <n> answer(s))`, `(waits for your review)` for `human-review`, `(waits for the merge)` for `pr-review`. A last line `<n> tickets wait for you.` when there are some; `no ticket under way` when the list is empty.
- `forge ticket <id> [--json] [--host <name>]`. Otherwise, in this order: the header (`<id> [<status>] P<priority> <title>`, what waits), the description, the briefs (a missing one marked), the sub-tasks by rank (`<id>  <status>  <kind, with the sub-task it fixes>  <branch>  <first line of the text>`, the pull request under it when there is one), the open requests in full with their recommended answer and the command that answers (`forge answer <id> <n>`), then the comments, oldest first, each with its author, kind and date, the last QA verdict's defects in full. The mission files are named, not printed: `--spec`, `--answers` and `--split` print one.
- `forge briefs show <set>[/<path>] [--json] [--host <name>]`: a set's files with their size, or one text file's content; for a file that is not text: `<path>: <bytes> bytes, not text (pull it to open it)`.
- `tickets` and `ticket` join the laptop commands and take `--host`.

- [ ] **Step 1: Write the failing tests**, with a fake host: `forge tickets` prints the four kinds of waiting in their order of precedence and the last count line; `--json` prints the host's line and nothing else; `forge ticket T-3` prints an open request with the command that answers it, and a title holding an escape sequence without it; `forge briefs show` on a file with `text: null` prints the not-text line; a reply with `"version": 2` is refused with the update hint; a host exit 2 gives exit 2 and nothing on standard output.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge tickets, forge ticket et forge briefs show lisent depuis la machine de l'humain`.

### Task 3: `forge answer`

**Files:**
- Create: `cli/lib/commands/answer.ts`
- Modify: `cli/lib/orchestrator/channel.ts` (the reserved verbs), `cli/lib/commands/team.ts`, `cli/forge.ts`, `cli/lib/side.ts`, `cli/lib/commands/completion.ts`
- Test: `tests/orchestrator-channel.test.ts`, `tests/team-command.test.ts`, `tests/answer.test.ts`

**Interfaces — Produces:**
- On the reserved channel: `{"op":"answer","id":<ticket>,"request":<n>,"text":…}` → `{"ok":true}`: `answerRequest`, with the text under the channel's text cap. The connector's refusals (no such request, already answered) are relayed. Logged as `answer <id>: request <n>`. The Pilot's `answer-request` is unchanged.
- On the host: `forge team answer <ticket> <n>` (the answer on standard input), through `humanClient`.
- `forge answer <ticket> <n> [--host <name>]`, a laptop command: the answer is read on standard input; with a terminal and nothing piped, it prints the request (its text and its recommended answer), then reads the answer until end of input, and asks `Send this answer to <ticket>, request <n>?` before sending. An empty answer is refused. Then `<ticket>: request <n> answered. The orchestrator takes it at its next turn.`

- [ ] **Step 1: Write the failing tests**: `answer` on the reserved channel answers an open request, and is refused for one already answered and for one that does not exist, with nothing written; the verb sent on the Pilot's channel is an unknown verb; `forge answer` sends the text on standard input and never in an argv, and an empty answer is refused before any call.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge answer répond à une demande depuis la machine de l'humain`.

### Task 4: The contract's page and the docs of pull request 2

**Files:**
- Create: `docs/reading.md`
- Modify: `README.md`, `CLAUDE.md`, `SECURITY.md`

No test (repository rule: no test on documentation).

- [ ] **Step 1: `docs/reading.md`**, in English, for someone building screens on these commands: each command, its arguments, its exit codes (0, 1 refused, 2 the host or the control container does not answer), its JSON with every field and its type, the rule of the version, what "waits for the human" means for each status, how fresh the data is (read at each call, nothing cached), and a cost to know: each call opens an SSH command on the shared connection, so a screen that polls should not ask more often than every few seconds. Say that `forge answer` and `forge cancel` are the only writes, and name the ones that are not offered (no status is set from the machine).
- [ ] **Step 2: `README.md`**: a section **Follow your tickets** after « Briefs »: the three reading commands, `forge answer`, and that nothing here needs a session on the host. The commands table. Replace the places that send the reader to `forge team status` or to the ticket base's files to read a ticket.
- [ ] **Step 3: `CLAUDE.md`** (the CLI line and « Runtime v2 ») and **`SECURITY.md`** (`answer` on the reserved channel; reading goes through the Pilot's channel as the Pilot's user, and the brief store is read by the host itself).
- [ ] **Step 4: Run** `npm test` (all but the `test:bash` cases of #178 on the dev VM), `npm run check`, and `FORGE_INTEGRATION=1 npm run test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: lire et suivre ses tickets depuis sa machine`.
