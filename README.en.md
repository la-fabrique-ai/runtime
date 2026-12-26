# La Fabrique Runtime

[🇫🇷 Français](README.md) · 🇬🇧 **English**

**Hand a brief to a team of Claude Code agents. Get back stacked pull requests,
signed by you.**

[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/node-24%2B-339933)
![Incus 7.0 LTS](https://img.shields.io/badge/incus-7.0%20LTS-orange)
![Ubuntu 26.04](https://img.shields.io/badge/host-Ubuntu%2026.04-E95420)

Runtime runs Claude Code agents on tickets, each in its own sealed Incus
container, on a hardened VM that you drive from your own machine with
[Herdr App](https://herdr.dev). You write the brief and review the result.
The agents write the specs, the code and the QA.

<p align="center">
  <img src="docs/assets/steps.svg" alt="Runtime, step by step: the install, then a ticket's life, from the brief to the pull request" width="100%">
</p>

## Why Runtime

- 🔒 **Sealed by design.** The agents hold no SSH key and no GitHub credential,
  and they never push. Only one command, on your machine, publishes anything.
- 🎫 **Driven by tickets.** A Pilot agent turns your brief into tickets, specs
  and sub-tasks with you, and an orchestrator hands each one to a free executor.
- 🧪 **Tested before you look.** Each finished ticket goes through QA on its
  own. Defects become fixes, and after three failed QAs in a row the ticket
  comes back to you.
- 📚 **Stacked and reviewable.** You get one pull request per sub-task, stacked
  on GitHub, re-signed with your key.
- 💻 **Independent of your laptop.** Each container is a machine in Herdr App,
  and its terminal survives your laptop closing.

## Quick start

**Prerequisites**

- a Mac (validated on Apple Silicon), with [Homebrew](https://brew.sh);
- **[Herdr App](https://herdr.dev)** and **Herdr Core** (`hc`);
- [Claude Code](https://claude.com/claude-code) and a Claude account, for the
  agents' token;
- an SSH key that GitHub accepts, loaded in your SSH agent (`ssh-add -L`
  shows it);
- Node.js 24 or newer, git, and [terminal-browser](https://terminal-browser.com/),
  the console's browser:

```bash
brew install node git terminal-browser
```

**Install**

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge init
```

`forge init` checks your tools, offers to install the missing ones with
Homebrew (Lima, Ansible, terminal-browser, the GitHub CLI, to log in with `gh auth login`), then
guides you to your first brief. Allow about an hour.
[Every step](docs/install.md).

## From brief to pull request

```
brief ──▶ tickets ──▶ spec + split ──▶ dev ──▶ QA ──▶ your review ──▶ ship ──▶ merge
```

| Step | What happens | Command |
|---|---|---|
| **Brief** | You deposit documents of any format | `forge briefs push` |
| **Tickets** | The Pilot makes tickets from the brief, with you | |
| **Spec and split** | The Pilot writes the spec with you, then stacks the sub-tasks | `forge pilot <ticket>` |
| **Dev** | Executors take ready sub-tasks, one branch each, and never push | |
| **QA** | An executor tests the stack, and each defect becomes a fix | |
| **Review** | You pull the work into your clone and read it with the Pilot | `forge fetch <ticket>` |
| **Ship** | Your machine signs the stack, pushes it and opens the pull requests | `forge ship <ticket>` |
| **Merge** | You merge on GitHub, and the ticket is marked done | `forge comments <ticket>` |

You follow it all from your machine. `forge`, typed alone, opens on what
waits for you: answer an agent's question there, send a stuck ticket around
again, review, approve; `forge tickets` shows what is under way.

## Documentation

| Page | What it covers |
|---|---|
| [Installing Runtime](docs/install.md) | `forge init`, local and remote hosts, what changes on your machine |
| [The project and its configuration](docs/project.md) | `forge project`, another ticket manager, every configuration key |
| [Working with briefs](docs/briefs.md) | Depositing documents, what the Pilot writes, a brief that changes |
| [A ticket's life](docs/tickets.md) | The Pilot, questions, QA, review, shipping, several tickets at once |
| [The order of the queue](docs/queue-order.md) | What goes first: the ranks, the priority, the number |
| [Commands and daily use](docs/commands.md) | Every command, Herdr App, taking a hand |
| [Contributor mode](docs/contributor.md) | The GitHub App, its key, the relay container |
| [Executors, egress and security](docs/executors.md) | Egress through the proxy, Docker and the browser, the image, VM executors, the security model |
| [Updating and release notes](docs/updating.md) | `forge update` (it never goes back), what changed |
| [When something goes wrong](docs/troubleshooting.md) | Troubleshooting |
| [Reading tickets from your machine](docs/reading.md) | The protocol (`forge rpc`) and the `--json` output of `forge tickets`, `ticket`, `init` and the others |
| [The console](docs/console.md) | Installing the Herdr App screen and following a ticket from the request to shipping |
| [Previewing a ticket](docs/preview.md) | Seeing a ticket's app running: the launch list, the ports, the isolated browser, the memory |
| [Ticket connectors](docs/connector.md) | Plugging in another ticket manager |
| [host/ansible/README.md](host/ansible/README.md) | Provisioning a host by hand |

## Security

[The security model](docs/executors.md#security-model) says what the design
protects against and what it does not. To report a vulnerability, see
[SECURITY.md](SECURITY.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), then install the secret-scanning hook
once with `pnpm run hooks:install`.

```bash
pnpm test && pnpm run check                     # unit, contract and bash tests, then types
pnpm run test:ansible && ansible-lint host/ansible/  # the playbook
FORGE_INTEGRATION=1 pnpm run test:integration   # against a real, throwaway Incus
```

`host/ansible/tests/vm-test.sh` provisions a fresh machine and verifies it (see
[host/ansible/README.md](host/ansible/README.md)). Designs and
plans live in `docs/superpowers/`.

## License

Copyright (C) 2026 the Runtime contributors. Runtime is free
software, licensed under the [GNU Affero General Public License, version 3
only](LICENSE) (`AGPL-3.0-only`).
