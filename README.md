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
