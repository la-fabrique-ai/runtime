# containers/common

- **What it does:** what Runtime puts into every container (the control and the executors):
  scripts, the agents' instructions, skills, sub-agents and settings.
- **Where it runs:** in every container, as `aiuser` (UID 1001, no sudo; in a VM executor, passwordless sudo); `pre-bash.sh` also runs
  in the sessions of the developer's machine and of the contributor's dev VM.
- **What it may import:** nothing. No TypeScript here.
- **Critical files to review:**
  - `forge-agent` — the agent's launcher: the token, for the agent's process only.
  - `forge-team` — how an agent talks to Runtime: one JSON line to a socket.
  - `forge-preview-env` — writes a preview environment file in a clone an agent filled: under the root, no `..`, no link, no `.git`.

A change to a critical file is said in the report and needs a human review.

## What is here

- `forge-agent`: reads the Claude token (a file of mode 600), exports it to the agent's process
  only, and applies the agent's settings (Claude Code, Codex or OpenCode).
- `forge-team`: one JSON line to the container API's socket, one answer back.
- `agent-instructions.md`: the instructions of every session. forge adds after them, in this order, the section it generates for the kind of instance (`agent-place-container.md`, `agent-place-vm.md` with the VM's packages, or the control's note on its executors' kind), then the role's prompt (`containers/control/pilot-prompt.md`, `containers/executor/executor-prompt.md`).
- `roles.json`, `skills/`, `agents/`: the reference kit, what each role receives besides its prompt.
- `settings.json`, `claude.json`, `opencode-status.js`: the tools' settings.
- `pre-bash.sh`: the hook of the sessions on the developer's machine and on the contributor's dev
  VM (`.claude/settings.json` applies it). No hook runs in a container. The `~/.claude/forge-place` marker it reads is advisory, like `forge-mode`: the agent can write it, and in a VM it is already root, so it gains nothing by doing so; Runtime does not wire the hook into a VM executor.

## Whom it trusts

The host pushes these files at each converge; the agent can read them, and the host never trusts
what the agent writes back.

## What crosses its boundary

- `forge-team` writes to the container API's socket (`/var/lib/forge/api.sock` inside the
  container); the host checks every request.
- `forge-agent` hands the token to the agent's process and nothing else.

## Tests

The shell tests in `tests/`, run by `pnpm run test:bash` at the root.
