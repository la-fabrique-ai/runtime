# A merge is recognised in any state of the ticket: the finding (T-72.1)

Written before any code, as the ticket asks. No code changes in this sub-task.
Line numbers are those of `origin/main` at `cfc1e25a`.

**Verdict: the brief's cause is confirmed, and the Pilot's reading is right on
every line it cites. Nothing contradicts the brief, so no question to the
human. Two things the brief does not say, and sub-tasks 2 and 3 must carry:
the orchestrator's "waits for forge sync" branch is a dead end for every
state `forge sync` does not read (section 1), and the replacement's empty
answer does not catch a squash merge whose lines changed afterwards
(section 3).**

## 1. The order of events, and the two dead ends

1. **Three actors, three clocks.** GitHub merges (the human, one click per
   pull request). The human's machine reads the pull requests, one pass of
   `forge sync` (`workstation/src/commands/git/sync.ts`; `--watch` default
   300 s, `:61`; the console watches in seconds). The orchestrator ticks every
   `--poll` seconds (at least 2, `containers/control/src/orchestrator.ts:58`;
   loop `:221`). The three share nothing but the ticket store.
2. **The course (case 1 of the brief).** A pass reads a ticket's sub-tasks one
   after the other (`sync.ts:199-233`), keeps the merged ones in `merged`, and
   sends them in **one** `pr-states` call after the loop (`:234`, `sendMerged`
   `:274`). Two merges one second apart: the pass reads PR A (merged) and PR B
   (still open, `note("open")`, `:217`), sends `[A]`; B merges a second later;
   the next tick sees the base moved and B (alone in the stack, A being out of
   it by `stackOf(..., merged)`, `shared/src/ticket/model.ts:363`) is stale.
   `replaceFrom` asks the host (`tick.ts:1896`); every commit of B is already in
   the base, so the replay answers `no-object` (`host/src/services/git/replay.ts:212`).
   Because B has a pull request, the orchestrator does **not** close it: it
   writes "waits for forge sync to note the merge" and returns `failed`
   (`tick.ts:1919-1925`). Confirmed, as the Pilot read it.
3. **Dead end A: the wait is for a pass that never looks.** That wait is only
   true for a ticket in `pr-review`: `sync.ts:187` asks for `["pr-review"]` and
   `:191` skips everything else. In `qa`, `dev` or `human-review` nobody ever
   notes the merge. `replaceFrom` returns `failed` on every tick, forever; the
   QA loop (`tick.ts:969-973`) `continue`s on that result, so **no QA starts**
   (cases T-31, T-53 in `qa`). In `watchStacks` (`:2041`) the ticket was
   already put back in `qa` *before* the replacement (`:2093-2103`), so a
   `human-review`/`pr-review` ticket enters this same loop and stays there.
   That is how T-31/T-53 got there: shipped (`pr-review`), base moved,
   `watchStacks` sent it to `qa`, the bottom branch is merged, and no pass
   reads a `qa` ticket.
4. **Dead end B: the stack above the merged branch is never replaced.**
   `replaceFrom` iterates from the stale branch up and returns at the first
   non-"all" outcome (`tick.ts:1919-1925` returns `failed` inside the loop).
   The branches above the merged bottom are therefore not replayed: this is
   T-50 (three commits merged by PR 551 at the bottom, rest in conflict with
   `main`, nothing moves). The cause is the same wait, not the conflict.
5. **`pr-states` is already open to the four states.** `channel.ts:1239`
   `PR_STATES_STATUSES = ["pr-review", "human-review", "qa", "dev"]`, enforced
   `:1247`; a ticket there becomes `done` once every live implementation
   sub-task is in the merged notes (`:1274-1279`), whatever the state, with no
   QA. Confirmed. What is missing on the host side for point 3 is **not the
   statuses**: it is (a) the retirement of a replacement mission and the
   release of its executor when a sub-task is noted merged (nothing in
   `prStates` touches `d.host`), and (b) the orchestrator learning the merge
   itself (section 3).
6. **`merged` is the narrow one.** `channel.ts:1049-1053` answers
   "only a ticket in pr-review is merged" outside `pr-review`; it sets the
   ticket `done` directly, **without** looking at any sub-task, any executor
   or the repository. Confirmed. (It is the verb behind `forge comments`;
   point 4 of the brief needs a new verb rather than a widening of this one,
   which trusts the caller.)
7. **Where a short wait or another order would be enough.** For the course
   alone, *reading each ticket's pull requests again just before sending*, or
   sending `pr-states` per pull request as it is read (not after the loop), would
   shrink the window from "the whole pass" to a few hundred milliseconds. It
   would not remove it: the merge can still land between the read and the
   tick. A wait in the orchestrator (give a `no-object` branch with a pull
   request one more turn) only moves the window and still depends on a pass
   that does not read the ticket (dead end A). **Neither is enough; the fix is
   the orchestrator recognising the merge on the host's repository**
   (point 2 of the brief), with the pass reading every state (point 1) as
   the second source. Sending per pull request is a cheap, safe addition in
   sub-task 2 (`sync.ts:234`) and is recommended there; it is not the fix.

## 2. What the delivered tickets already changed

- **The program replaces without an agent** (T-42, then T-48 for the
  all-empty case): `host/src/services/git/replay.ts`. `current` (already on
  its base, `:134-138`), `replaced`, `no-object` (`:212`), `needs-agent`
  (conflict `:178`, empty-commit `:192,194`, odd commit...). Nothing to ask
  for: the orchestrator already calls it first for every stale branch
  (`tick.ts:1896`).
- **The host refuses a replacement on a wrong base**: `refuseReplace`,
  `host/src/container-api/missions.ts:1869-1880` (a base other than the
  record's, or a branch an executor holds). So a mission cannot be
  retired by a replacement that moves the branch under the executor, and a
  replacement of a merged branch cannot be forced onto another base. What it
  does **not** do: say a branch is merged. The only host-side signals are the
  replay's `no-object` and the git ancestry check.
- **`forge ship` re-delivers a replaced stack** (T-60.2, `90fc9398`,
  and T-60.3): `workstation/src/commands/git/ship.ts:112-123`: a merged
  bottom pull request is skipped and the one above goes onto its base
  (`prBaseFor`, `notShipped`). Unchanged and sufficient for point 5 in its
  planning part. What it still refuses is the **status**: `ship.ts:82` accepts
  only `human-review` and `pr-review` and requires `t.unfinished.length ===
  0`; a ticket the orchestrator moved to `qa` or `dev` is refused with
  "its stack still moves". That refusal is the thing point 5 changes (with the
  "branches unchanged since the review" check of the spec); the merged-skip
  and re-plan logic is already there and is not asked for again.
- **Cancel** (`channel.ts:1149-1163`): `cancelSubtask` only takes a ticket in
  `dev`, refuses a `done` sub-task, and asks the repository nothing. A merged
  branch is not refused. Point 6 is therefore entirely missing, as the brief
  says; the check "branch tip in the base" is new (host `base`/`seen`
  verbs, `host-client.ts`, are the nearest existing material).
- **Sub-tasks noted merged leave the stack** (T-28 / decision 50):
  `mergedOf` (`shared/src/ticket/merged.ts:10`) feeds `stackOf`, `missionBase`,
  `qaCandidates`, `toShip`. Nothing to add: a sub-task noted merged is already
  out of the stack, so the replacement of the rest starts on the right base.

## 3. The squash merge

- `reachedBase` (`workstation/src/services/git/pr.ts:74`) proves a merge from
  the **poste**, by asking GitHub (`compare base...oid`): the merge or squash
  commit is in the base. That is the sync's source and it is fine for a
  squash (the squash commit is in the base).
- **The host cannot say it.** After a squash, the branch's tip is **not** an
  ancestor of the base (`merge-base --is-ancestor`, `replay.ts:137`, fails).
  Only the replay can say it: each commit is three-way merged onto the base
  (`:176`), and a squash that landed the same diff gives a tree identical to
  the base's (`:187`): all commits empty, `no-object` (`:212`).
  Confirmed as the brief says. This is the repli of the brief.
- **Limits of the repli, to carry as stated in the spec and tested in sub-task 2:**
  1. If the base moved on after the squash and touches the same lines, the
     three-way merge conflicts: `needs-agent("conflict")`, not an empty
     replay. The orchestrator then sends a merged branch to an agent. The
     state of the pull requests (known merged) is the only thing that stops it;
     so point 2's *first* test is the state of the pull requests, the repository
     only the second.
  2. One empty commit among non-empty ones is `needs-agent("empty-commit")`
     (`replay.ts:194`): a partially merged branch is for an agent, as today.
  3. A commit signed or rewritten by `forge ship` re-signing is a new commit
     with the same tree: the replay deals with it (tree-based), which is why
     the empty test is by tree and not by commit id.
  4. `no-object` with a PR is **not proof of a merge** by itself: the same
     answer arises when the branch's changes were made by *another* merged
     ticket (the brief's own caveat, "what delivered tickets already
     changed"). The decision must therefore be: PR known merged (state), or
     tip in the base (ancestor), or `no-object` **and** a pull request that is
     not open. A `no-object` on a branch whose pull request is still open is a
     different case (the code is in `main` by another route) and stays on the
     existing wait/`closeWithoutObject` path, not "merged".

## 4. What to ask of sub-tasks 2 to 4 (only what is missing)

- Sub-task 2: `sync.ts` reads every non-terminal state that has pull requests
  (ask `readTickets` for `dev`, `qa`, `human-review`, `pr-review`; the
  `pr-states` verb needs no change), and may send per pull request. The
  orchestrator, before `host.replace`, asks the repository (tip in base, via
  the existing `seen`/`base` material or a new read-only verb) and the last
  merged notes; on `no-object` with a non-open pull request it **notes the
  merge itself** (the same `[forge pr] merged:` line, `mergedText`) instead
  of writing the wait, retires a replacement mission and releases its
  executor, sets `done` without QA if all are merged, and carries on with the
  rest of the stack (dead end B). Tests of transition from `dev`, `qa`,
  `human-review`, the course, and T-50's three merged commits.
- Sub-task 3: the human verb/command with named capability, the cancel
  refusal, and `forge ship` accepting a half-delivered ticket out of
  `human-review` (the merged-skip logic is already in `ship.ts:123-131`).
- Not asked: another replacement path, a change to `refuseReplace`, GitHub
  from the host.

## 5. What is not verified here

No code ran (no code changed). The three real tickets (T-31, T-53, T-50) are
not readable from this container; their state is taken from the spec. The
`--poll` default is not read (set by the unit that starts the orchestrator).
