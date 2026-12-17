# T-49.1 — Findings before the QA writes the pull request texts

No code changed. Every reference is `path:line` on `main` at 7fd8d554.

## Where the proposal is written today, by whom
- **Author: the developer.** The agent instructions require a `## Pull request` section in every dev report, title on the first line, then a blank line, then the body (`containers/common/agent-instructions.md:24`, `containers/executor/executor-prompt.md:16`). A fix updates the proposal of the PR it fixes; a rebase writes none.
- **Parsing:** `proposalsIn` / `parseProposal` (`shared/src/ticket/review.ts:51-77`). An executor report is read only for its own sub-task; a QA report may name other sub-tasks (`## Pull request <id>`), `review.ts:65-77`.
- **Storage:** the orchestrator (never the agent) stores each as a note `[forge pr] <sub-task>` (`review.ts:20,91`; `containers/control/src/orchestrator/tick.ts:972-979`, `writeProposals`). Called at a dev `done` (`tick.ts:1006`, not for a rebase) and at a QA `done` (`tick.ts:1067`, whatever the verdict, for sections the QA wrote).
- **Owner:** `prOwner` maps a fix to the sub-task it fixes (`review.ts:80-88`); `proposalsToWrite` skips a text identical to the stored one (`review.ts:111-123`). Only `implementation` sub-tasks get one.
- **Why the last fix wins (the brief's complaint):** `proposalsOf` keeps, per sub-task, the last note (`review.ts:95-107`), and each fix's developer rewrites the section from his own work.

## What the reads return (`prProposals`)
- `proposalsOf(comments)` → `{subtask, title, body, comment, at}[]`: host API `ticket.read` (`host/src/workstation-api/reads.ts:226`, schema `shared/src/workstation-api/results.ts:60`), and `forge team ticket` without `comment`/`at` (`host/src/commands/team/ticket.ts:67`). Documented at `docs/reading.md:331,339`.
- The laptop keeps only entries whose id starts with the ticket and with string title/body (`workstation/src/services/host/stack.ts:53-56`); absent → no proposal → mechanical text.
- The form need not change: a QA deposit can keep writing the same `[forge pr]` notes. Two sources are avoided by removing the developer instructions and by making the QA the only writer (sub-tasks 2 and 3).

## A half-shipped stack
- A sub-task whose PR is merged leaves the stack (`shared/src/ticket/model.ts:361-365`, `stackOf(..., merged)`; `mergedOf`, `shared/src/ticket/merged.ts:10-18`, used by the QA pile at `tick.ts:591`). The QA therefore tests, and writes texts for, the sub-tasks still to ship only; a merged one gets no new text and keeps its published one.
- `forge ship` also reads the PR state itself: a merged, non-top sub-task is skipped (`workstation/src/commands/git/ship.ts:109-118`); a merged one with new commits asks first (`ship.ts:120`). A merged sub-task that ends the stack with commits gets a text item like any other (`ship.ts:208-221`).
- Open PR: the proposal is shown only when it differs from the text on GitHub; without a proposal the text on GitHub is kept (`ship.ts:205-216`).
- Consequence for the check "one text per sub-task to ship": the set is the QA's pile (live implementation sub-tasks not merged), not the ticket's whole list.

## The `forge ship` checks stay whole
This change touches none of them; the text still comes from an agent and leaves under the human's name.
- **T-24, safe text:** `cleanPrText` (control and invisible characters, `workstation/src/services/git/pr-text.ts:42-47`); `prTextProblems`: bounds 200 / 20 000 (`pr-text.ts:10-11,99-113`), account mentions, disguised characters, references to other repositories, secret shapes (`pr-text.ts:110-125`); a title that is only a block name is dropped (`pr-text.ts:93-95`, `ship.ts:204-208`). Closing keywords are shown apart (`pr-text.ts:140-153`, `ship-texts.ts:62-65`).
- **T-24, nothing unseen:** every new PR and every open PR whose text differs goes through `confirmTexts` before anything is signed (`ship.ts:129-132`, `ship-texts.ts:34-75`); a text with a problem cannot be published as is (`ship-texts.ts:60-68`); no answer means nothing shipped (`ship-texts.ts:81`).
- **T-39, mechanical text shown and checked:** `mechanicalPrText` (`workstation/src/services/git/pr.ts:152-165`) goes through the same loop (`ship-texts.ts:44-72`).
- Gaps, for later sub-tasks: today's fallback takes a several-commit title from the sub-task text (`pr.ts:141-148`, `withAbout`, `step.subtask.text`) — the spec wants the sub-task *title* and the commit subjects (sub-task 3). Nothing here is relaxed.

## Cost for the QA of a long stack, and a bound
- Extra work: one diff `<base>...<branch>` read per sub-task to ship plus the reports, and one text each. The QA already fetches `team` and walks each sub-task's commits (`containers/common/skills/qa/SKILL.md:32`), so the diffs are read anyway; the extra is writing N texts, each capped at 20 000 characters by `forge ship`.
- A bound is useful on the **deposit**, not on the stack: the host already bounds the QA's `defects` (50) and `ran` (20) (`SKILL.md:36-40`). The deposit should reuse the ship bounds (title 200 characters on one line, body 20 000) per text and cap the number of texts at the size of the pile, so one deposit cannot bloat the ticket. No bound on how long a stack the QA handles: it would drop texts that the human would then find missing; a long stack makes N long writes, not a risk.
- A QA that dies mid-write loses nothing: texts count only with a successful verdict (sub-task 2).

## Files critical for the next sub-tasks (human review)
Orchestrator channel (`containers/control/src/orchestrator/channel.ts`), `containers/common/forge-team`, the QA and developer instructions (`skills/qa/SKILL.md`, `agent-instructions.md`, `executor-prompt.md`).
