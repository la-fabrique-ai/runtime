# Lighter tests: a rule, a clean-up, and green everywhere

Last of four pieces of work (the protocol of a screen, the split into
sub-projects, a small CLI, lighter tests). The first three are on `main`.

## 1. Why

The repository holds about 2,370 tests on 40,300 lines, for about 33,500
lines of code outside the console. In a pull request, tests are between a
sixth and three quarters of what is added, often a third: the last fix
was 12 lines of code and 37 of tests.

The maintainer does not read the tests of a pull request: he skips them.
What weighs on him is their volume in every diff, and not knowing what
they guarantee. Two measured facts make it worse:

- **Many tests hold a wording.** About 700 assertions match a text against
  a pattern and about 210 tests are named after a message, a help or a
  usage. They break at each rewording: the small CLI had to touch strings
  and their tests down in the control.
- **Green is not green everywhere.** On the maintainer's Mac, 20 unit tests
  fail while CI is green (the brief store, the clones: paths and file modes
  of macOS); one test of the host runs a real `git commit` that reads his
  git configuration and asks for his security key; on the dev VM, 8 bash
  tests fail "as usual" since #178, and every report repeats it.

## 2. Goals, non-goals, anti-goals

Goals:
- A rule that says what deserves a test, short enough to be applied by an
  agent without judgment calls on each case.
- The existing tests brought under that rule, project by project.
- A pull request says in a few lines what its tests protect, so that
  skipping them is a choice and not a blind spot.
- A unit test that passes in CI passes on the maintainer's Mac and on the
  dev VM, or says why it does not run there.

Non-goals:
- A coverage tool, a coverage figure, a target number of lines removed. The
  figures are reported, never aimed at.
- Rewriting tests as scenarios (§3, approach C), splitting the large test
  files, changing the test runner (`node:test`) or the fakes' design.
- Any change of product code, save what §6 needs.
- The integration suite's content (`tests/integration/`) and the Ansible
  tests: they are few and each proves a real machine.

Anti-goals (a failure even if the count drops):
- A protection of a security boundary lost, or weakened, without a human
  having seen it named.
- A rule so loose that the volume comes back in three pull requests.
- A clean-up the maintainer has to read test by test.

## 3. Approaches

- **A. A rule and a summary, no clean-up.** The rule, the summary in each
  pull request, the machine-dependent tests repaired. The 40,000 existing
  lines stay, and keep breaking at each rewording.
- **B. The same, plus a clean-up by project (chosen by the maintainer,
  2026-12-10).** The bot removes what the rule excludes, each removal
  classed by its reason; the reviewer reads the removals; the maintainer
  gets one table per project.
- **C. Rewrite as scenarios.** A few walks per command instead of fine
  tests. The lightest result, and a rewrite of 40,000 lines with no net,
  for code no real project has used yet.

B removes the existing weight without betting the protections on a rewrite.

## 4. The rule

It replaces the "Tests" paragraph of the root `CLAUDE.md` and goes, in
English, in `CONTRIBUTING.md`.

**A test is written for:**
1. **A boundary of security**: what a container, an agent, a repository or
   a remote text must not be able to do (a refusal, an escape, a secret, a
   permission, a path). One test per way in.
2. **A contract between two sides**: the protocol's verbs and error codes,
   what the host copies into the control, a file format another program
   reads, a line a machine parses.
3. **A machine of states**: the ticket's and the preparation's transitions,
   the orchestrator's tick, a lock, a retry. The transitions, not their
   messages.
4. **A gesture that cannot be undone**: deleting, shipping, signing,
   overwriting. That it asks, and that a no does nothing.
5. **One nominal case and one failure per command**, when nothing above
   already runs it.
6. **A bug that happened**: one test that fails without the fix.
7. **Logic that several callers rely on** (a parser, a model, an ordering,
   a computation): its nominal cases and the edges a caller can reach. This
   covers a library function of `shared/` or of `services/` that no command
   test runs by itself.

**No test for:**
- the wording of a message, a help, a usage, a label, a log line, unless a
  program parses it (then it is a contract, and the test says who reads it);
- which option goes with which command, and the sentence that says so;
- how a table or a screen looks;
- the content of a document;
- a fake's own behaviour, beyond the one file that tests the fake;
- what the type checker already proves;
- a second proof of the same thing at another level (a unit test and a
  root test of the same refusal: the one closest to the code stays);
- a sweep of edge cases of a pure function, beyond the edges a caller can
  reach.

**When a reason and an exclusion both apply.** Reasons 1 to 4 win: the
test stays. Reasons 5 to 7 do not win over an exclusion: a bug whose fix
was a wording, or a nominal case that only proves a sentence, goes.

**The unit is the test, then the case.** A kept test may lose the cases
and the assertions an exclusion covers (the table's look in a test that
also proves a `--json` contract); what it proves under its reason stays
whole.

**How a test asserts.** On a code, a state, a call made or not made, a
structured value. Where the code under test gives nothing but a sentence
(a `ForgeError` carries only its message), on the shortest fragment that
tells this refusal from its neighbours, never on the whole sentence. No
product code is changed to add a code.

**The console's screen.** Its tests (`tests/console-screen.test.ts`,
`workstation/tests/console-*.test.ts`) are tests of a view-model: what
state the screen is in after an event is a machine of states (reason 3)
and stays; which words, which order of labels and which layout it shows
are how a screen looks, and go.

**Bash tests** follow the same rule. `containers/common/tests/
test-pre-bash.sh` is a security boundary: each way in keeps its case;
only cases that repeat the same way in go. The paragraph on scripts of the
root `CLAUDE.md` stays, reworded to point at the rule.

**When in doubt, in the clean-up: keep.** When in doubt, in new work: do
not write it, and say so in the report.

## 5. The clean-up

By project, in this order: `shared/`, `contributor/`, `workstation/`
(console tests included), `host/`, `containers/control/`, then the root
`tests/` (outside `integration/` and `contract/`).

For each project the bot:
1. classes every test: **kept** (with the rule's number, 1 to 6) or
   **removed** (with the exclusion it falls under);
2. removes the removed ones, and the helpers and fixtures nothing uses any
   more;
3. where a kept test asserts on a sentence, narrows the assertion to the
   code or the value (§4), without changing what the test proves;
4. reports a table: tests and lines before and after, the count per reason,
   and the full list of removed tests by name, grouped by reason.

Two safeguards:
- **The critical files.** Each project's `README.md` lists its critical
  files. A removed test whose file imports a critical file directly, of its
  own project or of another, is listed apart, under "its file imports a
  critical file", with its reason, for the reviewer to read one by one.
  This is a mechanical check (the import), known to miss code reached
  through a command: it is a net for the reviewer, not a proof.
- **No product code changes** in a clean-up commit. A test that cannot be
  narrowed without changing the code it tests is kept as it is and listed.

- **One sabotage per critical file.** After a project's clean-up, for each
  of its critical files, the bot breaks one guard in it (a refusal turned
  into an acceptance), checks that a test fails, and restores the file. A
  critical file whose sabotage no test catches stops the clean-up of that
  project: reported, not patched over. The table of sabotages goes in the
  report.

A removed test that was the only one running a function leaves that
function without a test: accepted when the rule excludes it; the report's
table counts these apart ("no test left for"), by file.

## 6. Green everywhere

- **Git never reads the machine's configuration in a test.** Every `node
  --test` that a `package.json` script launches, at the root and in each
  project, runs with git cut from the machine: no global and no system
  configuration (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM` as
  `tests/lib/git-layout.ts` already does) and a test identity
  (`GIT_AUTHOR_*`, `GIT_COMMITTER_*`), set in one place and not in each
  test file. The root script chains several commands: the setting must
  reach each of them. No test can ask for a signature. The tests that
  commit today with no isolation (`host/tests/repo-base.test.ts`,
  `workstation/tests/laptop-clones.test.ts`, `tests/api-missions.test.ts`,
  the two contract tests that rely on CI's identity) pass unchanged or are
  adjusted. A file run by hand with `node --test <file>` is outside this
  guarantee; the bash tests that use git already isolate themselves.
- **macOS and Linux.** The bot runs Linux and CI has no macOS job: this
  item is done in the maintainer's session, on his Mac, with the
  design's pull request, not by the bot. The 20 unit tests that fail on macOS
  (4 of `workstation/tests/laptop-clones.test.ts`, 12 of the host around
  the brief store and the ticket base, 4 at the root around the briefs)
  are each either fixed in the test (a temporary path resolved, a mode read as the platform
  gives it) or skipped on that platform with a one-line reason naming what
  Linux-only thing it proves (a group, an ACL, a mount). A skip is a
  decision written in the test, never an "as usual" in a report.
- **#178.** In `containers/common/tests/test-pre-bash.sh`, the plain
  `expect_allow` and `expect_block` pass no mode file, so the hook reads
  the machine's real marker: 8 failures on the dev VM (contributor mode),
  many more in a supervised container. Every case names its mode through
  the script's own fixture; the guard on `/workspace` is checked for the
  same dependence. The "Dans un container forge" paragraph of the root
  `CLAUDE.md` loses its warning about `test:bash`.
- After this, a report never says "the known failures": a failure is a
  failure.

Product code may change here only where a test cannot be made independent
of the machine otherwise; each such change is named in the report.

## 7. What a pull request says

`CONTRIBUTING.md` and the root `CLAUDE.md` (the rules of the dev machine
and of the contributor's VM) ask every pull request of this repository for
a short block. `containers/common/agent-instructions.md` is not touched:
it goes into the containers of client projects, whose agents open no pull
request.

```
Tests
- protects: <what, in one line each, with the rule's number>
- not tested, on purpose: <what, and which exclusion>
```

No pull request template file is added if the repository has none: the
block is asked for by the instructions.

## 8. Order and size

Two pull requests (decided with the maintainer, 2026-12-10: more would
take too long):
1. In the maintainer's session: this design, its plan and the macOS
   failures (§6).
2. By the bot, one pull request with distinct commits: the rule (§4) and
   the summary block (§7); git cut from the machine; #178; then the
   clean-up, one commit per project, in the order of §5.

After the last: the whole unit suite on the maintainer's Mac and on the
dev VM, and the integration suite on the dev VM, all green; and one table
for the whole repository.

## 9. Left to the builder

- The exact wording of the rule in the two files, kept as short as §4.
- How the empty git configuration is set in the scripts (an environment
  variable in the script line, or a small wrapper), as long as it holds for
  `pnpm run test:unit` at the root and inside a project.
- For each macOS failure, fix or skip, within §6.
- Whether a helper of `tests/lib/` that loses its last user is deleted.

## 10. Decided with the maintainer

- What weighs is the volume to review; he skips the tests of a pull
  request (2026-12-10).
- Approach B (2026-12-10).
- Two pull requests: the documents and macOS here, the rest by the bot in
  one, with distinct commits (2026-12-10).

*My calls, not yet confirmed; to check while reading:*
- The seven reasons for a test and the eight exclusions of §4, and that a
  security, contract, state or irreversible reason wins over an exclusion.
- The console's screen tests keep the states and lose the words.
- The macOS failures are fixed in this session, not by the bot.
- The block of §7 is asked of this repository's pull requests only.
- "When in doubt, keep" for the clean-up.
- A test of a critical file is never removed without being listed apart.
- No figure is aimed at.
- The console's tests are cleaned as the others; the integration and
  Ansible tests are left alone.
- A unit test of the same refusal stays, the root test goes.
- Linux-only tests are skipped on macOS with a written reason, rather than
  made to pass there.
