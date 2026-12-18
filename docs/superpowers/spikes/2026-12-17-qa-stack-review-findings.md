# T-52.1 — Findings before the QA reads the whole stack

No code changed. Every reference is `path:line` on `agent/T-49.4` (4cfdb2a9), the base of this ticket.

## 1. What a stack review costs, measured

**Method.** The largest real ticket on the team mirror whose stack is still readable as one range: T-46 (preview per repository), `origin/main...team/agent/T-46.4`: 12 commits, 48 files, +1831/−498, a 259 KB diff (about 65k tokens of diff). One fresh-context `branch-reviewer` was asked to read the whole diff against the commit messages (the brief is not available for T-46) and look for broken promises, failing scenarios, false docs and broken repository rules, running nothing. The executor is a VM with 7.8 GiB and 7 CPUs. Memory was sampled every 5 s.

| | Measured |
|---|---|
| Duration | 114 s (one sub-agent run, 14 tool calls) |
| Tokens of the sub-agent | 126,566 |
| Container memory in use | 2341 MiB before, 2355 MiB at the peak (+14 MiB) |
| `claude` process RSS | 201 MiB before, 218 MiB at the peak |

The sub-agent runs inside the QA's own `claude` process (its transcript is `<session>/subagents/*.jsonl`, read as part of the run: `host/src/services/sessions/agent-usage.ts:114-128`), so it adds no process and no checkout beyond the files it reads. Its result was a 60-line summary: only that comes back into the QA's context, not the 259 KB.

**It found real things** on a ticket that had passed its own review: a doc promise the code breaks (values "never an argument" while `serviceArgv` puts them in `--env`), a write that a corrupt neighbour entry blocks, read verbs that write, a stale console sentence, a contract shape change not in `docs/reading.md`. None was an obvious blocker; each carried `path:line` and separated read from deduced when asked to.

**Does it fit in the QA mission? Yes.** Reasons:
- Memory: the review is read-only and adds ~14 MiB; the memory risk of a QA is its checks (`pnpm test`, builds, `docker compose`), which `agent-instructions.md` already serializes ("une seule commande lourde à la fois", `containers/common/agent-instructions.md:13`). A review does not contend with them, but the QA should run it between or before the checks, not inside one.
- Time: about 2 minutes for the biggest stack on the mirror; a QA is dominated by running the project (`qa` skill step 3, `containers/common/skills/qa/SKILL.md:17`). No separate executor, no second mission, no second assignment round-trip (`containers/control/src/orchestrator/tick.ts:817`, `qaCandidates`).
- Limit: the diff must fit the sub-agent's context. T-46 is ~65k tokens; a stack several times larger would not. The consigne must say: past a size (say 300 KB of diff), the reviewer reads the stack sub-task by sub-task (`git diff team/agent/<below>...team/agent/<sub-task>`) and the QA merges the findings, rather than sampling. A new mission kind is not needed for that.
- Caveat: one run, one ticket, no brief and no spec in the prompt (a real QA review adds ~12 KB of them) and no re-review after a fix. The cost of a re-review (point 7 of the spec) is lower by construction: previous findings plus the fix's diff.

Decision for the next sub-tasks (the Pilot's answer says "if it demands its own mission, the next sub-task says so"): **it does not; it stays a step of the QA mission.** `docs/executors.md` needs no cost change beyond one line.

## 2. What `branch-reviewer` and the `review` skill offer

**`branch-reviewer`** (`containers/common/agents/branch-reviewer.md`, 12 lines; listed for the executor role in `containers/common/roles.json:3`):
- Reused as is: read-only tools (`tools: Read, Grep, Glob, Bash`, line 4), a commit range given by the caller (line 6), three dots from the merge base (line 6), "A's commits are not yours" for a stacked base (line 6), findings ranked with `path:line` (line 10), "nothing found: say so" (line 11).
- Wrong for the stack review, hence a new sub-agent file rather than a reuse (the spec asks for "un nouveau sous-agent", split.md sub-task 4): its axis is "one axis given by the caller" (the instruction text or the repository's conventions, line 6, 9); it may run the repository's cheap checks (line 8), which the stack reviewer must not do ("ne relance pas les contrôles coûteux", spec point 1, and the QA already runs them); it ranks blocking/should/minor (line 10), where the stack review must triage into defect / minor / attention and separate **read** from **deduced** (spec points 2, 3, 8); and it excludes the base's commits by design, whereas the stack reviewer starts from the stack's base (`origin/main`), so a previous sub-task's commits are in range.
- What changes in the new file: no `Bash` check-running, an ordered checklist (brief and spec request by request; failing scenarios; reports, comments and docs against the code; repository rules over the whole range), a fixed output (finding with file, line, scenario, `read`/`deduced`; attention points; minor points; what was not read), a re-review mode (previous findings one by one: fixed / not fixed / fixed backwards; then what the fix changes). It must be added to `containers/common/roles.json:3` (`agents`) for the executor role, or the QA will not have it.

**`review` skill** (`containers/common/skills/review/SKILL.md`) is **not a code review**. It is the Pilot's skill (listed for `control`, `roles.json:2`; the executor does not receive it) for taking the human's review of a ticket: sort points into fix / new sub-task / non-blocking ticket and create them (`create-fixes`, `create-ticket`, lines 31-45). What it offers the new feature: nothing to reuse as review logic; it is the **consumer** of the stack review's output on the human's side. Its step 2 sort (fix, new sub-task, non-blocking point) is the same three-way triage the QA will do, and its `create-ticket` path (`forge-team create-ticket <id>`, line 45) is how a follow-up ticket is created today, by the Pilot and only after the human's words. The follow-up proposal (sub-task 3) must not bypass that: acceptance by the human creates the ticket through the same channel.

**What the developer keeps of their review.** Today the developer runs `branch-reviewer` before `done` with their sub-task as axis (`containers/common/agent-instructions.md:23,33`; `containers/executor/executor-prompt.md:15`; also `scout` and `spec-reader`). It stays, because a defect found before `done` costs one commit and not a fix cycle (executor, QA, replacement), and because the developer's report is the QA's material. What retires once the stack review exists, to be done in sub-task 4 (consignes):
- the developer's cheap-check re-run by the reviewer ("ne te contente pas de tes propres résultats", `executor-prompt.md:15`) stays, since the stack reviewer runs nothing;
- **retired from the developer's review:** any attempt to judge the sub-task against the *whole ticket's brief* or against the other sub-tasks (the developer's reviewer sees one sub-task; the stack review does it), and the repository-wide rule sweeps beyond the sub-task's own files; the developer's review shrinks to "this sub-task does what its text says, nothing more, and its own tests/checks pass";
- **retired from the QA's skill:** the sentence "the developer's reviewer already did it" (`containers/common/skills/qa/SKILL.md:17`), which the brief names as the cause of the missed findings, and the exclusion of code reading from the QA's role.

## 3. How forge knows a verdict covers the top: a structured value

Today the QA report is `{ticket, verdict, defects, ran, prs}` (`host/src/container-api/missions.ts:464-466`, `unknownFields(... ["ticket","verdict","defects","ran","prs"])`; type `QaReport`, `shared/src/container-api/missions.ts:45`). Nothing in it names a commit. What forge knows of the tested state:
- The QA clone is detached on `team/<top branch>` by `prepareQa` (`host/src/container-api/missions.ts:1343-1359`, `switch --detach team/agent/<top>` at 1358). The held mission names the top by sub-task and branch only: `heldOf` (`containers/control/src/orchestrator/tick.ts:1486-1488`, `subtask: q.top.id`, `branch: agent/<top>`); the verdict records `Tested: <sub-task>` (`shared/src/ticket/verdicts.ts:70,112`), a name, not a commit.
- At `done`, the host reads the clone's state (clean or dirty, `host/src/container-api/missions.ts:1662-1688`) and, for a QA, appends the journal entry and nothing else (line 1684): it never reads `HEAD` and never compares with the mirror.
- The top moves during a QA: a fix, replacement or peer-driven change makes `qa-stopped` (`host/src/container-api/missions.ts:636-638`, `qaStoppedNotice`; `tick.ts:628-659`).

Proposal for sub-task 2 (a value, not a phrase):
- New optional report field `reviews: [{ "name": "<label the repository's rules give>", "commit": "<full sha>", "verdict": "ok" | "ko" | "findings", … }]`, one entry for the stack review (fixed name) and one per review the repository requires, each naming the commit it covers. Optional for an older report (`unknownFields` is the only place a new field is rejected today: line 466), so the existing shape does not break.
- The sha is compared by **forge, not the agent**: at `done`, the host reads `git rev-parse HEAD` of the QA clone (where the review ran: detached on the top) and `refs/remotes/team/agent/<top>`; an entry whose `commit` is neither the clone's HEAD nor the mirror's current tip is refused with the reason, and the QA runs again — the same refusal path as a missing PR text (`tick.ts:1033-1044`, `missingTexts`). Comparing at `done` in the host keeps one source of truth for "the top" (the mirror), and keeps the orchestrator's verdict step (`onQaDone`, `tick.ts:1026`) unchanged for the compared value: it reads the host's result in the journal entry.
- An ok with no `reviews` entry for the stack review is refused, as an ok without `ran` is (`missions.ts:501-504`); a ko may leave it empty when it stops early.
- The sha is a structured value (`^[0-9a-f]{40}$`), so a phrase in the free report is never what forge relies on.

## 4. Where the QA's model setting lives, and whether the review can have its own

- Settings: `AgentSettings { roles: {pilot, dev, qa}, tickets: {<T-n>: {dev?, qa?}} }`, `shared/src/config/agent.ts:32-52`; defaults `host/src/services/project/agents.ts:30-31`; `forge agents set qa claude --model <name> --effort <level>` or `forge agents set T-3/qa …` (`docs/commands.md:176`, `docs/project.md:636-639`). Resolved per mission by `resolveProfile(readAgentSettings(), roleOfMission(m.kind), m.ticket)` (`host/src/container-api/missions.ts:883`; `agents.ts:105-114`: the ticket's own role first, then the role's), turned into `--forge-model`/`--forge-effort` flags of the session (`profileArgs`, `agents.ts:139-146`), and `forge-agent` passes them as `--model`/`--effort` to `claude` (`containers/common/forge-agent:89-90`). A mission of kind `qa` is the only one that reads the `qa` role (`roleOfMission`, `agents.ts:114`).
- **Does the setting reach a sub-agent?** The sub-agent file (`containers/common/agents/*.md`) has no `model:` line today (`branch-reviewer.md:1-5`), and the session sets no sub-agent model override (`forge-agent` passes only `--model`/`--effort`: lines 89-90). Claude Code runs a sub-agent without `model:` on the session's model, so the QA's setting already applies to the review for the Claude tool (run above: the sub-agent's tokens are counted in the session's totals with its model, `agent-usage.ts:34`). For Codex and OpenCode, forge's own sub-agents are described in each tool's own files (`agent-files.ts:151`); unchecked here.
- **Can the review have its own?** Yes, cheaply, in two ways, neither needing a new setting for now: (a) the review's agent file pins a `model:` in its front matter (then it ignores `forge agents`, which hides the choice from the human; rejected for that reason); (b) keep the QA role's setting for the review (nothing to build) and document that the QA role should be given the most capable model, since the review is its costliest-error step (spec point 9). A separate `review` role would need the `Role` list (`ROLES`, `shared/src/config/agent.ts:32`, also parsed, written and shown by `forge agents`, the console and `docs/commands.md`/`docs/console.md`), a larger contract change for a gain the measurement does not call for. **Recommendation for sub-task 4: (b).** `docs/project.md` ("Choose the agent") and `docs/executors.md` say it: "set the QA role (`forge agents set qa …`) to your most capable model; it also runs the stack review".

## 5. Rules the later sub-tasks inherit

- The new sub-agent file goes into `containers/common/agents/` and into `containers/common/roles.json:3`.
- `security-reviewer` is the repository's own agent (`.claude/agents/security-reviewer.md`, named by `CLAUDE.md:143`), not part of the product kit: the product must name no repository rule. "Required reviews" are read by the QA from the repository's instructions; their verdicts go in `reviews` with the commit they cover.
- Critical files touched by the stack (read from `git diff --stat origin/main...HEAD` at the top, the files the projects' READMEs list as critical): `host/src/container-api/missions.ts` (the whole folder is critical), `containers/control/src/orchestrator/channel.ts`, `shared/src/safe-text/title.ts` and `workstation/src/services/git/pr-text.ts` (under `src/services/git/`). The QA and developer instructions (`qaInstruction`, `containers/control/src/orchestrator/instruction.ts`; the `qa` skill) are changed too, but no README lists them as critical.

## What was not measured
One ticket, one run; no brief or spec in the prompt; no re-review after a fix; no checks run alongside. Codex and OpenCode sub-agent model inheritance was not checked.

## Corrections after the human's review (T-52.10)

- Accepting and refusing a follow-up proposal are not concurrent: the orchestrator runs the verbs of one ticket one after the other, on both channels (`inTurn`, `containers/control/src/orchestrator/channel.ts`), so an accept and a refuse on the same proposal cannot interleave.
- `containers/common/forge-team` is not in the difference of the stack against the base (`git diff --stat origin/main...HEAD` does not list it): no sub-task of T-52 touches it, nor does the stack below. The critical files the stack does touch are the four named above.
