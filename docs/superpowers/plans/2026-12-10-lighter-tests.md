# Lighter tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A written rule for what deserves a test, the existing tests brought under it project by project, and a unit suite that is green on every machine.

**Architecture:** No product code changes. Part 1 writes the rule and cuts the tests from the machine (git's configuration, the real forge mode). Part 2 is not the bot's: the macOS failures, fixed in the maintainer's session. Parts 3 and 4 are the same procedure applied to each project: class every test, remove what the rule excludes, narrow what asserts on a sentence, then prove by sabotage that each critical file is still guarded.

**Tech Stack:** `node:test` on Node 24, bash test scripts, pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-12-10-lighter-tests-design.md`. Read it whole first; its §4 is the rule every classification below applies.

## Global Constraints

- No product code changes, in any part. The only files touched outside tests: `CLAUDE.md`, `CONTRIBUTING.md`, the `package.json` scripts, and the one wrapper of Task 2. A test that cannot be kept or narrowed without changing the code it tests stays as it is and is listed in the report.
- No figure is aimed at: the counts are reported, never chased.
- In the clean-up, when in doubt: keep.
- Reasons 1 to 4 of the rule win over an exclusion; reasons 5 to 7 do not.
- `tests/integration/`, `host/ansible/tests/` and `containers/common/agent-instructions.md` are not touched.
- The tests keep `node:test`, the fakes of `tests/lib/` keep their design, the large test files are not split.
- One branch and one pull request for the bot's whole work: `agent/lighter-tests`, from `origin/main` once this plan's pull request (the documents and the macOS fixes, Part 2) is merged. Distinct commits: one per task of Part 1, one per project of the clean-up. Publish after Part 1, after Task 4 (the draft table of `shared/`), after Task 7 and after Task 10.
- One commit per project in the clean-up (`test:`), so that a project's removals can be reviewed and reverted alone.
- Before each publication: `pnpm run test:unit`, `pnpm run test:contract`, `pnpm run test:bash`, `pnpm run check`. From Part 1 on, a report never says "the known failures": every failure is explained or fixed.

## Review Focus

1. **A security guard left with no test**: a critical file whose refusal can be inverted with every test still green (Tasks 4 to 9, the sabotage step).
2. **A narrowed assertion that no longer tells two refusals apart**: a fragment so short that the neighbouring refusal's message matches it too (each narrowing is checked against the other refusals of the same function).
3. **A fixture or a helper left behind**, or removed while a kept test still uses it (`pnpm run check` and the unit suite after each project).
4. **A test that still reads the machine**: a commit that asks for a signature under a hostile git configuration (Task 2's test), a pre-bash case that reads the real mode (Task 3).
5. **A removed root test that was the only proof of two sides together**: a root test goes as a duplicate only when a test closer to the code proves the same refusal, named in the report.

---

## Part 1: the rule, and tests cut from the machine

### Task 1: The rule and the pull request's block

**Files:**
- Modify: `CLAUDE.md` (the "Tests" paragraph, in French; the two places that say what a report or a pull request holds, for the dev machine and the contributor's VM), `CONTRIBUTING.md` (in English)

- [ ] **Step 1:** Replace the "Tests" paragraph of `CLAUDE.md` by the rule of the spec's §4, in French, as short as the spec: the seven reasons, the eight exclusions, which wins, the unit (the test, then the case), how a test asserts, the console's screen, the bash tests. The sentence on scripts (`pre-bash.sh`, git hooks) is kept, reworded to point at the rule.
- [ ] **Step 2:** Add the same rule to `CONTRIBUTING.md`, in English, under its own heading.
- [ ] **Step 3:** In both files, ask every pull request of this repository for the block of the spec's §7, copied as it is:

```
Tests
- protects: <what, in one line each, with the rule's number>
- not tested, on purpose: <what, and which exclusion>
```

- [ ] **Step 4:** Commit (`docs:`). No test: a document's content is not tested.

### Task 2: Git never reads the machine in a test

**Files:**
- Create: `tests/lib/run-node-tests.sh`, `tests/test-run-node-tests.sh`
- Modify: the `test:unit` and `test:contract` scripts of `package.json`, `workstation/package.json`, `host/package.json`, `shared/package.json`, `contributor/package.json`, `containers/control/package.json`

**Interfaces:**
- Produces: `tests/lib/run-node-tests.sh [node --test options and files…]`: exports `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` (a test identity, `test` and `test@example.com`), then `exec node --test "$@"`. Bash strict mode.

- [ ] **Step 1: Write the failing test** `tests/test-run-node-tests.sh` (it is picked up by the root `test:bash`): in a temporary `HOME` whose `.gitconfig` sets `commit.gpgsign=true` and `gpg.program=/usr/bin/false`, run the wrapper on a one-test file written in the temporary folder, which does `git init` and `git commit --allow-empty -m x` and asserts exit code 0. Expected: the wrapper's run exits 0. A second case: the same file under plain `node --test` exits non-zero (the hostile configuration is really hostile).
- [ ] **Step 2: Run** `bash tests/test-run-node-tests.sh`: FAIL (no wrapper).
- [ ] **Step 3: Write the wrapper**, then replace `node --test` by its path in every `test:unit` and `test:contract` script (relative to each `package.json`; the root script's own `node --test tests/*.test.ts` too). `test:integration` is not touched.
- [ ] **Step 4: Run** the bash test: PASS. Run `pnpm run test:unit && pnpm run test:contract`: PASS, with `git config --global commit.gpgsign true` set in a throwaway `HOME` for the run (`HOME=$(mktemp -d)`), to prove the whole suite and not only the wrapper.
- [ ] **Step 5:** Remove from CI (`.github/workflows/ci.yml`) the `GIT_AUTHOR_*` and `GIT_COMMITTER_*` variables only if the suites pass without them; else leave them and say why.
- [ ] **Step 6: Commit** (`test:`).

### Task 3: `test-pre-bash.sh` names its mode (#178)

**Files:**
- Modify: `containers/common/tests/test-pre-bash.sh`; `CLAUDE.md` ("Dans un container forge": the warning on `test:bash`)

- [ ] **Step 1: Reproduce.** With a temporary mode file holding `contributor`, then `supervised`, pointed at as the machine's marker, run the script and count the failures of each. Note both counts for the report.
- [ ] **Step 2: Fix in the test.** Every `expect_allow` and `expect_block` passes a `FORGE_MODE_FILE` from the script's own fixture; a case with no mode in its arguments runs as `autonomous`, as CI ran it. Check the guard on `/workspace` near the end of the script for the same dependence and give it a fixture path too. `containers/common/pre-bash.sh` itself does not change.
- [ ] **Step 3: Run** the script three times: no marker, a `contributor` marker, a `supervised` marker: 0 failure each time.
- [ ] **Step 4:** Remove the sentence of `CLAUDE.md` that says `test:bash` fails by construction in a forge container, and the instruction not to run `pnpm test` there.
- [ ] **Step 5: Commit** (`fix:`). **Publish.** The report: the two counts of Step 1, what ran, and that `pnpm test` is whole green on the dev VM.

## Part 2: the macOS failures (not the bot's)

Done in the maintainer's session, on his Mac, in the pull request that brings this plan, before the bot starts. For each of the 20 failures (4 in the workstation, on the clones; 12 in the host, around the brief store and the ticket base; 4 at the root, around the briefs; the files are listed from a run on the Mac when the part starts): fixed in the test when the cause is a path or a mode the test assumed (a temporary folder resolved through `realpath`), or skipped on `darwin` with a one-line reason naming the Linux-only thing it proves (a group, an ACL, a setgid bit, a mount). Done when `pnpm run test:unit` is green on the Mac and unchanged in CI.

## Parts 3 and 4: the clean-up

### The procedure, for one project

Tasks 4 to 9 each apply this procedure to one project. Its steps:

- [ ] **Step A: Count before.** Tests and lines of the project's test files, and the list of its test names (`node --test --test-reporter=tap` gives them, or a search for `test(`).

- [ ] **Step B: Class every test** in a working table (not committed): its file, its name, **kept** with the rule's number (1 to 7), or **removed** with its exclusion, in these words: `wording`, `option-guard`, `looks`, `document`, `fake`, `types`, `duplicate` (naming the test that stays), `edge-sweep`. A kept test that holds excluded cases or assertions is marked `kept, trimmed`.

- [ ] **Step C: Remove and trim.** Delete the removed tests. In a trimmed test, delete the excluded cases and assertions. Where a kept assertion matches a whole sentence, narrow it to the code, the state or the structured value; where the code gives only a sentence, to the shortest fragment that the other refusals of the same function do not match (check it against them). Delete the helpers, fixtures and imports nothing uses any more.

- [ ] **Step D: Run** the project's `test:unit` (and `test:contract`, `test:bash` where it has them) and `pnpm run check` at the root: PASS.

- [ ] **Step E: The critical files' list.** For each removed test, whether its file imports, directly, a critical file of any project (the lists below). Those go in the report under "its file imports a critical file", each with its reason.

- [ ] **Step F: One sabotage per critical file** of the project. In the file, turn one refusal into an acceptance (or drop one check), run the project's tests and the root's, note which test fails, restore the file (`git checkout -- <file>`), and check `git status` is clean of it. A sabotage no test catches stops the project's clean-up: restore the tests that guarded it if the clean-up removed them; if none ever did, report it and go on (it is a finding, not this plan's to fix).

- [ ] **Step G: Commit** (`test: <project>, the clean-up`), then the project's table for the report:

```
<project>
            tests   lines
before       ...     ...
after        ...     ...
removed by reason: wording n, option-guard n, looks n, document n, fake n, types n, duplicate n, edge-sweep n
trimmed: n tests
its file imports a critical file: <test names, each with its reason>
no test left for: <source files no test file imports any more>
sabotages: <critical file> | <what was broken> | <the test that failed>
kept as they are, though they assert on a sentence: <test names, why>
```

The critical files, from each project's `README.md` (read the README: it is the reference, this list a reminder):
- `workstation/`: `src/services/git/`, `src/services/install/ssh-config.ts`
- `host/`: `src/container-api/`, `src/services/egress/`, `src/services/incus/objects.ts`, `src/services/project/provision.ts`, `agent-files.ts`, `studio-write.ts`, `src/services/git/mirror.ts`, `src/services/briefs/receive.ts`, `src/services/sessions/hc-session.ts`, `src/services/config/host-paths.ts`, `src/commands/internal/hc-exec.ts`, `upload-pack.ts`
- `shared/`: `src/safe-text/`, `src/workstation-api/briefs-archive.ts`, `pilot-checks.ts`
- `contributor/`: `src/relay/serve.ts`, `src/relay/policy.ts`
- `containers/common/`: `forge-agent`, `forge-team`
- `containers/control/`: `src/orchestrator/channel.ts`, `src/human-client.ts`, `src/pilot-transcript.ts`

A folder counts as one critical file for Step F when its files share one guard; else one sabotage per file that refuses something.

### Part 3

### Task 4: `shared/`
`shared/tests/*.test.ts`, `shared/tests/test-*.sh`. The smallest project: do it first and publish its table alone, as a draft of the pull request, before going on. The reviewer answers on the classification; the next tasks follow that answer.

### Task 5: `contributor/`
`contributor/tests/*.test.ts`. Nearly all of it is the relay's policy, a security boundary: expect few removals.

### Task 6: `workstation/`
`workstation/tests/*.test.ts`, the console's included (`console-engine`, `console-install`, `console-screen-gestes`): for a screen's test, the state after an event stays (reason 3), the words, the order of labels and the layout go (`looks`).

### Task 7: `containers/common/`
`containers/common/tests/test-*.sh`. `test-pre-bash.sh` guards a security boundary: each way in keeps its case; only cases that repeat the same way in go (`duplicate`). The sabotages: one rule of `pre-bash.sh` per family (push, `gh`, `sudo`, merge), and one of `forge-agent` and of `forge-team` where a test runs them.

**Publish**, the four tables in a comment of the pull request.

### Part 4

### Task 8: `host/`
`host/tests/*.test.ts`, `host/tests/contract/`, `host/tests/test-*.sh`. The contract tests prove a real `git` or a real program: they stay unless two prove the same thing.

### Task 9: `containers/control/` and the root `tests/`
`containers/control/tests/*.test.ts`, then `tests/*.test.ts`, `tests/contract/`, `tests/test-*.sh` (not `tests/integration/`, not `tests/lib/` save orphaned helpers). Two things here:
- `tests/console-screen.test.ts` (5,252 lines): the rule for a screen, as in Task 6.
- A root test goes as `duplicate` only when a project's test proves the same refusal or transition; the report names the pair. A root test that proves two sides together (the host and the control, the workstation and the host) is the reason the root folder exists: it stays.

**Publish**, then:

### Task 10: The whole
- [ ] `pnpm test` and `pnpm run check` on the dev VM: green, no known failure.
- [ ] `FORGE_INTEGRATION=1 pnpm run test:integration` on the dev VM: as before the clean-up (38 pass, 1 skipped).
- [ ] One table for the repository: tests and lines before Part 3 and after Part 4, by project, and the duration of `pnpm run test:unit`.
- [ ] The maintainer's session runs `pnpm run test:unit` on the Mac: green.
