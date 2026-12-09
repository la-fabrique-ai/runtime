# contributor

- **What it does:** the contributor model, where an agent develops Runtime on its own dev VM and a
  second VM, the relay, alone holds the bot's GitHub credentials: the relay (`forge-relay`), the dev
  VM's client (`forge relay`) and the OpenTofu of the cloud VMs. See
  [the contributor model](../docs/contributor-model.md).
- **Where it runs:** `forge-relay` on the relay VM (its release holds `contributor/` and `shared/`,
  without `node_modules`); `forge relay` on the dev VM; `infra/aws/` from the human's machine
  (`forge cloud`).
- **What it may import:** `shared/` and `node:*`. `contributor` declares no dependency
  (`tests/import-rule.test.ts`).
- **Critical files to review:**
  - `src/relay/serve.ts` — the entry: everything that arrives comes from an agent.
  - `src/relay/policy.ts` — what the relay accepts to publish.

A change to a critical file is said in the report and needs a human review.

## What is here

- `src/forge-relay.ts`: the relay, run through `forge-relay` → `../shared/launcher.sh`.
  `forge-relay serve` answers the dev VM's requests over SSH (its key's `command=`);
  `forge-relay setup` prepares the relay's keys.
- `src/relay/`: the relay's side (`serve.ts`, `policy.ts`, `publish.ts`, `github.ts`, `scan.ts`…)
  and the dev VM's client (`client.ts`).
- `src/commands/relay.ts`: `forge relay` on the dev VM (`publish`, `pr`, `comment`, `reply`, `read`,
  `ci`). `forge-host` loads it when it is typed.
- `infra/aws/`: the OpenTofu of the cloud VMs.

## Whom it trusts

The relay trusts nothing that comes from the dev VM: every request comes from an agent. It signs
and publishes the agent's commits on the bot's fork, opens pull requests, and passes on only the
maintainer's comments.

## What crosses its boundary

- From the dev VM: SSH to the relay, one command (`forge-relay serve`), a request on stdin.
- To GitHub: the bot's credentials, on the relay only. The relay refuses stacked tasks, another
  author's commits, references to other repositories and secrets (Betterleaks, against `main`'s
  `.betterleaksignore`).

## Tests

`pnpm run test:unit` here (`tests/*.test.ts`), or at the root for every project. The relay's role:
`pnpm run test:ansible` at the root.
