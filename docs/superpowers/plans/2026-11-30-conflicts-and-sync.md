# Conflicts and sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Several tickets run at once on one repository: a ticket is rebased only when it conflicts with its base, before and after its QA, and the base and the pull requests are refreshed without a hardware-key touch at every pass.

**Architecture:** The host's `stack` verb learns a trial merge, so "needs a rebase" means "conflicts", not "the base moved". The orchestrator asks it for every ticket from `qa` to `pr-review` and reuses the send-back it already has. Merged sub-tasks are told through the reserved channel and leave the stack. Refreshing has three modes: a read-only deploy key the host uses by itself, `forge sync --watch` from the human's machine, and `forge sync` once.

**Tech Stack:** TypeScript run by Node 24, `node:test`. `git merge-tree --write-tree` (git 2.38 or later, on the host). `gh` on the human's machine. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-30-conflicts-and-sync-design.md` (decisions 48 to 52). One pull request, branch `agent/conflicts-and-sync`, from `origin/main` once `agent/local-reading` is merged.

## Global Constraints

- Commit messages conventional and in French; code comments in French; messages shown to an agent or to the human in English.
- **A base that moved is not a reason to rebase.** Only a conflict is. Inside a stack, a lower branch that changed still rebases the ones above.
- **A trial merge that fails is neither clean nor a conflict**: a problem line, the ticket untouched.
- **The connector does not change.** Merged sub-tasks live in an orchestrator comment.
- A deploy key never enters a container, is never printed, never travels in an argv beyond its path.
- The host still cannot push; `forge` still installs nothing on the host's OS (no timer).
- A status changes only through the orchestrator: its own turn, or the reserved channel.
- Tests stay lean (the cases named in each task); no test on documentation.

## Review Focus

1. **The base moved and the ticket merges cleanly**: no mission, no status change, the QA runs (Task 2).
2. **A ticket in `pr-review` whose bottom pull request was squash-merged**: the next sub-task becomes the bottom and is rebased only if it conflicts; the merged one is never given a mission (Task 3).
3. **The trial merge cannot run** (the base branch was deleted upstream, an object is missing): a problem line naming the ticket; it is not sent back, and its QA is not started (Tasks 1, 2).
4. **A deploy key that is unreadable, of another mode, or refused by GitHub**: converge refuses the first two; a refused fetch is a problem line, the mirror keeps what it had, and `forge sync` still works (Task 4).
5. **`forge sync --watch` when the host or `gh` does not answer**: it says which, keeps running, and tries again at the next interval; `--json` prints nothing that looks like data for that pass (Task 5).

---

### Task 1: The host tells a conflict from a move

**Files:**
- Modify: `cli/lib/api/missions.ts` (`stack`), `cli/lib/orchestrator/host.ts` (`StackBranch`, `StackState`, `parseStack`)
- Test: `tests/api-missions.test.ts`, `tests/orchestrator-host.test.ts`

**Interfaces — Produces:**
- `StackBranch` gains `top: string | null`: for a branch whose base is `origin/<b>`, the branch at the top of its stack; `null` otherwise. The request's `branches` entries carry it (a missing `top` is read as `null`).
- `StackState` gains `behind: boolean`. For a base in the team mirror: `behind` is `false`, `current` as today. For `origin/<b>`: `behind` is `builtOn !== baseTip`; `current` is `!behind`, or the trial merge of `top`'s tip with `baseTip` is clean.
- `trialMerge(ctx, repository, baseTip, topTip): Promise<"clean" | "conflict">`: `git merge-tree --write-tree --no-messages <baseTip> <topTip>` in the team mirror, with the origin mirror's objects reachable (`GIT_ALTERNATE_OBJECT_DIRECTORIES`); exit 0 is clean, exit 1 a conflict, anything else a `ForgeError` (`cannot try the merge of <branch> with <base>: …`).
- The branch record keeps the last clean pair, `clean: { base: string; top: string } | null`: the same pair is not merged again.

- [ ] **Step 1: Write the failing tests**, with real repositories in a temporary folder: a base that moved on another file gives `behind: true, current: true`; a base that moved on the same lines gives `behind: true, current: false`; a base that did not move gives `behind: false, current: true`; a conflict that comes only from the top sub-task of a two-branch stack still marks the bottom branch not current; a base branch that is gone is an error naming the branch; the second call with the same tips runs no merge.
- [ ] **Step 2: Run** `node --test tests/api-missions.test.ts tests/orchestrator-host.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: l'hôte distingue une base qui a bougé d'un conflit, par une fusion d'essai`.

### Task 2: The orchestrator rebases on a conflict, before and after the QA

**Files:**
- Modify: `cli/lib/orchestrator/rule.ts` (`qaCandidates` fills `top`; a function for the tickets to watch), `cli/lib/orchestrator/tick.ts`
- Test: `tests/orchestrator-rule.test.ts`, `tests/orchestrator-tick.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:**
- `stacksToWatch(tickets): { candidates: QaCandidate[]; problems: string[] }`: as `qaCandidates`, for the tickets in `human-review` and `pr-review` whose sub-tasks are all finished.
- In the turn, before the QA loop: for each of them, `host.stack`; a branch not current sends the ticket back as the QA loop does today (the lowest such sub-task `ready` with the reason `rebase`, then the ticket in `dev`), with a comment of the orchestrator: `[forge rebase] <branch> conflicts with <base>: rebased, then QA again.` A `HostError` is a problem line (`<ticket>: stack: …`) and nothing changes.
- The QA loop keeps its own check: it now rebases only on a conflict, since `current` changed its meaning.
- A ticket waiting for an answer (`waiting`) is not sent back.

- [ ] **Step 1: Write the failing tests**, with the fake host: a ticket in `qa` whose stack is `behind` and `current` gets its QA; a ticket in `human-review` and one in `pr-review` with a branch not current go to `dev`, their bottom sub-task `ready` with `rebase`, and the comment is written once (the turn replayed adds none); a host error on the stack leaves the ticket in its status and starts no QA; a ticket in `pr-review` that is current is left alone.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: un ticket n'est rebasé que sur un conflit, avant comme après sa QA`.

### Task 3: A merged sub-task leaves the stack

**Files:**
- Create: `cli/lib/orchestrator/merged.ts`
- Modify: `cli/lib/orchestrator/rule.ts`, `cli/lib/orchestrator/channel.ts` (reserved verbs), `cli/lib/commands/team.ts`
- Test: `tests/orchestrator-merged.test.ts`, `tests/orchestrator-rule.test.ts`, `tests/orchestrator-channel.test.ts`, `tests/team-command.test.ts`

**Interfaces — Produces:**
- `merged.ts`: `MERGED_LINE = /^\[forge pr\] merged: ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/`; `mergedOf(comments): Set<string>` (the union over the orchestrator's `note` comments whose first line matches); `mergedText(ids: string[]): string`.
- `stackOf(subtasks, repository, merged?: Set<string>)`: without the merged ones. `missionBase` takes the same set, so the first sub-task not merged has the repository's base. `qaCandidates` and `stacksToWatch` pass it.
- A fix whose sub-task is merged: a `RuleError`, `<fix> fixes <sub-task>, whose pull request is merged: it needs a sub-task of its own`, shown as a problem line.
- On the reserved channel: `{"op":"pr-states","id":<ticket>,"merged":[<sub-task id>…]}` → `{"ok":true,"done":<boolean>}`. Each id must be an implementation sub-task of the ticket that has a pull request; the ticket must be in `pr-review`, `human-review`, `qa` or `dev` (a `done` ticket answers `{"ok":true,"done":true}`). Ids not yet recorded are added in one comment. When every live implementation sub-task is merged, the ticket becomes `done`. Logged as `pr-states <id>: <n> merged`.
- On the host: `forge team pr-states <ticket>` (the JSON list on standard input), through `humanClient`, listed in the usage as "called by forge sync". `forge team merged` stays.

- [ ] **Step 1: Write the failing tests**: `mergedOf` reads two comments and ignores one written by another author; with `T-1.1` merged, the stack of `T-1` starts at `T-1.2` and its base is `origin/main`; a fix on a merged sub-task is a problem line; `pr-states` records an id once (sent twice, one comment), refuses an id that is not of the ticket and writes nothing, and sets the ticket `done` when the last one is merged; the verb sent on the Pilot's channel is an unknown verb.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run test:unit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: une sous-tâche dont la PR est fusionnée sort de la pile`.

### Task 4: The deploy key and the host's refresh

**Files:**
- Modify: `cli/lib/project-config.ts`, `cli/lib/mirror.ts`, `cli/lib/commands/team.ts` (`refreshOriginMirror`, converge), `cli/lib/api/missions.ts` (the `refresh` verb), `cli/lib/orchestrator/host.ts`, `cli/lib/orchestrator/tick.ts`
- Test: `tests/project-config.test.ts`, `tests/mirror.test.ts`, `tests/api-missions.test.ts`, `tests/orchestrator-tick.test.ts`

**Interfaces — Produces:**
- Config: `project.repositories.<name>.deployKey`, optional, an absolute path or `~/…`, `null` by default.
- `checkDeployKey(path): void`: a regular file (no link followed), owned by the current user, mode `0600`; otherwise a `ForgeError` naming the path and what is wrong, never its content. Called by `forge team converge` for each declared key.
- `refreshMirror(ctx, mirror, ownerRepo, remote, key?: string)`: with a key, the fetch runs with `GIT_SSH_COMMAND` set to `ssh -i <key> -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes`, and `SSH_AUTH_SOCK` removed from its environment. `refreshOriginMirror` passes the repository's key when it has one, for the LFS fetch too.
- API verb `refresh`, control only, no field: for each repository with a deploy key whose origin mirror was last fetched more than `REFRESH_MS = 300_000` ago (the mirror's `FETCH_HEAD` date), refresh it. Reply `{"ok":true,"refreshed":[<name>…],"failed":[{"repository","error"}…]}`; a failure never fails the verb. No line in the journal, as `stack`.
- `HostApi.refresh()`; the turn calls it first, and each `failed` entry is a problem line (`<repository>: refresh: <error>`).

- [ ] **Step 1: Write the failing tests**: the config refuses a relative `deployKey`; `checkDeployKey` refuses a file of mode `0644` and a symbolic link, naming the path; with a key, the fetch's environment holds the `GIT_SSH_COMMAND` above and no `SSH_AUTH_SOCK`; `refresh` skips a repository without a key and one fetched a minute ago, refreshes one fetched ten minutes ago, and reports a fetch that fails under `failed` while still answering `ok`; `refresh` sent by an executor is not a verb of the executor container; a failed refresh is a problem line and the turn goes on.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: une clé de déploiement facultative, avec laquelle l'hôte rafraîchit seul le miroir d'un dépôt`.

### Task 5: `forge sync` on the human's machine

**Files:**
- Create: `cli/lib/commands/sync.ts`
- Modify: `cli/forge.ts`, `cli/lib/side.ts`, `cli/lib/commands/completion.ts`, `cli/lib/commands/team.ts` (`tickets-read` gains the base's state), `cli/lib/commands/tickets.ts`
- Test: `tests/sync-command.test.ts`, `tests/team-command.test.ts`

**Interfaces — Consumes:** `readTickets` and `forge team tickets-read` (plan d of the briefs), `prState` (`cli/lib/laptop/pr.ts`), `remoteAttachForwarding`, Task 3's `forge team pr-states`. **Produces:**
- `forge team tickets-read`: each ticket gains `"base": "current" | "behind" | "rebasing" | null` (`null` for a ticket with no branch yet) and `"repository": <owner/repo> | null`; the JSON's version stays 1 (fields are added, none renamed). `forge tickets` prints `(behind <base>)` or `(rebasing on <base>)` after what waits.
- `forge sync [--watch [<minutes>]] [--json] [--host <name>]`, a laptop command that needs no clone. One pass, in this order:
  1. each repository without a deploy key: `forge team sync <name>` on the host with the agent forwarded; a failure is said and the pass goes on;
  2. the tickets in `pr-review` (`tickets-read`), and for each sub-task with a pull request its state by `gh` (`prState`, with the ticket's `repository`);
  3. `forge team pr-states <ticket>` for each ticket with a merged sub-task.
  It prints one line per repository (`<name>: refreshed`, `<name>: refreshed by the host (deploy key)`, or the failure) and one per ticket in `pr-review` (`<id>: <n> of <m> merged`, `<id>: every pull request is merged, the ticket is done.`). Exit 0 when the pass ran, 2 when the host does not answer.
- `--watch`: repeats the pass every `<minutes>` (5 by default, 1 to 60), until interrupted; a pass that fails is said, and the next one runs. `--json`: one line per pass, `{"version":1,"at":<ISO date>,"repositories":[{"name","refreshed":<boolean>,"by":"agent"|"deploy-key","error":<string|null>}],"tickets":[{"id","merged":<n>,"total":<m>,"done":<boolean>}]}`, and nothing else on standard output.
- `gh` missing or logged out: steps 2 and 3 are skipped with one line saying so; step 1 still runs.

- [ ] **Step 1: Write the failing tests**, with a fake host and a fake `gh`: a pass refreshes the repository without a key and not the one with a key; a ticket with one of two pull requests merged sends that sub-task to `pr-states` and prints `1 of 2 merged`; with `gh` logged out, the repositories are refreshed and no `pr-states` is sent; a host that does not answer gives exit 2 and, with `--json`, nothing on standard output; `--watch 0` is refused; `forge tickets` prints `(behind main)` for a ticket whose base moved.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge sync rafraîchit les miroirs et l'état des PR, une fois ou à intervalle`.

### Task 6: Integration and docs

**Files:**
- Modify: `tests/integration/orchestrator.test.ts`, `README.md`, `CLAUDE.md`, `container/CLAUDE.md`, `SECURITY.md`, `docs/reading.md`, `docs/superpowers/specs/2026-11-25-ticket-driven-forge-design.md` (the cascade's section)

- [ ] **Step 1: Integration**, on a real Incus: two tickets on one repository, both through QA; the first is pushed to the base in the origin mirror by the test. With a change to another file, the second stays in `human-review` and no mission starts; with a change to the same lines, it goes back to `dev`, a rebase mission is assigned, and its branch record's `builtOn` is the new tip once the mission is done.
- [ ] **Step 2: `README.md`**: a section **Several tickets at once**: what happens on a conflict, the three ways to refresh with one example each, how to create a read-only deploy key and declare it. The commands table gains `forge sync`.
- [ ] **Step 3: `CLAUDE.md`** (the orchestration paragraph, the CLI line, « Sécurité » for the deploy key), **`container/CLAUDE.md`** (a rebase mission may now come after a QA or a shipment), **`SECURITY.md`** (the deploy key, `refresh`, `pr-states`), **`docs/reading.md`** (the `base` field, `forge sync --json`), and the ticket-driven spec (the cascade rebases on a conflict; decision 48).
- [ ] **Step 4: Run** `npm test` (all but the `test:bash` cases of #178 on the dev VM), `npm run check`, and `FORGE_INTEGRATION=1 npm run test:integration`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: plusieurs tickets à la fois sur un dépôt, les conflits et le rafraîchissement`.
