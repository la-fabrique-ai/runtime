# agent-forge

Run Claude Code agents on tickets, in sealed Incus system containers, one container
per agent, on a hardened host that you reach from your own machine with
[Herdr App](https://herdr.dev).

```
your machine                     host (a VM)                          containers
┌──────────────────────┐  ssh    ┌───────────────────────────┐        ┌──────────────────────┐
│ Herdr App, hc        │───────▶ │ forge, Incus              │ incus  │ agent-control,       │
│ git, ssh (your key)  │         │ Claude token, mirrors     │──────▶ │ agent-executor-<n>:  │
│ Ansible (provisions) │◀─────── │ ~/workspaces/<container>  │  exec  │ Claude Code, hc, …   │
└──────────────────────┘  fetch  └───────────────────────────┘        └──────────────────────┘
```

- **The host** is an Ubuntu 26.04 VM that `ansible/site.yml` provisions and
  hardens: a cloud VM or a LAN machine (remote mode), or a Lima VM on your own
  Mac or Ubuntu machine (local mode).
- **The containers** hold no SSH key and no GitHub credential. The host clones
  and fetches with your forwarded SSH agent; agents commit locally and never
  push. You fetch a ticket's work from your machine (`forge fetch <ticket>`),
  review it, then `forge ship <ticket>` signs it, pushes it and opens one pull
  request per sub-task.
- **A project** is declared in the host's configuration: its repositories, a
  number of executors and a folder of tickets, written as Markdown files. An
  orchestrator, in its own control container, hands each ready sub-task of a
  ticket to a free executor as a mission, on a branch of its own. Every
  container is a machine in Herdr App, with its own terminal that survives
  your laptop closing.

The [security model](docs/executors.md#security-model) says what this protects against and
what it does not.

## A ticket's life

1. **A brief**: you deposit what you want built, documents of any format
   (`forge briefs push <folder>`).
2. **Tickets**: the Pilot, an agent in the control container, makes tickets
   from the brief with you.
3. **A spec and a split**: for each ticket, the Pilot writes them with you, then
   creates a stack of sub-tasks (`forge pilot <ticket>`).
4. **Development**: the orchestrator hands each ready sub-task to a free
   executor, which commits on a branch of its own and never pushes.
5. **QA**: a free executor tests the top of the stack; each defect becomes a
   fix, and after two failed QAs in a row the ticket comes back to you.
6. **Your review**: you fetch the ticket's work into your clone
   (`forge fetch <ticket>`) and read it with the Pilot.
7. **Shipping**: `forge ship <ticket>` signs the stack, pushes it and opens one
   pull request per sub-task.
8. **The merge**: you merge on GitHub; `forge comments <ticket>` sees it and
   sets the ticket `done`.

## Quick start

On a Mac (Apple Silicon), or on Ubuntu 24.04 (not yet validated on a real
machine), for a local host in a Lima VM:

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge init
```

It lists the tools you need and offers to install what is missing, after a
yes; asks whether the forge runs in a VM on this machine or on another one,
and how big; installs it (about an hour, most of it the playbook and the image
build); asks for your repositories, where their clones are and where your
briefs live; then starts the team and asks what you want to build, which the
Pilot reads first. Run again, it resumes where it stopped. Every step is in
[Installing agent-forge](docs/install.md).

## What you need

- Node.js 24 or newer, git, and an SSH key that GitHub accepts, loaded in
  your SSH agent;
- Lima (local host) or a VM you reach over SSH (remote host), and Ansible;
- herdr (the terminal interface `forge install` opens), and Herdr App with its
  `hc` (https://herdr.dev);
- the GitHub CLI, logged in, to ship (`gh auth login`);
- a Claude account, for the token the agents use (`claude setup-token`).

The exact versions and commands are in [Installing agent-forge](docs/install.md).

## Read more

| Page | What it covers |
|---|---|
| [Installing agent-forge](docs/install.md) | Local and remote hosts, what `forge install` changes on your machine, the local VM day to day |
| [The project and its configuration](docs/project.md) | Declaring a project, another ticket manager, the executors' `.env`, every configuration key |
| [Working with briefs](docs/briefs.md) | Depositing documents, what the Pilot writes, a brief that changes |
| [A ticket's life](docs/tickets.md) | Writing tickets, the Pilot, questions, QA, your review, shipping, several tickets at once |
| [Commands and daily use](docs/commands.md) | Every command, Herdr App, following the project and taking a hand |
| [Executors, egress and the security model](docs/executors.md) | The channel to the host, strict egress, Docker and the browser, the image, what the design protects against |
| [Updating and release notes](docs/updating.md) | Updating a host, what changed with the ticket-driven model |
| [When something goes wrong](docs/troubleshooting.md) | Troubleshooting |
| [Reading the tickets from your machine](docs/reading.md) | The JSON of `forge tickets`, `forge ticket`, `forge briefs show` and `forge sync` |
| [Ticket connectors](docs/connector.md) | Plugging in another ticket manager |
| [ansible/README.md](ansible/README.md) | Provisioning a host by hand |

## Security

The containers hold no SSH key and no GitHub credential, and only `forge ship`,
on your machine, pushes. What the design protects against, and what it does
not, is in [the security model](docs/executors.md#security-model); how to
report a vulnerability is in [SECURITY.md](SECURITY.md).

## Developing agent-forge

- Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and install the
  secret-scanning pre-commit hook once with `npm run hooks:install`.
- `npm test` (unit, contract and bash tests), `npm run check` (types),
  `npm run test:ansible` (the playbook's unit tests) and
  `ansible-lint ansible/`.
- `FORGE_INTEGRATION=1 npm run test:integration` runs against a real,
  throwaway Incus.
- An agent can develop agent-forge on its own AWS VM, as a contributor: see
  [docs/contributor-model.md](docs/contributor-model.md).
- `ansible/tests/vm-test.sh` provisions a fresh machine twice, verifies it,
  reboots it and verifies again: `--lima` for a throwaway Lima VM, `--host`
  for a fresh cloud VM, or a VM on an Incus host with KVM. See
  `ansible/README.md`.
- Designs and plans live in `docs/superpowers/`.

## License

Copyright (C) 2026 the agent-forge contributors.

agent-forge is free software, licensed under the GNU Affero General Public
License, version 3 only (`AGPL-3.0-only`). See [LICENSE](LICENSE).
