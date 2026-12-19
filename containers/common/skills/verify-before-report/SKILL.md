---
name: verify-before-report
description: "Use before you report a task as done or a review as finished: no claim without the command that proves it."
---

# Verify before you report

1. Find the checks the repository names: its `CLAUDE.md`, its scripts (`package.json`, a Makefile, CI files). Find too how it installs its dependencies (`npm ci`, …): a fresh clone has none, so install them first.
2. Run them one by one, on the final state of the work (the committed branch, or the checkout under review). Judge which ones: the cheap checks you find necessary and sufficient run; an expensive one (a long run, a full install, a test VM) runs only when the work cannot be built without it, a QA running once on the top of the stack after the developers. Name the commit each check ran on (`git rev-parse --short HEAD`) and say what you leave to the QA.
3. Put each command and its result in your report, in the form `command: result`. A result is what you saw, not what you expect.
4. Name the checks that cannot run in this container, with the reason (a missing tool, a missing service, no network), and those you chose not to run because they are expensive (a review or a QA does not run them for you unless it says so).
5. When the spec lists required checks (its section "Vérifications exigées", lines `V<n> [équipe|QA|humain] …`), run each one marked for you (`équipe` for a developer, `QA` for a QA) and report it in a section `## Vérifications exigées`, one line each: `- V<n>: faite | <command> | <result you saw> | <short commit>`, for example `- V1: faite | pnpm run test:unit | 412 passed, 0 failed | 3fa9c21`. A QA writes one line for every check it reruns on the top of the stack, the team's included. A line must keep this form (`V<n>:`, command, result and a commit of 7 to 40 hexadecimal characters, separated by `|`): a line that starts with `V<n>:` and does not read comes back to you. A required check you cannot run is not reported as "not verified": it is a question (`spec-reader`, then `forge-team ask`, saying what is missing). Without that section in the spec, nothing is required and your other checks stay free lines.
6. If a check fails, the work is not done: fix it, or report the failure as it is.

Report: the list of commands with their results, then the checks you could not run.

Never: write "tests pass" without having run them in this session, or leave out a failing check.
