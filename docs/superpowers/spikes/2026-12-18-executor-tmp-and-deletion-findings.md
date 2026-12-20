# T-77.1 — Findings before the per-mission temp folder, the deletion hook and the variable

No code changed. References are `path:line` on `agent/T-77.1` (c7498660, `origin/main`).

## 1. Where an executor session starts, and where the variable goes

- Every session (Pilot and executors) is started by one function: `startSession`, `host/src/services/sessions/hc-session.ts:143`. It runs `hc run … forge-agent --forge-task … --instruction-file … <profile args> --permission-mode <mode>` (`hc-session.ts:180-182`). `forge-agent` is the launcher `containers/common/forge-agent`, pushed to `/usr/local/bin/forge-agent` (`host/src/services/project/agent-files.ts:108`).
- Executors: `assign` (`host/src/container-api/missions.ts:1180-1182`) and the resume after a pause (`host/src/container-api/pause.ts:314`) both pass `permissionMode: "bypassPermissions"`. The Pilot passes `auto` unless `--bypass-permissions` (`host/src/services/sessions/pilot.ts:180`). **`bypassPermissions` is therefore NOT a clean "executors only" signal**: the Pilot can have it too (`pilot.ts:121-137`, the human's `--bypass-permissions`).
- `forge-agent` itself cannot tell an executor from the Pilot: `--forge-mission` is only passed for opencode (`host/src/services/project/agents.ts:143`, `forge-agent:28-30`). `task` is `null` for the Pilot (`hc-session.ts:140`, `pilot.ts:180`) and a sub-task name for an executor.
- **Where to put it**: an explicit argument from `startSession`, decided by `task !== null` (the test `profileArgs` already uses at `hc-session.ts:181`), not by the permission mode. For example a new `forge-agent` option `--forge-executor`, which makes the launcher export `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS=1` next to the token export (claude branch of `forge-agent`; codex and opencode have their own bypass flags). The option must be passed for every profile: `profileArgs` returns `[]` for the default profile, so it cannot ride on it. Not in the Incus profile, not in the instance environment, not in `~/.bashrc`: any of those would reach the control container's Pilot too. The launcher's env-file loader (`load_env`) refuses `FORGE_*` and token names; a variable a human puts in that file is the human's own choice.
- The same place sets the per-mission temp folder: nothing sets `TMPDIR` today (no match in `host/src` or `containers/common/forge-agent`), so `forge-agent` (or the `hc run` environment) must export it.

## 2. Claude Code version in executors

- The image installs `claude-code` from the Anthropic apt `stable` channel, `state: present`, not pinned (`host/ansible/roles/forge_image/tasks/claude.yml:1-16`); same repository for the host (`host/ansible/roles/forge_users/defaults/main.yml:28-30`).
- This executor (a VM): `claude --version` gives `2.1.345 (Claude Code)`. 2.1.345 ≥ 2.1.311: **no update is needed in the ticket**. The binary carries the variable (`strings` of the binary, 5 matches). Executors provisioned earlier could be older (apt installs once, unpinned): not checkable from here; `claude --version` on each executor is the only proof.

## 3. What Claude Code still asks with the variable

Not proven by a run: the variable set in this session would change nothing for the running process, and this mission cannot start another session. What the binary says: the variable is the one the brief names; its own text says that in bypass mode it lets Claude in Chrome actions run "without auto mode's safety check, a permission prompt, or the Chrome extension's site permissions"; the permission code also has a message "on statically-unresolvable target: command substitution output", the kind of question the brief lists. So the deletion questions should be off; whether a residual question exists is **left to V4 [humain]** (a real executor, a session emptying a mission folder). Nothing here contradicts the spec.

## 4. Folders the tests leave in /tmp, and which are this repository's

Measured on this executor: 28,394 entries in `/tmp` (22,648 `forge-*`, 460 `tickets-*`, 126 `inv-*`; `forge-tick-*` 13,872, `forge-channel-*` about 7,400 in four sub-families, `forge-conformance-*` 621). Every family the brief names comes from this repository's tests (`mkdtempSync(join(tmpdir(), …))`, no removal):

| Family | Test file |
|---|---|
| `forge-tick-`, `forge-tick-briefs-` | `containers/control/tests/orchestrator-tick.test.ts:213,1632,2372` |
| `forge-channel-`, `-base-`, `-review-`, `-briefs-` | `tests/orchestrator-channel.test.ts:22,23,265,603` |
| `forge-conformance-` | `containers/control/tests/tickets-conformance.test.ts:19` |
| `tickets-`, `tickets-parent-` | `containers/control/tests/tickets-markdown-base.test.ts:23,70,80,90,126,141,147,185` |
| `inv-` | `workstation/tests/laptop-inventory.test.ts:50,72,87,133,156,176` |

Other families the brief does not name, numerous in `/tmp` here and with a `mkdtemp` in this repository: `proto`, `allow`, `forge-depends`, `forge-prep`, `forge-lima`, `forge-prio`, `forge-gitcfg`, `forge-ssh`, `forge-orch`, `forge-cursor`, `forge-agents`, `forge-xdg`, `forge-upload-pack`, `forge-repo-copy`, `forge-relay-publish`, `forge-receive`, `forge-links`, `forge-journal`, `forge-hs`, `forge-cloud`, `forge-tickets-cmd`, `forge-ticket-prs`, `forge-briefs` (not each one matched to its file here; `proto` and `allow` were not traced). T-77.3 should sweep every `mkdtemp`/`tmpdir()` under the tests, not just the five families; the one-time cleanup of sub-task 2 should list the same prefixes.

## 5. Where a mission starts and where it comes back

- **Start**: `assign`, `host/src/container-api/missions.ts:1083`; the `try` that pushes the mission files and calls `startSession` is `1165-1190` (a failure there unsets `MISSION_KEY`, `1186`). The folder is created there, before `startSession`, as root in the instance like `resetMissionFiles` (`missions.ts:352-358`).
- **Every way back goes through `release`** (`missions.ts:1753`): the API verb `release` (`missions.ts:882-890`) and `humanRelease` (`missions.ts:1072`). The failed-start path (`missions.ts:1186-1189`) does not go through `release` and needs its own removal. A paused executor returns early (`missions.ts:1763-1771`) before the session and file cleanup: the removal must be placed deliberately there (a pause keeps the mission and its folder; a release of a paused executor ends it).
- "Executor lost" (listed by the spec): no host path touches a lost instance; the leftover mission folder is removed at the next `assign` or `release` of that executor (the start of a new mission should remove any other mission's leftover folder under the mission root).
- The removal is a root command through `incus exec`, like `resetMissionFiles`; the agent's hook (`containers/common/pre-bash.sh`) is not involved.

## 6. What this changes for the next sub-tasks

- Sub-task 4: the variable goes through `startSession` and `forge-agent` with an explicit executor marker (§1), not through `permissionMode`.
- Sub-task 3: the wider list of §4.
- Sub-task 2: the removal points of §5. No existing disk or inode check was found in the team state (no match for `inode` or `df` in `host/src/commands/team/status.ts`), so it is new.
