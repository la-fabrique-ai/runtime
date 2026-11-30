# First install, plan 2: update, remove, destroy, and no terminal interface — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A host is updated by one fast command; a machine is uninstalled by one command, and the forge is uninstalled from a computer by another; `forge install` opens nothing and stops asking what was refused.

**Architecture:** The playbook's forge deployment gets a tag, which `forge update` runs alone before `forge setup` and the team's converge. `forge remove` and `forge destroy` are laptop commands built on what `forge install` recorded. The terminal interface leaves the laptop's commands and prerequisites; the host's playbook is not changed here.

**Tech Stack:** TypeScript run by Node 24, `node:test`. Ansible tags. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-30-first-install-and-guards-design.md` (§6.2; decisions 58, 59, 64). Third of four pull requests, branch `agent/install-dx`, from `origin/main` once `agent/guards` is merged.

## Global Constraints

- Commit messages conventional and in French; code comments in French; messages shown to the human in English.
- **Nothing is deleted without a question that shows what will be deleted.** Without a terminal, `forge remove` and `forge destroy` delete nothing and exit on their usage.
- **Work handed back and not fetched blocks a removal**: the tickets are named.
- `forge install` keeps the whole playbook; `forge update` never runs it whole.
- A remote machine is never changed by `forge remove`: what forge installed there is listed, not undone.
- `forge destroy` removes only what forge wrote on the computer; it uninstalls no tool and leaves the checkout.
- **The host's playbook is not changed** beyond the tag: what still depends on herdr on the host is listed in the pull request's description, for a later decision.
- Tests stay lean; no test on documentation.

## Review Focus

1. **`forge update` on a host whose install did not finish**: refused, with the command that resumes it; nothing is deployed (Task 1).
2. **`forge update` with a checkout older than what the host runs**: it says both versions and asks before going back (Task 1).
3. **`forge remove` on a host with a ticket whose work was not fetched** (a sub-task `done`, the ticket not `done`): refused, the tickets named; `--force` asks once more, naming them (Task 3).
4. **`forge destroy` when `~/.ssh/config` holds the `Include` line among the human's own lines**: only that line goes, the rest of the file is byte for byte the same (Task 4).
6. **`forge --help` on the human's machine**: no command that only the host runs (Task 5).
5. **A question refused at a first install**: not asked at the second run, and the summary says how to answer it later (Task 2).

---

### Task 1: `forge update`

**Files:**
- Modify: `ansible/site.yml` and the role that deploys forge (`ansible/roles/forge_users/tasks/main.yml`: the tasks from "Make a scratch directory on the controller" to the deployment, tagged `forge-deploy`)
- Create: `cli/lib/commands/update.ts`
- Modify: `cli/lib/commands/install.ts` (export `playbook` with tags, `runSetup`, `checkoutHead`), `cli/lib/laptop/state.ts`, `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/update.test.ts`, `ansible/tests` (the tag selects the deployment tasks and no other)

**Interfaces — Produces:**
- `LaptopHost` gains `playbookAt?: string`, the ISO date of the last whole playbook, written by `forge install`'s playbook step.
- `playbook(ctx, host, checkout, opts?: { tags?: string[] })`: with tags, `ansible-playbook … --tags <t>`.
- `forge update [--host <name>]`, a laptop command, in order: the host must have every install step done (else `ForgeError`: `<host>'s install is not finished: <resume command>`); the checkout's `HEAD` against `host.deployed` (an ancestor of what is deployed: it says both short hashes and asks `Deploy an older forge on <host>?`); the playbook with `forge-deploy`; `forge setup` on the host; the team's converge and Herdr App's machines, as `forge team up` does; then one summary: `<host>: forge <old> → <new>`, the converge's own lines, and `the whole playbook last ran <n> days ago: forge install --host <host> also updates the system` when `playbookAt` is missing or older than 30 days.
- A cloud host: `forge update` deploys and stops there (it has no project), saying so.

- [ ] **Step 1: Write the failing tests**, with a fake `ansible-playbook` and a fake host: update runs the playbook with `--tags forge-deploy` and never without tags, then setup, then converge, in that order; an unfinished host is refused before any call; an older checkout asks and stops on no; a `playbookAt` of 40 days ago prints the warning, one of 3 days does not. Ansible: listing the tasks of `site.yml` with the tag gives the deployment tasks only.
- [ ] **Step 2: Run** `node --test tests/update.test.ts` and `npm run test:ansible`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge update met un hôte à jour sans rejouer tout le playbook`.

### Task 2: `forge install` opens nothing, and remembers a no

**Files:**
- Modify: `cli/lib/commands/install.ts`, `cli/lib/laptop/prereqs.ts`, `cli/lib/laptop/state.ts`, `cli/forge.ts`, `cli/lib/side.ts`
- Delete: `cli/lib/commands/open.ts`
- Test: `tests/install.test.ts`, `tests/laptop-prereqs.test.ts`

**Interfaces — Produces:**
- `forge install` ends on its summary, then one line: `Next: forge team up --host <host>` (a host with a project), or `Next: declare a project (docs/project.md), then forge team up --host <host>`.
- `forge open` is removed, as any unknown command.
- `herdr` leaves `checkPrerequisites`.
- A laptop preferences file in forge's configuration folder, `preferences.json`: `{ "declined": ["link" | "telemetry" | "layout" …] }`. A question answered no is recorded and not asked again; the summary lists what was declined and `forge install --ask-again` (which clears the list and asks).

- [ ] **Step 1: Write the failing tests**: install's last call is not `herdr`, and its last line is the `Next:` line; a machine without `herdr` passes the prerequisites; a no to the link is recorded, the second run does not ask it and prints it under what was declined; `--ask-again` asks it; `forge open` is an unknown command.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.** List in the pull request's description every use of `herdr` (not `hc`) left in the repository: the host's playbook, the image, `forge setup`.
- [ ] **Step 4: Run** the same, then `npm run test:unit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge install n'ouvre plus rien et ne repose pas une question refusée ; forge open est retiré`.

### Task 3: `forge remove`

**Files:**
- Create: `cli/lib/commands/remove.ts`
- Modify: `cli/lib/laptop/state.ts` (`forgetHost`), `cli/lib/laptop/ssh-config.ts`, `cli/lib/laptop/machines.ts`, `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/remove.test.ts`

**Interfaces — Consumes:** `readTickets` (plan d), `limaInstance`, `forgetHostKeys`, the Herdr App machines helpers. **Produces:**
- `removeHost(ctx, host, opts: { force: boolean }): Promise<void>`, used by Task 4 too.
- `forge remove [--host <name>] [--force]`, in order:
  1. what would be lost: the tickets not `done` nor `cancelled` that have a sub-task `done` or `in-dev` (read from the host; a host that does not answer is said, and counts as "cannot tell");
  2. with such tickets, or "cannot tell", and no `--force`: refused, naming them and `forge fetch <ticket>`;
  3. the list of what will be deleted, then the question `Remove <host> from this machine?`: for a local host, the Lima VM (`limactl delete`); for every host, its folder under forge's hosts, its SSH alias block, its entries in forge's known-hosts file, its machines in Herdr App; for a cloud host, nothing of its infrastructure (`forge cloud` owns it), said as such;
  4. for a remote host, after the removal: `<host> itself was not changed. forge installed there: …` and the list (the forge user, Incus, the firewall table, fail2ban).

- [ ] **Step 1: Write the failing tests**, with a fake host, a fake `limactl` and temporary configuration folders: a local host with no ticket is removed after yes (the VM deleted, the folder, the alias and the machines gone) and untouched after no; a host with a ticket whose sub-task is `done` is refused, naming it, and removed with `--force` after its own question; a host that does not answer is refused without `--force`; a remote host's removal runs no command on it; without a terminal nothing is deleted.
- [ ] **Step 2: Run** `node --test tests/remove.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge remove désinstalle une machine`.

### Task 4: `forge destroy`

**Files:**
- Create: `cli/lib/commands/destroy.ts`
- Modify: `cli/lib/laptop/ssh-config.ts` (remove the `Include` line), `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/destroy.test.ts`

**Interfaces — Consumes:** Task 3's `removeHost`. **Produces:**
- `forge destroy [--force]`, in order: each installed machine is offered as `forge remove` offers it (its own check and its own question; a machine kept stops the destroy there, `kept <host>: nothing else was removed`); then the list of what forge put on this computer, each path shown: forge's configuration folder and data folder, `~/.ssh/config.d/agent-forge.config`, the `Include` line forge added to `~/.ssh/config` (that line only), forge's known-hosts file, the `~/.local/bin/forge` link when it points to this checkout, the forge mod of Herdr App; the question `Remove all of this from this computer?`; the deletion; then `Not removed: the tools (<those found among lima, ansible, gh>) and this checkout (<path>).`
- `removeInclude(path): "removed" | "absent"`: removes the exact line forge writes, and nothing else of the file.

- [ ] **Step 1: Write the failing tests**, with temporary folders: after yes to everything, the folders, the SSH file, the link and the mod are gone, and an `~/.ssh/config` with the `Include` line between two lines of the human's keeps those two, byte for byte; a no to the last question deletes nothing; a machine kept stops before the last question; a link pointing to another checkout is left; without a terminal nothing is deleted.
- [ ] **Step 2: Run** `node --test tests/destroy.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge destroy désinstalle forge d'un ordinateur`.

### Task 5: The help shows what this machine runs

**Files:**
- Modify: `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/forge-help.test.ts`

**Interfaces — Consumes:** `currentSide` (`cli/lib/side.ts`). **Produces:**
- `forge` and `forge --help` on the human's machine: the laptop's commands only, grouped by moment and in this order: **Start** (`init` once plan 3 is merged, `install`, `update`, `project` once plan 3 is merged, `team up`); **Work** (`briefs`, `pilot`, `tickets`, `ticket`, `answer`, `retry`, `cancel`, `team status`); **Ship** (`fetch`, `ship`, `comments`, `sync`); **Machines** (`remove`, `destroy`, `cloud …`). One last line: `forge help host: the commands the host runs`.
- On the host: the host's commands a human runs (`setup`, `team converge|status|assign|release|sync`, `image build`, `egress`, `list`, `stop`, `delete`), then `forge help internal: the commands forge itself calls`.
- `forge help host` and `forge help internal`, on either side: the two other lists. Internal: `api serve`, `notify`, `upload-pack`, `hc-exec`, `hc-via`, `relay …`, and every `forge team` sub-command marked "called by" in today's usage.
- A host command typed on the human's machine, with no laptop form: `forge <command> runs on the host (<what does it for you from here, when something does>)`, exit 1, in place of today's refusal.
- In the pull request's description: the host commands of the pre-project model still listed by `HOST_COMMANDS` (`start`, `resume`, `finish`, `attach`), and for each whether it still works. None is removed here.

- [ ] **Step 1: Write the failing tests**: on the laptop side the help holds `ship` and `update` and holds neither `setup` nor `api serve`; on the host side it holds `setup` and not `api serve`; `forge help internal` holds `api serve`; `forge setup` on the laptop side prints the line naming `forge install` and exits 1.
- [ ] **Step 2: Run** `node --test tests/forge-help.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: l'aide ne montre que les commandes de la machine où l'on est`.

### Task 6: Docs

**Files:**
- Modify: `docs/updating.md`, `docs/install.md`, `docs/commands.md`, `docs/troubleshooting.md`, `README.md`, `CLAUDE.md`

- [ ] **Step 1: `docs/updating.md`** rewritten around `forge update` (`git pull`, then `forge update`; `forge install` for the system's updates and after an inventory change; `forge pilot <ticket> --fresh` when it says so). The migration notes of the ticket-driven part 2 and of the per-sub-task `forge ship` are removed.
- [ ] **Step 2: `docs/install.md`** (the last step no longer opens anything; the herdr TUI leaves the tools to install; a section **Uninstalling**: `forge remove`, `forge destroy`, and what neither undoes), **`docs/commands.md`** (`update`, `remove`, `destroy`; `open` removed), **`README.md`** (no TUI in the pitch), **`CLAUDE.md`** (the CLI line, the sentence that says the TUI stays).
- [ ] **Step 3: Run** `npm test` (all but the `test:bash` cases of #178 on the dev VM), `npm run check`, `FORGE_INTEGRATION=1 npm run test:integration`, and `ansible/tests/vm-test.sh --lima` (the playbook changed). Expected: PASS.
- [ ] **Step 4: Commit** `docs: mettre à jour, retirer une machine, désinstaller forge`.
