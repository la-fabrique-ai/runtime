# The project and its configuration

## Set up a project

A host serves one **project**: its repositories, a number of execution
containers (the **executors**), and a folder of tickets. It lives in the host's
`~/.config/agent-forge/config.json`, next to the settings of
[Configuration](#configuration):

```json
{
  "project": {
    "repositories": {
      "web": { "repo": "acme/widgets" },
      "api": { "repo": "acme/widgets-api" }
    },
    "executors": { "count": 2, "memory": "2GiB" },
    "tickets": { "base": "~/.local/share/agent-forge/tickets", "prefix": "T" }
  }
}
```

That is three containers: `agent-control`, the **control container**, where
the orchestrator runs as its own user (`forge-orch`) and keeps the ticket base;
and `agent-executor-1` and `agent-executor-2`, which each hold a clone of every
repository under `/workspace/<repository>`. One host serves one client: never
put two clients' repositories in the same project. Give the executors a
`memory`: without one, each container gets the profile's 75% of the host's
memory, and a few of those add up to more than the host has. These 2 × 2 GiB,
plus the control container's profile limit, are what `forge team converge`
adds up, and it warns when they exceed the host's memory minus what the host
keeps for itself (640 MiB by default). Create them from your machine:

```bash
forge team up
```

It checks that your `hc` is the pinned version, converges the project on the
host (the mirrors of each repository, with your forwarded SSH agent; the
missing containers, created; the stopped ones, started; every container's
files, the orchestrator included, brought up to date), then adds each
container as a machine of Herdr App, named `<host>-<container without agent->`
(for example `forge-local-executor-1`). Open Herdr App: every container is a
machine, and an executor's terminal shows its current mission. A machine of a
container that left the configuration is removed at the next `forge team up`;
machines you added yourself are never touched. `forge team up` is also what
starts the host's containers again after the VM was stopped. `forge team
converge` never deletes a container: lowering `count` leaves the extra
executors, reported, for you to delete once their work is fetched.

Each repository has two bare mirrors on the host: the **origin mirror**, a copy
of GitHub that `forge team sync <repository>` refreshes (it needs your SSH
agent), and the **agents' mirror**, which holds the branches the executors
hand back. Inside an executor, `origin` is the first and `team` the second,
both read-only.

Executor settings: `count` (1 to 16), `memory`, `cpu`, `strict` (their egress
is [strict](executors.md#strict-egress-mode)), `plugins` (Claude Code plugins,
`<name>@claude-plugins-official`) and `env` (a [`.env`](#executors-have-a-env)
file). A repository takes `lfs` (see [Large files](tickets.md#rules-for-getting-work-back))
and `specDir` (see [The spec in the repository](tickets.md#the-spec-in-the-repository)).
`gitIdentity` (`{"name": …, "email": …}`) is the commits' identity, the host's
otherwise.

### Another ticket manager

The tickets live in a folder of Markdown files by default. To keep them in
another ticket manager, plug in its adapter (an executable that speaks a
JSON-lines protocol, see [docs/connector.md](connector.md)) with
`project.tickets.adapter`: `{"command": <its absolute path on the host>,
"credential": <a file holding its token, optional>}`. `forge team converge`
copies both into the control container, readable by the orchestrator's user
only; the Markdown base is then neither created nor mounted.

The orchestrator remembers which events of the host it has handled (its
cursor) in a folder of the host, one per project:
`~/.local/share/agent-forge/orchestrator/<project>` (mode 0700, yours),
mounted in the control container under the orchestrator's user's home. It
survives the control container: deleted and created again, the orchestrator
resumes where it was and handles no event twice. The first `forge team
converge` after an upgrade moves the state a control container already had
into that folder, once; if both hold one, it stops and asks you to keep one.
The folder carries an ACL for the orchestrator's user, so `ls -l` shows it as
`drwxrwx---+`: no one else on the host gets in. The cursor file itself belongs
to a user of the container and is readable by all (`0644`): you read it, and
back it up, with the folder.

### Executors have a `.env`

`"env": "<path on the host>"` on `project.executors` names a dotenv file;
`forge team converge` pushes it into each executor
(`/home/aiuser/.config/forge/env`, mode 600) and removes it when the key goes.
`forge-agent`, which starts the agent, exports its variables to the agent's
process only, never to the container's other programs. Use it for a tool's
token or settings.

```
# one KEY=VALUE per line; `#` comments; an optional `export `
DEMO_GREETING=bonjour
```

The file is parsed, never executed: a value is the rest of the line as text (one
pair of surrounding quotes is removed), with no `$` expansion, no escapes and no
multi-line value, so `$(…)` stays literal. `CLAUDE_CODE_OAUTH_TOKEN`, `HOME`,
`PATH`, `USER` and every `FORGE_…` name are refused. The file must exist and not
be readable by group or others (`chmod 600`), or `converge` stops. **Its values
reach the agent and every command it runs, in clear.**

### The base branch

A ticket's work starts from its repository's base branch. By default it is the
repository's **default branch** on GitHub, which the host reads the first time
it needs it (at `forge team converge` or `forge team sync`), and again only when
the branch it knew has left its mirror: `main`, `master`, `develop`, whatever
the repository uses. A default branch renamed on GitHub while the old one stays
is not followed: declare it, with `project.repositories.<name>.base`, which
also picks another branch. A ticket keeps the base it was created with.

A repository must exist on GitHub and hold a first commit: forge creates no
repository and pushes nothing. An empty one is said by `forge team converge`
and `forge team sync`, with the command to run; the other repositories
converge. No ticket and no stack is created on a base the host's mirror does
not have.

### The working clone

`forge ship`, `forge fetch <ticket>` and `forge comments` work in your clone of
the ticket's repository, recorded per host and per repository on your machine
(in `hosts.json`, under `~/.config/agent-forge/`). The first time, run one of
them from your clone: it records it and says so (`recorded <path> as the clone
of web`). From then on they work in that clone wherever they are run from, and
say which (`working in <path>`). A recorded path that is no longer a clone of
its repository (a clone moved or removed) is replaced when the command is run
from a clone of it, and the command says so; run from anywhere else, it is an
error that names the path, never a silent fallback to the current directory.

## Configuration

Both files live on the host and are optional; `forge setup` reads them.

- **`~/.config/agent-forge/config.json`**, with its defaults:

  ```json
  {
    "network": { "ipv4Address": "10.77.0.1/24" },
    "storagePool": "default",
    "limits": { "cpu": null, "memory": "75%", "processes": 10000, "rootDisk": "50GiB" }
  }
  ```

  - `network.ipv4Address`: the bridge's address, a /27 or wider inside
    `10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`;
  - `limits`: per container. `cpu` is `null` (no limit), a number or a CPU
    set; `memory` a size or a percentage of the host's; `rootDisk` is a guard
    rail, not a hard limit.

  - `project` (optional, `null` by default): the project of
    [Set up a project](#set-up-a-project).
    - `repositories`: at least one, keyed by a name of lowercase letters,
      digits and single dashes (`web`, `api-2`), each `{"repo": "owner/repo",
      "lfs": false}`, with an optional `specDir`, an optional `base` (see
      [The base branch](#the-base-branch)) and an optional `deployKey`
      (a read-only key file on the host, `~/…` allowed, mode 600: see
      [Several tickets at once](tickets.md#several-tickets-at-once));
    - `executors`: `count` (1 to 16, required), `memory` (a size; the
      profile's limit otherwise), `cpu`, `strict`, `plugins`, `env`;
    - `tickets`: `base` (an absolute path or `~/…` on the host, a folder of its
      own, default `~/.local/share/agent-forge/tickets`; forge refuses one that
      holds your home, its config, its mirrors, workspaces or memories) and
      `prefix` (the tickets' id prefix, default `T`);
    - `gitIdentity`: `{"name": …, "email": …}`, the commits' identity.

    `forge team converge` never deletes a container: lowering `count` leaves
    the extra executors, reported, for you to delete.

    A config that still declares `teams` or `pilot` is refused: they are gone
    (see the [release notes](updating.md#release-notes-the-ticket-driven-model)).

  An unknown key or an invalid value stops forge with the file and the key.
- **`~/.config/agent-forge/egress-allowlist`**: see
  [Strict egress mode](executors.md#strict-egress-mode).
