# `.runtime/`: what a project shares with the people who run it

A repository worked on with Runtime can keep, under `.runtime/` at its root, the settings of the
project that every person running a forge for it needs: the same ones on each forge, written once.
This folder is the one of the Runtime repository itself, and the place Runtime recommends for any
other repository.

What is here:

| Path | What it is | How it reaches a forge |
| --- | --- | --- |
| `prepare/` | [The preparation script](../docs/executors.md#the-preparation-script-t-169) of the executors: `xvfb` and Herdr App at a fixed version, for [the capture of the console](../docs/executors.md#looking-at-the-console-from-a-vm-executor-t-168); the executor's own Incus initialised (a bridge on a free range, no forge in it), for the nested VM of `host/ansible/tests/vm-test.sh` | `forge project prepare send .runtime/prepare --host <name>`, by a person, from the merged base branch (see the rules) |

## The rules of this folder

- **Forge never reads this folder by itself.** No command, no host, no agent takes a setting from a
  repository, a branch or a clone: a person reads the file and sends it from their workstation. A
  change merged here changes no forge until someone sends it.
- **Nothing personal and no secret**: no name, login, path, host, address, key or token. What is
  personal stays in the configuration of each user (`~/.config/agent-forge`).
- **Every file here is a critical file.** The preparation script runs as root in the executors, and
  what it installs stays beside the agents. A change to this folder is said in the report of the
  change, is read by a person, and goes through the `security-reviewer` agent before it is published.
- **Send only what was merged.** `forge project prepare send` reads the folder as it is on your
  disk, whatever branch is checked out, and shows fingerprints, not the text. Send from a checkout
  of the merged base branch, up to date and without local change; never from a review worktree or
  an `agent/*` branch, where the file may be an agent's. Before sending, `git status --short .runtime/`
  and `git diff origin/main -- .runtime/` must both print nothing (an untracked file left in
  `prepare/` would be sent along).
- **Review a change as root's code.** The check that counts is the pull request that changes this
  folder: read every line of it. A change of a version, of a fingerprint or of an address is checked
  against the vendor by the reviewer, not taken from the change.
- **Which forges.** The script of `prepare/` is written for VM executors with the open egress; in
  strict mode the vendor's address and the apt mirrors must be on the allowlist, or the executors
  stay out of service (it fails closed).
