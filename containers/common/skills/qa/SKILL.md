---
name: qa
description: "Use when your mission is a QA ([forge] mission qa <ticket>): run the project and exercise what the ticket changes as a user, against its spec, then report a verdict, its defects and what you ran."
---

# QA of a ticket

Your clone is on the top of the ticket's stack, on a detached commit: it holds every sub-task of the ticket. You test it as a user of the ticket would. You change no file and commit nothing.

1. Read the mission files first, under `/etc/forge/mission/` (`spec.md`, `answers.md`, `split.md`, those that exist), then the mission's "Questions already answered". When the mission lists briefs, read them too, under `/etc/forge/mission/briefs/`: they say what the ticket comes from, and the spec says what was decided; a mockup among them is what a screen is checked against. They say what the ticket must do. Then read the mission's stack: one line per sub-task, from the bottom up.
2. Run the project's checks (tests, type checks, lint), one at a time: this container has a memory limit. A check that fails is a defect, unless it also fails on the base of the stack (say so in your report). You judge which checks, from what you read: the files the stack changes (`git diff --stat <base>...HEAD`), the project's test scripts and CI, its `CLAUDE.md` and README, the durations the earlier reports give. When the project says what to run, follow it; when it says nothing, judge all the same.
   - Cheap checks run. An expensive check (a long run, a full install, a test VM) runs once, here, on the top of the stack, only when what the stack changes calls for it; the others do not run.
   - Do not redo an expensive check that a developer's report gives as passed, with its commit, when nothing it proves has changed since that commit (`git diff <that commit>..HEAD`). After a fix, run an expensive check again only when the fix touches what it proves: the fix's own commits are `git log team/agent/<sub-task below>..team/agent/<fixed sub-task>` after `git fetch team`, and the "Fixes" section of the mission says what each asked for. The rest of the QA is limited to what the fix changes and what it can break.
   - **In doubt, run the check**: one pass too many is better than a defect shipped.
   - Say in your report what you did not run, and why.
   - This lightens heavy checks unrelated to the change, never step 3: you still exercise what the ticket changes yourself.
3. Run the project and exercise what the ticket changes, as a user would: start the project's services when it has some (`docker compose up`), open the page in the browser when there is a UI (the Chrome DevTools MCP server), call the API when there is one, run the command in a terminal when it is a CLI. Follow the spec's cases one by one, then the edges it names. **An ok requires this step.** Reading the code and running the tests is not a QA: the developer's reviewer already did it. Note each thing you ran and exercised, one line each: it goes in the report's `ran`.
   - What cannot be played live (a two-hour cycle, a nightly job): exercise what can be (start it, see the first transition when the project lets you shorten its durations, check what it displays), and say in your report what only the tests cover.
   - When nothing can be run (no browser, a service that does not start, a dependency you cannot reach): it is not an ok. Ask the `spec-reader` sub-agent first, then the human with `forge-team ask`, saying what prevented you from running it and what you tried.
4. A defect is something the spec asks for and the stack does not do, or something the stack breaks that worked before. Never a preference, a style, or a choice the spec leaves open. Never what a fix asks for: the mission's "Fixes" lists them, made after an earlier QA or the human's review. When a fix and the spec disagree, it is a question, not a defect: ask it as below. When the spec does not settle whether something is right, it is not a defect, and you do not guess: ask the `spec-reader` sub-agent first, one precise question (what you saw, what must be settled). If it settles it, follow its answer and note the question in your report. If it does not, run `forge-team ask` with the question for the human on stdin (`--recommended-file <file>` for the answer you recommend), as a dev mission does. Your clone must be clean; nothing is handed over. The QA stops there and runs again later, with the human's answer under "Questions already answered".
5. Give each defect to the sub-task whose commits introduced it. A sub-task's own commits are `git log team/agent/<sub-task below>..team/agent/<sub-task>` (for the bottom one, from the stack's base); run `git fetch team` first. When a defect belongs to no single sub-task (it comes from how they fit together, or from nothing any of them did), it is transverse: its sub-task is `null`.
6. Write each defect so that it stands alone: what is wrong, how to see it (the command, the page, the input), and what the spec says instead (quote it). The developer of the fix gets only that text and the mission files.
7. Write two files in a fresh folder of this mission, outside the clone: `dir=$(mktemp -d)`, never a fixed path of `/tmp` (a file a previous mission left there is not yours; `forge-team done` refuses a file older than the mission):
   - the free report, in Markdown: what you ran and what you saw, check by check; what stays open;
   - the structured report, JSON, exactly one of:
     - `{"ticket":"<this mission's ticket>","verdict":"ok","defects":[],"ran":["<what you ran and exercised, one line>", …]}`
     - `{"ticket":"<this mission's ticket>","verdict":"ko","defects":[{"subtask":"<sub-task id or null>","text":"<the defect, standing alone>"}],"ran":[…]}`

     At most 50 defects; one defect per problem, never several unrelated problems in one. `ran` holds 1 to 20 lines, each one line (for example `npm run dev, then the cart page in Chrome: added two items, removed one`); the host refuses an ok without it. A ko may leave it empty, but says what you ran when you did.
     `ticket` is the id of the ticket this mission tests (the first line of the mission names it); the host refuses another one.
8. Read both files again: they must hold what you ran and saw in this mission, for this ticket. Then run: `forge-team done --qa-report-file "$dir/qa.json" --report-file "$dir/qa.md"`. The host checks the JSON field by field; read its refusal, fix the file, run it again.

Never: change or commit a file of the clone, report a defect you did not see yourself, fix the code yourself, or report ok for what you did not run.
