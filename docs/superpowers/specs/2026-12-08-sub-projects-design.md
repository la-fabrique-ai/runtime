# Sub-projects: one folder per place the code runs — design

Second of four pieces of work meant to make the repository something one
person can hold in their head again. The first gave a screen one protocol to
the runtime (`2026-12-06-host-rpc-design.md`, merged). This one splits the
repository into sub-projects. The two others follow, each with its own design:
a small CLI (commander, @clack/prompts, a guided command), and lighter tests.

The file-by-file map is the annex of this design:
`2026-12-08-sub-projects-file-map.md` (in French, the language it was decided
in). Where this text and the map disagree, the map wins on a path, this text
on a rule.

## 1. Why

Until now the code was written and reviewed mostly by agents, in MVP mode.
What Runtime sells is control: a human must be able to understand how it
works, check that it does what is expected, review the critical parts
themselves, and vouch for its security on top of the agents' reviews.

Today that is not possible at a reasonable cost:

- one program, `forge`, runs on the human's machine and on the host; which
  side a file belongs to is a comment in its header, and `cli/lib/side.ts`
  sorts commands at run time;
- `cli/lib/commands/` (44 files) imports everything; 54 files sit flat in
  `cli/lib/`; about fifteen serve both sides;
- files are named after a technique (`api`, `rpc`, `protocol`, `gestures`)
  rather than after what they are for;
- one file often holds several commands (`team.ts`: 812 lines, 24 verbs).

Success is: a reader who wants to know what runs on the host, or what a
container can ask the host, opens one folder and finds all of it and nothing
else; and a reviewer knows from a path whether a change needs a human.

## 2. Goals, non-goals, anti-goals

Goals:

- one folder per place the code runs, each a project of its own;
- two programs with two names: `forge` on the human's machine, `forge-host`
  on the host;
- one file per sub-command, found by its path;
- folders named by purpose;
- an import rule a test holds;
- a short page per project, for the human and for the agent;
- these rules written down for the life of the project.

Non-goals (each is later work):

- cutting the files that stay large once sub-commands are split
  (`missions.ts` 1257 lines, `channel.ts` 1536, `tick.ts` 1003,
  `markdown-base.ts` 1043, `project-provision.ts` 810, `install.ts` 810,
  `project.ts` 577): one pull request each, after this work;
- re-cutting the console: it moves as it is; its maintainer is someone else;
- any change to the commands a human types: removing `forge pilot <ticket>`,
  an interactive `forge inbox` in place of `forge answer <ticket> <n>`,
  `retry` offered from a ticket — all of that is the small-CLI work;
- the Studio bridge becoming a connector: it stays where the map puts it,
  marked provisional;
- reworking the contributor's VM and relay: their code moves, how they are
  called does not;
- rewriting tests: they follow their code;
- a build step: `src/` makes room for one, none is added.

Anti-goals (the work has failed if one happens, even with a tidy tree):

- a behaviour changes without being named in §7;
- the security architecture moves: no new port, daemon, privilege, nftables
  rule or Incus ACL; no identifier changes (`~/.config/agent-forge`,
  `~/.local/share/agent-forge`, `/opt/agent-forge`, the Incus project and
  profile, the systemd unit, the sockets);
- a pull request both moves and edits files, so that git stops seeing the
  renames and the other contributors cannot rebase;
- `shared/` becomes the new flat folder.

## 3. The rules

They hold after this work too; §8 says where they are written.

1. **One folder per place the code runs.** Each is a project: its own
   `package.json`, `README.md` and `CLAUDE.md`.
2. **TypeScript lives under `src/`** in its project. What is not TypeScript
   (Ansible, scripts, prompts) sits beside `src/`.
3. **A CLI has one entry, then `commands/`: one file per sub-command**, in a
   sub-folder per subject. The path reads like the command: `forge briefs
   push` is `commands/briefs/push.ts`.
4. **What commands share is in `services/`**, one sub-folder per thing they
   talk to (the host, GitHub, Herdr App, Incus…). Never a catch-all.
5. **`shared/` keeps the technical apart from the domain**: the contracts on
   the wire and safe text on one side; a ticket (its fields, its format, its
   cycle) and a project's configuration on the other.
6. **A project imports only `shared/`**, never another project. `shared/`
   imports only `node:*` and zod, and zod only under `workstation-api/`: the
   rest of `shared/` is copied into the control container, which has no
   `node_modules`. `containers/common/` imports nothing. One exception, named
   in §7.4.
7. **A folder is named by what it is for, not by its technique**:
   `container-api` and `workstation-api`, not `api` and `rpc`. The protocol
   may change; the folder stays.
8. **A launcher is not copied.** `forge`, `forge-host` and `forge-relay` are
   links to one script, `shared/launcher.sh`, which keeps today's two checks
   (Node 24, dependencies installed) and runs `src/<its own name>.ts`.
9. **Files stay digestible.** A file that holds several commands or several
   subjects is cut. No line limit is enforced in this work; the seven large
   files of §2 are the known debt.

## 4. The projects

```
workstation/     the `forge` CLI (the human's machine) and the console
host/            Ansible, the `forge-host` CLI, the host's two APIs
containers/
  common/        what is put in every container
  control/       the control role: the orchestrator, the ticket base, the Pilot
  executor/      the executor role: its instruction
shared/          what several projects read
contributor/     the relay and the contributor's VM
docs/  .github/  .githooks/     unchanged
```

| Project | Runs | Is | Imports |
|---|---|---|---|
| `workstation` | on the human's machine | a CLI (`forge`) and Herdr App screens | `shared` (and `contributor`, §7.4) |
| `host` | on the VM that holds Incus | Ansible; a CLI (`forge-host`); the container API (a service); the workstation API (a command over SSH) | `shared` |
| `containers/control` | in `agent-control` | a service (the orchestrator) and the two clients the host runs in it | `shared` |
| `containers/common`, `containers/executor` | in every container | scripts, prompts, skills, settings | nothing |
| `shared` | everywhere | contracts, the ticket vocabulary, safe text | `node:*`, zod |
| `contributor` | on the relay VM and the dev VM | `forge-relay`, the relay client, the cloud driver, OpenTofu | `shared` |

Inside `host/src/`:

- `commands/` — `runtime/` (setup, image, egress), `team/` (one file per
  verb of today's `team.ts`), `internal/` (what forge, systemd or git call,
  never a human: `api-serve`, `notify`, `hc-exec`, `upload-pack`), `pilot.ts`,
  `rpc.ts`, `completion.ts`;
- `services/` — `incus/`, `egress/`, `project/`, `config/`, `git/`,
  `briefs/`, `sessions/`;
- `container-api/` — what the host offers the containers: one Unix socket
  per container, the caller is the socket. Internal;
- `workstation-api/` — what the host offers the human's machine: one request
  on stdin, one answer line. `forge` and the console call it.

Inside `workstation/src/`: `commands/` (`machine/`, `project/`, `team/`,
`briefs/`, `ticket/` and `ticket/workflow/`, `pilot/`, `git/`, `call.ts`,
`completion.ts`), `services/` (`host/`, `install/`, `herdr/`, `git/`), `ui/`.
`ticket/` reads a ticket; `ticket/workflow/` holds what moves one forward
(`new`, `prepare`, `note`, `tell`, `spec-request`, `request-change`,
`approve`, `answer`, `cancel`, `retry`): each goes through the orchestrator's
reserved channel. The word `gesture` leaves the file names; the `gesture`
field written in `ticket.md` stays.

Inside `shared/src/`: `workstation-api/` and `container-api/` (the two
contracts), `ticket/`, `config/`, `safe-text/` (`validate`, `printable`,
`shell`), `system/` (`context`, `ipv4`, `table`), and `studio-http.ts`
(provisional).

Every file is in the map.

## 5. What must be cut before anything moves

A file that serves two sides, or holds several commands, cannot be moved: it
is cut first, in place. The map marks each one **[coupe]**. The list:

- two sides in one file: `cli/forge.ts`, `lib/help.ts`, `lib/paths.ts`,
  `lib/pilot-deadline.ts`, `lib/briefs-transfer.ts` (writing an archive on
  one side, receiving one on the other), `commands/agents.ts`,
  `commands/pilot.ts`, `commands/completion.ts`, `orchestrator/host.ts` (the
  client, and the types the host also reads), `orchestrator/studio-credential.ts`;
- several commands in one file: `commands/gestures.ts`, `commands/tickets.ts`,
  `commands/briefs.ts`, `commands/team-laptop.ts`, `commands/team.ts`,
  `commands/image.ts`, `commands/egress.ts`;
- a library filed as a command: `commands/provision.ts`;
- imports that cross a boundary the wrong way, left by the protocol work:
  `rpc/pilot.ts` ↔ `commands/team.ts` (a cycle), `rpc/agents.ts` →
  `commands/agents.ts`, `rpc/reads.ts` → `commands/team.ts`, `agent-files.ts`
  and `project-provision.ts` → `commands/provision.ts`, `diagnostic.ts` and
  `pilot-deadline.ts` → `laptop/`;
- eight files under `orchestrator/` and `tickets/` that the host imports
  (`model`, `verdicts`, `waiting`, `preparation`, `merged`, `links`,
  `base-messages`, `studio-source`): they are the ticket vocabulary and go to
  `shared/ticket/` untouched.

- small things read across a boundary, each moved to `shared/` with the
  contract it belongs to: `HUMAN_SOCKET` (`orchestrator/human-client.ts`,
  read by the host), `stackOf` (`orchestrator/rule.ts`, read by
  `rpc/reads.ts`), `INSTRUCTION_MAX` (`api/protocol.ts`, read by the
  workstation), the token file names (`laptop/host-steps.ts`, read by the
  host), the fixed lines of `pilot-notice.ts`, `cloneDir`
  (`project-provision.ts`), the bounds and name rules of a brief set
  (`briefs.ts`, read by the workstation and the console engine), the result
  types of `commands/team.ts` (read by `team-laptop.ts` and the engine), the
  path of the Studio token file (`studio-credential.ts`), and
  `isConversationId` (`pilot-transcript.ts`);
- `context.ts` imports `prompt.ts`: both go to `shared/system/` until the
  small-CLI work replaces the prompts.

`pilot-transcript.ts` is special: the host reads it as text and runs it with
`node -e` in the control, as aiuser. It stays one self-contained file with no
import, in `containers/control/src/`; what others need from it lives in
`shared/` and it keeps its own copy.

`cli/lib/side.ts` and `FORGE_SIDE` disappear with the second program (the
host calls itself in `api/missions.ts` to serve `upload-pack`).

## 6. Approaches

Three ways to get there were considered.

- **A — move first, fix after.** One large `git mv`, then repair imports and
  cut files in the new tree. Fast to start, but the first pull request cannot
  be green without also editing most files, which is exactly the mix that
  hides renames.
- **B — cut in place, then move.** First the pull requests that cut and
  untangle files where they are, with the import rule already checked against
  a table that says which project each current file belongs to. Then one pull
  request that only moves (`git mv` and import paths, nothing else). Then the
  packaging. Chosen.
- **C — project by project.** Extract `shared`, then `containers/control`,
  then `host`, then `workstation`, each in its own pull request. Every step
  is small, but the tree stays half old, half new for weeks and every
  contributor rebases four times over moved files.

B was chosen by the maintainer: git detects the renames, conflicts for the
other contributors are confined to one mechanical pull request, and each
earlier pull request is reviewable as ordinary code.

## 7. What changes for someone who uses Runtime

Nothing a human types on their machine changes. Four things do change; each
is named here so that none is a surprise.

### 7.1 The host program is `forge-host`

On the host, the program is `forge-host`. Everything that calls it follows:
the SSH lines the workstation sends (`team …`, `rpc`, `pilot`, `setup`,
`image build|commit`, `hc-exec`), the `uploadpack` line written in the
human's clones (`team upload-pack <repo>`), the host calling itself
(`upload-pack` in `api/missions.ts`), and in Ansible the entry point and the
`/usr/local/bin` link (`forge_users`), the completion handler, the systemd
unit of the container API, the memory watchdog's path and its fallback name,
the verify tests, and the docs.

One of these lines is stored outside the repository: the `uploadpack` line
in a clone's git config. So on the host, `forge` stays as a link to
`forge-host` for now, and `forge fetch` rewrites the line when it next runs.
The link is also what the bot types on the dev VM (`forge relay`, `forge
setup`, `forge image build`). Removing it is a later decision.

A workstation newer than its host must still say "this host is to be
updated", not "command not found". The protocol client already does (exit
127 is `host-outdated`); `olderHost` in `laptop/remote.ts` recognises
`forge team` by name and gains the same case.

On the human's machine nothing is typed differently, but paths move:
`~/.local/bin/forge` links to `<checkout>/cli/forge`, Herdr App's machines
store that path, and the console's `launch.sh` and engine name `cli/forge`.
So `cli/forge` stays in the repository as a link to `workstation/forge`, and
`forge update` and `forge team up` rewrite the stored paths.

### 7.2 What the host receives

Today the deployment copies the whole repository. With a `package.json` per
project (a pnpm workspace at the root, same settings as today), the host
receives `host/`, `containers/` and `shared/` only; the contributor's dev VM
also receives `contributor/`, and the relay VM receives `contributor/` and
`shared/`. In the control container, the host keeps copying the
orchestrator's files without `node_modules`, now `containers/control/src/`
and the parts of `shared/src/` it reads; the layout under `/opt/forge` in
the container follows the repository (converge rewrites it, and the host's
callers of `human-client.ts` follow). Dependencies of the workstation are never
installed on a host or in a container.

### 7.3 Commands from before the project

`list`, `stop`, `delete` (with `resolve.ts`, `worktrees.ts`, `wip.ts`) date
from one container per repository. They are still in use: `forge egress` and
`forge setup` tell the human to run `forge stop`, `containers.ts` names
`forge delete`, and `docs/commands.md` and `docs/executors.md` describe
them. They stay, under `host/src/commands/runtime/`. Whether the project
still needs them is a question for the small-CLI work.

### 7.4 The contributor's commands

`forge relay` (typed by the bot on the dev VM) keeps its name and stays a
command of the host program. Its code is in `contributor/`, so `host`
imports one command from `contributor`: the only exception to rule 6, to be
removed when the contributor's setup is reworked.

`forge cloud` stays in `workstation` (`commands/machine/cloud.ts`,
`services/install/cloud.ts`): a cloud host is one of the three kinds
`forge install` installs, and the two files import each other with
`install.ts`, `remove.ts`, `inventory.ts`, `lima.ts` and `state.ts`. Moving
them would make `contributor` and `workstation` import each other.

`container/CLAUDE.md` is renamed `containers/common/agent-instructions.md`
in the repository (a `CLAUDE.md` there would now be read as instructions for
whoever works in that folder); it is still put in a container as `CLAUDE.md`.

## 8. Reading and reviewing

- Each project has a `README.md` for the human: what it does, where it runs,
  whom it trusts, what crosses its boundary, its critical files.
- Each project has a short `CLAUDE.md` for the agent: read the README; what
  may be imported; which tests to run for this project; a change to a
  critical file is said in the report and needs a human review. An
  `AGENTS.md` beside it points to it, for Codex and OpenCode.
- The root `CLAUDE.md` is rewritten around the map: the common rules (git,
  security, documentation), then one pointer per project. `CONTRIBUTING.md`
  gains the rules of §3.
- **Critical files** are marked in the map and listed in their project's
  README. They are the places where trust changes hands: the whole
  `host/src/container-api/` and `host/src/services/egress/`; on the host,
  `objects.ts`, `project/provision.ts`, `agent-files.ts`, `studio-write.ts`,
  `mirror.ts`, `briefs/receive.ts`, `hc-session.ts`, `host-paths.ts`,
  `hc-exec.ts`, `upload-pack.ts`; in the control, `channel.ts`,
  `human-client.ts`, `pilot-transcript.ts`; in every container, `forge-agent`
  and `forge-team`; on the workstation, `services/git/` and `ssh-config.ts`;
  `shared/src/safe-text/`; the relay's `serve.ts` and `policy.ts`; and the
  Ansible roles `hardening`, `firewall` and `forge_users`.
- The import rule is one test, the successor of
  `tests/orchestrator-imports.test.ts`.

## 9. Tests

Tests are not rewritten. Each follows the code it tests into
`<project>/tests/`. Measured on today's imports: of 181 TypeScript test
files, about 150 touch one project (plus `shared`), 15 import no product
code, and about 15 cross two projects (for example `tests/pilot-messages.test.ts`,
`tests/api-missions.test.ts`, `tests/briefs-command.test.ts`). Those stay in
a root `tests/`, which becomes the place for what checks two sides together,
with the integration tests. The shell tests follow the script they test.

`pnpm test`, `test:unit`, `test:contract`, `check` keep their names at the
root and run every project.

## 10. Order of the work

One task branch at a time, each from `main` (the relay refuses stacked
tasks). The other contributors start again from `main` after each merge; the
move is announced before it lands.

1. Cut in place: two-sided files, wrong-way imports, the ticket vocabulary
   named as shared. The import rule is added as a test over a table that
   gives each current file its future project.
2. Cut in place: one file per sub-command.
3. `forge-host`: the second program, the launcher, the callers (§7.1).
4. The move: `git mv` and import paths only. No other line changes.
5. Packaging: a `package.json` per project, what the host receives (§7.2).
6. The pages: READMEs, `CLAUDE.md` and `AGENTS.md` per project, the root
   `CLAUDE.md`, `CONTRIBUTING.md`, the paths quoted in `docs/`.

Steps 1 to 3 may each be several pull requests. Step 4 is one.

## 11. Left to the builder

- The exact cut of each two-sided file, and the names of the functions that
  move.
- How the import rule is checked before the move (the table) and after it
  (the folders).
- How `shared/launcher.sh` finds its entry from the name it was called by,
  keeping `FORGE_INVOKED_AS`.
- How the deployment (the `forge_users` role, `forge update`) selects the
  projects a host receives.
- The file-by-file list of tests, produced with step 4.
- Whether `tsconfig.json` is one at the root or one per project.

Not left to the builder: any path in the map, any name of a folder or a
program, anything in §7, and the list of critical files. A doubt on one of
those goes back to the maintainer.
