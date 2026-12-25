# `.runtime/`: what a project shares with the people who run it

A repository worked on with Runtime can keep, under `.runtime/` at its root, the settings of the
project that every person running a forge for it needs: the same ones on each forge, written once.
This folder is the one of the Runtime repository itself, and the place Runtime recommends for any
other repository.

What is here:

| Path | What it is | How it reaches a forge |
| --- | --- | --- |
| `prepare/` | [The preparation script](../docs/executors.md#the-preparation-script-t-169) of the executors: `xvfb` and Herdr App at a fixed version, for [the capture of the console](../docs/executors.md#looking-at-the-console-from-a-vm-executor-t-168) | `forge project prepare send .runtime/prepare --host <name>`, by a person |

## The rules of this folder

- **Forge never reads this folder by itself.** No command, no host, no agent takes a setting from a
  repository, a branch or a clone: a person reads the file and sends it from their workstation. A
  change merged here changes no forge until someone sends it.
- **Nothing personal and no secret**: no name, login, path, host, address, key or token. What is
  personal stays in the configuration of each user (`~/.config/agent-forge`).
- **Every file here is a critical file.** The preparation script runs as root in the executors, and
  what it installs stays beside the agents. A change to this folder is said in the report of the
  change, is read by a person, and goes through the `security-reviewer` agent before it is published.
- **Read before you send.** `forge project prepare show <file> --host <name>` gives the text the
  host keeps: compare it with the file here before sending a new one.
