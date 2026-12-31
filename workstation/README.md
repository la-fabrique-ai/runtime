# workstation

- **What it does:** the `forge` CLI and Herdr App's console, the human's side of Runtime.
- **Where it runs:** on the human's machine (macOS or Linux), in the repository's checkout, as the
  human.
- **What it may import:** `shared/`, `node:*` and `@clack/prompts`, imported by `src/ui/clack-prompt.ts`
  alone (`tests/import-rule.test.ts`); `fuse.js`, the fuzzy search of the console's page « Tickets », imported by `console/engine/ticket-search.ts`, `console/engine/briefs-search.ts` and `console/engine/notebook-search.ts` alone (the screen imports no package); and `rolldown`, which assembles the new console's screen, imported by
  `console/assemble-screen.ts` alone (run by `console/install.ts` in a process of its own).
- **Critical files to review:**
  - `src/commands/project/contributor-journey.ts` — the guided contributor-mode path of `forge project` (protocol verbs `contributor.*`; resumes at the first step not done; asks before erasing the key).
  - `src/commands/project/contributor-app.ts` — sends the GitHub App's key to the host (stdin only, never shown) and asks whether a repository is ready, sets the per-repository mode and removes the key (after asking).
  - `src/services/git/pr-close.ts` (T-221) — the one gesture that closes a pull request (`gh pr close`, irreversible), for a cancelled sub-task or ticket: the host only says which ones; an address is closed only if it is the one noted on the sub-task, on the ticket's repository, with head branch `agent/<sub-task>`, open and not merged (checked on GitHub just before); the comment is a fixed sentence; never a branch deleted nor a pull request reopened. `pr.ts` is untouched.
  - `src/services/git/pr-stack.ts` and `src/services/git/pr-stack-sync.ts` (T-245) — edit pull requests under your name (`gh pr edit`): the head block between its marks and the place `n/N` of a title of the assembled form, only for the pull requests forge opened for the ticket, never reopening one; `forge sync` edits only when the print it keeps by ticket changed.
  - `src/services/host/update-lock.ts` (T-241.2) — takes the host's update lock before `forge update` and `forge install --host` act on it, gives it back at the end (also on an interruption), and sends only the computer's name as plain text (never a key or a path); a host without the capability has none.
  - `console/engine/host-run.ts`, `console/engine/host-run-state.ts` (T-241.3) — the one place where the console's engine starts `forge update` for a host (`hosts.run`), and the file that keeps its run on this machine: the argument list is fixed (the pinned `forge`, `update --host <alias> --steps-file <file>`, closed `--answer` values, never `--force`), the alias is checked by its form and against `hosts.json` before any process, no shell, input on nothing, output in a file, its own process group; `host-run-state.ts` writes `run.json` (folder 0700, file 0600, one gesture, a start made exclusive by a folder), reads the command's steps only from its steps file and cleans and bounds its output (control characters, escapes, secret-like lines withheld). `host-run-read.ts` says what stops a launch and never opens the connection. `tests/console-host-run.test.ts` holds the frontier.
  - `src/services/captures/` (T-181.2) — what the console writes on this machine from the host's images: the cache writes only in its own folder, from a verified identifier, bounded, erased with the ticket; what the host sends is checked again (id, weight, signature).
  - `src/services/captures/ship-captures.ts`, `src/commands/git/ship-captures.ts` (T-181.3) — the one gesture that publishes an image: asks first, uploads to the ticket's pull requests with `gh pr edit --attach`, adds the `Captures` section after the checks of the text, puts the text back when GitHub does not hold the images.
  - `console/engine/git-read.ts` (T-180.2) — the one place where the console's engine runs `git` in the maintainer's clone, on branches an agent wrote: argument lists and never a shell, an environment built from nothing, hooks, filters, diff drivers, the file-system monitor and the pager turned off on the command line, refs checked against `agent/<sub-task>` and given to git as commit ids, paths after `--`, a fetch that writes review references only. `console/engine/code-read.ts` decides what it is asked; `tests/console-code-boundary.test.ts` holds the frontier (a clone armed with hooks, filters and drivers). T-210.2 adds two reads of this machine's own forge clone, with commit ids that pass `SHA` and no network: the lag of a host's commit (`behindCount`) and the distance to `origin/main` (`originDistance`).
  - `console/engine/briefs-local.ts`, `console/engine/briefs-push.ts` (T-196) — the one place where the console's engine reads the maintainer's briefs folder: the folder is the host's `briefs.folder` of `hosts.json`, never a path received; every entry is `lstat`ed, a link or a file that is not regular is neither followed, hashed nor opened, no `git` runs, the bounds of a push are checked before any hash, and the single brief sent is a validated name of the folder's root. `tests/console-briefs-local.test.ts` holds the frontier.
  - `console/engine/briefs-page.ts`, `src/services/briefs/image-cache.ts` (T-197) — what the console keeps on this machine from the host's reading of a brief file: a name from the screen is a name of the root of a set (or a path inside that entry), a text is cleaned and given whole, an image is decoded and checked again here (signature, announced weight, dimensions of the header; nothing is decoded or resized) and kept in a folder of its own under a name taken from its content, never the brief's file name, bounded to 48 files and 32 MiB; the screen gets a path under the app's folder, or none. `tests/console-briefs-page-file.test.ts` holds the frontier.
  - `src/services/git/` — the human's clone and GitHub.
  - `src/services/install/ssh-config.ts` — forge's block in `~/.ssh/config.d/`.
  - `src/services/install/host-cert.ts` — signs the host key with the human's key through the agent, and writes the
    `@cert-authority` line of forge's `known_hosts` (the keys forge pins).
  - `src/services/install/host-key.ts`, `src/commands/machine/attach.ts` — decide which host key forge trusts or pins
    when a computer is attached, and what it writes before that is settled.
  - `src/services/install/embedded-node.ts`, `src/services/install/embedded-node.yml` — download, verify (sha256
    pinned in the repo) and pose the embedded Node (`node/bin/node`) that the launcher runs before the PATH's node.
  - `console/install.ts`, `console/assemble-screen.ts`, `console/assemble-cli.ts`, `console/assemble-key.ts`, `console/import-rule.ts` and
    `tests/console-screen-imports.test.ts` — what goes into the new console's screen, which runs in Herdr App on the
    human's machine with the screen's powers over it (run a program, read and write files): the assembly, the rule
    that says what it may import (its folder, `shared/` without `node:*`, the listed packages, the app's modules;
    never `engine/`), and the test that reads the sources against that rule. They hold alone the frontier that
    "nothing outside the screen's folder" held for the old console, which keeps its own rule.
  - `console/screen-packages.txt` — the closed list of the packages a screen may import (one `<name>: <reason>` per
    line, empty today). A line added is said in the report, read by a human and goes through the security reviewer:
    the package's version is fixed in `package.json`, its licence is compatible with AGPL-3.0, pnpm's protections
    hold, and each package it imports in turn has a line of its own.

A change to a critical file is said in the report and needs a human review.

## What is here

- `src/forge.ts`: the program, run through `forge` → `../shared/launcher.sh` (`cli/forge` at the
  root is a link to it). It installs and updates a host (`forge init`, `install`, `update`, `remove`,
  `destroy`), writes the project's configuration on the host (`forge project`,
  `connect studio`, `add`, `agents`), and works on tickets from the human's side: `forge` alone, the loop of menus (what waits
  for the human, then the gestures the host offers for a ticket, the Pilot, briefs, a new
  ticket), reading (`tickets`, `ticket`), briefs (`briefs push`, `pull`), the Pilot (`pilot`),
  and getting the work back (`fetch`, `ship`, `comments`).
- `src/commands/`: one file per sub-command, in a folder per subject (`machine/`, `project/`,
  `team/`, `briefs/`, `ticket/`, `pilot/`, `git/`), and the loop in `guide/`. `src/services/`: what
  they share, by what they talk to (`host/`, `install/`, `herdr/`, `git/`, `briefs/`). `src/ui/`:
  help, diagnostics, the ticket picker, and the questions on `@clack/prompts`
  (`clack-prompt.ts`).
- `console/`: Herdr App's console. `screen/` (the screens), `engine/` (a local engine the screens
  call: one that stays open while the console does, `daemon.ts`, through files, `spool.ts`; `measure.sh` measures its reads against a host), `forge-bar/` (the forge bar mod), `install.ts` and `launch.sh`.

## Whom it trusts

The human, their SSH agent (a hardware key, for example) and their GitHub credentials, which never
leave this machine.

## What crosses its boundary

- To the host, over SSH only: one request of the workstation protocol on the stdin of
  `forge-host rpc`, one answer line back (`shared/src/workstation-api/`), and a few host commands
  run by name (`forge-host setup`, `team up`…).
- To GitHub, from the human's clones: `forge ship` pushes and opens pull requests, `forge comments`
  reads them. Nothing from GitHub goes to the host, except the comments the human imports into a
  ticket.
- On the machine itself: Lima and Ansible for an install; Herdr App's machines
  (`forge hc-via`); forge's SSH configuration block.
- The console's engine reaches a host only through the protocol, like `forge call`, except
  `briefs.push`, which still runs `forge briefs push`.

## Tests

`pnpm run test:unit` here (`tests/*.test.ts`), or at the root for every project; `pnpm run check`
at the root also checks the console.
