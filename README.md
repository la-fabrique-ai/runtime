# La Fabrique Runtime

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

## Why Runtime

- 🔒 **Sealed by design.** The agents hold no SSH key and no GitHub credential,
  and they never push. Only one command, on your machine, publishes anything.
- 🎫 **Driven by tickets.** A Pilot agent turns your brief into tickets, specs
  and sub-tasks with you, and an orchestrator hands each one to a free executor.
- 🧪 **Tested before you look.** Each finished ticket goes through QA on its
  own. Defects become fixes, and a ticket that keeps failing comes back to you.
- 📚 **Stacked and reviewable.** You get one pull request per sub-task, stacked
  on GitHub, re-signed with your key.
- 💻 **Independent of your laptop.** Each container is a machine in Herdr App,
  and its terminal survives your laptop closing.

## How it fits together

```mermaid
flowchart LR
  subgraph laptop["💻 Your machine"]
    forge["forge CLI<br/>Herdr App · hc<br/>🔑 your SSH key"]
  end

  subgraph host["🖥️ Host · Ubuntu 26.04 VM"]
    incus["forge · Incus<br/>Claude token"]
    mirrors[("read-only<br/>mirrors")]
  end

  subgraph boxes["📦 Sealed containers"]
    control["agent-control<br/>Pilot · orchestrator"]
    executors["agent-executor-1..n<br/>Claude Code"]
  end

  github(["GitHub"])

  forge -- "1" --> incus
  github -- "2" --> mirrors
  incus -- "3" --> control
  control -- "4" --> executors
  mirrors -- "5" --> executors
  executors -- "6" --> forge
  forge == "7" ==> github
```

1. **Provision.** Your machine installs and hardens the host over SSH, with
   Ansible. The host is a Lima VM on your machine, or a cloud or LAN machine.
2. **Mirror.** The host clones your repositories with your forwarded SSH
   agent. Your key never leaves your machine.
3. **Start.** The host starts the control container and the executors.
4. **Dispatch.** The orchestrator hands each ready sub-task to a free executor.
5. **Work.** Executors read the code from the read-only mirrors and commit
   locally. They cannot push.
6. **Fetch.** You bring their branches into your own clone to review them.
7. **Ship.** Your machine signs the work and opens the pull requests. This is
   the only path to GitHub.

## Quick start

On a Mac (Apple Silicon), or on Ubuntu 24.04 (not yet validated on a real
machine):

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge init
```

`forge init` takes you from nothing to a Pilot that knows what to build. It
works through these steps in order:

1. **Tools.** It checks what you need and offers to install what is missing
   with Homebrew. Nothing runs before you say yes.
2. **Machine.** A VM on this machine, or a remote host given by its address.
3. **Size.** The executors and the VM, computed from your machine's memory.
4. **Install.** About an hour, most of it the playbook and the image build.
5. **Project.** Your repositories, their clones, and your briefs folder.
6. **Team.** The containers start, and you write what you want built.

If it stops, run it again: it resumes at the first step that is not done.
Every step is in [Installing Runtime](docs/install.md).

**You need** Node.js 24+, git, an SSH key that GitHub accepts in your SSH
agent, [Herdr App](https://herdr.dev) with its `hc`, and a Claude account.
`forge init` installs or points to everything else.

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

You follow it all from your machine. `forge tickets` shows what is under way
and what waits for you, `forge answer` replies to an agent's question, and
`forge retry` sends a stuck ticket around again.

## Documentation

| Page | What it covers |
|---|---|
| [Installing Runtime](docs/install.md) | `forge init`, local and remote hosts, what changes on your machine |
| [The project and its configuration](docs/project.md) | `forge project`, another ticket manager, every configuration key |
| [Working with briefs](docs/briefs.md) | Depositing documents, what the Pilot writes, a brief that changes |
| [A ticket's life](docs/tickets.md) | The Pilot, questions, QA, review, shipping, several tickets at once |
| [Commands and daily use](docs/commands.md) | Every command, Herdr App, taking a hand |
| [Executors, egress and security](docs/executors.md) | Strict egress, Docker and the browser, the image, the security model |
| [Updating and release notes](docs/updating.md) | `forge update`, what changed |
| [When something goes wrong](docs/troubleshooting.md) | Troubleshooting |
| [Reading tickets from your machine](docs/reading.md) | The `--json` output of `forge tickets`, `ticket`, `init` and the others |
| [Ticket connectors](docs/connector.md) | Plugging in another ticket manager |
| [ansible/README.md](ansible/README.md) | Provisioning a host by hand |

## Security

[The security model](docs/executors.md#security-model) says what the design
protects against and what it does not. To report a vulnerability, see
[SECURITY.md](SECURITY.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), then install the secret-scanning hook
once with `npm run hooks:install`.

```bash
npm test && npm run check                       # unit, contract and bash tests, then types
npm run test:ansible && ansible-lint ansible/   # the playbook
FORGE_INTEGRATION=1 npm run test:integration    # against a real, throwaway Incus
```

`ansible/tests/vm-test.sh` provisions a fresh machine and verifies it (see
[ansible/README.md](ansible/README.md)). An agent can also develop Runtime
on its own VM, as a [contributor](docs/contributor-model.md). Designs and
plans live in `docs/superpowers/`.

## License

Copyright (C) 2026 the Runtime contributors. Runtime is free
software, licensed under the [GNU Affero General Public License, version 3
only](LICENSE) (`AGPL-3.0-only`).
