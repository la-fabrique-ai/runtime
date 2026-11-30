# agent-forge

Run Claude Code agents on tickets, in sealed Incus system containers, one container
per agent, on a hardened host that you reach from your own machine with
[Herdr App](https://herdr.dev).

```
your machine                     host (a VM)                          containers
┌──────────────────────┐  ssh    ┌───────────────────────────┐        ┌──────────────────────┐
│ Herdr App, hc        │───────▶ │ forge, Incus              │ incus  │ agent-control,       │
│ git, ssh (your key)  │         │ Claude token, mirrors     │──────▶ │ agent-executor-<n>:  │
│ Ansible (provisions) │◀─────── │ ~/workspaces/<container>  │  exec  │ Claude Code, hc, …   │
└──────────────────────┘  fetch  └───────────────────────────┘        └──────────────────────┘
```

- **The host** is an Ubuntu 26.04 VM that `ansible/site.yml` provisions and
  hardens: a cloud VM or a LAN machine (remote mode), or a Lima VM on your own
  Mac or Ubuntu machine (local mode).
- **The containers** hold no SSH key and no GitHub credential. The host clones
  and fetches with your forwarded SSH agent; agents commit locally and never
  push. You fetch a ticket's work from your machine (`forge fetch <ticket>`),
  review it, then `forge ship <ticket>` signs it, pushes it and opens one pull
  request per sub-task.
- **A project** is declared in the host's configuration: its repositories, a
  number of executors and a folder of tickets, written as Markdown files. An
  orchestrator, in its own control container, hands each ready sub-task of a
  ticket to a free executor as a mission, on a branch of its own. Every
  container is a machine in Herdr App, with its own terminal that survives
  your laptop closing.

The [security model](#security-model) says what this protects against and
what it does not.

## Choose your setup

| | Local | Remote |
|---|---|---|
| Where the host runs | A Lima VM on your Mac (Apple Silicon) or Ubuntu machine | A cloud VM or a machine on your LAN |
| Best for | Trying agent-forge, working on one machine | Agents that keep running while your laptop is off |
| Guide | [Quick start: local](#quick-start-local) | [Remote host](#remote-host) |

Both are one command, `forge install`, run from a checkout of this
repository on your machine. It provisions the host, logs Claude Code in and
builds the image, then opens herdr (the TUI, `forge open`).

## Quick start: local

About an hour, most of it waiting for the playbook and the image build. The
VM takes 4 CPUs, 6 GiB of memory and a sparse 60 GiB disk (about 11 GiB used
after the first image build); change them with `limactl edit`.

Validated on an Apple Silicon Mac. The Ubuntu 24.04 path is
**not yet validated** on a real machine: report what breaks.

### 1. Install the tools on your machine

**macOS:**

```bash
brew install lima ansible
```

**Ubuntu 24.04:** Lima runs its VMs with QEMU and KVM. Lima itself comes from
its release archive (2.1.2 or newer, see https://github.com/lima-vm/lima/releases),
and Ubuntu's own ansible is too old:

```bash
sudo apt install qemu-system-x86 qemu-utils ovmf pipx   # ovmf: the UEFI firmware Lima boots the VM with
sudo usermod -aG kvm "$USER"          # then log out and back in; /dev/kvm must be writable
curl -fsSL https://github.com/lima-vm/lima/releases/download/v2.2.1/lima-2.2.1-Linux-x86_64.tar.gz \
  | sudo tar -C /usr/local -xz
pipx install ansible-core             # 2.20 or newer
```

Install Herdr App and its `hc` from https://herdr.dev. `forge team up` needs
an `hc` of the 0.x line, no older than the minimum forge names
(`HC_MIN_VERSION` in `cli/lib/hc.ts`; `hc --version` shows yours): Herdr
App's own updates within 0.x are fine. It refuses to add machines to Herdr
App with an older `hc`, a 1.x or later one, or an `hc --version` it cannot
read, and says what to do. `forge open` also needs the herdr TUI.

To ship a ticket's work and read its pull requests' comments (`forge ship`,
`forge comments`), install the GitHub CLI and log it in (`gh auth login`,
https://cli.github.com). Its `gh-stack` extension is optional
(`gh extension install github/gh-stack`): with it, a ticket's pull requests are
linked as a stack on GitHub.

**Both:** you need git, and an SSH key that GitHub accepts, loaded in the
agent that ssh uses for `github.com` (`ssh-add -L` lists it). The host clones
your repositories with it, through agent forwarding. If that key lives in
another agent (a hardware key's, a password manager's), point `IdentityAgent`
at it in your `~/.ssh/config`, in a `Host github.com` block.

### 2. Install

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge install
```

With no option, and no host installed yet, `forge install` sets up the local
VM `forge-local`. It never installs anything on your machine: when a tool is
missing it prints the command to run and stops. Run it again afterwards.

It asks little:

- which key is your GitHub key, only when your agent holds several (it uses
  the agent ssh uses for `github.com`);
- whether to add `Include config.d/agent-forge.config` at the top of
  `~/.ssh/config`, so that ssh reads forge's own file. It is not asked when an
  `Include` there already reads that file for every host
  (`Include config.d/*` at the top, or `Include ~/.ssh/config.d/*.config`
  under `Match all` or `Host *`) and forge's values are in effect. Settings
  placed before such an `Include` win over forge's (ssh keeps the first value
  it reads), so forge checks what `ssh -G` resolves for the alias, names each
  setting of yours that wins, and then asks;
- whether to link `~/.local/bin/forge` to the checkout, so `forge` works from
  anywhere (a refusal is asked again on every run);
- whether to turn Herdr App's telemetry off in
  `~/.config/herdr-app/settings.json` (`"telemetry": false`, the other settings
  of that file kept; a refusal is asked again on every run);
- while Herdr App runs, whether to copy the layout it shows, when the app ships
  that layout and it has no forge bar (a refusal is asked again on every run);
- the Claude token, once: run `claude setup-token` on your machine and paste
  the token it prints (it is not echoed). The token lasts a year, covers model
  requests only and is revocable in claude.ai.

In between it does, in order:

1. checks the prerequisites;
2. creates and starts the Lima VM from `ansible/lima/forge.yaml` (plain mode:
   no shared folder, no port forwarding besides SSH on `127.0.0.1:60022`, or
   a free port if that one is taken; workspaces live inside the VM);
3. writes the host's inventory, once, and runs the playbook from the checkout
   (see the table below);
4. writes the SSH alias `forge-local` to `~/.ssh/config.d/agent-forge.config`,
   a file that is forge's own, with forge's own `known_hosts`
   (`~/.config/agent-forge/known_hosts`);
5. gives the host your git identity (`user.name`, `user.email`), the one the
   agents' commits carry;
6. stores your Claude token on the host, unless it is already there
   (`~/.config/agent-forge/claude-token`, mode 600); every new container gets
   its own copy, as a file only the agent can read;
7. runs `forge setup` there: forge's Incus objects, the egress proxy and its
   allowlist when Incus is recent enough (see
   [Strict egress mode](#strict-egress-mode));
8. builds `agent-base` (about 10 minutes) when it is missing or older than the
   checkout's image inputs;
9. turns Herdr App's telemetry off, if you say yes: it is a setting of your
   machine's app, not of the host; and, if the layout Herdr App shows is one it
   ships, copies it so that the forge bar can anchor there (see
   [the forge mod](#see-the-project-take-a-hand));
10. prints a summary and opens herdr (the TUI).

What step 3 writes and replays, under `~/.config/agent-forge/hosts/<name>/`
(`<name>` is `forge-local` for the local VM):

| What forge install changes | Written | Your edits | Replayed |
|---|---|---|---|
| `inventory.yml`, the host's inventory | Once, at the first install | Kept | The playbook runs again on every `forge install` of a finished host, and on a resume after a failure when either inventory changed since the last deployment (for a cloud host, the playbooks of the host and of its relay) |
| `relay-inventory.yml`, the relay's inventory (a cloud host has a relay) | Once, at the first install | Kept | Same as the host's inventory: the playbooks (the relay's too) run again, whichever of the two files you edited, including after a run that failed at the relay step |

After editing an inventory, run `forge install` again (`forge install --host
<name>` for a remote host).

A run that fails stops with the step to fix; run `forge install` again and it
resumes. `forge install` refuses a `forge-local` Lima VM or a `Host` entry it
did not create, and says what to remove.

With a touch-to-use hardware key, a first install asks for about a dozen
touches: one per SSH connection. Once installed, one touch opens a connection
that every later command reuses for 8 hours after its last use
(`forge install --ssh-persist 2h` changes the duration). `forge team up` and
`forge team sync`, which forward your agent, open their own connection: one
touch each.

#### What `forge install` changes on your machine

| Path | What | Mode | Asked |
|---|---|---|---|
| `~/.config/agent-forge/hosts.json` | The hosts this machine installed | 0600 | No |
| `~/.config/agent-forge/hosts/<name>/` | Per host: `inventory.yml`, the generated inventory, and for a cloud host `relay-inventory.yml`, its relay's, both written once (your edits are kept; they apply when you run `forge install` again, `forge install --host <name>` for a remote host, which replays the playbook), and `forge-key.pub`, the public half of your GitHub key | 0700; 0600 and 0644 | No |
| `~/.config/agent-forge/known_hosts` | forge's own `known_hosts`: the hosts' keys, for the alias and for Ansible | Written by ssh | No |
| `~/.local/share/agent-forge/collections` | The Ansible collections the playbook needs | Written by `ansible-galaxy` | No |
| `~/.ssh/config.d/agent-forge.config` | forge's own SSH file: one block per host, rewritten on every run | 0600; 0700 for a directory forge creates | No |
| `~/.ssh/forge-cm/` | The sockets of the shared SSH connections (see `ControlMaster` below) | 0700 | No |
| `~/.ssh/config` | One line at the top, `Include config.d/agent-forge.config`, and a blank line before your own first line, only when no `Include` there reads forge's file for every host with forge's values in effect. Nothing else changes | Kept; 0600 if forge creates it | Yes |
| `~/.config/herdr-app/settings.json` | `"telemetry": false`, the file's other settings kept; a file that is not a JSON object is left alone | 0644 if forge creates it | Yes |
| `~/.local/bin/forge` | A link to the checkout's `cli/forge` | A link | Yes |

forge creates `~/.config/agent-forge` 0700. A `~/.ssh/config.d/agent-forge` that
an earlier forge wrote (it starts with forge's header line) counts as forge's
own, and is removed once ssh reads the new file: until then it keeps the alias
working. Any other file of that name stays.

forge's SSH file, for `forge-local`:

```
# Managed by forge install: edits are overwritten.

Host forge-local
  HostName 127.0.0.1
  Port 60022
  User forge
  HostKeyAlias forge-local
  StrictHostKeyChecking accept-new
  UserKnownHostsFile ~/.config/agent-forge/known_hosts
  IdentityFile ~/.config/agent-forge/hosts/forge-local/forge-key.pub
  IdentitiesOnly yes
  ForwardAgent yes
  ControlMaster auto
  ControlPath ~/.ssh/forge-cm/%C
  ControlPersist 8h
```

- forge writes your home's full path where this shows `~`.
- `HostKeyAlias` and `accept-new`: the VM's port and host key change when it
  is recreated, so its key is pinned under a stable name. A remote host's
  block has neither: OpenSSH asked about its key at the first connection.
- `IdentityFile` names the public half of your GitHub key, which stays in
  your agent; `IdentitiesOnly` offers only that key.
- An `IdentityAgent` line comes before `ForwardAgent` when your ssh uses
  another agent than `SSH_AUTH_SOCK`'s for `github.com`.
- `ControlMaster`, `ControlPath`, `ControlPersist`: one connection per host,
  shared by forge's commands and herdr, opened by the first and kept for the
  time `ControlPersist` says (`forge install --ssh-persist` sets it). While it
  lives, a program running under your account can open sessions on the host
  without a touch. Signatures with your forwarded agent still ask for one each.
- `ForwardAgent yes`: the host clones and fetches your repositories with your
  agent. Containers never get it. forge's own commands turn it off, except
  `forge team up` and `forge team sync`, which keep out of the shared
  connection: OpenSSH forwards the agent through it only if the command that
  opened it did.

The tools write their own files: Lima keeps the VM in `~/.lima/forge-local`
(and its SSH key, which the inventory uses, in `~/.lima/_config`), and
Ansible its own in `~/.ansible`.

#### To undo

Fetch the work you want first: the local VM's workspaces live inside it.

```bash
limactl stop forge-local                 # if it is running
limactl delete forge-local
limactl prune                            # Lima's cache of downloaded images, for every VM
rm -r ~/.config/agent-forge ~/.local/share/agent-forge
rm ~/.ssh/config.d/agent-forge.config
rm ~/.local/bin/forge                    # if it is forge's link
```

`~/.config/agent-forge` also holds `known_hosts.old`, which `ssh-keygen -R`
leaves when forge forgets a VM's keys. Then remove what forge added to your
own files, if it did: the `Include config.d/agent-forge.config` line at the
top of `~/.ssh/config` (and an `Include config.d/agent-forge` line left by a
pre-release run, with `~/.ssh/config.d/agent-forge` if it is still there),
and `"telemetry": false` in `~/.config/herdr-app/settings.json` if you
said yes. Herdr App's machines named `forge-local-…` go with
`hc machine rm <name>`. A remote VM is deleted at your provider. `~/.lima/_config` and `~/.ansible` belong to
Lima and Ansible, which may use them for other things.

### 3. Set up a project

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
is [strict](#strict-egress-mode)), `plugins` (Claude Code plugins,
`<name>@claude-plugins-official`) and `env` (a [`.env`](#executors-have-a-env)
file). A repository takes `lfs` (see [Large files](#rules-for-getting-work-back))
and `specDir` (see [The spec in the repository](#the-spec-in-the-repository)).
`gitIdentity` (`{"name": …, "email": …}`) is the commits' identity, the host's
otherwise.

#### Another ticket manager

The tickets live in a folder of Markdown files by default. To keep them in
another ticket manager, plug in its adapter (an executable that speaks a
JSON-lines protocol, see [docs/connector.md](docs/connector.md)) with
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

#### Write tickets

The ticket base is a folder on the host (`project.tickets.base`), mounted into
the control container. It is plain Markdown: one folder per ticket, named by
its id (`<prefix>-<n>`, such as `T-1`), with a `ticket.md` and one file per
sub-task under `subtasks/`. Each file is a header of `key: value` lines, a
blank line, then the text:

```
T-1/ticket.md
id: T-1
title: Reject an empty password
status: dev
priority: 2
repositories: web:main

The login form accepts an empty password. …

T-1/subtasks/1.md
id: T-1.1
repository: web
position: 1
rank: 1
status: ready
kind: implementation
fixes:
reason:
branch:
pr:

Refuse an empty password in the form's validation, with a test.
```

A ticket's `status` is one of `todo`, `spec`, `dev`, `qa`, `human-review`,
`pr-review`, `done`, `cancelled`; `priority` goes from 1 (most urgent) to 4,
0 for none; `repositories` lists `<repository>:<base branch>`. A sub-task's
`status` is `ready`, `in-dev` or `done`; `position` is its place in its
repository's stack, `rank` its place in the ticket.

The orchestrator looks at the tickets in `dev`, most urgent first. For each, it
takes the sub-task of lowest `rank` that is not `done`; when that one is
`ready` and an executor is free, it sets it `in-dev` and hands it to the
executor as a **mission**: a fresh Claude Code session in the repository's
clone, on a branch `agent/<sub-task>` (`agent/T-1.1`). The first sub-task of a
repository starts from the ticket's base branch (`origin/main`); the next one
is stacked on the branch of the one before it (`agent/T-1.1`). The executor
commits, has its branch reviewed by a sub-agent, then runs `forge-team done`:
the host checks that the branch has commits beyond its base, copies it to the
agents' mirror and records it; the orchestrator sets the sub-task `done`,
frees the executor, and moves on. When every sub-task of the ticket is `done`,
the ticket goes to `qa` (see QA below). Several tickets advance in parallel,
one executor each. A ticket lists one repository for now: one with several
gets no QA. Once you have reviewed it, a ticket is shipped as a whole: see
[Get the work back](#4-get-the-work-back).

#### Briefs

Work usually starts from documents written elsewhere: the output of a
planning method (a BMad repository: an initiative, its epics, the stories its
`tickets.toml` files list), a folder of notes, a single file, a mockup as a
PDF or an image. forge calls them **briefs**, and never reads their format: a
folder you deposit is a **brief set**, which the Pilot reads with you to make
tickets.

From your machine:

```bash
forge briefs push ~/work/specs/checkout --name checkout   # deposit a folder as the set "checkout"
forge briefs                                              # the sets on the host
forge briefs pull ~/work/specs/checkout --name checkout   # bring back what the Pilot wrote
```

`push` sends the folder as an archive over your SSH connection, without
`.git` and without what a `.gitignore` at its root ignores (in a git work
tree, what `git ls-files` lists). The set's name is `--name`, or the folder's
own name in lower case; it is a repository-like name (`checkout-v2`). A push
replaces the set's files with the folder's, and says what was added, changed
and removed. It writes nothing in your folder: what it sent is recorded in
forge's data on your machine (`~/.local/share/agent-forge/briefs/<host>/<set>.json`),
which `pull` reads. The host checks every entry before it replaces anything: no
link, no path leaving the set, at most 5,000 files, 25 MiB per file, 200 MiB
per set, paths of at most 400 bytes of letters, digits, spaces, `.`, `_` and
`-`. The store is a folder of the host, `~/.local/share/agent-forge/briefs`
(`project.briefs.dir` moves it), mounted read-only for the Pilot under
`/workspace/briefs/<set>/`: the host alone writes it, a brief the Pilot writes
included.

**Import.** Tell the Pilot which set to import. It reads the set as it is,
proposes the tickets (a title, a few lines of text saying what the story asks
for and where the brief says it, the repository, the brief files it comes
from, and the order to open them in when the briefs name dependencies), and
creates them only once you agree. One story gives one ticket; each starts
`todo`, from `main` unless the Pilot names another base. A ticket points to
its brief files; it does not copy them. Open the first one with
`forge pilot <ticket>`.

**The Pilot writes a brief.** From your conversation (a technical task you
describe, a story you update together), the Pilot can write a Markdown file
into a set, a new one or one you deposited. `forge briefs pull` brings what it
wrote back to your folder: it never deletes a local file, and never
overwrites one you changed since your last push (it stops and names it).
Commit it where you want. A push never removes a file the Pilot wrote that you
have not pulled yet: it stops and names it.

**A brief that changes.** Deposit the folder again after a change: forge
compares the files each ticket comes from, keeps their previous version, and
stops every ticket under way that points to them (a request on the ticket, as
for a developer's question; the mission under way finishes). The push lists
the tickets it touched, and the Pilot gets one line. The Pilot reads the
before and the after: a typo or a rewording it clears itself and tells you;
anything else it explains to you, and you decide together. It then updates the
spec, cancels the sub-tasks that have not started and no longer hold, creates
fixes for what is built and new sub-tasks for what is missing, and answers
the request with your decision; the ticket starts again. What is built is
never cancelled: it is fixed. To drop a whole ticket, from your machine:
`forge cancel <ticket>` (it asks first; the executor working on it is
released, its branches stay in the team mirror).

**In a mission.** A developer and a QA get their ticket's brief files,
attachments included, read-only under `/etc/forge/mission/briefs/` (at most
50 MiB per ticket): a QA checks a screen against its mockup. The image renders
PDF pages (`poppler-utils`).

#### Follow your tickets

From your machine, with no session on the host:

```bash
forge tickets                  # the tickets under way, and what waits for you
forge ticket T-3               # one ticket whole: its briefs, sub-tasks, open requests, comments
forge ticket T-3 --spec        # one of its mission files (--answers, --split)
forge briefs show shop         # a brief set's files; shop/<path> prints a text file
forge answer T-3 2 < answer.md # answer request 2 of T-3, without the Pilot
```

What waits for you, in this order: a ticket held after two failed QAs, a
question to answer, a review (`human-review`), a merge (`pr-review`).
`forge ticket` prints each open request with the command that answers it;
`forge answer` at a terminal shows the request, reads your answer until a
line holding only a dot (`.`), and asks before sending it (end it with Ctrl-D
instead, and it is sent without asking). Each reading command has `--json`, one
line whose fields are described in [docs/reading.md](docs/reading.md): the
contract the Herdr App screens are built on. Nothing is cached: each call
reads the host as it is. `forge answer` and `forge cancel` are the only ones
that change a ticket.

#### Open a ticket with the Pilot

You create a ticket by writing its `ticket.md` (or the Pilot creates it from
your briefs, above), with the `status: todo`, the
repositories and what you want. Then, from your machine:

```bash
forge pilot T-1            # --fresh: in a new session of the Pilot (between two tickets)
```

It refreshes the origin mirrors with your forwarded SSH agent, brings the
Pilot's clones up to date from them, starts the **Pilot** if its session does
not run, and tells it you open `T-1`. The Pilot
is a Claude Code session in the control container (its `agent` terminal: open
it in Herdr App, or with `forge open`); `forge team up` starts it too. It
reads the code in its own clones, asks you its questions in rounds, each with
the answer it proposes, and writes three files in the ticket's folder:
`spec.md` (the spec), `answers.md` (your answers) and `split.md` (the split it
proposes). Once you agree with the spec and the split, it creates the
sub-tasks, in order, and sets the ticket `dev`: the orchestrator takes it from
there. Nothing goes to development before you agree. Each mission gets a
read-only copy of these files (`/etc/forge/mission/` in the executor), and the
developer reads them before the code.

Only you write into the Pilot's session (`forge pilot`, and what you type):
no developer and no orchestrator message reaches it. It reaches the tickets
only through a few verbs of the orchestrator (read a ticket, write its mission
files, create its stack, answer a request), never the files themselves.

#### Questions

A developer with a doubt that blocks it first asks a sub-agent of its own
container, `spec-reader`, which reads the mission files and the code and
answers with its source (a passage of the spec, a file and line), or says the
spec does not settle it. It never guesses. When it settles the question, the
developer goes on, and its report lists the question, the answer and the
source. When it does not, the question goes to you: the developer commits its
work in progress and runs `forge-team ask`, the host takes its branch back,
and the orchestrator opens a **request** in the ticket, releases the executor
and sets the sub-task `ready`. The ticket then waits (no mission, no `qa`),
while its executor takes other tickets. A waiting request is a file
`requests/<n>.md` in the ticket's folder, without its `requests/<n>.answer.md`;
it may carry the answer the developer recommends. Answer it by telling the
Pilot (it shows the request and writes your answer, in your words), or by
writing that answer file yourself. At its next turn the orchestrator hands the
sub-task out again, as a mission that resumes, with every answer given so far.
Nothing a developer writes reaches the control container.

A developer ends its mission with a report (what it did, what it checked, what
stays doubtful, the questions settled without you), which the ticket keeps as
a comment: its terminal does not.

#### QA

When every sub-task of a ticket is `done`, a free executor tests the top of its
stack, which holds the whole ticket: a **QA** mission, on a detached commit,
that runs the project's checks and exercises what the ticket changes, as a user
would, then reports a verdict and a list of defects. QA takes free executors
before development does: finishing a ticket comes before starting one. Each
defect becomes a **fix**, a sub-task on the branch of the sub-task it belongs to
(or, when it belongs to none, a new sub-task on top of the stack); the ticket
goes back to `dev`. Once a fix is done, the sub-tasks above it are **rebased**
one by one, each by a mission that replays its own commits onto the branch
below, then the QA runs again. Before any QA, a stack whose base moved (a
commit on `main`) is rebased first. A clean QA sends the ticket to
`human-review`. The QA's report is kept in the ticket. The loop has a bound:
at the second QA in a row that finds defects, no fix is created; the defects
stay in the ticket, each with its sub-task, and the ticket comes to you in
`human-review` (`forge tickets` says it waits for you after two failed QAs). Sort them with the Pilot like a review. A review that creates fixes
starts the count again, and `forge ship` asks you before shipping a ticket
whose last QA failed. A QA with a doubt the
spec does not settle asks like a developer, `spec-reader` first, then you: the
ticket stays in `qa` and waits for your answer, then the QA runs again with
it.

#### Your review

`forge tickets` lists the tickets under way and says which wait for you
(an answer, a review); `forge ticket <id>` reads one whole. `forge fetch <ticket>` brings
its branches to your clone and shows its stack with the command that reads it
(see [Get the work back](#4-get-the-work-back)). Tell the Pilot your review (`forge pilot <ticket>`):
it sorts each point with you (a fix of a sub-task, a new sub-task, or a new
ticket for what does not hold this one), and creates them only once you
agree. Any fix sends the ticket through development, the rebases and the QA
again before it comes back to you.

#### Executors have a `.env`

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

#### See the project, take a hand

```bash
forge team status          # each container: its mission (dev, rebase or qa), its session; the orchestrator's state; the tickets (--json for a program)
```

Under the table, `TICKETS` lists the tickets under way (from `spec` to
`pr-review`), most urgent first, with how many answers each waits for
(`tickets: unavailable` when the orchestrator does not answer). Then
`PROBLEMS` lists what the orchestrator could not do at its
last turn (an assign the host refused, an unreadable ticket, a free executor
whose state is unknown), read from the orchestrator itself;
`orchestrator's problems: unavailable` when it does not answer.

The orchestrator decides alone. When you need to step in, `forge team assign`
and `forge team release` are your hand on an executor, without the
orchestrator and without its checks on the tickets (the host still refuses a
busy executor, or a sub-task another executor holds):

```bash
forge team assign agent-executor-1 T-1.1 --repository web <<'EOF'
Refuse an empty password in the form's validation, with a test.
EOF
forge team release agent-executor-1
```

`--repository <name>` and `--base <ref>` (`origin/<branch>`, or
`agent/<sub-task>` to stack) say where the sub-task works and what its branch
starts from. Each one left out comes from the branch's record when the
sub-task was handed out before; else the repository is the project's only one
(with several, `--repository` is required) and the base is `origin/main`.
Both commands are journaled under the caller `human`, refusals included. A
release stops the session; the branch and the clone stay, and a later mission
of the same sub-task resumes them. Your hand gives only a development mission
of a sub-task, on its own branch `agent/<sub-task>`: not a fix (which works on
the branch of the sub-task it fixes), a rebase or a QA, which the orchestrator
hands out.

`forge install` also copies a **forge mod** into Herdr App's mods directory
(`~/.config/herdr-app/mods/forge/`, replaced at each run). It is a one-line bar
at the bottom of Herdr App (a mod runs only where it is shown): how many
executors work, wait or are free on each installed host, an orchestrator that
is not active, a host that does not answer; it also names each agent's space
after its container. It reads `forge team summary --json`, one call at a time,
at most every 30 seconds.
The bar needs a layout of its own: Herdr App ships its layouts (`main`, …) and
takes no new block in them. When the layout shown is one of those, `forge install`
offers to copy it (`herdr-app do layout.clone '{"name":"main","as":"forge"}'`,
asked while Herdr App runs): the copy is yours, and the app never updates it
again. Restart Herdr App if the bar does not appear by itself.
Check the mod with `herdr-app check ~/.config/herdr-app/mods/forge`.

`forge open` still opens the herdr TUI on the host, for as long as it is kept.

### 4. Get the work back

On your machine, in your own clone of the ticket's repository (not in the VM).

#### Your review

```bash
forge fetch T-3
```

The first run asks the host which repository of the project this clone is,
adds a git remote named after it (`forge-web`) that points at the host's
agents' mirror, and says so, then fetches the `agent/*` branches the executors
handed back, without tags. The host serves the mirror and never runs git in an
agent's workspace. `forge fetch` also refreshes `origin`. With a ticket, it
shows that ticket's stack, bottom first, and the one command that reads it
whole:

```
T-3  human-review  Paginate the list
  agent/T-3.1  2 commits on origin/main
  agent/T-3.2  3 commits on agent/T-3.1, 1 not shipped
Review it: git log -p refs/remotes/origin/main..refs/remotes/forge-web/agent/T-3.2
```

A sub-task not done yet is said (`T-3 is still moving: …`), and so is a branch
missing from the agents' mirror. A ticket of another repository is refused,
naming the right one. Without a ticket, `forge fetch` lists every branch with
its commit count and the branch it started from. Tell the Pilot your review
(see [Your review](#your-review)); the ticket comes back to you once its fixes
passed development and QA.

#### Ship

```bash
forge ship T-3
```

`forge ship <ticket>` takes a ticket in `human-review` (or `pr-review`, after
fixes) whose sub-tasks are all done; anything else is refused before anything
is signed: its stack still moves. It fetches again, then, bottom first:

- lists every commit it will sign, branch by branch, and asks once before
  signing (the agent may have committed since your review); each signature
  may need a touch of your key;
- re-signs the commits that are not on GitHub yet with your own git signing
  configuration, in a temporary worktree (your checkout is never touched, and
  no git hook runs there: the tree is the agent's), and pushes each
  `agent/<sub-task>`;
- opens one pull request per sub-task, or finds the one that exists: the
  bottom one against the ticket's base (`main`), each other against the
  branch below. The title is the sub-task's first line when the branch has
  several commits, and the body says `Ticket T-3, sub-task 2 of 2.`;
- links the pull requests as a GitHub stack with the `gh-stack` extension
  (`gh extension install github/gh-stack`), when it is installed: optional,
  the bases are right without it;
- marks the ticket shipped: it goes to `pr-review`, with each sub-task's pull
  request.

A second ship after fixes pushes what grew, and **rewrites** a branch the
cascade rebased: every commit of its own, onto the branch below, pushed with
a lease on the exact commit your last ship pushed (recorded in your clone).
If someone pushed on GitHub's branch since, nothing is overwritten and the
ship stops. A clone that never shipped the ticket (a second laptop) shows the
commits a rewrite would replace and asks first. A commit someone else pushed
on GitHub after your ship stays: the next commits go on top of it. A sub-task
whose pull request is merged is skipped; the one above goes onto that pull
request's base. A conflict stops the ship at the commit it names.

`forge ship` needs the GitHub CLI, installed and logged in on your machine
(`gh auth login`). `--host <name>` picks the forge host when you have several.

#### The spec in the repository

With `"specDir": "docs/specs"` on a repository of the project
(`project.repositories.<name>.specDir`, a relative folder), `forge ship` adds
one signed commit on top of the stack that writes the ticket's spec, and the
human's answers, to `docs/specs/T-3.md` (message `docs: spec of T-3`). It is
counted and named in the question, and made only when the text changed: a
review that changed the spec adds one commit at the next ship.

#### Peer review

```bash
forge comments T-3
```

`forge comments <ticket>` reads the ticket's pull requests with your GitHub
access: their state, and the comments that may reach the Pilot: yours (marked
as the human's) and those of the accounts with write access or more on the
repository (their role on the repository, not their place in the
organization). A bot's or anyone else's comment is left out on your machine,
and the command says how many, login by login: on a public repository, anyone
can comment. The new ones are stored in the ticket, once each, and the Pilot's session gets one line naming the ticket and
the count; tell the Pilot in its terminal what to do with them. It sorts them
with you like a review, and creates fixes only once you agree. A fix sends the
ticket through development, QA and your review again, then `forge ship <ticket>`
updates the same pull requests. The command never merges, never comments on
GitHub and never changes a pull request.

#### Done

You merge the pull requests on GitHub, bottom first. After each merge, GitHub
rebases the rest of the stack and signs the rewritten commits itself (GitHub as
committer). Then `forge comments
<ticket>` sees every pull request merged and sets the ticket `done`. A pull
request closed without a merge is said, and the ticket stays in `pr-review`.

#### Several tickets at once

Several tickets can be under way on one repository while other developers
push to its base branch. Each ticket is a stack of its own, shipped as pull
requests of its own; their pull requests may conflict, and that is the normal
case.

- **A ticket is rebased only when it conflicts with its base**, never because
  the base moved. At each turn the host tries the merge of the top of each
  stack with the tip of its base (in its own mirrors, without moving anything
  a container reads). A clean merge changes nothing: `forge tickets` says
  `(behind main)`. A conflict sends the ticket back to development, in `qa`,
  `human-review` or `pr-review` alike: its lowest sub-task gets a rebase
  mission (a ticket sent back after its QA, from `human-review` or
  `pr-review`, says why in a `[forge rebase]` comment; one sent back from
  `qa` gets none), the stack
  above is rebased in cascade, the ticket goes through QA again and comes back
  to `human-review` (`forge tickets` says `(rebasing on main)` meanwhile). Run
  `forge ship <ticket>` again: it rewrites the branches under their lease and
  keeps the pull requests.
- **A merged pull request leaves the stack.** Once you merge the bottom pull
  request of a ticket, the sub-task above becomes the bottom, on the
  repository's base. When every pull request of the ticket is merged, it is
  `done`.
- **The host learns that the base moved and which pull requests are merged**
  in one of three ways, your choice:
  - **a deploy key**, per repository, optional: the host refreshes that
    repository's origin mirror by itself, at most every five minutes, with
    that key and nothing else. Create a read-only key on the host and add its
    public half to the repository (GitHub: *Settings → Deploy keys → Add
    deploy key*, *Allow write access* left unchecked):

    ```bash
    ssh <host> ssh-keygen -t ed25519 -N '' -C forge-web-deploy -f '~/.ssh/forge-web-deploy'
    ssh <host> cat '~/.ssh/forge-web-deploy.pub'
    ```

    then declare it and converge:

    ```json
    "repositories": { "web": { "repo": "acme/web", "deployKey": "~/.ssh/forge-web-deploy" } }
    ```

    `forge team converge` refuses a key file that is missing, a link, another
    user's, or of a mode other than 600. The key never enters a container.
    The pull requests' state still comes from your machine (`forge sync`).
  - **an interval**, from your machine while it is connected:

    ```bash
    forge sync --watch        # every 5 minutes; --watch 10 for every 10
    ```

  - **your trigger**, one pass:

    ```bash
    forge sync
    ```

  `forge sync` refreshes the origin mirror of each repository without a
  deploy key (through your SSH agent: a hardware key asks for a touch per
  repository), reads with `gh` the state of the pull requests of every ticket
  in `pr-review`, and tells the host which are merged. Without `gh`, or logged
  out, it refreshes the mirrors and says it read no pull request. `forge pilot`
  and `forge team sync` keep refreshing as before.

A ticket over several repositories, or built on another ticket's stack, is
not handled yet.

### The local VM day to day

- `limactl stop forge-local` / `limactl start forge-local`. Agents stop with
  the VM; after a start, `forge team up` starts the containers again, and the
  orchestrator hands the missions out again (a lost session is resumed on its
  branch).
- To start over: fetch every branch you want first (workspaces live in the
  VM), then `limactl delete forge-local`. The next `forge install` offers to
  forget the old VM and installs a new one.

## Remote host

The same install, on a VM that you create:

1. **The VM.** Ubuntu 26.04, at least 2 vCPU, 4 GB of memory and a 40 GB disk
   (more for several agents), with an admin account that has passwordless
   sudo and that your key can log in to (`ubuntu` on most cloud images). Let
   SSH (port 22) through the provider's firewall.
2. **The install**, from a checkout, with the VM's address:

   ```bash
   ./cli/forge install --remote 203.0.113.10
   ```

   The prerequisites are the local ones, without Lima. It asks:
   - the host's name, `forge-<name>` (as `forge-acme`), which is also its SSH
     alias;
   - the admin account (default `ubuntu`);
   - the exposure: `public` for a cloud VM, `lan` for a machine on your
     network;
   - your forge user on the host (default: your login on this machine);
   - the key the admin account accepts: your GitHub key, or a private key
     file.

   Then it follows the steps of the local install. The first connection shows
   OpenSSH's own host-key question: check the fingerprint with your provider
   before you answer. If that first connection never succeeds, the next
   `forge install --host forge-acme` offers to retry or to forget your
   answers. An admin account with a sudo password, or other playbook options:
   see "Installing by hand" in `ansible/README.md`.

`forge team up --host forge-acme` builds its project, `forge open --host forge-acme` opens herdr on it, and
`forge fetch --host forge-acme` fetches its work (step
[4](#4-get-the-work-back)). With several hosts installed, `forge open` asks which one. `forge install`
with no option goes to `forge-local` when it is listed, and asks which host
only when just remote hosts are listed.

## Daily use

### Herdr App

Each container is a machine of Herdr App, named by `forge team up`. An
executor's terminal is its own `hc` session on the host: it keeps running when
you close the app, and in remote mode while your laptop sleeps (in local mode,
while the VM runs). Herdr App reaches a container through `forge hc-via`, which
runs `forge hc-exec` on the host over your shared SSH connection: a byte pipe
that carries no secret, and that serves only the project's containers.

### Commands

Run on your machine, from the checkout (or through the `~/.local/bin/forge`
link):

| Command | What it does |
|---|---|
| `forge install [--remote <address>] [--host <name>]` | Install or update a host: the local VM by default, a new remote VM with `--remote`, an installed host with `--host` |
| `forge open [--host <name>]` | Open the herdr TUI on a host |
| `forge team up [--host <name>]` | Converge the project on the host (with your SSH agent forwarded), then add each container as a Herdr App machine |
| `forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>]`, `release <executor>`, `status [--json]`, `sync <repository>` | The same commands as on the host, over SSH; `assign` reads the instruction on stdin |
| `forge team summary --json` | Every installed host's executors, one line of JSON (what the Herdr App bar reads) |
| `forge fetch [<ticket>] [--host <name>]` | In your clone: fetch the executors' branches from the agents' mirror and list the sub-tasks, or show a ticket's stack (needs no `gh`) |
| `forge ship <ticket> [--host <name>]` | In your clone: re-sign a ticket's stack, push it, one pull request per sub-task linked as a stack, the ticket in `pr-review`; needs `gh auth login` (`gh-stack` optional) |
| `forge comments <ticket> [--host <name>]` | In your clone: hand the members' new comments on the ticket's pull requests to the Pilot; every pull request merged, the ticket is `done`; needs `gh auth login` |
| `forge briefs push <folder> [--name <set>] [--host <name>]` | Deposit a folder as a brief set (without `.git` nor what `.gitignore` ignores); lists what changed and the tickets a change touched |
| `forge briefs pull <folder> [--name <set>] [--host <name>]` | Bring back the briefs the Pilot wrote, never over a file you changed since your last push |
| `forge briefs [--host <name>]` | The brief sets on the host: files, size, date, and what the Pilot wrote that you have not pulled |
| `forge briefs show <set>[/<path>] [--json] [--host <name>]` | A set's files with their size, or one text file |
| `forge tickets [<status>…] [--json] [--host <name>]` | The tickets under way and what waits for you |
| `forge ticket <id> [--json] [--spec\|--answers\|--split] [--host <name>]` | One ticket whole, or one of its mission files |
| `forge answer <ticket> <n> [--host <name>]` | Answer a request, the answer on stdin (or typed at the terminal) |
| `forge sync [--watch [<minutes>]] [--json] [--host <name>]` | Refresh the host's mirrors (those without a deploy key, through your SSH agent) and tell it which pull requests are merged; `--watch` repeats it every 5 minutes (1 to 60); needs `gh auth login` for the pull requests |
| `forge cancel <ticket> [--host <name>]` | Cancel a ticket (it asks first): the executor working on it is released, its branches stay |

Run on the host, over `ssh`:

| Command | What it does |
|---|---|
| `forge team converge` | Create the missing containers of the project, start the stopped ones, bring every container's files and the orchestrator up to date, and list them; a container the configuration no longer declares is reported and left alone |
| `forge team assign`, `release`, `status`, `sync` | Give an executor a sub-task (your hand, without the orchestrator), free it, show each container's mission and session and the orchestrator's state, refresh a repository's origin mirror |
| `forge team briefs-changed <n>` | Tell the orchestrator and the Pilot again of a recorded brief change, when a push could not reach them |
| `forge list` | Every container: repository, mode, egress, state, image build |
| `forge stop [<owner/repo>] [--force]` | Stop a container; refused while a task has uncommitted changes, unless `--force`. Commits are not checked: fetch them first |
| `forge delete [<owner/repo>] [--force]` | Delete a single-agent container, with the same guard. Its workspace and the host's mirror stay |
| `forge egress [<owner/repo>] [strict\|open]` | Show or switch a stopped container's egress |
| `forge egress log [<owner/repo>]` | The egress proxy's recent requests |
| `forge image build` | Rebuild `agent-base` |
| `forge completion bash` | Bash completion (already installed on the host by Ansible) |

A bracketed argument left out is asked for, as a numbered menu.

`forge start`, `forge attach`, `forge resume` and `forge finish`, and the herdr
tabs, popups and key bindings that went with them, are gone, and so are the
teams that replaced them (see [Release notes](#release-notes-the-ticket-driven-model)).
A host set up before keeps its single-agent containers, which `forge list`,
`stop`, `delete` and `egress` still manage; `forge setup` removes the old
key-bindings block once from the host's herdr config.

### Executors and the host

Each container of the project gets a channel to the host: a Unix socket,
`/var/lib/forge/api.sock` in its container, in a directory of root. In an
executor only `aiuser` (the agent) can open it; in the control container only
the orchestrator's user, `forge-orch`, can, and the agent's own user cannot read
the orchestrator's state or the ticket base. The host side is `forge api
serve`, a systemd user service of the forge user that Ansible installs and
`forge team converge` restarts.

The orchestrator assigns, releases and reads the executors' state through it.
An executor has two verbs, through the command `forge-team`:

| Command | What it does |
|---|---|
| `forge-team done` | The mission is finished: the host checks that `agent/<sub-task>` has commits beyond its base, copies it to the agents' mirror and records it |
| `forge-team status` | The mission the executor holds, or none |

The host knows who calls by the socket the request arrived on, never by what
it says. Every request that changes something, accepted or refused with its
reason, is a line of `~/.local/share/agent-forge/api/journal.jsonl` (readable
by the forge user only), and so are `forge team assign` and `release`, under
the caller `human`. A mission that holds the Claude token is refused.

### Rules for getting work back

- **Never run git yourself in `~/workspaces/<container>` on the host,** and do
  not `cd` there with a git-aware prompt. The agent controls that repository,
  hooks and `.git/config` included, and host git would run its commands as
  you. Fetch and ship from your machine, as in step 4.
- **Review agent code before running it on your machine.** Checking out an
  agent branch and running its scripts (`npm install`, test runners) runs the
  agent's code there.
- **Large files:** a repository with `"lfs": true` gives the executors its Git
  LFS files as real content: the host fetches the objects of the tip of every
  branch into the origin mirror with your forwarded SSH agent (`forge team converge`
  and `forge team sync`; it needs the `git-lfs` package, which the playbook
  installs), and the container reads them from that mirror, with no network
  and no credential. The first fetch can be large, and every copy counts: the
  mirror's `lfs/objects`, then the container's `.git/lfs/objects` and its
  working tree. The content is there for the tip of each branch; an older commit or
  a tag can give pointers. A repository without `lfs` gives pointers. Adding or changing an LFS file
  is not supported yet (the objects would not reach GitHub through
  `forge ship`). A clone takes `lfs` when it is made: changing it later does not
  convert an existing clone (delete the executor, and its workspace, once its
  work is fetched, then `forge team converge`).
- **Submodules:** not set up inside containers. The host mirrors the
  repository alone, so `git submodule update --init` fails for a relative URL
  (`../other.git` resolves to `/forge/other.git`, which does not exist), for
  an SSH URL (`git@github.com:…`, even to a public repository) and for a
  private repository (no SSH key nor GitHub credential in the container). A
  public HTTPS URL may work, egress permitting. Scripts that rely on a missing
  submodule fail in the container; the agent has to work around them.

Inside an executor, `origin` is a read-only mirror the host refreshes (with
`forge team sync <repository>`): the agent can `git fetch origin`, never push.

### Strict egress mode

By default a container reaches the internet, but not private, link-local,
CGNAT or multicast ranges (your LAN, the cloud metadata service, the host, the
other containers). Strict mode is per container: it reaches only the domains
on your allowlist, through a filtering proxy (`forge-proxy`) that
`forge setup` manages, and it fails closed: a program that ignores the proxy
reaches nothing.

- **The allowlist** is `~/.config/agent-forge/egress-allowlist` on the host,
  one domain per line (`example.com`, or `.example.com` for its subdomains
  too). `forge setup` creates it with Claude Code's own domains active and
  common ones (GitHub, npm, PyPI, Docker Hub) commented out, each with what
  it lets a hijacked agent do. Edit it, then run `forge setup` to apply it.
- `"strict": true` on `project.executors` makes the executors strict from
  their first boot.
- `forge egress <owner/repo> strict` or `open` switches a stopped container
  (`forge stop` first); `forge egress` alone shows it.
- `forge egress log` shows what was allowed and refused: use it to find the
  domain to add.
- Docker in a strict container pulls through the proxy; builds and containers
  get no proxy unless you pass `HTTPS_PROXY` to them.
- Strict mode needs Incus 7.0.2 or newer on the 7.0 LTS line, or 7.5.0 or
  newer. Zabbly's lts-7.0 channel, which the playbook installs from, has
  published 7.0.2 since October 2026, so a host provisioned now has it. On an
  older host, `forge setup` prints a notice and skips the strict objects, and
  a strict executor is refused:

  ```
  NOTICE: Incus 7.0.1 is too old for strict mode, which needs 7.0.2 or later on the 7.0 LTS line ...
  ```

  Re-run the playbook (see [Updating](#updating)) to upgrade Incus, then
  `forge setup`.

### Docker, Compose and the browser

- **Docker and Compose** run rootless inside every container, as the agent's
  own unprivileged user, for repositories that need a database or other
  services. The agent's instructions rule out `--privileged`, host namespaces
  and bind mounts outside `/workspace`; nothing blocks them, and rootless
  Docker stays inside the container either way.
- **Chrome DevTools MCP** is configured in every container. The agent drives
  headless Chrome to check a running app: navigation, screenshots, console
  and network.

### The image

`forge list` shows `behind` in the BUILD column when a container was created
from an older `agent-base` than the latest build. After `forge image build`,
existing containers keep their image until recreated: delete the container
(`incus --project agent-forge delete <container> --force`, its workspace is
kept), then `forge team converge`.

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
    [step 3](#3-set-up-a-project).
    - `repositories`: at least one, keyed by a name of lowercase letters,
      digits and single dashes (`web`, `api-2`), each `{"repo": "owner/repo",
      "lfs": false}`, with an optional `specDir` and an optional `deployKey`
      (a read-only key file on the host, `~/…` allowed, mode 600: see
      [Several tickets at once](#several-tickets-at-once));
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
    (see the [release notes](#release-notes-the-ticket-driven-model)).

  An unknown key or an invalid value stops forge with the file and the key.
- **`~/.config/agent-forge/egress-allowlist`**: see
  [Strict egress mode](#strict-egress-mode).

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

## Security model

| Threat | What stands in the way |
|---|---|
| An agent escapes its container | Unprivileged container, seccomp, capability drops, Incus' AppArmor profile. It lands in the host VM, not on your machine |
| A container reaches your LAN, the cloud metadata service, the host or another container | The `forge-egress` network ACL rejects private, link-local, CGNAT and multicast ranges; IPv6 is off on the bridge |
| An agent sends code or tokens out | Accepted in the default open mode. Strict mode limits egress to your allowlist |
| An agent publishes to GitHub | No GitHub credential in containers, and `origin` is a read-only mirror; only `forge ship`, on your machine, pushes. An optional deploy key stays on the host, read-only, one repository per key |
| An agent drives other agents' terminals | Each container has its own `hc` core; the host's `forge hc-exec` serves only the project's containers, from your SSH session, never from a container |
| An agent abuses the channel to the host | An executor's socket answers three verbs, `ask`, `done` and `status` (`ask` and `done` hand the mission back, nothing more); only the control container's, owned by the orchestrator's user, can assign or release; every request read field by field, a mission that holds the Claude token refused, every change in a journal |
| An agent edits the tickets | The ticket base and the orchestrator's state (its cursor) are mounted in the control container only, under the orchestrator's user's home, which the agent's user cannot enter. The Pilot's session reaches it only through the orchestrator's few verbs, on a local socket executors do not have; nothing a developer writes enters the control container: a question becomes a request in the ticket, for you |
| An agent rewrites a brief or plants a file in a deposit | The brief store is mounted read-only for the Pilot; it writes a brief only through the orchestrator's `write-brief`, checked and bounded, and a pull never overwrites a file you changed. A deposit is checked entry by entry before it replaces a set: no link, no path leaving it, bounded. Executors get only their ticket's briefs, read-only |
| A stranger writes to the Pilot through GitHub | `forge comments` imports only your comments and those of accounts with write access to the repository, never a bot's, capped and stored as text in the ticket; what it leaves out never leaves your machine; the Pilot's session gets one line with a ticket id and a count, and the Pilot acts on a comment only with your agreement |
| The Pilot marks a ticket shipped or merged | Those gestures go through a reserved channel only the orchestrator's user reaches, which the host uses for `forge ship` and `forge comments`; the Pilot's channel has no such verb |
| An agent turns forge's own writes against it | A mission's writes never go as root into a folder the agent's user owns: a session's instruction is written by that user, from stdin; the mission files' copy is under `/etc/forge`, owned by root. (`incus file push` follows a symbolic link planted in the path and gives the target the owner it is asked for.) Not yet for `forge team converge`, which still pushes `CLAUDE.md`, the kit, `settings.json` and the credentials as root into the agent's home: la-fabrique-ai/runtime#196. |
| An agent reads your Claude token | The token is a file in the agent's own container (mode 600, a directory only the agent can read) and in your host's home, exported to the agent's process alone; it covers model requests only and is revocable in claude.ai. An agent can use it, so treat it as the agent's |
| SSH brute force on the host | Keys only, fail2ban (not in local mode), a connection rate limit (`public`), an optional source restriction |
| Your forwarded agent is abused on the host | Containers never receive it; a hardware key asks for a touch per use |
| A program on your machine opens sessions on the host | While the shared SSH connection lives (8 hours after its last use by default), a program under your account can open sessions without a touch; signatures with the forwarded agent still ask. `forge install --ssh-persist` shortens it |

Known limits:

- **Local mode:** the Lima VM can reach your machine's localhost and your LAN
  (containers cannot). An agent that escaped its container into the VM could
  too.
- **DNS:** a container can still tunnel data through DNS queries to the
  bridge, in both modes.
- **Strict mode** does not inspect TLS: an allowed domain that accepts uploads
  (a package registry, an API with another key) is still a way out.
- **Escape sequences:** agent output reaches Herdr App and your terminal
  (window titles, clipboard).
- The forge user on the host is root-equivalent through Incus (one user per
  VM).

## Troubleshooting

- **A container was half provisioned** (provisioning stopped midway):
  `forge team converge` reports it and leaves it alone. Delete it
  (`incus --project agent-forge delete <container> --force`; the mirror and any
  workspace stay) and run `forge team converge` again.
- **`REMOTE HOST IDENTIFICATION HAS CHANGED`** after recreating a remote VM
  at the same address: a host forge installed keeps its key in forge's own
  file. Remove the old key, then record the new one yourself:
  `ssh-keygen -R 203.0.113.10 -f ~/.config/agent-forge/known_hosts` (the VM's
  address), then `ssh forge-acme true` once in a terminal. Check the
  fingerprint OpenSSH shows against your provider's console and answer yes:
  the alias and the playbook's admin connection read the same file, and
  nothing else records the key. Then `forge install --host forge-acme`. For
  the local VM, `forge install` handles it when it recreates the VM.
- **The host cannot clone** (`Permission denied (publickey)` or
  `Error connecting to agent`): the agent is not forwarded. Check
  `ForwardAgent yes` and `IdentityAgent` in your SSH config, and that you are
  attached: with no client attached, the host has no agent.
- **`forge team up` refuses your hc:** your `hc` is missing, older than
  forge's minimum, of a line after 0.x, or prints a version forge cannot
  read. Do what the message says (update herdr-core from https://herdr.dev,
  or update forge for a newer line), then run it again: the machines are
  added at that second run.
- **`herdr --remote` fails the first time:** run it in a real terminal; it
  asks before installing herdr on the host.
- **A clone stops on `smudge filter lfs failed`** (a repository with Git LFS
  files, without `lfs`): the container was provisioned by an older
  forge, whose git-lfs configuration downloads LFS objects the mirror does not
  hold. Fix it once on
  the host with
  `incus --project agent-forge exec <container> -- su - aiuser -c 'git lfs install --skip-repo --skip-smudge'`,
  or recreate the container (the workspace is kept).
- **A repository whose default branch is not `main`:** give it as the base of
  the ticket's repository (`repositories: web:develop`): a ticket's first
  sub-task starts from `origin/<base>`.
- **`forge setup` warns that forge runs directly on this machine:** you ran it
  outside a VM. Use the Lima VM: nothing would stand between an escaped agent
  and your machine.

## Developing agent-forge

- Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and install the
  secret-scanning pre-commit hook once with `npm run hooks:install`.
- `npm test` (unit, contract and bash tests), `npm run check` (types),
  `npm run test:ansible` (the playbook's unit tests) and
  `ansible-lint ansible/`.
- `FORGE_INTEGRATION=1 npm run test:integration` runs against a real,
  throwaway Incus.
- An agent can develop agent-forge on its own AWS VM, as a contributor: see
  [docs/contributor-model.md](docs/contributor-model.md).
- `ansible/tests/vm-test.sh` provisions a fresh machine twice, verifies it,
  reboots it and verifies again: `--lima` for a throwaway Lima VM, `--host`
  for a fresh cloud VM, or a VM on an Incus host with KVM. See
  `ansible/README.md`.
- Designs and plans live in `docs/superpowers/`.

## License

Copyright (C) 2026 the agent-forge contributors.

agent-forge is free software, licensed under the GNU Affero General Public
License, version 3 only (`AGPL-3.0-only`). See [LICENSE](LICENSE).
