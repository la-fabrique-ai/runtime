# workstation

The `forge` CLI and the console: what runs on the human's machine (macOS or Linux), in the
agent-forge checkout.

## What it does

- `forge` (`src/forge.ts`, run through `forge` → `../shared/launcher.sh`; `cli/forge` at the root is
  a link to it): installs and updates a host (`forge init`, `install`, `update`, `remove`, `destroy`,
  `cloud`), writes the project's configuration on the host (`forge project`, `connect studio`, `add`,
  `agents`), and works on tickets from the human's side: reading (`tickets`, `ticket`), the gestures
  of a screen (`ticket new`, `prepare`, `tell`, `approve`…), briefs (`briefs push`, `pull`), the
  Pilot (`pilot`), and getting the work back (`fetch`, `ship`, `comments`).
- `src/commands/`: one file per sub-command, in a folder per subject (`machine/`, `project/`,
  `team/`, `briefs/`, `ticket/` and `ticket/workflow/`, `pilot/`, `git/`). `src/services/`: what
  they share, by what they talk to (`host/`, `install/`, `herdr/`, `git/`, `briefs/`). `src/ui/`: help,
  diagnostics, the ticket picker.
- `console/`: Herdr App's console. `screen/` (the screens), `engine/` (a local engine the screens
  call), `forge-bar/` (the forge bar mod), `install.ts` and `launch.sh`.

## Where it runs, and whom it trusts

On the human's machine, as the human. It trusts the human, their SSH agent (a hardware key, for
example) and their GitHub credentials, which never leave this machine.

## What crosses its boundary

- To the host, over SSH only: one request of the workstation protocol on stdin of
  `forge-host rpc`, one answer line back (`shared/src/workstation-api/`), and a few host commands
  run by name (`forge-host setup`, `team up`…). Nothing reads the host otherwise.
- To GitHub, from the human's clones: `forge ship` pushes and opens pull requests, `forge comments`
  reads them. Nothing from GitHub goes to the host, except comments the human imports into a ticket.
- To the machine itself: Lima, OpenTofu and Ansible for an install; Herdr App's machines
  (`forge hc-via`); the SSH configuration block of forge.
- The console's engine reaches a host only through the protocol, like `forge call`, except
  `briefs.push`, which still runs `forge briefs push`.

## Imports

`shared/` only (and `node:*`). `forge` itself imports no other project.

## Critical files

A change to one of these needs a human review, and the report says so.

- `src/services/git/` — the human's clone and GitHub.
- `src/services/install/ssh-config.ts` — forge's block in `~/.ssh/config.d/`.

## Tests

`pnpm run test:unit` here (`tests/*.test.ts`), or at the root for every project.
