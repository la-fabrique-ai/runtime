# contributor

The contributor model: an agent develops agent-forge on its own dev VM, and a second VM, the relay,
alone holds the bot's GitHub credentials. See [the contributor model](../docs/contributor-model.md).

## What it does

- `forge-relay` (`src/forge-relay.ts`, run through `forge-relay` → `../shared/launcher.sh`): the
  relay. `forge-relay serve` answers the dev VM's requests over SSH (its key's `command=`);
  `forge-relay setup` prepares the relay's keys.
- `src/relay/`: the relay's side (`serve.ts`, `policy.ts`, `publish.ts`, `github.ts`, `scan.ts`…)
  and the dev VM's client (`client.ts`).
- `src/commands/relay.ts`: `forge relay` on the dev VM (`publish`, `pr`, `comment`, `reply`, `read`,
  `ci`). `forge-host` loads it when it is typed.
- `infra/aws/`: the OpenTofu of the cloud VMs (`forge cloud`, on the human's machine).

## Where it runs, and whom it trusts

On the relay VM (`forge-relay`, its release holds `contributor/` and `shared/`) and on the dev VM
(`forge relay`). The relay trusts nothing that comes from the dev VM: every request comes from an
agent. It signs and publishes the agent's commits on the bot's fork, opens pull requests, and
passes on only the maintainer's comments.

## What crosses its boundary

- From the dev VM: SSH to the relay, one command (`forge-relay serve`), a request on stdin.
- To GitHub: the bot's credentials, on the relay only. The relay refuses stacked tasks, another
  author's commits, references to other repositories and secrets (Betterleaks, against `main`'s
  `.betterleaksignore`).

## Imports

`shared/` only (and `node:*`). `contributor` declares no dependency: the relay's release has no
`node_modules`.

## Critical files

A change to one of these needs a human review, and the report says so.

- `src/relay/serve.ts` — the entry: everything that arrives comes from an agent.
- `src/relay/policy.ts` — what the relay accepts to publish.

## Tests

`pnpm run test:unit` here (`tests/*.test.ts`), or at the root for every project. The relay's role:
`pnpm run test:ansible` at the root.
