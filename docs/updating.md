# Updating and release notes

## Updating

From your machine, in the agent-forge checkout:

```bash
git pull
./cli/forge install
```

For a remote host, `forge install --host forge-acme`. On a finished host,
`forge install` updates it: the playbook (which deploys the checkout's
`forge` and upgrades Incus within its channel), `forge setup`, and the image
build when the image's inputs changed (it asks when it cannot tell).

From a project of the ticket-driven forge's part 2: its branches do not record
what they stand on yet, so a stack under way is rebased once, from the bottom,
before its QA. A ticket left in `qa` gets these rebases, then its QA.

`forge ship` takes a ticket now, no longer a sub-task. A branch shipped before
this version is shipped again by its ticket: `forge ship <ticket>`. Your clone
has no record yet of what it pushed, so a branch that must be rewritten shows
the commits it would replace and asks first.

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
