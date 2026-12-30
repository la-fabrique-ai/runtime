# containers/common

- **What it does:** what Runtime puts into every container (the control and the executors):
  scripts, the agents' instructions, skills, sub-agents and settings.
- **Where it runs:** in every container, as `aiuser` (UID 1001, no sudo; in a VM executor, passwordless sudo); `pre-bash.sh` also runs
  in the sessions of the developer's machine.
- **What it may import:** nothing. No TypeScript here.
- **Critical files to review:**
  - `forge-agent` — the agent's launcher: the token, for the agent's process only.
  - `pre-bash.sh` — the hook of the human's machine; its exit for a Runtime container or VM rests on the root-owned marker the host pushes.
  - `forge-team` — how an agent talks to Runtime: one JSON line to a socket.
  - `forge-preview-env` — writes a preview environment file in a clone an agent filled: under the root, no `..`, no link, no `.git`.

A change to a critical file is said in the report and needs a human review.

## What is here

- `forge-agent`: reads the Claude token (a file of mode 600), exports it to the agent's process
  only, and applies the agent's settings (Claude Code, Codex or OpenCode). It also reads the proxy settings
  from the file forge writes as root (`/etc/profile.d/agent-forge-proxy.sh`: a regular file, root's, not
  writable by others, read as text, the closed list of variables, each value of the expected shape) and
  gives them to the agent's process only: a session gets the proxy whatever started the terminal program.
- `forge-team`: one JSON line to the container API's socket, one answer back.
- `agent-instructions.md`: the instructions of every session. forge adds after them, in this order, the section it generates for the kind of instance (`agent-place-container.md`, `agent-place-vm.md` with the VM's packages, or the control's note on its executors' kind), then the role's prompt (`containers/control/pilot-prompt.md`, `containers/executor/executor-prompt.md`).
- `roles.json`, `skills/`, `agents/`: the reference kit, what each role receives besides its prompt.
  A sub-agent has one source, `agents/<name>.md`: a header (`name`, `description`, `size`
  small or session, `shell` and `write` true or false, `required`: the bounds a tool must hold
  or the sub-agent is not installed for it, `none` when the bounds are only wished) and the text.
  forge renders it per tool (`host/src/services/project/kit-agents.ts`): Claude Code's
  `~/.claude/agents/<name>.md`, OpenCode's `~/.config/opencode/agents/<name>.md`, Codex's
  `~/.codex/agents/<name>.toml`. Adding a sub-agent is writing one source. A small sub-agent's file carries a
  `# forge:small-model` line: `forge-agent` writes the profile's small model after it at each session start
  (`--forge-small-model`; `haiku` under Claude Code without a setting, none under OpenCode and Codex).
  `pilot-reader` (no shell, no write, both required; the session's model) is the Pilot's reading sub-agent: only the `control` role in `roles.json` has it, and a tool that cannot hold both bounds (Codex) does not receive it. The control's skills (`design`, `prepare`, `import`, `split`, `review`, `brief-change`) name it.
  A sub-agent the repository defines (`.claude/agents/`) is not part of the kit and is not translated: the notes forge adds for Codex and OpenCode (`agent-files.ts`) tell the QA to run it in the tool's general sub-agent and to say how the review ran.
- `settings.json`, `claude.json`, `opencode-status.js`: the tools' settings.
- `pre-bash.sh`: the hook of the sessions on the developer's machine and on the contributor's dev
  VM (`.claude/settings.json` applies it). It does not apply inside a Runtime container or VM: the
  host pushes a marker there (`/etc/forge/instance`: an ordinary file owned by root, in a directory
  owned by root, outside the agent's home, pushed at creation and at each converge), and the hook,
  which reads it before anything else, exits 0 without judging or logging. Why: an executor is
  disposable and the host is protected by the isolation, not by this hook; the hook only reaches an
  executor through the repository's own `.claude/settings.json`. The marker is never a file of the
  home or an environment variable (a session on the human's machine could forge those); the hook
  checks that it is a regular file, not a link, owned by root, and that neither it nor its directory
  is writable by group or others, and applies all its rules on any doubt.
  Outside an instance every rule applies, always: no file of the user's home and no environment
  variable lifts one (the hook reads no mode marker).

## Whom it trusts

The host pushes these files at each converge; the agent can read them, and the host never trusts
what the agent writes back.

## What crosses its boundary

- `forge-team` writes to the container API's socket (`/var/lib/forge/api.sock` inside the
  container); the host checks every request.
- `forge-agent` hands the token and the proxy settings to the agent's process and nothing else. It stops,
  rather than start a session without the proxy, when root's proxy file is present but unusable.

## Tests

The shell tests in `tests/`, run by `pnpm run test:bash` at the root.
