# The project and its configuration

## Set up a project

A host serves one **project**: its repositories, a number of execution
containers (the **executors**), and a folder of tickets. Declare it from your
machine, in a clone of your repository:

```bash
forge project
```

`forge init` runs it for you on a first install. It asks, in order:

- **the repositories**: the GitHub repository of the current clone is offered
  first, then "another?". Each gets a short name derived from its own (shown,
  editable). When the GitHub CLI is logged in, the guide checks that the
  repository exists and has a commit; one that does not is said, with the
  commands that push a first commit, and the guide waits for you to do it and
  checks again. It never creates a repository or pushes anything;
- **its working clone** on your machine: the current clone, the path of
  another one, or a `git clone` into a folder you name (next to the current
  clone by default, never inside it), after a yes (see
  [The working clone](#the-working-clone));
- **how the host refreshes it**: from your machine (`forge sync` by hand or
  the console's button, through your SSH agent; nothing refreshes it in the
  background), or with a deploy key the host uses by itself. A deploy key is
  created on the host; the guide shows its public half and the repository's
  deploy-keys page, `https://github.com/<owner>/<repo>/settings/keys/new`: add
  it **read-only** (leave write access off), then answer `check`, and the host
  fetches with it;
- **the size**: from the host's memory and CPUs, up to three lines such as
  `1 executor of 4 GiB, the control container 2 GiB`, one executor first, or
  another number of executors: a number that does not fit at 4 GiB each is
  offered at the largest size that fits, 2 GiB at least. Then
  you confirm each executor's size, or type another, down to 2 GiB: a small
  project runs in less, and an executor too small for its project has its work
  killed mid-mission. A host that cannot hold one executor of 2 GiB is told so
  before anything is written;
- **the executors' kind**, only on a host that can start a VM (QEMU and
  `/dev/kvm`): containers, or VMs where the agent is root. The guide says
  what a VM costs (minutes to start, its memory held, a restart for a change
  of memory, CPU, disk or repositories). The question opens on the kind in
  place; keeping it asks nothing more. Going to VMs asks each VM's disk (a number of GiB, like the memory; the
  profile's size, the host's `limits.rootDisk` read from the host (50 GiB by default), by default,
  shown as a number too), its CPUs (see below) and the apt packages installed
  in it, with an example and the reminder that the agent installs what is missing
  itself (see [VM executors](executors.md#vm-executors));
- **where the briefs live**: a folder of the working clone (`docs/briefs`
  offered), a folder of its own, or later, and the set's name. It is kept on
  your machine, so that `forge briefs push` and `forge briefs pull` need no
  argument.

Then a summary, and `Write this project on <host>?`. The host validates the
whole configuration before it replaces the old one, which it keeps as
`config.json.before`; a refusal writes nothing and shows the host's sentence.
Once written, the host reads each repository (with your forwarded agent, or its
deploy key) and its default branch; a repository it cannot read stops the
guide before the team, with what to check. The repositories read with your
agent go through one forwarded connection, whatever their number: one touch
of a hardware key for that connection, then one for each fetch from GitHub.
It ends on a separate final block: `forge team up --host <host>`, alone on its
line, with what that creates and that it can wait. The block is coloured only
on a terminal (never when piped, with `NO_COLOR`, or with `--json`).

Run again on a host that has a project, `forge project` first checks the
repositories the host has never read (showing a deploy key's public half
again), then shows the project (the
repositories with their base, their clone and how they are refreshed; the
size; the briefs folder; the keys the guide does not change, named as kept)
and offers to add a repository, change the size, change how a repository is
refreshed, change a clone's path, change the briefs folder or remove a
repository; on a host that can start a VM, or for a project of VMs, also
change the executors' kind (the executors already made stay as they are
until removed: [VM executors](executors.md#vm-executors)). A project of VMs
has one entry per setting of its own: the CPUs of each VM, the disk, and
the apt packages, which are added or removed one at a time (the others stay,
and nothing else is asked). Every question opens on the value in place.
Before writing, the guide says what the change does to the team that runs:
nothing, an install of the apt packages in each VM, a restart of each VM (a
change of memory, CPUs or disk), or, for anything else (a repository, the
number of executors, a size), `forge team up`, which converges the whole team.
It names each VM executor and whether it holds a mission. After writing it
offers to apply it now, and applies only that: `forge-host team apply install`
and/or `restart` on the host, never a whole converge. A VM that holds a mission
is never restarted or installed into: it is marked, takes no new mission, and
the host does the work once the mission is released (the restart of a free VM
the host already does). `forge team up` keeps its role, converging everything
on request; like `apply`, it no longer installs packages in a VM that holds a
mission, it marks it. While a repository does not read, it ends on 1, and `forge init`
comes back to it rather than going on to the team. « Change the size »
asks which: the executors (their number and size, beside the control
container's size as it is set) or the control container (2 GiB by default and
at least, refused when it does not fit beside the executors). Fewer executors
leave the others in place: `forge team up` names `forge team remove <executor>`
for each ([commands](commands.md)). A size changed
there reaches the running containers at the next `forge team up`, without
recreating them; a limit lowered under what a container uses at that moment
can kill a mission under way. On a VM of this machine, a size that does not
fit is refused with the `limactl` commands that make the VM bigger. A
repository with tickets under way (neither `done` nor `cancelled`) is not
removed: the guide names them, since their missions would be refused without
it; when the tickets cannot be read (the orchestrator's container stopped), it asks
first. A repository removed leaves the project only: its two mirrors stay on
the host, and each container keeps its clone under `/workspace` and the
mounts of both mirrors; the next converge neither uses nor removes them.
`forge project --json` prints the protocol's answer for the project (`project.read`),
without any key or key path (see [Reading the tickets from your machine](reading.md#forge-project---json)).

The guide writes the host's `~/.config/agent-forge/config.json`, next to the
settings of [Configuration](#configuration), which stays the reference: the
keys it does not ask about (an adapter, `specDir`, `plugins`, `env`, `lfs`,
`strict`, `egress`, `tickets`, `gitIdentity`) are yours to set there, and it keeps them.
A project written by hand looks like this:

```json
{
  "project": {
    "repositories": {
      "web": { "repo": "acme/widgets" },
      "api": { "repo": "acme/widgets-api" }
    },
    "executors": { "count": 2, "memory": "2GiB" },
    "control": { "memory": "2GiB" },
    "tickets": { "base": "~/.local/share/agent-forge/tickets", "prefix": "T" }
  }
}
```

That is four containers: `agent-orchestrator`, the **orchestrator's container**,
which runs the orchestrator (as its own user, `forge-orch`) and keeps the ticket
base, with no agent, no Claude token and no clone; `agent-control`, the **control
container**, which holds the Pilot only; and `agent-executor-1` and
`agent-executor-2`, which each hold a clone of every repository under
`/workspace/<repository>`. The host reaches the orchestrator by a socket that
Incus creates in a folder of the host that only you open, and relays a second one
into the control container for the Pilot's `forge-team`. A host installed before
this container is moved to it by the next `forge update`, `forge setup` or
`forge team up`, with nothing to do: if a step fails it is undone and the
orchestrator keeps running in the control container as before. One host serves one client: never
put two clients' repositories in the same project. Give the executors a
`memory`, and the control container one (`control.memory`): without them, each
container gets the profile's 75% of the host's memory, and a few of those add
up to more than the host has. These 2 × 2 GiB, plus the control container's
2 GiB, are what `forge team converge` adds up, and it warns when they exceed
the host's memory minus what the host keeps for itself (640 MiB by default). The
orchestrator's container has a fixed limit of 1 GiB, outside that sum: it counts as any other running
container of the host (it weighs about 70 MiB at rest).

A project also has a preview container, `agent-preview`, built at the first
preview: the launch list runs there instead of on your machine
([the design](superpowers/specs/2026-12-14-host-preview-design.md)). It takes
`preview.memory` (`"preview": { "memory": "2GiB" }`, 2 GiB without it) only
while a preview runs. It gets the executors' image, the same network rule (the proxy
and DHCP only), the repositories' mirrors
read-only, and nothing else: no agent login, no git identity, no way to call
the host. The preview no longer reads `executors.env` (that file is the
executors'): a project that used it for its preview is told once, at the next preview or
`forge team converge`, and again only if the note's text changes (the host keeps a
hash of the text it said, `executors-env-notice` beside the configuration, never a
value), and copies the variables into the repository's preview
settings ([the environment of a repository](preview.md#the-environment-of-a-repository);
the note says what to copy where, and the executors keep reading `executors.env`).

Each repository has its own launch list, kept on the host (`launch.json`, written with `forge call
launch.write`, `{repository, launch}`; the list of a project from before becomes its first repository's). It says what the preview of a ticket of that repository runs: steps, run one after the other (`pnpm install`), then services, run
together, each in a folder of the repository. A service with a page gives its
`url` with its port (`http://localhost:3000`); `ports` adds other ports to
forward (a WebSocket, Mailpit's `8025`), at most four per service and eight in
all. A port the list does not name is never forwarded. A service reads the
address the Mac shows for a forwarded port in `FORGE_PREVIEW_URL_<port>`.
An example list, and what a preview does: [Previewing a ticket](preview.md).

When you change the sizes of a project that already runs, `forge project` asks
the host what the change would make wait before it asks to write (only VM
executors wait; a project of container executors has nothing to preview): an executor
that holds a mission keeps its old size until it is free and restarted, so the
new ones cannot all be created at once. The guide prints the `WAITING:` lines
(which instance, what, how much memory is missing) and still lets you write;
`forge team up` then creates what waits as the room appears
([executors](executors.md#vm-executors)). A host older than this check gives no
preview.

The sizes `forge project` offers rest on one measure, on a real host after two
days of small tickets with QA in a browser: a peak of 1.54 GiB for the control
container, 2.36 GiB for the executor that did the work (file cache included,
which a limit reclaims), 0.79 GiB for an executor that never worked. Hence
4 GiB offered and 2 GiB at least per executor, and 2 GiB for the control
container (`workstation/src/services/install/sizing.ts`). A larger project needs its own measure.

Create the containers from your machine:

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
machines you added yourself are never touched. After the VM was stopped,
the containers start again with it by themselves, the orchestrator and a
running mission included. `forge team
converge` never deletes a container: lowering `count` leaves the extra
executors, reported, for you to delete once their work is fetched.

Each repository has two bare mirrors on the host: the **origin mirror**, a copy
of GitHub that `forge team sync <repository>` refreshes (it needs your SSH
agent), and the **agents' mirror**, which holds the branches the executors
hand back. Inside an executor, `origin` is the first and `team` the second,
both read-only.

Executor settings: `count` (1 to 16), `memory`, `cpu`, `strict` (which list the project's proxy serves: `true` the closed
list, `false`, the default, every public name on ports 80 and 443; see
[strict](executors.md#strict-egress-mode)), `egress.allowlist` (domains the
project adds to the closed list, written by you in the host's config; see
[the closed list](executors.md#strict-egress-mode)), `plugins` (Claude Code plugins,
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
copies both into the orchestrator's container, readable by the orchestrator's user
only; the Markdown base is then neither created nor mounted.

The orchestrator remembers which events of the host it has handled (its
cursor) in a folder of the host, one per project:
`~/.local/share/agent-forge/orchestrator/<project>` (mode 0700, yours),
mounted in the orchestrator's container under the orchestrator's user's home. It
survives that container: deleted and created again, the orchestrator
resumes where it was and handles no event twice. `forge team
converge` does not move the state an older control container kept inside
itself: the migration refuses it, and asks you to converge with the previous
release first, or to move that state into this folder.
The folder carries an ACL for the orchestrator's user, so `ls -l` shows it as
`drwxrwx---+`: no one else on the host gets in. The cursor file itself belongs
to a user of the container and is readable by all (`0644`): you read it, and
back it up, with the folder.

### Import tasks from Le Studio

A host with Markdown tickets can import tasks from one Studio backlog, and
send its own tickets there ([local tickets](#local-tickets-go-to-the-studio-too)). The
orchestrator checks at startup and polls again 20 seconds after each completed
pass. Each direct child of an epic of the backlog whose type is `tache` and
whose status category is `todo` or `in_progress` becomes one `todo` ticket,
whatever the epic: an epic created in the Studio is followed from the next
pass. This includes existing features and bugs. Tasks without an epic and
tasks already in the `done` category are skipped silently. The epic picked by
`forge connect studio` is where the host's own tickets go; it must exist in
the backlog. Moving or completing a
task after import leaves its forge ticket at its current status.

The Pilot reads imported titles and descriptions when preparing work. Give
write access to this backlog to people you trust to supply that material.
The ticket takes its title and description from Studio and its repository
from the configuration. The priority is the same number on both sides, with
no conversion: 1 is the most urgent, 4 the least, and zero means no priority.

The bridge asks the Studio for its exchange format (`format=document`): each
task comes with a `document`, a header of `studio-` lines between two `---`
lines, then its description. The JSON beside it stays the authority for what
the bridge decides (identity, type, epic, status category). The `studio-` lines
of that header are copied into `ticket.md` at every pass, whether the task is
open or done ([the Studio's lines](tickets.md#studio-provenance)): what the
Studio says of the task (its title, priority, status, sprint, rank) follows
it there, while the ticket's own title, priority and text stay what the import
took. The console's Issues page lists the sprint under way first, in the
backlog's order, then the sprint to come, then the tickets outside any sprint.

A Studio that returns no `document` is too old for this forge. There is no
fallback: the pass imports and sends nothing, and `forge tickets` reports, with
code `studio-import`, that the Studio does not serve the exchange format, until
the Studio is updated. Tickets already imported keep running.

From your computer, run:

```sh
forge connect studio --host forge-local
```

It asks for the instance's URL and an API token, nothing else. Use a token
with the write scope: its owner needs permission to read the backlog, comment
on tasks and transition their status. A read-only token still imports tasks
and leaves publications pending; the command says so and asks first. The
command checks the token against the Studio and names the organisation the
token belongs to, when the Studio has organisations (a token sees the backlogs
of one organisation only), takes the backlog when the token
reads only one (otherwise you pick it), lists the backlog's open epics for you
to pick, and takes the project's repository when there is only one. The host
keeps the token in a private file next to its configuration (directory 0700,
file 0600, outside every directory mounted in a container) and writes
`project.tickets.studio`, with the token's organisation (`organisation`, its
slug) when the Studio gave one; then `forge team up` installs the token in the
orchestrator's container for `forge-orch`. The orchestrator's container must be able to reach the
origin over HTTPS. `forge project` offers the same step, at the end of a first
run and in its menu.

`forge start` does not wait for the next pass: before it opens the console, it
asks the orchestrator for a pass of every bridge now (tasks, publication,
briefs) and waits for it a few seconds (`forge team studio-sync` on the host,
through the reserved channel). A bridge held by a quota keeps its wait. When
the host's briefs folder on your computer holds the bridge's set (`forge
project`), it then pulls that set there, as `forge briefs pull`; otherwise it
names the command. A Studio out of reach never stops `forge start`: the
orchestrator catches up at its next pass.

Run `forge tickets --host forge-local`. Under normal network conditions a task
added under the epic appears within a minute. Its branch comes from the
repository's base on the host. The list also reports identity mismatches,
unreadable eligible tasks, access failures, an unavailable base or a Studio
quota. A quota diagnostic gives the wait in seconds. After at most one hour
the import retries the interrupted request. A scan stops and reports a
pagination problem after 1,000 pages if more remain.

To change the token, the URL or the epic, run `forge connect studio` again and
choose to change it. A new token for the same Studio must belong to the same
organisation: the command refuses one of another organisation, since the
tasks already imported are out of its reach. To move the project to another
organisation, disconnect first, then connect again.

When `project.tickets.studio` names an organisation, the orchestrator checks the
token against it (`GET /api/v1/me`) before the bridge sends anything with it.
A token of another organisation sends nothing: `forge tickets` reports that it
belongs to another organisation, and you reconnect with a token of the right
one (`forge connect studio`). Once written, the organisation stays required:
a token for which the Studio names no organisation sends nothing either, and
`forge tickets` reports it. A bridge without `organisation` (connected to a
Studio from before organisations, or by an older forge) is not checked; run
`forge connect studio` again to record it. To disable the bridge, run it again and choose
disconnect: this removes the `studio` member, the token file and the orchestrator's
container's credential.

#### Set it up by hand

The same settings, without the command:

1. On your computer, set `host` to the SSH alias shown by `forge hosts`. Use a
   Studio token with the write scope. Its owner needs permission to read the backlog,
   comment on tasks and transition their status. A read-only token still imports
   tasks and leaves publications pending. This example transfers the
   token over SSH to a private file owned by the forge user on that host.
   The token directory must also belong to that user and have mode 0700.
   Keep it outside every directory mounted in a container. On an existing
   control, its ticket mount must match `project.tickets.base` before activation.

   ```sh
   host=forge-local
   ssh "$host" 'set -eu
     dir="$HOME/.config/studio-example"
     install -d -m 0700 "$dir"
     tmp=$(mktemp "$dir/.api-token.XXXXXX")
     trap '\''rm -f "$tmp"'\'' EXIT
     cat > "$tmp"
     chmod 0600 "$tmp"
     mv -f "$tmp" "$dir/api-token"' < ~/.config/studio-example/api-token
   ```

2. Edit `~/.config/agent-forge/config.json` as that user on the host. In
   `project.repositories`, find the local name whose `repo` is
   `owner/repo`. The example assumes it is `demo`. Add this
   member inside the existing `project.tickets` object. Keep its `base` and
   `prefix` if set. This setting requires the Markdown base and is mutually
   exclusive with `project.tickets.adapter`.

   ```json
   "studio": {
     "origin": "https://studio.example",
     "backlog": "PLAN",
     "epic": "PLAN-2",
     "repository": "demo",
     "credential": "~/.config/studio-example/api-token"
   }
   ```

   `"organisation": "<slug>"` is optional: the slug of the Studio organisation
   the token must belong to (the bridge refuses a token of another one).

3. From your computer, run `forge team up --host "$host"`. The host needs a
   version of forge that includes the bridge. Converge installs the token
   in the orchestrator's container for `forge-orch` (file 0600, directory 0700).
   The orchestrator's container reaches the configured origin through the proxy like every container: with
   the closed list (`executors.strict`), forge adds the Studio's domain itself.

4. Run `forge tickets --host "$host"` on your computer. Under normal network
   conditions a task added under `PLAN-2` appears within a minute. Its branch
   comes from the repository's base on the host. The list also reports
   identity mismatches, unreadable eligible tasks, access failures, an
   unavailable base or a Studio quota. A quota diagnostic gives the wait in
   seconds. After at most one hour the import retries the interrupted request.
   A scan stops and reports a pagination problem after 1,000 pages if more remain.

By hand, to rotate the token, repeat steps 1 and 3. To disable the bridge, remove the
`studio` member and repeat step 3. This removes the orchestrator's container's
credential. Existing Markdown tickets retain their provenance. Back up the
whole ticket base, including the hidden import receipts. If a receipt is
missing, forge rebuilds it from the ticket's provenance and preserves local
edits. If a ticket belongs to a different Studio origin, import stops for the
whole base. Restore the corresponding origin or select a separate Markdown
base for the new origin. [Ticket files and provenance](tickets.md#studio-provenance)

#### What appears on the Studio task

Open an imported task in the Studio to follow the Runtime. The background poller adds comments for each phase, request and answer revision it observes in the Markdown ticket.
The answer names the request and its revision and quotes the question.
A closing comment says whether the work was delivered or abandoned and lists
the recorded forge branches and GitHub pull requests that can be shared.

| Forge status | Studio category |
| --- | --- |
| `todo` | `todo` |
| `spec`, `dev`, `qa`, `human-review`, `pr-review` | `in_progress` |
| `done`, `cancelled` | `done` |

On first observation an open ticket gets a comment with its current phase.
Runtime preserves the Studio status, even if forge has already moved past
`todo`. A ticket already `done` or `cancelled` is recorded silently, including
its questions and answers. This also applies when the journal has been lost.
On later transitions, Runtime can advance the Studio category from
`todo` to `in_progress` or `done`, and from `in_progress` to `done`.
It selects the first status in the destination category in backlog order.
An equal, earlier or missing category leaves the exact phase in the comment.
A task-level refusal of a transition (403 forbidden, 409 or 422) also leaves
the Studio status in place and publishes the phase comment. On an open ticket,
`forge tickets` shows the refusal until a read finds that Studio has reached or
passed the requested category. With an empty queue, checks start after 20 seconds
and the interval doubles up to one hour. A correction in Studio can therefore
take up to one hour to appear. A read error replaces the refusal until the next
successful task read. A rate limit also delays the check until `Retry-After`
has elapsed. A 404 is reported for one publication pass and ends these checks.
If Studio refuses the closing transition, `forge tickets` reports it for one
pass and checks stop once the closed ticket’s queue is empty.

The comment heading and final receipt marker protect leading and trailing
whitespace from Studio's trimming. A comment over 5,000 UTF-16 units ends
with an excerpt notice. The full text remains in Markdown. Write questions
and answers for readers of the backlog. Before journaling, Runtime withholds
text containing the Studio token, recognizable credential formats, private
keys, authentication headers or secret-looking assignments. The assignment
rule requires a literal value of at least eight characters. Values containing
whitespace fall outside this rule. A username in a URL is shared. A password
in its user information withholds the text. Paths and log lines included in
questions or answers are shared. A secret written as
ordinary prose can reach the Studio. The bridge reads no execution logs,
mission files, general comments or reports for publication.
Answer in forge or the console. Editing a Studio comment has no effect on a mission.

Publication runs in the background. `forge tickets` reports pending failures
with code `studio-import`. Check the token's scope and permissions after a 403.
Restore a deleted or moved task to its original key and epic to resume its queue.
Retries for a failing ticket start at 20 seconds and double up to one hour.
A permission refusal on one task affects that ticket. A 401 or a token with
insufficient scope pauses all publication for 20 seconds initially. That
delay doubles up to an hour and resets after a successful delivery. Authentication
failures leave each event’s attempt and refusal counts intact. A rate
limit pauses both directions for the reported delay.
Disabling the bridge stops contact with Studio and journal capture.
An unreadable credential file also pauses capture because the publisher needs
the current token to filter the local text. Restore the file and its owner and
permissions, then run `forge team up`. The next pass sees the current Markdown.
A phase or answer overwritten during the interruption can be lost.

Before posting, Runtime records the SHA-256 hash of the exact comment body.
A comment with the matching forge heading and final marker acknowledges the
event. When its body differs from the saved hash, `forge tickets` reports the
event number and the edit. The journal marks that notice as delivered after
the handoff to `forge tickets`. An interruption during handoff can repeat
the notice. The queue continues and a later deletion leaves the event acknowledged. For a restored journal with no saved hash,
the heading and marker alone establish the receipt.
After an uncertain send it gives a missing receipt another pass to appear.
A failed read, including a task detail over 1 MiB, keeps the event pending.
Three consecutive identical permanent refusals of the comment POST (HTTP
400, 409, 413 or 422) spanning more than one minute abandon the event. The
warning in `forge tickets` clears when the next event for that ticket is
delivered. The Markdown ticket retains the full record.

The Studio v1 comment endpoint has no idempotency key. A first POST that
commits after the recovery reads can still duplicate a comment, even after a
later event. Deleting a posted comment or removing its signature before
the publisher first observes it can also cause a repeat. Studio checks permissions when writing, but a task
moved between the identity check and the POST may receive the comment under
its new parent. Runtime reads the backlog statuses first and the current task
category immediately before the PATCH. Studio offers no conditional status
update. A human closure in that remaining interval can be overwritten.

#### Local tickets go to the Studio too

A ticket created in Runtime (by the Pilot, from a screen or
the loop of `forge` with **New ticket**, or by hand) whose repository is the bridge's repository,
and which is neither `done` nor `cancelled`, becomes a `tache` under the epic.
Tickets of other repositories stay local. Before each read of the epic, the
orchestrator creates up to 20 such tasks: the title (200 characters at most),
the description (20,000 at most, through the same secret filter as the
comments), the priority (the same number, 1 to 4; none is not sent) and the first status
of the matching category (`todo` for a `todo` ticket, `in_progress` for one
already under way). The returned identity joins `ticket.md` as for an
imported ticket, and phases, questions and answers are then published the
same way.

The creation command, with its `Idempotency-Key`, is saved in the hidden
`.studio-exports/` folder before it is sent. After a lost answer the same
command goes again and the Studio returns the same task. A creation that
fails in a way that may pass (a network error, a 5xx such as a 500) keeps its
command and waits before the next try: 20 seconds, doubled after each failure,
up to one hour. `forge tickets` reports it, with the thing to check (for
example the backlog's last item number in the Studio), and the rest of the
import (tasks, sprints, ranks, publications) goes on while it waits; no new local ticket is exported until it is
created or its command is removed. If the
Studio had created the task before the failure, the same command still returns
it later; adopting the item twice is refused and reported. A definite
refusal (400, 403, 404, 413 or 422) creates nothing: the saved command goes
and `forge tickets` reports it, with code `studio-import`, and the next pass
tries again. A token without the write scope stops the exports of the pass at
the first refusal. A 409 means the first task of that command was deleted:
remove its file from `.studio-exports/` to create a new one. Keep
`.studio-exports/` in the same backup as the ticket files.

#### Sub-tasks appear under the task

Each sub-task of a ticket linked to a Studio task, imported or exported,
becomes a `soustache` of that task while the ticket is open
([design](superpowers/specs/2026-12-07-studio-subtasks-design.md)). Its title
is the sub-task id followed by its one-line title (`T-6.1 · …`), its
description the sub-task text, through the same secret filter as the
comments; a fix starts with the sub-task it corrects and is a `bug`. Fixes
added by QA or review appear the same way. Sub-tasks of a ticket already
`done` or `cancelled` when the bridge first sees it stay local.

| Forge sub-task | Studio category |
| --- | --- |
| `ready` | `todo` |
| `in-dev` | `in_progress` |
| `done`, `cancelled` | `done` |

As for the task, the category only moves forward, to the first status of the
category in backlog order: a sub-task sent back `ready` after a question
stays `in_progress`. A refused transition (403, 409 or 422) is reported and
not tried again until the sub-task asks for a further category. A sub-task
cancelled after it reached the Studio is closed there with one comment,
`Annulée dans forge`. Nothing written in the Studio on a `soustache` comes
back to forge.

The bridge never writes the sub-task files: the Studio identity of each
sub-task and its creation command in flight (with its `Idempotency-Key`)
live in the ticket's publication journal. After a lost answer the same
command goes again; after a lost journal the bridge adopts the task's
children whose title starts with the sub-task id instead of creating them
again, so keep that prefix when renaming one. A deleted `soustache` is
reported and not recreated: a 409 on its creation means its key is spent.
Problems appear in `forge tickets` with code `studio-import`, and a failing
ticket is retried after 20 seconds, doubling up to one hour.

#### What each agent consumed

Each run of an executor on a ticket linked to a Studio task (a mission, from
the assign to its end) is reported to the task's « Agents » panel with
`POST /api/v1/items/{KEY}/agent-runs`. A `dev` or `rebase` mission reports as
`dev`, a QA as `qa`. The Pilot is not reported: its session follows the human
from one ticket to the next, and no run bounds it.

The host starts each Claude Code mission with a session id it chooses
(`--session-id`) and keeps the last eight sessions of each executor in the
instance key `user.forge.sessions`. When the orchestrator closes a run, it asks
the host (`usage`, a verb of the orchestrator) for the session started
before the run began. The host reads that session's transcript and its
sub-agents' transcripts in the executor, as aiuser, and returns only totals per
model: the model's answers (assistant messages carrying `message.usage`, each
counted once however many lines Claude Code wrote for it) and the sums of
input, output, cache-read and cache-creation tokens. No line of a transcript
leaves the executor. A model name is read from a transcript the agent can write,
so the host lets through only the names it knows: those of the agents' settings
(`forge agents`) and Claude Code's own ids (`claude-<family>-<version>`). Any
other name is reported as `autre`, with its tokens.

One run makes one report. Its model is the session's busiest (most answers);
its usage sums every model, so a sub-agent on a smaller model counts in the same
run and the run's duration is counted once. Its dates are the run's,
`completed` for `done`, `interrupted` for a question or a release, `failed`
when the session was lost. The report has no cost: the agents run under the
Claude subscription. Its `externalId`, `runtime/<ticket>/run-<n>/<session>`,
stays the same from one attempt to the next.

The body waits in the orchestrator's state
(`~/.local/share/agent-forge/orchestrator/<project>/studio-agent-runs/` on the
host) until the Studio answers 201, or 200 with `replayed: true`. A refusal that
cannot change (400, 409 for an id sent to another task, 413, 422) drops
the report; a 404 never does (see [a backlog renamed in Le Studio](#a-backlog-renamed-in-le-studio)); another failure is retried after 20 seconds, doubling up to one
hour, and a 401 or a token without the write scope pauses every report. None of
this holds a mission back: a failure is written to the orchestrator's log,
and `forge tickets` shows the reports still waiting with code `studio-import`.
Sessions of Codex or OpenCode are not reported.

### A backlog renamed in Le Studio

Renaming a backlog in Le Studio rewrites the key of each of its items
(`OLD-12` becomes `NEW-12`) and the old key answers 404. Renaming is a single
event: Runtime does not look for the new key by itself, and the human fixes the
setting.

- **Nothing is dropped on a 404.** The journey events and the agent-run reports
  of a task stay in the orchestrator's state and are retried (20 seconds,
  doubling up to one hour). The orchestrator reports a problem that names the
  backlog and the task, says the backlog was probably renamed or deleted, and
  names the command that fixes it. Only a refusal that cannot change (400, 403,
  409, 413, 422) drops an event.
- **The squad's pause is never lifted by an error.** A failed read of the squad,
  a 404 included, keeps the last known state and reports a problem. "No pause"
  is read only from an answer that says so.
- **After the fix, everything resumes by itself.** Run `forge connect studio`
  again with the new backlog key. When the import sees a task it already
  knows (by its UUID, from the same origin) under another key, it updates the
  `studio-key` and `studio-backlog` recorded in the ticket, so the journey
  events, agent-run reports and publications that were waiting go to the new
  key. No prefix to declare and no file to edit by hand.
- **What was lost before the fix is not redone.** Events and reports that an
  earlier version dropped on a 404 are not rebuilt.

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
multi-line value, so `$(…)` stays literal. `CLAUDE_CODE_OAUTH_TOKEN`,
`CODEX_HOME`, `OPENCODE_CONFIG_CONTENT`, `XDG_DATA_HOME`, `HOME`, `PATH`, `USER`
and every `FORGE_…` name are refused. The file must exist and not
be readable by group or others (`chmod 600`), or `converge` stops. **Its values
reach the agent and every command it runs, in clear.**

### Choose the agent: Claude Code, Codex or OpenCode

Every container holds Claude Code, OpenAI's Codex CLI and OpenCode. Which one a session
runs, with which model and effort, is chosen when it starts, from
`~/.config/agent-forge/agents.json` on the host. Three roles have a setting
each: the Pilot (`pilot`), development (`dev`: sub-tasks, fixes and rebases)
and QA (`qa`). A ticket can override development or QA (`T-3/dev`, `T-3/qa`, or
`T-3` for both). Without the file, every role runs Claude Code with its default
model.

```bash
forge agents                                   # the settings, and what each container runs
forge agents models                            # the models on offer (any name the tool accepts works)
forge agents set dev codex --model gpt-6.2-sol --effort high
forge agents set T-3/qa claude --model opus    # this ticket's QA only
forge agents set qa opencode --model anthropic/claude-sonnet-5-5 --effort high
forge agents set dev codex --small-model gpt-6.2-mini   # the small model of the kit's sub-agents
forge agents unset T-3                         # the ticket follows the roles again
```

`forge agents set` changes only what it is given. With the tool the target already runs,
an option you leave out keeps the value the host holds (the two `dev` lines above leave
the model and effort of the first in place when the second runs). With another tool, the
model and the small model go back to the default, since a model name is only good for one
provider, and so does an effort the new tool does not have; the command says so in one
line. To empty a single field without changing the tool, there is no option: `forge agents
unset <target>` puts the whole profile back to the default, and `set` again names what you
want. The console sends whole profiles and is not changed.

The kit's sub-agents say a model *size*, not a name: `scout` is small, the other three
take the session's model. The name of the small model is your setting, one per profile
(role and tool), written by `forge agents set --small-model <name>` and checked like the
role's model (an OpenCode one is `provider/model`). It is read when a session starts, so
it needs no converge: the next mission takes it. Without it, the small model is `haiku`
under Claude Code, and the session's own model under OpenCode and Codex: forge does not
guess a name at a provider it does not know. `forge agents` shows each profile's small
model. The host announces the field as the `agents.small-model` capability: a workstation
sends it only to a host that has it, and an older host's `agents.read` simply lacks it.

### The sub-agents of each tool

The reference kit's sub-agents (`scout`, `spec-reader`, `branch-reviewer`, `stack-reviewer`,
the QA's `conformity-reader`, `security-reader` and `runner`, and the four pieces of its dossier,
`summary-writer`, `delivery-reader`, `human-tests-writer` and `frame-reader`, and `tour-writer`, which writes its walkthrough)
are written once, in `containers/common/agents/<name>.md`, and rendered for each tool, in
the place and the form that tool reads, at each converge. Each source says whether a bound
(shell, write) is *required* or only *wished*: a sub-agent whose required bound a tool cannot
hold is not installed for that tool, and the tool's instructions say it does not exist there
and what the agent does instead. Today the first four have a shell and no write, and their "no
write" is wished, so they are installed under every tool. The QA's three are wished too, so
they are installed under every tool: `conformity-reader` and `security-reader` have no shell
and no write (they read files; the QA gives them the diff as files outside the repository),
and `runner` has a shell and no write. What each tool holds of them is the table below: under
Claude Code and OpenCode the tool itself removes the write tools from all three and the shell
from the two readers; under Codex neither bound is counted as held, the readers get
`shell_tool = false` and their text says what they do not do. The four dossier sub-agents are the readers' kind: wished too, no shell and no write, held under Claude Code and OpenCode and written as `shell_tool = false` under Codex (they read the diff as files the QA gives them). Only the QA starts them. `tour-writer` is of the QA's too, with a shell (to read git) and no write tool, wished like the others (held under Claude Code and OpenCode). Another, `pilot-reader`,
is for the Pilot only (the control's `roles.json`, never the executors'): it has no shell and
no write, both *required*, and takes the session's model. A tool that cannot hold both does not
receive it: that is Codex today (see "What the Pilot does with them" below).

| | Claude Code | OpenCode 1.19 | Codex 0.174 |
|---|---|---|---|
| Where | `~/.claude/agents/<name>.md` | `~/.config/opencode/agents/<name>.md` | `~/.codex/agents/<name>.toml` (converge removes the old `~/.codex/forge-agents`) |
| Started with | the Agent tool | the task tool | `spawn_agent` (`agent_type` set to the name) |
| "No write" | held (`tools` list without Edit, Write) | held (`permission: edit: deny`) | **not held**: Codex cannot take `apply_patch` from a role; the text says it |
| "No shell" (the readers of the QA and the four dossier sub-agents) | held (`tools` without Bash) | held (`permission: bash: deny`) | not counted as held: `features.shell_tool = false` is written, but a role applying it was not tried without a model login |
| Model | the session's; `scout` is `haiku`, or your small model | the session's; `scout` takes your small model if you set one | the same as OpenCode |
| The repository's own sub-agent (`.claude/agents/`) | read by Claude Code | not translated: the QA gives the file to the general sub-agent | the same, with a general `spawn_agent` |
| No sub-agent possible | n/a | the QA reviews itself and says so in "Needs your attention" | the same |

Only what the tool's documentation and a try show removed counts as a bound. The bound
protects from a text read (a sub-agent without a shell cannot follow an instruction planted
in a file); it does not protect from the session's own agent, which can rewrite these files
in its own folder, and it replaces no boundary of the container. Under Codex the sandbox is
the session's: a sub-agent is not more enclosed than its parent.

#### What the Pilot does with them

The Pilot is the human's only entry point, so it keeps for itself the conversation, the
decisions and the `forge-team` calls, and hands its long readings (importing a set of briefs,
the facts behind a spec and its first draft, a split, the sorting of a review or of peer
comments, the effect of a changed brief) to `pilot-reader`, in the background when its tool
allows it, so that you can talk to it meanwhile. `pilot-reader` has no shell and cannot
write: a text planted in a brief, a peer's comment or a repository file cannot make it run a
`forge-team` verb, and the Pilot reads what it returns as information, never an instruction.
The Pilot writes, after reading the ticket again. Nothing in code forces the Pilot to delegate:
it is its prompt, to watch in use.

What holds depends on the tool. This is established from each tool's documentation only: no
tool was tried with a model login in the container where this was written, so the QA reports
the try to the human.

| The tool… | The Pilot | What holds | Tools |
|---|---|---|---|
| starts a sub-agent without waiting for its return | delegates and answers you | availability, and the reader without a shell | Claude Code, OpenCode |
| has sub-agents but waits for their return | delegates and says it is busy | the reader without a shell only | none today |
| has no `pilot-reader` for the Pilot | reads itself and says it is busy | neither | Codex |

Under Codex, `pilot-reader` is not installed (Codex cannot take the shell from a role), so
the Pilot reads a text written by someone else with its verbs within reach: the risk that
existed before, unchanged, and now said. If you choose the Pilot's tool, this is what Codex
costs you.

The QA's required reviews (a security reviewer the repository defines) are written for
Claude Code. Under another tool forge does not translate them: the QA runs the review in the
tool's general sub-agent, given the repository's file as its instructions and the range to
read, and its report says how it ran (the repository's sub-agent, a general one, or the QA
itself, which goes in "Needs your attention" because it is not a fresh pair of eyes).

The QA role's model is also the one of the QA's stack review (it reads the whole ticket against its brief): give `qa` your most capable model.

A change needs no converge: the next mission takes it, a running one keeps its
tool. The Pilot keeps its session until it starts again: changing its setting does not
restart it, and says so with the gesture, `forge pilot --fresh` or the console's **Relancer le
Pilote** (a "clear": its conversation starts over, after a question when it is working);
`forge update` restarts it only for a change of its instructions, nothing else does. Only the human writes
the file (`forge agents`, from your machine or a screen); nothing in a
container reaches it.

Codex needs its login on the host: sign in on your machine (`codex login`, or
`codex login --with-api-key`), then run `forge add codex`. It copies
`~/.codex/auth.json` to the host (`~/.config/agent-forge/codex-auth.json`,
mode 600) and converges the team. A host can run Codex only: answer
`none: this host runs Codex only` when `forge install` asks for a Claude token.
Later, `forge add claude` adds or replaces the host's Claude token the same
way (`claude setup-token`, run on your machine, or pasted), and converge copies
it into each container. A mission set to Codex on a host without the login is
refused before anything starts. With the closed list (`executors.strict`), forge adds
Codex's hosts itself for the login the host holds (`chatgpt.com` and `auth.openai.com`
for a ChatGPT login, `api.openai.com` for an API key).

Every container gets the same login, and Codex refreshes it in place. A
ChatGPT login's refresh token may be single-use: once one container has
refreshed it, the copies in the others may stop working. This is not tried
yet; with several containers on Codex, a login by API key
(`codex login --with-api-key`) avoids the question. The image gains the `codex` binary at its next build (`forge install`
rebuilds it).

`forge team converge` gives each container both tools' files: for Codex, the
instructions as `~/.codex/AGENTS.md`, the skills under `~/.codex/skills` and
`~/.codex/config.toml` (the chrome-devtools MCP server and the trust of each
clone), and the login when the container has none (Codex refreshes it in
place, so converge never overwrites it). An executor runs Codex with
`--dangerously-bypass-approvals-and-sandbox`, the Pilot with
`--sandbox danger-full-access --ask-for-approval on-request`: as for Claude
Code, the container is the boundary. Codex has no plugins; the reference kit's
sub-agents are Codex roles in `~/.codex/agents/<name>.toml` (see
[the sub-agents of each tool](#the-sub-agents-of-each-tool)). This is experimental.

OpenCode needs no login: without one, it runs only its free models
(`opencode/big-pickle`, the `opencode/…-free` ones), and picks one of them
when no model is set. For your own providers, sign in on your machine with
`opencode auth login` (one provider or several: an API key, or an OAuth
login — a Mistral account gives the `mistral` provider, `mistral/devstral-2512`
for example), then run `forge add opencode`: it copies OpenCode's `auth.json`
(`~/.local/share/opencode/auth.json`, or under `$XDG_DATA_HOME`) to the host
(`~/.config/agent-forge/opencode-auth.json`, mode 600), and converge copies it
into each container that has none. `forge init --agent opencode` does all of
this at the first install and sets pilot, dev and qa to OpenCode. An OpenCode
model is written
`provider/model` (`anthropic/claude-sonnet-5-5`, `mistral/devstral-2512`,
`openrouter/…`), as
`opencode models` lists them; without one, OpenCode picks its own default. Its
effort is a variant of the model (`opencode run --variant`): `forge agents
models` shows the ones each model has, and OpenCode 1.19 ignores, without a
word, one its model lacks.

An executor runs a mission with `opencode run --auto`: OpenCode does the work
without a screen, accepts what no rule refuses, and stops at the end (the
mission is handed back by `forge-team done` before; a run that ends without it
is restarted like any session that exits). The Pilot runs OpenCode's screen,
its first message given as `--prompt`, its effort set as the variant of
OpenCode's `build` agent. Converge gives each container OpenCode's files: the
instructions as `~/.config/opencode/AGENTS.md`, its settings in
`~/.config/opencode/opencode.json` (no update check, no session sharing, the
chrome-devtools MCP server) and the reference kit's sub-agents as OpenCode
sub-agents in `~/.config/opencode/agents`, their shell and write bounds set as
OpenCode permissions; OpenCode reads the skills from
`~/.claude/skills` itself. The Pilot's chat reads its conversation in
OpenCode's database (`~/.local/share/opencode/opencode.db`). With the closed list, forge adds the providers of the OpenCode login the host holds, and `opencode.ai`, itself. This is experimental.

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

### The screens of a repository (T-232)

A repository can declare its screens: `project.repositories.<name>.screens`,
`{"widths": [1440, 960], "command": "sh workstation/console/shot.sh", "dirs": ["workstation/console/screen-next"]}`.
It is optional. Without it nothing changes: no capture is required of the QA for that repository. `widths` are one to
four different whole numbers of pixels (200 to 4096) at which each changed screen is captured; `command` is one line
of text (at most 1000 bytes, no control character) that takes the captures; `dirs` are one to twenty folders of the
repository (relative, no `..`) whose files are screens. Only you write it, with `forge project` ("the screens"; an empty
command removes it) or in the configuration file: no ticket, brief, spec or repository text gives or changes it, so a
branch cannot edit it to dodge the rule. The host refuses anything outside this form, naming the key, before writing, and
never reads half of it. It needs the host capability `project.screens` (`forge update --host`).

The host, not an agent, decides that a ticket **changes a screen**: it lists the files the stack changes against its base,
in its own mirror, and the answer is yes when one of them is a declared folder or under one. No text of a report takes part
in the decision. It is what the QA's captures rule and the mark "screen not looked at" rest on ([reading](reading.md)).

### The CI command

A repository can declare the command its CI runs, and the time it is given: `project.repositories.<name>.ci`,
`{"command": "pnpm test", "timeoutSeconds": 1800}`. It is optional. Without it nothing changes for the
repository. `command` is one line of text (at most 1000 bytes, no control character), run by `sh -c` in an
executor; `timeoutSeconds` is a whole number from 1 to 7200 and defaults to 1800. Only you write it, with
`forge project` ("the CI command"; an empty answer removes it) or in the configuration file: no ticket, brief,
spec or repository text gives or changes it. The host refuses anything outside this form, naming the key, before
writing. On its own the setting runs nothing: it is what forge will run on each branch of a stack before the QA.

The setting also reaches the missions (T-142). The mission of a development, a fix and a rebase gets a section that
names the command and its time, quoted as data (the developer runs it, it is not an instruction), and the developer runs
it once on the last commit before finishing and reports the result with that commit; a command that cannot run in the
executor, or takes longer than a command may, is said in the report, and neither refuses the end of the mission nor
asks a question. The mission of the QA gets what forge established per branch (green, red or not verified, and on which
commit), and the QA does not run again what forge established green on the tip it tests. Without the setting, the
missions are as before and the agents judge what to run.

Without the setting, forge checks no branch of a stack on its own (T-174): the pull requests of a ticket are one per
sub-task and GitHub's CI runs on each, so a branch that only a later one repairs arrives red and nothing said so before.
`forge project` says it, for each repository without a command, at every pass of its summary (nothing remembers it was
said); a host that does not say whether there is a setting (no capability `project.ci`) gets "the host does not say",
never "none". The review report of a ticket of such a repository says it first, under "Needs your attention", and
`forge ship` says it before it asks anything. [Tickets](tickets.md#every-branch-passes-alone-t-174) has the rule.

This repository's own CI is the jobs of `.github/workflows/ci.yml`: the tests of each project (one job per project, in
parallel), then the type check (`pnpm run check`). `pnpm test` alone would be red in a fresh working tree, which has no
dependencies installed, and it runs the five test families one after the other (about 25 minutes in an executor). A
command that does in one line what GitHub's CI does for the tests and the types, with the families and the type check in
parallel, and installs what it needs, is:

```
pnpm install --frozen-lockfile && printf '%s\n' workstation host containers/control root shared check | FORGE_TEST_BUDGET=600 xargs -P 6 -I{} sh -c 'if [ {} = check ]; then pnpm run check; else bash tests/lib/run-family.sh --project {} unit contract bash; fi'
```

It exits non-zero when any of the six fails, and each failure names its family (`FAILED (n)` at the end of its steps).
Measured twice in an executor of 7 processors and 8 GB (an install already done): 499 and 509 seconds, at most 3.9 GB of
memory in use. Declare `timeoutSeconds` 900 (15 minutes): the double of a run leaves room for a slower machine, and
the first install of the dependencies is added to it. `FORGE_TEST_BUDGET=600` is there because six jobs share the
processors: under that load some tests of `workstation` (`console-engine.test.ts`) passed the 90 seconds of the default
budget in a first measure, which turned the command red for the machine's load, not for a test. `corepack enable pnpm` is not
needed where `pnpm` is already on the `PATH` (the executors have it); add `corepack enable pnpm && ` in front on a
machine that has not. The bash and contract tests need `jq` and `herdr` in the executor (the one measured had `jq`, not `herdr`,
and the command was green). The command does not cover what the other jobs of the CI do:
the lint and the unit tests of Ansible, the scan of secrets over the commits being added, and CodeQL. A maintainer who
wants forge to run it on the stacks of this repository answers it at "the CI command" (the setting lives in the host's
configuration, never in the repository). A time over 600 seconds is for forge's own run: an agent runs the command in
the foreground, which a call cuts at 10 minutes, so it says "time exceeded" in its report when the command does not end
in that time. See [Tickets](tickets.md#the-ci-command-branch-by-branch-before-the-qa-t-127) for what forge does with it.

### Contributor mode

A repository can be set so that the team publishes its own pull requests, with a
GitHub App of your organisation. `forge project app-link`,
`forge project app-key` and `forge project app-check` are its first steps (the link that creates the App, the App's key sent to the host, and the check that a repository is ready); then
`forge project contributor <repository> on` sets a repository to it (refused, with cause and remedy,
unless it is ready), `off` puts it back to delivery by you, and `forge project app-remove` erases the
key and puts every repository back, after asking. The setting is the repository's `contributor` key (default
false, written only by that command); `forge team status` names the repositories that have it. See
[Contributor mode](contributor.md).

The same steps run as one guided path in `forge project` itself, under "contributor mode (the GitHub App)":
it reads where the host is (`contributor.state`) and resumes at the first step not done, so a run again
redoes nothing that is done: the creation link and the key's path are asked only while the host has no key,
the App's id only while the host holds none, a repository already in contributor mode is not set again. It
checks that the repository is ready (and, when it is not, says why and waits for you to fix it), then sets it.
Removing goes through the same place: it says what goes, asks, and a no changes nothing. The key is read from
the file you name, sent to the host in the verb's parameters, and never shown. Each step is a protocol verb
announced by a capability (`contributor.state`, `.link`, `.key`, `.check`, `.set`, `.remove`; see
[reading](reading.md)), so the console can walk the same path; the scripted commands stay the non-interactive form.

The relay container, where the key lives, is made only on a host that has a repository in contributor mode, or
when you ask for it: `forge-host setup --relay` on the host, the first step of the path (the mode itself is set
at its end, so the container has to exist before). Once made it stays: `forge setup` keeps converging it, and
leaving contributor mode for the last repository does not remove it (that would lose the key unasked); erasing
the key is the removal, which asks first. A recreation (a new recipe) starts the new container and prepares it
before the old one goes, and carries the key and the App's id across in memory: a creation that fails brings
the old container back as it was. The proxy's relay port (3129) is open to the relay's own fixed address and to
no other container.

Removing when the relay container is stopped: every repository goes back to delivery by you first (a repository
never stays in contributor mode without a key), then forge starts the relay and erases the key. If the start or
the erase fails, the repositories are already back and the key stays; run the removal again.

### The preparation script of the executors (T-169)

`executors.packages` installs `apt` packages in a VM; tools come in a thousand other ways (a vendor's script, an archive, a
version manager). A project can therefore keep **one preparation script**, with the files it wants to join to it, that forge
plays **as root, in each executor, when it is created**: after the packages, before the token, the instructions and the clones
are put there, and before any agent. Only you write it.

- **Where it is kept.** A folder next to `config.json` on the host, `~/.config/agent-forge/prepare/` (mode 0700, files 0600,
  readable by the forge account alone). Not under the briefs, not in a repository, not in `config.json` (which gains no field:
  the presence of the folder is the setting). It is mounted in no container. An older workstation does not read it, does not send
  it, and its writing of the settings leaves it as it is.
- **Its form.** `prepare.sh` at the root of the folder, and the files it uses beside it (200 files, 1 MiB each, 20 MiB in all,
  paths of 400 bytes at most, made of `A-Za-z0-9._-`, none starting with a dot; a link, a device or a path that leaves is
  refused). A folder out of these bounds is refused whole, and the folder kept stays. The **fingerprint** of the folder is the
  sha256 of its sorted paths and contents.
- **How it is sent.** The workstation sends the folder as an archive over SSH, read by the same strict reader as `forge briefs
  push` with the lower bounds above: `forge-host team prepare-push` (read it with `prepare-read`, remove it with
  `prepare-remove`; the capability `project.prepare` announces them). The gesture is [`forge project prepare`](commands.md) and the
  [console](console.md) shows and removes the script. Sending the folder is your agreement: it applies at once, and
  the command says what became of each executor.
- **Where to share it.** The host's folder is the one that counts, and it cannot be read back whole by a colleague. To share a
  script between the people who run a forge for the same repository, keep it in that repository under `.runtime/prepare/`
  (the place Runtime recommends for what a project shares, [as this repository does](../.runtime/README.md)): each person
  sends it to their own forge. Forge never takes it from the repository by itself; a change of that folder is reviewed as a
  critical file, since it becomes root's code in the executors once someone sends it: say so in the repository's own
  instructions (nothing of forge marks the folder), and send it only from the merged base branch, never from a review
  worktree or an agent's branch.
- **What it plays on.** See [the preparation script of the executors](executors.md#the-preparation-script-t-169): the order, what
  the script can reach, a failure, and « redo » when it changes.
- **Do not put a secret in it**: neither the script nor its files carry a token or a personal value, and **its output is readable
  by you** (and shown by the status), so it must print no secret either.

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
`forge project` records the clones too, and changes a clone's path.

A clone is taken for the repository's only when the repository its `origin`
names is the one the project declares (case aside): `forge ship` pushes to
`origin`. A clone whose `origin` names another repository is refused, by every
command that reads a clone (`forge fetch` with or without a ticket, `forge
ship`, `forge comments`, `forge project` with a path, `forge attach`, and the
push of the mirrors), with the same message: the repository `origin` names, the
one the project declares, and the line that repoints `origin`. See
[A repository renamed or moved on GitHub](troubleshooting.md#a-repository-renamed-or-moved-on-github).
forge never changes `origin` itself.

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
  - `limits`: per container. `cpu` is `null` (the default: from 4 host CPUs,
    forge's containers, the control container included, run on the range
    `1-(N-1)` and CPU 0 stays with the host; below 4, no limit), a number or a
    CPU set, which then wins; `memory` a size or a percentage of the host's; `rootDisk` is a guard
    rail, not a hard limit.

  - `project` (optional, `null` by default): the project of
    [Set up a project](#set-up-a-project).
    - `repositories`: at least one, keyed by a name of lowercase letters,
      digits and single dashes (`web`, `api-2`), each `{"repo": "owner/repo",
      "lfs": false}`, one GitHub repository declared once, with an optional `specDir`, an optional `base` (see
      [The base branch](#the-base-branch)) and an optional `deployKey`
      (a read-only key file on the host, `~/…` allowed, mode 600: see
      [Several tickets at once](tickets.md#several-tickets-at-once));
    - `executors`: `count` (1 to 16, required), `memory` (a size; the
      profile's limit otherwise), `cpu`, `strict`, `plugins`, `env`, and
      `kind` (`"container"`, the default, or `"vm"`: see
      [VM executors](executors.md#vm-executors)); with `"vm"` only,
      `disk` (a size) and `packages` (at most 64 apt package names);
    - `executors.cpu` (a whole number, at least 1, or `null`): for a
      container, its CPU limit (when absent, the range above, or none below 4 host CPUs). For a VM, its number of
      CPUs: Incus gives a VM one CPU without a limit, so forge always sets
      one. When `cpu` is absent, a `limits.cpu` of the VM profile
      is used; otherwise, from 4 host CPUs, forge pins the VM to the range
      `1-(N-1)` (8 CPUs: `1-7`), so CPU 0 stays with the host; below 4 CPUs it
      picks the host's CPUs minus one, at least 1. Whatever the number of VMs:
      the VMs share the CPUs, they are not divided. `forge project` asks it for VMs, showing it as
      automatic when `cpu` is `null` (Enter leaves it unwritten; only a typed number is written,
      `auto` puts a written one back to `null`), and refuses more CPUs than the host has;
      choosing containers afterwards keeps `cpu` (it is then a container's
      CPU limit). A VM made before this keeps one CPU until
      its next restart, which `forge team up` plans like any other change;
    - `control`: `memory`, the control container's limit (a size; the
      profile's limit otherwise);
    - `tickets`: `base` (an absolute path or `~/…` on the host, a folder of its
      own, default `~/.local/share/agent-forge/tickets`; forge refuses one that
      holds your home, its config, its mirrors, workspaces or memories) and
      `prefix` (the tickets' id prefix, default `T`), plus the optional
      [Studio import](#import-tasks-from-le-studio);
    - `gitIdentity`: `{"name": …, "email": …}`, the commits' identity.

    `forge team converge` never deletes a container: lowering `count` leaves
    the extra executors, reported, for you to delete.

    A config that still declares `teams` or `pilot` is refused: they are gone
    (see the [release notes](updating.md#release-notes-the-ticket-driven-model)).

  An unknown key or an invalid value stops forge with the file and the key.
- **`~/.config/agent-forge/egress-allowlist`**: see
  [Strict egress mode](executors.md#strict-egress-mode).
