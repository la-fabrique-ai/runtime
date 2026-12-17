# Updating and release notes

## Updating

From your machine, in the Runtime checkout:

```bash
git pull
forge update
```

`forge update` (`--host <name>` for a host other than the only one) deploys
the checkout's `forge` on the host and nothing else of the playbook, runs
`forge-host setup`, then does what `forge team up` does: the project's containers
and their Herdr App machines. It ends on one summary, `<host>: forge <old> →
<new>` (`<host>: forge <commit>, already up to date` when nothing moved),
after the team's own lines. The deployment restarts the host's API service
and writes the new bash completion itself, converge or not. When the checkout is older than what the
host runs, it says both versions and asks before going back. A host whose
install did not finish is refused, with the command that resumes it.

When the Pilot's instructions changed, the command ends on a note that asks nothing: the host
starts the Pilot on a new session by itself at its next pause, the first moment it has done
nothing for a while, with no ticket in preparation and no review waiting for its fixes (never in
the middle of an exchange). A message for the Pilot that is waiting at that moment is typed once
into the new session. Until then `forge team status` says so. Any other cause that rewrites its
instructions follows the same rule, and so does a session that has grown old (three days, the one
measure that reads the same for Claude Code, Codex and OpenCode); forge never runs `/compact`.
What the Pilot knows of a ticket is in the ticket, so nothing is lost.

`forge install` keeps the whole playbook: the system's own updates (packages,
Incus within its channel, the hardening, the firewall), `forge-host setup`, and the
`agent-base` image when its inputs changed (it asks when it cannot tell).
`forge update` builds no image. It says when to run `forge install --host
<name>` (`forge cloud create --host <name>` for a cloud host), on the last
lines of its summary:

- when the release changes a part of the playbook it does not deploy (a role
  such as the firewall, the hardening or Incus; for a cloud host, its
  `contributor/infra/aws` or the relay), compared with the commit the whole playbook last
  deployed; or when it cannot tell;
- when `agent-base` is older than what builds it in this release, or was
  built from a commit this checkout does not know;
- when the whole playbook last ran more than 30 days ago (once only when that
  run is not recorded, a host installed by an older forge).

Run it too after a change to the host's inventory.

## Release notes: the ticket-driven model

The teams of agents (a lead, developers, a reviewer, a pilot that talked to the
leads) are replaced, in place, by a project driven by tickets: a control
container whose orchestrator reads a ticket base, and generic executors that
take one sub-task at a time. Nothing keeps both alive.

- **Gone:** the `teams` and `pilot` keys (a config that holds them is refused,
  with the path to follow); the roles and their capabilities and `talkTo`; the
  API's `message`, `ask-human` and team `assign`/`release` verbs, and
  `forge-team message|assign|release|ask`; the Inbox, `forge answer`,
  `forge team question|answer|watch|inbox` and the Herdr App mod's inbox,
  notifications and `forge.inbox`, `forge.watch` and `forge.sync` commands (the
  bar stays); `forge task-base <container>`; the reference roles `lead`, `dev`
  and `reviewer`, with the `split-request` and `review-branch` skills.
- **Kept:** `forge team up`, `converge`, `status` and `sync` (now
  `sync <repository>`), `forge fetch` and `forge ship` (a task is now a
  sub-task, such as `T-1.2`; since part 3, `forge ship` takes a ticket); `forge team assign` and `release`, as your hand
  on an executor; `forge notify` (the memory watchdog's notice, typed into an
  executor's session). The API's journal keeps its file and its ids.

To move a host from teams to a project:

1. **Ship every task first, with the old forge.** From each repository's
   clone, `forge fetch`, then `forge ship <task>` for every task you want to
   keep, and pull any work still uncommitted in a container. The team mirrors
   and the team containers are not read by the new model.
2. **Change the config on the host.** Remove `teams` and `pilot` from
   `~/.config/agent-forge/config.json`, declare a `project`, and delete the
   team containers (`incus --project agent-forge delete <container> --force`;
   their workspaces under `~/workspaces` stay until you remove them).
3. **Update forge** (`git pull`, then `forge install`, see
   [Updating](#updating)): it runs `forge setup` and builds the image, now
   with `forge-orch`.
4. **Create the project's containers:** `forge team up`.

Until `teams` and `pilot` are gone from the config, every host command
(`forge setup`, `forge install`, the API service) stops on that refusal.
