# containers/executor

The executor role, in each `agent-executor-<n>`: its instruction, `executor-prompt.md`.

## What it does

`executor-prompt.md` is added after `containers/common/agent-instructions.md` in the executor's
instructions. The executor's kit (skills, sub-agents) is the `executor` role of
`containers/common/roles.json`.

## Where it runs, and whom it trusts

In each executor container, as `aiuser`, in a session in `bypassPermissions`. The boundary is the
container itself: no GitHub credential, the network's egress rules, and the host's API, which checks
every request.

## What crosses its boundary

Nothing of its own: the executor reaches the host through `forge-team` (`containers/common/`).

## Critical files

None here; see `containers/common/`.
