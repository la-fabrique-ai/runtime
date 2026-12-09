# containers/executor

- **What it does:** the executor role's instruction, `executor-prompt.md`.
- **Where it runs:** in each `agent-executor-<n>`, as `aiuser`, in a session in `bypassPermissions`.
- **What it may import:** nothing. No TypeScript here.
- **Critical files to review:** none here; see `containers/common/`.

## What is here

`executor-prompt.md` is added after `containers/common/agent-instructions.md` in the executor's
instructions. The executor's kit (skills, sub-agents) is the `executor` role of
`containers/common/roles.json`.

## Whom it trusts, what crosses its boundary

The boundary is the container itself: no GitHub credential, the network's egress rules, and the
host's API, which checks every request. The executor reaches the host only through `forge-team`
(`containers/common/`).
