# containers/common

What forge puts into every container (the control and the executors): scripts, the agent's
instructions, skills, sub-agents and settings. No TypeScript, and it imports nothing.

## What it holds

- `forge-agent`: the agent's launcher. It reads the Claude token (a file of mode 600) and exports it
  to the agent's process only; it applies the agent's settings (Claude Code, Codex or OpenCode).
- `forge-team`: how an agent talks to forge. One JSON line to the container API's socket, one
  answer back.
- `agent-instructions.md`: the instructions of every session (the mission's rules); the role's
  prompt (`containers/control/pilot-prompt.md`, `containers/executor/executor-prompt.md`) is added
  after it.
- `roles.json`, `skills/`, `agents/`: the reference kit, what each role receives besides its prompt.
- `settings.json`, `claude.json`, `opencode-status.js`: the tools' settings.
- `pre-bash.sh`: the hook of the sessions on the developer's machine and the contributor's dev VM
  (`.claude/settings.json` applies it). No hook runs in a container.

## Where it runs, and whom it trusts

In every container, as `aiuser` (UID 1001, no sudo). The host pushes these files at each converge;
the agent can read them, and the host never trusts what the agent writes back.

## What crosses its boundary

- `forge-team` writes to the container API's socket (`/var/lib/forge/api.sock` inside the
  container); the host checks every request.
- `forge-agent` hands the token to the agent's process and nothing else.

## Critical files

A change to one of these needs a human review, and the report says so.

- `forge-agent` — the token, for the agent's process only.
- `forge-team` — one JSON line to a socket.

## Tests

The shell tests in `tests/`, run by `pnpm run test:bash` at the root.
