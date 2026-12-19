# T-83.1 — Findings: unfavourable QA, T-72, the existing form return

No code. Everything below is read from the repository at `origin/main` (d10dcf7f). The T-72 ticket itself cannot be read from an executor (`forge-team` has no `ticket` command here): what happened to T-72 is deduced from the code, not observed (see point 1).

## 1. How an unfavourable QA goes back to development, and why T-72 got a request

Path of a `ko` QA (`containers/control/src/orchestrator/tick.ts`, `onQaDone`):

- `decide` (`shared/src/ticket/verdicts.ts:51-55`): `ok` gives `to human review`; a `ko` with no defect gives `held for the human`; a `ko` after a `ko` already counted (`koStreak(...) >= 1`) gives `held for the human`; only the first `ko` with defects gives `fixes`.
- `fixes` (`tick.ts:1520-1523`, `1535-1536`): one fix sub-task per defect (`addFix`, `fixes.ts:31`), then the ticket goes to `dev`. This is the only way back to development.
- Anything else (`ok`, `held for the human`) reaches the else branch `tick.ts:1537-1550`: `missingOf` runs, and a missing check opens the `[forge checks]` request (`tick.ts:1540-1544`); only without a missing check does `enterHumanReview` run.

Why T-72 asked for a dispense: a failed check is not a check "done", so `missingChecks` (`shared/src/ticket/required-checks.ts`, the final `required.filter(...)`) lists it as missing like any absent one. Nothing in the code tells "ran and failed" from "did not run", and the branch above is taken for every outcome but `fixes`. A QA reporting a red `pnpm run check` and two red tests gives, by the code, one of: (a) a second `ko` in a row (`held for the human`, deliberately no fix: the maintainer's bound, comment at `verdicts.ts:1-3`), (b) a `ko` naming no defect, (c) an `ok` whose prose says red (nothing reads the prose). Cases (a) and (b) reach `tick.ts:1540` and open the request. I could not read T-72's verdict line to say which; sub-task 3's test should replay (a), the likeliest. A first `ko` with defects would have gone to development.

What is wrong in the spec:

- Point 5 ("c'est un verdict défavorable, et le ticket repart en développement") is true only for the first `ko`. A second `ko` in a row is held for the human by design (`decide`), not sent to development. What must change in sub-task 3 is that a `ko` (held or not) never opens a checks request: held, it enters human review with the failure in the verdict, as it already does when no check is missing. Sending a held `ko` back to development would break the maintainer's bound; I did not read the spec as asking for that.
- Point 3, "une sous-tâche plus récente a périmé": the team set of `missingChecks` is the union of every developer note and QA report since the last `fixes` verdict or `[forge fixes] created` note. Staleness exists only through a fix cycle: on a stack with no fix, an old good team line is never reproved by a newer sub-task. T-65 asked because a fix cycle had emptied the set, so the T-65.3 line was the only one. The QA line on the summit does cover it (QA reports count for the team, see point 3 below), so the code part of the spec is right; it only means the ticket is not made stricter than before.
- "Preuves" says the two real lines "doivent compter". Only T-70's does: T-65.3's line has no `|` and, as the split and the Pilote's choices say, does not read and goes back to its author. The later passages win.

## 2. The closest existing form return

- QA, existing and reusable as is: a QA `done` refused for its form (`tick.ts:1469-1494`). The orchestrator writes `[forge qa] refused event <id>: ...`, records no verdict, leaves the ticket in `qa`, and the QA restarts with that note in its ticket; after `QA_REFUSALS_MAX` (3) in a row (`tick.ts:363`, `1482`) the QA stops restarting and a `qa-refused` problem tells the human (a problem, not a request). The QA author runs this loop without a commit and without the human.
- Development: the only way back is a fix sub-task (`addFix`) and its mission "You fix sub-task". Limit: `forge-team done` of a fix refuses a branch with no commit beyond the team mirror (`host/src/container-api/missions.ts:2137-2146`), and a developer's report only travels with `done`. A fix that must only rewrite a line of a report has nothing to commit. The host does not read the `V<n>` lines of a report at `done`, so no refusal of a developer's report exists either.
- Consequence for sub-task 3: the existing form return that fits both authors is the QA one. A `V<n>:` line that does not read, whoever wrote it, goes back through the QA refusal path: the QA runs again on the summit and writes a line per check, team checks included; its line covers the team check (`missingChecks`), so the developer's unreadable line is replaced, not left to the human. The human is asked only when no line reads even after that (the loop's hold) or when the agent said the check could not run. No new path is invented. If the Pilote wants the developer's own line rewritten by the developer, a fix mission would have to be able to end without a commit: a change of the host's rule, outside T-83.

## 3. Where a QA report counts for a team check

`shared/src/ticket/required-checks.ts`, `missingChecks`: in the loop over `comments` after the last fix cut-off, `c.kind === "qa-report" && (devs.has(c.author) || qas.has(c.author))` feeds the `team` set through `doneIn(c.text)`. For a QA check (`who === "QA"`) only `qaDone` counts: a `qa-report` by a `qas` author written after `codeChange`. The reader is `doneIn` (same file), strict: `DONE_LINE` requires `-`/`*`, `V<n>:`, `faite|done`, three `|` fields, and the commit (7-40 hex) at the end of the line.

Two details for sub-task 2: without "faite" the line has three fields, not four, so the separator after `V<n>:` must be optional; a commit followed by `.` needs a word boundary after the hex, not an end of line.
