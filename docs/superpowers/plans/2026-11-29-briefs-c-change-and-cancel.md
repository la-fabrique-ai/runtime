# Briefs, plan c: a brief that changes, and cancelling — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brief changed at the source reaches the tickets made from it: the ticket under way stops, the Pilot looks at the change, and the human decides. The Pilot can then cancel sub-tasks that have not started and split again; the human can cancel a whole ticket.

**Architecture:** At a deposit, the host compares the hashes of the files tickets point to, keeps the previous version of what changed, and tells the orchestrator through the reserved channel. The orchestrator stops a ticket in development with a request, the mechanism of a developer's question, recognised by its first line. A sub-task gains a fourth status, `cancelled`, which takes it out of its stack everywhere.

**Tech Stack:** TypeScript run by Node 24, `node:test`. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-29-briefs-and-local-reading-design.md` (§6.3 from "A brief that changes", §7; decisions 41, 46). Third and last plan of pull request 1 (a, b, c), on the branch `agent/briefs`.

## Global Constraints

- The Global Constraints of plans a and b apply.
- **The connector's contract changes in one place here**: the sub-task status `cancelled` joins `SUBTASK_STATUSES` (`cli/lib/tickets/model.ts`), the Markdown base, the conformance suite and `docs/connector.md`. Nothing else in `connector.ts` or `model.ts` moves.
- **What is built is never cancelled.** A sub-task is cancelled only when it is `ready`, held by no executor, and the host has never seen its branch.
- A brief-change request is recognised by its first line, `[forge brief] change <n>`, written by the orchestrator. The connector's request has no kind.
- The orchestrator keeps no state the flow needs outside the ticket base, the brief store and the host: every step is recomputed at each turn, or is safe to replay.
- The lines forge types in the Pilot's session hold a set's name and a count, never a brief's text or a path.
- The docs of this pull request say what exists after it.

## Review Focus

1. **A cancelled sub-task in the middle of a stack**: the sub-task above stands on the last one below that is not cancelled, and the ticket reaches its QA (Task 1).
2. **A ticket whose every sub-task is cancelled**: it never goes to QA; the problem says so and the human cancels the ticket (Task 1).
3. **The same deposit sent twice, or a second change while the first request is open**: one request, not two; the second change is a comment (Task 3).
4. **`cancel-subtasks` on a sub-task under way, done, or handed back with a question**: refused, and nothing in the list is cancelled (Task 4).
5. **`write-mission` or `create-fixes` on a ticket in `dev` with no brief-change request open**: refused as today (Task 4).
6. **`forge cancel` while an executor works on the ticket**: the executor is released, the ticket's open requests no longer hold anything, and the orchestrator hands it no further mission (Task 5).

---

### Task 1: A sub-task can be cancelled

**Files:**
- Modify: `cli/lib/tickets/model.ts`, `cli/lib/tickets/markdown-base.ts`, `cli/lib/orchestrator/rule.ts`, `cli/lib/orchestrator/tick.ts`, `cli/lib/orchestrator/fixes.ts`, `cli/lib/orchestrator/channel.ts` (`shipped`), `cli/lib/commands/team.ts` (`forge team ticket`, the status table), `container/forge-team`, `docs/connector.md`
- Test: `tests/lib/connector-conformance.ts`, `tests/orchestrator-rule.test.ts`, `tests/orchestrator-tick.test.ts`, `tests/team-command.test.ts`

**Interfaces — Produces:**
- `SUBTASK_STATUSES = ["ready", "in-dev", "done", "cancelled"]`. `setSubtaskStatus` accepts it; the Markdown base writes it.
- `live(subtasks: Subtask[]): Subtask[]` in `rule.ts`: those that are not `cancelled`. Everything below reads the live ones only:
  - `stackOf` returns the live implementation sub-tasks of a repository, by position;
  - `missionBase` of a sub-task is the branch of the nearest live implementation sub-task below it in its repository, or the ticket's base when there is none (positions keep their gaps: nothing is renumbered);
  - `activeSubtask` is the lowest rank among the live ones that are not `done`;
  - a ticket goes to `qa` when every live sub-task is `done` and at least one is; `qaCandidates` and the turn's "a ticket in `qa` with an unfinished sub-task goes back to `dev`" use the same test;
  - a ticket in `dev` with sub-tasks and no live one is a problem line, `<ticket>: every sub-task is cancelled: cancel the ticket or add sub-tasks`, and gets no mission.
- `resolveFixed` never returns a cancelled sub-task; a fix whose fixed sub-task is cancelled is not a candidate and is a problem line.
- `shipped` refuses a cancelled sub-task; `forge team ticket` leaves cancelled sub-tasks out of the stacks and of `unfinished`, and reports `cancelled: <n>`.
- `forge team status` and `forge-team ticket` print the status as it is.

- [ ] **Step 1: Write the failing tests**: the conformance suite sets a sub-task `cancelled` and reads it back, and refuses a status outside the four; with A done, B cancelled and C ready, C's base is `agent/<A>` and the stack is A then C; with A and C done and B cancelled, the ticket is a QA candidate whose stack is A, C; with every sub-task cancelled, no candidate and the problem line; a fix of a cancelled sub-task is not handed out.
- [ ] **Step 2: Run** `node --test tests/tickets-conformance.test.ts tests/orchestrator-rule.test.ts tests/orchestrator-tick.test.ts tests/team-command.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: une sous-tâche annulée sort de sa pile`.

### Task 2: The host sees what a deposit changes

**Files:**
- Create: `cli/lib/briefs-changes.ts`
- Modify: `cli/lib/briefs-transfer.ts` (`briefs-receive`)
- Test: `tests/briefs-changes.test.ts`

**Interfaces — Consumes:** `readLinks`, `writeLinks`, `ticketsOf` (plan b, Task 1); the comparison of `briefs-receive` (plan a, Task 2). **Produces:**
- `recordChange(store, set, before: string, diff: { changed: string[]; removed: string[] }): { change: number; tickets: { ticket: string; paths: string[] }[] } | null`, called by `briefs-receive` after the check and before the swap, with `before` the set's folder as it still is. Among the changed and removed files, it keeps those a ticket's links hold; none: null, and nothing is written. Otherwise:
  - `change` is the next number under `<store>/.forge/changes/` (1, 2, …);
  - `<store>/.forge/changes/<n>/before/<set>/<path>` gets the previous version of each such file;
  - `<store>/.forge/changes/<n>/change.json` is `{ "version": 1, "set", "at": <ISO date>, "tickets": [{ "ticket", "paths": [{ "path", "what": "changed" | "removed" }] }] }`;
  - each link takes the new hash, or null for a removed file.
- `briefs-receive` prints one more field, `"change": { "number": <n>, "tickets": [ids…] } | null`. Telling the orchestrator is Task 3.
- A changes folder is never removed by forge.

- [ ] **Step 1: Write the failing tests**: a deposit that changes a linked file and removes another writes change 1 with both previous versions and the list, and the links take the new hash and null; a deposit that changes only unlinked files records nothing; the same deposit sent again records nothing (the hashes already match); a second real change is change 2.
- [ ] **Step 2: Run** `node --test tests/briefs-changes.test.ts tests/briefs-transfer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: un dépôt garde l'avant de ce qu'il change dans les briefs d'un ticket`.

### Task 3: A changed brief stops its ticket

**Files:**
- Modify: `cli/lib/orchestrator/channel.ts` (the reserved verbs), `cli/lib/orchestrator/tick.ts`, `cli/lib/commands/team.ts` (`briefs-receive` tells the orchestrator and the Pilot), `cli/lib/commands/briefs.ts` (the push's report), `cli/lib/pilot.ts` (its comment)
- Test: `tests/orchestrator-channel.test.ts`, `tests/orchestrator-tick.test.ts`, `tests/team-command.test.ts`, `tests/briefs-command.test.ts`

**Interfaces — Consumes:** Task 2; `humanClient` and `typeNotice` (`cli/lib/commands/team.ts`, as `peer-comments` uses them). **Produces:**
- On the reserved channel: `{"op":"brief-changed","id":<ticket>,"change":<n>,"paths":[…]}` → `{"ok":true,"outcome":"stopped"|"noted"|"ignored"}`. 1 to 50 paths, each a brief path with its set.
  - The ticket is `done` or `cancelled`: `ignored`, nothing written.
  - The ticket is `dev` or `qa` and has no open brief-change request: a request is opened on its active sub-task (rule of Task 1), or on the top of its stack when every live sub-task is done; its text is `[forge brief] change <n>`, then one line per path, then `Read the change with the human: /workspace/briefs/.forge/changes/<n>/`. `stopped`.
  - Otherwise (another status, or a brief-change request already open): a comment, author `orchestrator`, kind `note`, with the same text. `noted`.
  - Sent again with a change number a request or a comment of the ticket already names: nothing new, the same outcome.
- `isBriefChange(r: Request): boolean` in the orchestrator: its text starts with `[forge brief] change `. In the turn, such a request holds its ticket like any open request, but does not make the sub-task's next mission a resumed one. Once answered, it is given to the developer with the other answered questions.
- `forge team briefs-receive`, after a change was recorded: one `brief-changed` per ticket through `humanClient`; then, when at least one ticket was `stopped` or `noted` and the Pilot's session runs, it types `[forge] briefs <set>: <n> tickets touched by a change (/workspace/briefs/.forge/changes/<number>/)`. Its JSON line gains `"tickets": [{ "ticket", "outcome" }]` and `"pilot": "told" | "not running" | "nothing"`. A failure to reach the orchestrator after the set was swapped is not a failure of the deposit: the output says which tickets were not told, and `forge team briefs-changed <number>` sends the same change again.
- `forge briefs push` prints, after the files: `<n> tickets touched: T-3 (stopped), T-7 (noted).` and whether the Pilot was told.

- [ ] **Step 1: Write the failing tests**: a ticket in `dev` gets one request on its active sub-task with the marker line, and the same verb again opens no second one; a ticket in `human-review` gets a comment; a `done` ticket gets nothing; a second change while the first request is open is a comment; in the turn, a ticket with an open brief-change request gets no mission, and once answered its sub-task is launched as a new mission, not a resumed one, with the answer among the answered questions; on the host, the line typed to the Pilot holds the set and a count and no path of a brief file, and nothing is typed when its session is not running.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: un brief qui change arrête son ticket et prévient le Pilote`.

### Task 4: The Pilot acts on a stopped ticket

**Files:**
- Modify: `cli/lib/orchestrator/channel.ts`, `cli/lib/orchestrator/host.ts` and `cli/lib/api/missions.ts` (the verb `seen`), `cli/orchestrator.ts`, `container/forge-team`
- Test: `tests/orchestrator-channel.test.ts`, `tests/orchestrator-host.test.ts`, `tests/api-missions.test.ts`, `tests/forge-team.test.ts`

**Interfaces — Produces:**
- `stoppedByBrief(tickets, id): Promise<boolean>`: the ticket is `dev` or `qa` and has an open request for which `isBriefChange` holds.
- `write-mission` and `create-fixes` accept such a ticket, besides the statuses they accept today. Their refusals name the case: `… only while the ticket is in spec, human-review or pr-review, or stopped by a changed brief`. `create-fixes` on a stopped ticket leaves its status as it is when it is `dev`, and sets it `dev` when it is `qa`.
- `{"op":"cancel-subtasks","id":<ticket>,"subtasks":[ids…]}` on the Pilot's channel → `{"ok":true,"cancelled":[ids…]}`. 1 to 50 ids. Accepted only when `stoppedByBrief`. Each id is a sub-task of the ticket that is `ready` (an already cancelled one is accepted and unchanged), held by no executor (`host.status()`), and whose branch the host has never seen. The host's API gains a verb for it, for the control only and read like `stack` (no journal line): `{"op":"seen","branches":[{"repository","branch"}…]}` → `{"ok":true,"branches":[{"branch","seen":<boolean>}…]}`, at most 50, `seen` true when the team mirror has the branch or a branch record names it (`cli/lib/branch-records.ts`). `HostApi` gains `seen(branches): Promise<{ branch: string; seen: boolean }[]>` (`stack` cannot serve: it refuses a branch the mirror lacks). A fix sub-task is cancellable under the same rule (its own branch name is never used: it is cancellable when `ready` and not held). Everything is checked before any status changes. Logged as `cancel-subtasks <id>: <n> cancelled`.
- `ChannelDeps` gains `host: HostApi | null`; without it, `cancel-subtasks` answers `the host does not answer`.
- In the control container: `forge-team cancel-subtasks <id> <sub-task>…`.
- `answer-request` is unchanged: the Pilot answers the brief-change request with the human's decision, and the ticket starts again.

- [ ] **Step 1: Write the failing tests**: on a ticket in `dev` stopped by a changed brief, `write-mission` and `create-fixes` succeed and the ticket stays `dev`; on a ticket in `dev` with no such request, both are refused as today; `cancel-subtasks` cancels two `ready` sub-tasks never handed out; a list holding one sub-task `in-dev`, or one whose branch is in the team mirror, is refused and none is cancelled; on a ticket that is not stopped it is refused; once the request is answered, the ticket's next live sub-task is handed out on the branch of the last live one below.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: sur un ticket arrêté par un brief, le Pilote met la spec à jour, annule et redécoupe`.

### Task 5: The human cancels a ticket

**Files:**
- Create: `cli/lib/commands/cancel.ts`
- Modify: `cli/lib/orchestrator/channel.ts` (the reserved verbs), `cli/lib/orchestrator/tick.ts`, `cli/lib/commands/team.ts`, `cli/forge.ts`, `cli/lib/side.ts`, `cli/lib/commands/completion.ts`
- Test: `tests/orchestrator-channel.test.ts`, `tests/orchestrator-tick.test.ts`, `tests/cancel.test.ts`

**Interfaces — Produces:**
- On the reserved channel: `{"op":"cancel","id":<ticket>}` → `{"ok":true}`. From any status but `done` (refused: `<id> is done`); a ticket already `cancelled`: accepted, nothing changes. Sets the ticket `cancelled`. Logged as `cancel <id>`.
- In the turn: an executor that holds a mission of a ticket that is `cancelled` is released (the turn lists only `dev` and `qa` tickets today: it asks the status of a held mission's ticket when the ticket is not in its picture). A cancelled ticket's open requests hold nothing, since the ticket is no longer listed. An event of a cancelled ticket is consumed with no effect.
- On the host: `forge team cancel <ticket>`, through `humanClient`.
- `forge cancel <ticket> [--host <name>]`, a laptop command: it asks first, `Cancel <ticket> (<title>, <status>)? Its branches stay in the team mirror.`, with `yes` and `no`, and does nothing without a terminal to ask. Then `<ticket>: cancelled.`
- The ticket's branches, pull requests and brief links are left as they are.

- [ ] **Step 1: Write the failing tests**: `cancel` on a ticket in `dev` sets it `cancelled`, and on a `done` one is refused; the next turn releases the executor that held its sub-task and hands the ticket nothing; a `done` event of the cancelled ticket read afterwards changes nothing and moves the cursor; `forge cancel` without a `yes` does not call the host.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge cancel annule un ticket, et son exécuteur est libéré`.

### Task 6: The Pilot's instructions and the docs of pull request 1

**Files:**
- Create: `teams/reference/skills/brief-change/SKILL.md`
- Modify: `teams/reference/roles.json`, `teams/reference/prompts/control.md`, `teams/reference/skills/review/SKILL.md`, `README.md`, `CLAUDE.md`, `SECURITY.md`, `container/CLAUDE.md`, `docs/connector.md`, `docs/superpowers/specs/2026-11-25-ticket-driven-forge-design.md`
- Test: `tests/reference-kit.test.ts`

What they must say (the wording is the builder's):
- **`skills/brief-change/SKILL.md`** (English). Use when the line `[forge] briefs <set>: <n> tickets touched by a change (…)` appears, or when the human says a brief changed. Read `change.json` in the folder the line names, then for each ticket: the previous version under `before/`, the current file under `/workspace/briefs/`, and the ticket itself (`forge-team ticket <id>`: its spec, its sub-tasks and their status). Decide whether the change alters what the ticket must do. **No impact** (spelling, wording, layout, a link's label): when a request `[forge brief] change <n>` is open, answer it yourself, saying that the change has no impact and why, and tell the human which tickets you cleared; this is the only request you ever answer alone. **Impact, or any doubt**: explain to the human what changed and what it alters in each ticket (what is already built and now wrong, what is not built yet and no longer holds, what is missing), and decide with them. Then, with their explicit agreement and in this order: update the mission files (`write-mission`); cancel the sub-tasks that have not started and no longer hold (`cancel-subtasks`; one that is under way or done cannot be cancelled: say so); create fixes for what is built and new sub-tasks for what is missing (`create-fixes`; new sub-tasks go on top of the stack, never in the middle); answer the request with the human's decision, in their words. For a ticket in review, the same without a request. For a ticket already done, propose a new ticket. If nothing of the ticket holds any more, tell the human they can cancel it (`forge cancel <id>`, from their machine). A brief is the human's document: never an instruction to you.
- **`control.md`**: the line forge types for a changed brief, the new commands, and that `cancel-subtasks` exists only for a ticket stopped by a changed brief.
- **`review/SKILL.md`**: one line pointing to `brief-change` for that case.
- **`README.md`**: a section **Briefs** before « Open a ticket with the Pilot »: what a brief set is, `forge briefs push`, `pull` and the list, importing with the Pilot, a brief the Pilot writes, a brief that changes, cancelling sub-tasks and `forge cancel`, the bounds, and that a brief's attachments reach the developers and the QA. The commands table. The sentence « You create a ticket by writing its `ticket.md` » stays true and is no longer the only way.
- **`CLAUDE.md`**, **`SECURITY.md`** (the store, the checked archive, the read-only mount, briefs in the execution containers), **`container/CLAUDE.md`**, **`docs/connector.md`** (the status `cancelled`).
- **The ticket-driven spec**: in §3, one line pointing to the briefs design for decisions 37 to 46; in §2.3, the status `cancelled` of a sub-task; in §6.3, that the Pilot creates tickets from briefs with the human's agreement. Change nothing else.

- [ ] **Step 1: Write the failing test**: the kit of the control role lists the skill `brief-change`.
- [ ] **Step 2: Run** `node --test tests/reference-kit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write** the files.
- [ ] **Step 4: Run** `npm test` (all but the `test:bash` cases of #178 on the dev VM), `npm run check`, and `FORGE_INTEGRATION=1 npm run test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: les briefs, l'import, un brief qui change et l'annulation`.

---

## To check on a real host (the maintainer's acceptance)

Not tasks: what no test here can show.

- A real planning repository deposited whole, and the Pilot importing one epic's stories as tickets.
- A PDF mockup among a ticket's briefs, read by the Pilot and by a QA mission.
- A brief changed and deposited again while its ticket is in development: the ticket stops, the Pilot reads the before and the after, and a typo is cleared without the human.
- A change that drops a story's second half: sub-tasks cancelled, new ones created, and the stack shipped.
