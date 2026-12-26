# Contributing to Runtime

Thanks for helping. For setup and daily use, see [README.md](README.md); for
the host playbook, see [host/ansible/README.md](host/ansible/README.md). Security
issues go through [SECURITY.md](SECURITY.md), not public issues.

## Pull requests

`main` is protected and the maintainer merges.

- Without write access to the repository: fork it, push a branch to your fork
  and open a pull request against `main`.
- With write access: keep pushing `agent/<task>` branches to the repository
  (`forge ship` does this, and needs write access).

## Commits

- Use conventional prefixes: `feat:`, `fix:`, `chore:`, `docs:`, `test:`.
  Messages are in English or French.
- Every commit must be signed (GPG or SSH, shown as "Verified" by GitHub).
  A pull request with one unsigned commit cannot be merged, squash included.
  To set signing up, follow GitHub's guide to
  [signing commits](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-commits).
- To re-sign a branch before pushing again:
  `git rebase --force-rebase --gpg-sign <base>`, then push your own branch
  with `git push --force-with-lease`. `<base>` is the branch your work
  started from: `origin/main`, or `upstream/main` from a fork.

## Running the tests

```
pnpm install --frozen-lockfile
pnpm test
pnpm run check
pnpm run test:ansible
```

Dependencies are few, each one alive (a release in the last twelve months) and
pinned to an exact version. pnpm refuses a version younger than a week, a
package whose publishing trust dropped, and every install script: see
[pnpm-workspace.yaml](pnpm-workspace.yaml).

`ansible-lint host/ansible/` is also run in CI. The integration tests
(`FORGE_INTEGRATION=1 pnpm run test:integration`) and
`host/ansible/tests/vm-test.sh` need a disposable Incus host and are not run in CI;
see "Contributing" in [README.en.md](README.en.md).

## What deserves a test

A test is written for:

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

No test for:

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

**When a reason and an exclusion both apply**, reasons 1 to 4 win: the test
stays. Reasons 5 to 7 do not win over an exclusion: a bug whose fix was a
wording, or a nominal case that only proves a sentence, goes.

**The unit is the test, then the case.** A kept test may lose the cases and
the assertions an exclusion covers; what it proves under its reason stays
whole.

**How a test asserts**: on a code, a state, a call made or not made, a
structured value. Where the code under test gives nothing but a sentence (a
`ForgeError` carries only its message), on the shortest fragment that tells
this refusal from its neighbours, never on the whole sentence. No product
code is changed to add a code.

**The console's screen**: its tests (`tests/console-screen.test.ts`,
`workstation/tests/console-*.test.ts`) test a view-model. What state the
screen is in after an event is a machine of states (reason 3) and stays;
which words, which order of labels and which layout it shows are how a
screen looks, and go.

**Bash tests** (git hooks, `pre-bash.sh`, shell scripts) follow the same
rule. `containers/common/tests/test-pre-bash.sh` holds a security boundary:
each way in keeps its case; only cases that repeat the same way in go.

**When in doubt**: in a clean-up, keep; in new work, do not write the test,
and say so in the pull request.

Every pull request to this repository carries this block in its
description, as it is:

```
Tests
- protects: <what, in one line each, with the rule's number>
- not tested, on purpose: <what, and which exclusion>
```

## Secret scanning hook

Install [Betterleaks](https://github.com/betterleaks/betterleaks) 1.x with
your package manager (`brew install betterleaks`, `dnf install betterleaks`)
and check `betterleaks version`. Then install the pre-commit hook once per
clone:

```
pnpm run hooks:install
```

The hook scans staged changes and blocks the commit on a finding, printing the
file, rule, line and fingerprint of each one (never the secret). If
Betterleaks is missing or is not 1.x, it says so and lets the commit through.
CI runs the same scan on the commits a pull request adds, merge commits
included (job `secrets`), so the hook is a convenience: `git commit
--no-verify` skips it, CI does not.

To update the hook, run `pnpm run hooks:install` again from a checkout of `main`.
If a different hook is already installed, replace it with
`pnpm run hooks:install --force` (pnpm passes the flag on as it is: no `--`,
which it would pass on too).

To see a finding yourself, run this from the repository root:

```
betterleaks git --pre-commit --staged --redact --report-format json --report-path - .
```

Never run Betterleaks with `--validation` or `-v`: `--validation` sends what
looks like a secret to the live API of its issuer, and `-v` is `--verbose` in
1.x (it prints findings in clear) and becomes `--validate` in 2.x.

For a false positive, add its `Fingerprint` to `.betterleaksignore` at the
repository root: one fingerprint per line, each with a comment saying why it
is not a secret. The format is `<path>:<rule>:<line>` for the pre-commit hook
(for example `docs/example.md:github-pat:12`) and
`<commit>:<path>:<rule>:<line>` for a commit scanned by CI. Inline
`gitleaks:allow` and `betterleaks:allow` comments are ignored
(`--ignore-gitleaks-allow`): the fingerprint is the only way to suppress a
finding.

`pnpm run secrets:triage` does this for you, one finding at a time. Without
arguments it scans the staged changes, as the hook does; with
`pnpm run secrets:triage <base> <head>` it scans the commits `<base>..<head>`,
as CI does (CI prints the command with its range). For each finding not yet
ignored, it shows the flagged lines and asks why they are not a secret: a
reason appends that comment and the fingerprint to `.betterleaksignore`, an
empty answer keeps the finding. Review the result with
`git diff -- .betterleaksignore` before committing it. The flagged lines are
shown in clear (control characters removed): run it in your own terminal,
never through an agent, whose transcript would receive a real secret.

Changes to `.github/`, `.githooks/`, `.betterleaksignore`, `betterleaks.toml`
and `.gitleaksignore` get extra scrutiny in review: on a pull request, the
workflow, the ignore files and the Betterleaks configuration come from the
pull request's own branch, and Betterleaks loads `betterleaks.toml` and
`.gitleaksignore` from the scanned repository by default.

## How the repository is laid out

The repository is cut into projects, one folder per place the code runs
(design: `docs/superpowers/specs/2026-12-08-sub-projects-design.md`, with its
file map). Each project's `README.md` says what it does, where it runs, whom it
trusts, what crosses its boundary and which of its files are critical; the
code projects also have a short `CLAUDE.md` for agents.

| Project | Runs |
|---|---|
| [`workstation/`](workstation/README.md) | on the human's machine: the `forge` CLI and the console |
| [`host/`](host/README.md) | on the VM that holds Incus: Ansible, the `forge-host` CLI, the host's two APIs |
| [`containers/common/`](containers/common/README.md) | in every container: scripts, instructions, skills, settings |
| [`containers/control/`](containers/control/README.md) | in `agent-control`: the orchestrator, the ticket base, the Pilot |
| [`containers/executor/`](containers/executor/README.md) | in each executor: its instruction |
| [`shared/`](shared/README.md) | everywhere: the contracts, the ticket vocabulary, safe text, the launcher |

The rules for the project's life. Where a test holds a rule, it is named; the
others are checked in review.

1. **One folder per place the code runs.** Code that runs somewhere new is a new
   project, with its own `package.json`, `README.md` and, for code, `CLAUDE.md`
   and `AGENTS.md`; `pnpm-workspace.yaml` lists it. No test: checked in review.
2. **TypeScript lives under `src/`** in its project; what is not TypeScript
   (Ansible, scripts, prompts) sits beside `src/`. No test: checked in review;
   `tsconfig.json`'s `include` names each project's `src/` and `tests/`, so a
   TypeScript file elsewhere is not type-checked by `pnpm run check`.
3. **A CLI has one entry, then `commands/`: one file per sub-command**, in a
   sub-folder per subject, so that the path reads like the command: `forge
   briefs push` is `workstation/src/commands/briefs/push.ts`. A new sub-command
   is a new file. No test: checked in review.
4. **What commands share goes in `services/`**, in the sub-folder of the thing
   they talk to (the host, GitHub, Herdr App, Incus…). Never a catch-all. No
   test: checked in review.
5. **`shared/` keeps the technical apart from the domain**: the contracts on
   the wire and safe text on one side; a ticket and a project's configuration
   on the other. No test: checked in review.
6. **A project imports only itself and `shared/`**, never another project.
   `shared/` imports only `node:*` and zod, and zod only under
   `workstation-api/`: the rest of `shared/` is copied into the control
   container, which has no `node_modules`, and what the control receives
   imports only what is copied. `containers/common/` imports nothing. The
   workstation's questions use `@clack/prompts`, which `workstation/` declares
   and only `workstation/src/ui/clack-prompt.ts` imports. Held by
   `tests/import-rule.test.ts`.
7. **A folder is named by what it is for, not by its technique**:
   `container-api` and `workstation-api`, not `api` and `rpc`. The protocol
   may change; the folder stays. No test: checked in review.
8. **A launcher is not copied.** `forge` and `forge-host` are links to one
   script, `shared/launcher.sh`, which checks Node 24 and the dependencies of
   the projects the program runs (`shared` for `forge-host`, `shared` and
   `workstation` for `forge`), then runs `src/<its own name>.ts`; a new program
   is a new link. Held by `shared/tests/test-forge-shim.sh` (the chains of the
   two programs, with and without their dependencies) and by the Ansible unit
   tests of the role `forge_users` (a release's entry points lead to the
   launcher).
9. **Files stay digestible.** A file that grows several commands or several
   subjects is cut. No line limit is enforced: checked in review.

A change to a critical file (each project's README lists them; every file under
`.runtime/` is one) is said in the
pull request and needs a human review. Tests follow their code into
`<project>/tests/`; the root `tests/` holds what checks two sides together, the
integration tests and the test kit (`tests/lib/`). `pnpm test`, `test:unit`,
`test:contract` and `check` at the root run every project. A failing project
does not stop the others (`tests/lib/run-family.sh`): the run goes to the end,
the last lines name the steps that failed, and the exit code is non-zero.

## Rules worth knowing

These are summarized from [CLAUDE.md](CLAUDE.md), which is in French and has
the full list:

- Ansible never configures the inside of Incus, and `forge` never touches the
  host OS.
- No personal value (name, login, path, UID, identity, host, address) in code,
  tests or docs.
- Bash scripts use strict mode (`set -e`) and quote every variable.
- Every new nftables or Incus ACL rule has a comment justifying it, and
  nothing flushes the whole nftables ruleset.
- Write so that two tickets do not write in the same place: a ticket's tests
  go in a file of their subject (a new one when it does not exist or passes
  500 lines), one imported name per line once an import has more than three,
  a new list entry goes in its place and not at the end, no reformatting of
  what you do not change, and a new subject takes a new file rather than a
  section in a file of more than 800 lines.

## Agents

Claude Code sessions in this repository follow `CLAUDE.md`, and the hook in
`.claude/settings.json` applies to them.

An agent developing Runtime in a forge container follows the rules of
[CLAUDE.md](CLAUDE.md): it commits on its branch and never pushes. A pull
request that changes the files below changes a security boundary once merged
and deployed, so they get extra scrutiny in review: `containers/common/pre-bash.sh`,
`CLAUDE.md` and `.github/workflows/`. In the repository's settings, Actions,
General, set "Require approval for all outside collaborators", so that every
workflow run of such a pull request waits for the maintainer.

## License

By contributing, you agree that your contribution is licensed under the
repository's license, AGPL-3.0-only (see [LICENSE](LICENSE)).
