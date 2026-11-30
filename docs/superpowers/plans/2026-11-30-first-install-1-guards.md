# First install, plan 1: the guards — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A repository without `main`, or without any commit, is said as such where it is declared; a stuck ticket says why from the human's machine and can be retried at once; a command run without its ticket or outside its clone helps instead of failing.

**Architecture:** The host learns each repository's default branch from the remote and keeps it beside the mirror. The orchestrator's problems become structured, so the reading commands attach them to their ticket. The laptop's configuration gains the working clone of each repository, which the shipping commands use whatever the current directory.

**Tech Stack:** TypeScript run by Node 24, `node:test`. `git ls-remote --symref`. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-30-first-install-and-guards-design.md` (§6.1; decisions 60, 62, 63). Second of four pull requests, branch `agent/guards`, from `origin/main` once `agent/readme-pages` is merged.

## Global Constraints

- Commit messages conventional and in French; code comments in French; messages shown to the human or to an agent in English.
- **A message that tells the human to run something carries the real command**: the repository's name, the ticket, the host. Never `<repository>`.
- **A ticket keeps the base it was created with.** Nothing is migrated.
- **The guide and the forge create no repository and push nothing** (decision 63).
- **The local configuration is the authority for the working clone** (decision 62): no silent fallback to the current directory when a path is configured.
- The connector does not change. `forge retry` changes no status.
- The reading JSON stays version 1: fields are added, none renamed.
- Tests stay lean (the cases named in each task); no test on documentation.

## Review Focus

1. **A repository whose default branch is not `main`** (`master`, `develop`): tickets created without a base get it, and the first mission starts (Tasks 1, 2).
2. **A repository with no commit**: said at converge, at sync and at `create-stack`, with the commands to run; the other repositories of the project converge (Tasks 1, 2).
3. **A problem that names no ticket** (a refresh that failed, an executor whose state is unknown): it stays in `problems`, attached to nothing, and no ticket line shows it (Task 3).
4. **`forge ship` run from a clone of another repository, or from no clone**: it works in the configured clone and says which; with none configured and none here, it names the repository and the command that sets the path, and pushes nothing (Task 5).
5. **A command without a ticket and without a terminal** (a script): no menu, the usage, exit 1 (Task 4).

---

### Task 1: The default branch, and the empty repository

**Files:**
- Create: `cli/lib/repo-base.ts`
- Modify: `cli/lib/project-config.ts`, `cli/lib/mirror.ts`, `cli/lib/project.ts`, `cli/lib/commands/team.ts` (`sync`, `converge`, `repositories`), `cli/lib/api/refresh.ts`
- Test: `tests/repo-base.test.ts`, `tests/project-config.test.ts`, `tests/mirror.test.ts`, `tests/team-command.test.ts`

**Interfaces — Produces:**
- Config: `project.repositories.<name>.base`, optional, a branch name (`isBranchBase`), `null` by default.
- `remoteDefaultBranch(ctx, ownerRepo, remote, key?): Promise<string | null>`: `git ls-remote --symref <url> HEAD`, the branch `HEAD` points to; `null` for a repository with no commit. A failure is a `ForgeError`.
- `repo-base.ts`: the default branch of each repository, kept in a file beside the mirrors (`bases.json`, written by temporary file then rename): `recordBase(name, branch | null)`, `repoBase(p, name): string | null` (the configured `base` when there is one, else the recorded one).
- `ensureRepoMirrors`, `refreshOriginMirror` and `refreshKeyed` record the default branch after each fetch.
- `EMPTY_REPO(name, ownerRepo, host?)`: the one sentence, `<name> (<owner/repo>) has no commit yet: push a first commit to it, then run forge team sync <name>`. `forge team converge` and `forge team sync` print it as a warning and go on with the other repositories.
- `forge team repositories` gains, per repository, `"base": <branch | null>`.

- [ ] **Step 1: Write the failing tests**, with real repositories in a temporary folder: `remoteDefaultBranch` gives `develop` for a repository whose `HEAD` is `develop`, and `null` for one with no commit; a configured `base` wins over the recorded one; converge on a project with one empty repository and one normal warns with the sentence naming the first and still creates the second's mirror; `repositories` prints `"base":"develop"`.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: la branche de base d'un dépôt est sa branche par défaut, et un dépôt vide est dit`.

### Task 2: No ticket and no stack on a base that is not there

**Files:**
- Modify: `cli/lib/api/missions.ts` (a verb `base`, and `assign`'s message), `cli/lib/orchestrator/host.ts`, `cli/lib/orchestrator/channel.ts` (`create-tickets`, `create-stack`)
- Test: `tests/api-missions.test.ts`, `tests/orchestrator-channel.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:**
- API verb `base`, control only: `{"op":"base","repository":<name>}` → `{"ok":true,"base":<branch | null>,"present":<boolean>}` (`present`: the branch is in the origin mirror). Quiet, as `stack`. `HostApi.base(repository)`.
- `create-tickets`: a ticket given without a base gets `host.base(repository).base`; the fallback to `"main"` is removed. No base known (an empty repository): refused, `<repository> has no commit yet: push a first commit to it, then run forge team sync <repository>`, nothing created.
- `create-stack`: refused the same way when the ticket's base is not present, naming the branch: `<repository> has no branch <base>: …`.
- `assign` on the host: when the base ref is missing in the executor's clone, the same sentence in place of git's `invalid reference`.

- [ ] **Step 1: Write the failing tests**: `base` answers `develop, present` and `null, absent`; an executor sending `base` is refused; `create-tickets` without a base on a repository whose default is `develop` creates the ticket on `develop`; on an empty repository it creates nothing and answers the sentence; `create-stack` on a ticket whose base is absent is refused and the ticket stays in `spec`.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: pas de ticket ni de pile sur une base absente, et une phrase qui dit quoi faire`.

### Task 3: A stuck ticket says why, and `forge retry`

**Files:**
- Modify: `cli/lib/orchestrator/tick.ts`, `cli/orchestrator.ts`, `cli/lib/orchestrator/channel.ts`, `cli/lib/commands/team.ts`, `cli/lib/laptop/reading.ts`, `cli/lib/commands/tickets.ts`, `container/forge-team`
- Create: `cli/lib/commands/retry.ts`
- Modify: `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/orchestrator-tick.test.ts`, `tests/orchestrator-channel.test.ts`, `tests/tickets-command.test.ts`, `tests/retry.test.ts`

**Interfaces — Produces:**
- `Problem = { ticket: string | null; subtask: string | null; text: string; retryAt: string | null }`. `TickReport.problems: Problem[]`; `problemText(p): string` gives today's line, so the journal and `forge team status`'s `PROBLEMS` section print what they print today. A refused mission carries `retryAt`, the end of its wait.
- The channel's `tickets` reply, with `--full`: each ticket gains `problems: [{ text, retryAt }]`, those whose `ticket` is its id; the reply's own `problems` keeps every line, as today.
- `forge team tickets-read`: the same field, passed through. `TicketLine` gains `problems`.
- `forge tickets` and `forge ticket` print each of a ticket's problems under it, indented: `stuck: <text>` and, with a `retryAt` in the future, ` (next try in <n> min)`.
- On the reserved channel: `{"op":"retry","id":<ticket>}` → `{"ok":true,"cleared":<n>}`: the waits of that ticket's sub-tasks and of its QA are forgotten. `forge team retry <ticket>` on the host; `forge retry <ticket> [--host <name>]` on the human's machine: `<ticket>: the orchestrator tries again at its next turn.`, or `<ticket>: nothing was waiting.`

- [ ] **Step 1: Write the failing tests**: an assign the host refuses gives a problem with the ticket, the sub-task and a `retryAt` five minutes ahead; a failed refresh gives one with `ticket: null`; `tickets --full` attaches the first to its ticket and the second to none; `forge tickets` prints `stuck: …` with `next try in 5 min`; `retry` clears the wait so the next turn assigns again, answers `cleared: 0` for a ticket that waited for nothing, and is an unknown verb on the Pilot's channel.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run test:unit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: un ticket bloqué dit pourquoi depuis la machine de l'humain, et forge retry réessaie tout de suite`.

### Task 4: A command without its ticket

**Files:**
- Create: `cli/lib/laptop/pick-ticket.ts`
- Modify: `cli/lib/commands/ship.ts`, `comments.ts`, `pilot.ts`, `tickets.ts` (`cmdTicket`), `cancel.ts`, `retry.ts`
- Test: `tests/pick-ticket.test.ts`

**Interfaces — Consumes:** `readTickets` (`cli/lib/laptop/reading.ts`). **Produces:**
- `pickTicket(ctx, host, { statuses: string[]; verb: string }): Promise<string>`: the tickets in those statuses. None: `ForgeError`, `no ticket to <verb> (it takes one in <statuses>)`. At a terminal: one ticket is offered (`<verb> T-3 (<title>)?`), several are a menu; a refusal is `ForgeError("nothing done")`. Without a terminal: `ForgeError` with the command's usage and one line per ticket.
- Statuses per command: `ship` → `human-review`; `comments` → `pr-review`; `pilot` → `todo`, `spec`, `human-review`; `ticket` and `cancel` → every status but `done` and `cancelled`; `retry` → `dev`, `qa`.
- `forge fetch` without a ticket is left as it is.

- [ ] **Step 1: Write the failing tests**, with a fake host and a fake prompt: one ticket in `human-review` is offered to `ship` and taken on yes; two are a menu; none is the error naming the status; without a terminal the usage lists the two tickets and nothing is asked.
- [ ] **Step 2: Run** `node --test tests/pick-ticket.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: une commande lancée sans son ticket propose ceux auxquels elle s'applique`.

### Task 5: The working clone in the local configuration

**Files:**
- Create: `cli/lib/laptop/clones.ts`
- Modify: `cli/lib/laptop/state.ts`, `cli/lib/commands/fetch.ts` (`fetchAgents`), `ship.ts`, `comments.ts`
- Test: `tests/laptop-clones.test.ts`, `tests/ship.test.ts`

**Interfaces — Produces:**
- `LaptopHost` gains `clones?: Record<string, string>`: per repository name of the host's project, the absolute path of the working clone.
- `workingClone(ctx, host, repository: { name: string; repo: string }, cwd): Promise<{ root: string; note: string | null }>`:
  - a configured path that is a clone of `repo` (its `origin`, compared as `remoteRepo` does): that path, `note` `working in <path>` when it is not the current directory's clone;
  - a configured path that is not: `ForgeError`, `<path> is no longer a clone of <owner/repo>: set it again with forge project --host <host>`;
  - none configured, and `cwd` inside a clone of `repo`: that clone, recorded, `note` `recorded <path> as the clone of <name>`;
  - none configured, and not in one: `ForgeError`, `<name> (<owner/repo>) has no clone set on this machine: run this from a clone of it, or set its path with forge project --host <host>`.
- `setClone(host, name, path)`, used by plan 3's `forge project`.
- `forge ship`, `forge fetch <ticket>` and `forge comments` take the ticket's repository first (from the host), then `workingClone`, and print the note.

- [ ] **Step 1: Write the failing tests**, with clones in a temporary folder: a configured clone is used from another directory, with the note; a configured path that became a clone of another repository is the error and nothing is pushed; no path, run inside the clone: recorded; no path, run elsewhere: the error naming the repository; `forge ship T-3` run from the home directory ships from the configured clone.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: le clone de travail de chaque dépôt est dans la config locale, les commandes ne dépendent plus du dossier courant`.

### Task 6: Messages, integration and docs

**Files:**
- Modify: the messages found in step 1, `tests/integration/orchestrator.test.ts`, `docs/tickets.md`, `docs/commands.md`, `docs/project.md`, `docs/troubleshooting.md`, `docs/reading.md`, `CLAUDE.md`, `SECURITY.md`

- [ ] **Step 1: Messages.** Find every message that names a placeholder for something the code knows (`grep -rn '<repository>\|<ticket>\|<name>' cli/lib --include='*.ts' | grep -v 'Usage\|usage'`), and give each the real value. Usage lines keep their placeholders.
- [ ] **Step 2: Integration**, on a real Incus: a project whose repository has `develop` as its default branch; a ticket created without a base gets a mission on `origin/develop`. A project with an empty repository: converge warns, `create-stack` is refused with the sentence.
- [ ] **Step 3: Docs**: `docs/troubleshooting.md` gains **Nothing moves** (read `forge tickets`, then `forge retry`); `docs/tickets.md` no longer tells to write `ticket.md` by hand as the way to create a ticket (it stays as the format's reference); `docs/commands.md` gains `forge retry` and says a ticket can be left out; `docs/project.md` gains `base` and the working clone; `docs/reading.md` the `problems` field; `CLAUDE.md` and `SECURITY.md` the two verbs (`base`, `retry`).
- [ ] **Step 4: Run** `npm test` (all but the `test:bash` cases of #178 on the dev VM), `npm run check`, and `FORGE_INTEGRATION=1 npm run test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: les garde-fous d'une première installation`.
