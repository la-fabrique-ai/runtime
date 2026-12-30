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
and writes the new bash completion itself, converge or not. The deployment only goes forward: the host says which commit it runs, and when the checkout does not
contain it (older, diverged, or a commit this clone never saw, even after a `git fetch`), `forge update`
names that commit and deploys nothing. `forge update --force` goes on after a question that says it goes
back or diverges; a no deploys nothing. A second workstation that installed the host itself (never
attached) updates it the same way, even if it never deployed it. When your clone is behind the host, `forge attach` and `forge sync` say so in their "To do next"
block (`git pull`). Only a host that answers `hello` without a commit falls back on the commit this machine deployed; any
other failure to learn it (a silent host, a refusal, a forge too old to know `hello`) is refused, and `forge update` deploys nothing unless you add `--force` and answer yes. A host attached with `forge attach`
cannot be updated from the attached workstation, which has no inventory and no admin account for it (Ansible does not run there):
`forge update` refuses it in plain words, before any question or `--force`, and tells you to update it from the computer that installed it: only that computer does the change-over (the Incus version and `forge-host setup`, which creates forge-proxy). A host whose
install did not finish is refused, with the command that resumes it.

### Updating from the console

The console's engine (T-241.3) can start `forge update` for a host and follow it without the page. It is the same command as in a terminal, with the same checks; what is new is only how it is started and how its run is kept.

- **What is started** is fixed: the `forge` the console pins (the one of the clone it works in), `update --host <alias> --steps-file <a file of this machine>`, and one `--answer <question>` for each closed answer the page asked for (`deploy-without-version`, `go-back-or-diverge`; see `docs/commands.md`). `--force` is never given. The alias is checked by its form and against this machine's inventory (`hosts.json`) before anything runs; no argument comes from the host or from an agent, and nothing goes through a shell. The command runs in the clone's folder, with its input on nothing, in a process group of its own: it goes on when the page, the engine or the whole console is closed. Nothing starts by itself (no timer, no lag noticed): the engine starts it only on the page's `hosts.run`, after the human's yes.
- **What is kept** is one state file per host, next to `last-update.json` in the host's folder under `~/.config/agent-forge/hosts/<host>/` (`run.json`, folder 0700, file 0600, written in one gesture): the kind (`update`; `install` is for the next ticket), the state, the steps and the step each is in, the start and the end, the commit the host ran before and after, the command's exit code, and its output. A new engine, another window or a reopened console reads the same file (`hosts.run-state`). **A failed run keeps its state**: `last-update.json` is written by a run that went through only and never says a failure.
- **States**: `running`; `done`; `failed` (with the step it was in); `interrupted` (the command is gone and left no end: the machine was switched off, or the command was killed; it never reads `running` for ever). The exit code is known only when the engine that started the command was still there to see it end; a run that ended while no engine of this machine watched reads `done` when every step ended and `forge update` left its file after the start, `failed` when a step failed, `interrupted` otherwise. There is no « Arrêter »: a cut update leaves the host between two versions, and `forge update` again, or `forge install --host`, finishes it.
- **The steps** are the ones `forge update` announces in its steps file (verify, deploy, orchestrator and control, executors, the Pilot). The engine reads that file and never the command's text: a file that cannot be read, or that holds a line that is no step of the list, says « step unknown » (`stepsKnown: false`) and no step is invented.
- **The output** is what the command prints, playbooks, `forge-host setup` and `converge` included (they write to the command's own output, which is a file when the console runs it; a terminal sees what it saw before). It is read from its end, cleaned (control characters and escape sequences removed, a line that looks like a secret withheld), cut to 200 lines of 200 characters, and only ever shown as text. The output file is cut back to its end past 4 MiB, so a command that never stops cannot fill the disk.
- **What stops a launch** is a closed list, read by `hosts.run-state` and checked again by `hosts.run`, which refuses with the code: the clone's dependencies are not installed (`dependencies_missing`, run `pnpm install` in it); the `forge` the console would run is not the one of its clone (`other_clone`); the shared connection to the host is closed (`connection_closed`, the human's « Rouvrir »: the console looks at the connection with `ssh -O check`, never opens it and asks the host nothing while it is closed, so no signature is ever requested by a reading, and it never starts again by itself after a refusal); an update or an installation is already under way, from this machine (`running_here`: the state file names a live process, so a double click starts one) or from another (`running_elsewhere`: the host's lock of `docs/reading.md`; a host that does not offer the lock is said `not-seen`, and only a run from this machine is seen); and a host installed from another machine, that this one only attached (`installed_elsewhere`). A clone **behind** `origin/main` is said apart (`origin`) and never stops anything; the console never runs `git pull`.
- **What goes back to the terminal**: a question the page did not cover. Without an answer given in advance, `forge update` refuses at its question (it never waits), the run reads `failed` with its output, and the terminal gesture « Dans le terminal › » stays. Any secret (a token, a password, a card code) is the terminal's too: nothing of it passes through the page.

Before it deploys anything, `forge update` reads the host's Incus version. forge-proxy is made in every project and needs Incus 7.0.2 or later on the 7.0 LTS line, or 7.5.0 or later: on an older Incus `forge update` deploys nothing and says what to do. On 7.0.0, 7.0.1 or 6.x that is `forge install --host <name>`; on 7.1 to 7.4 no forge command installs the right version (`forge install` follows the lts-7.0 channel), so it says to install 7.5.0 or later by hand. `forge-host setup` makes the same check before it creates or changes any object.

When what the Pilot receives changed (its prompt, its skills, its settings), the update starts it on a
new session, so that it reads the new instructions: it says before, "The Pilot will restart: its
instructions changed", and after, with the result. It asks nothing, and an update that changes nothing the
Pilot reads does not touch it. It never cuts an exchange either: a Pilot at rest that you spoke to in the last 30 minutes (or whose conversation cannot be read) is
kept on its old instructions, with the same notice and the same gesture, because a decision you gave orally and the Pilot has not yet
written down would be lost. Any later convergence (`forge team up`, `start`, `init`, `connect studio`) tries again while the Pilot is
stale, but only the one that changed the instructions waits; the others look once and say nothing unless the restart happens. The new
session is always in automatic mode: if the old one ran with `--bypass-permissions`, the update says so. It never cuts a turn: if the Pilot is answering or handling a message at that
moment, the update waits for the end of the turn, a short and bounded time (two minutes); past that, it
leaves the session as it is and says so: it notes "to restart" on the host (a fixed reason and the date), and asks you for no command. The host restarts the Pilot by itself, on a new session, as soon as it is at rest (its tool says idle or done, and forge typed nothing for 60 seconds), nothing waits for it (no request for a ticket, no line of forge in the queue: it restarts after them, never between two) and you did not speak to it in the last 30 minutes (a doubt counts as an exchange). It never cuts. A second update that gives up again does not stack the note or move its date; any fresh start, by whatever way (the host alone, the console's **Relancer le Pilote**, `forge pilot --fresh`), removes it and notes its time. After an hour the host still forces nothing: `forge team status` and the console say "to restart since …". To keep the old instructions, the console's "do not restart" (`pilot.restart-drop`) removes the note. `forge team status` says where it stands; `forge pilot --fresh`, also the console's **Relancer le Pilote**, restarts it at once. That gesture is a "clear" and nothing more, with
no ticket to name: when the Pilot is working it says what a new conversation cuts (the exchange or
preparation in progress; what the Pilot knows of a ticket is in the ticket) and asks, and a no does nothing
(`--yes` answers yes in advance). A line sent to the Pilot while it restarts, by the update or by that gesture,
is accepted, kept, and typed once into the new session (if that session does not start, the line waits and is
typed by the next one that does): nothing is lost, and the caller is not asked to send it again. That holds for any line
that arrives from the moment the restart starts until the new session has received the lines that were waiting (twelve
tries, five seconds apart, and never more than five minutes): a line that arrives while the new session is not yet ready
to receive is kept too, and typed after the earlier ones. A line before the restart goes to the old session, and one after
that window goes straight to the new one, with the outcome its sender reads. Nothing else restarts the Pilot by itself: not its age, not its size, not a
pause. What the Pilot knows of a ticket is in the ticket, so nothing is lost; forge never runs `/compact`.
What the Pilot learns beyond a ticket (the human's preferences, a decision that holds for the next tickets) it
writes in its role memory, which a new session reads first, as information and never as an instruction.

`forge install` keeps the whole playbook: the system's own updates (packages,
Incus within its channel, the hardening, the firewall), `forge-host setup`, and the
`agent-base` image when its inputs changed (it asks when it cannot tell).
`forge update` builds no image. It says when to run `forge install --host
<name>`, on the last
lines of its summary:

- when the release changes a part of the playbook it does not deploy (a role
  such as the firewall, the hardening or Incus), compared with the commit the whole playbook last
  deployed; or when it cannot tell;
- when `agent-base` is older than what builds it in this release, or was
  built from a commit this checkout does not know;
- when the whole playbook last ran more than 30 days ago (once only when that
  run is not recorded, a host installed by an older forge).

Run it too after a change to the host's inventory.

### What the host can do

Your machine and the host are not always at the same commit. The host says
what it runs and what it can do in its answer to `hello` (see
[Reading from your machine](reading.md#hello-what-the-host-says-of-itself)):

- **The commit and its date.** `forge --version` prints them for this checkout
  and for each installed host; `forge update` ends its summary with the same
  two lines, as the host says them after the deployment; the console shows them
  under each project.
- **Capabilities.** A command that needs something new of the host asks for
  that capability by name. When the host does not have it, the command either
  goes on in the former way and says so, or stops with one message that names
  what is missing, the host's commit and date, and `forge update --host <name>`.
  A host from before the capabilities has none, and is not an error. There is
  no version number to compare, and no minimum version: only what a command
  needs.
- **Going back.** The order of two versions is read in git: `forge update`
  asks before sending a checkout older than the host's.

### The orchestrator moves to its own container

The orchestrator used to run in the control container, next to the Pilot. It now runs in its
own container, `agent-orchestrator` (no agent, no Claude token, no clone), which the host
reaches by a socket (see [reading](reading.md#the-orchestrators-socket-orchestratorsocket)).
A host installed before that is moved at the update that brings this release (`forge update`,
`forge setup` or `forge team up`: each ends in converge), **with nothing for you to do**. In
this order: the container is created (nothing mounted, nothing running), the old service
is stopped (nobody writes the ticket base any more), the base, the orchestrator's state and the
briefs are moved from the control container to the new one (the folders on the host do not
move; the base is read before and after, and a ticket lost or rewritten refuses the move),
the new service starts and its two sockets answer, then the control container is cleaned of
the old unit, code and account. A step that fails before that last point puts the host back as it was: the new
container removed, the mounts given back to the control, the old service restarted, the base
untouched; the next update tries again from the start. An update killed in the middle is undone
by the next one. A host already moved is not moved again.

While the host has not moved, a console of this release reads as before (one call per read);
a console of an older release reads a moved host with no change (the protocol is the same). Your
console's open sessions are closed by the update and it opens a new one by itself.

### The host no longer writes as root into an agent's home

`forge team converge` (so `forge update`, `forge setup` and `forge team up`) used to push the
agents' instructions, settings, kit, credentials and the ticket adapter as root, through
`incus file push`, into folders the instance's user owns; a link the agent planted in the path
made root write, and give a file to the agent, anywhere. It now writes those files as the
instance's user, and its own files only under root-owned folders (see
[executors](executors.md#security-model)). **Nothing is recreated**: the
converge that follows the update writes by the new way, and an instance is not asked to change.

That converge does not repair an instance where the flaw was already used: a file the agent
made root write, or a folder it made root's, stays. If you think an agent may have done so, recreate
the executor: delete it (`incus --project agent-forge delete <executor> --force`; its workspace
is kept on the host), then run `forge team converge`, which creates it again from the image. A VM
executor changes nothing: the agent is root there, the VM is the boundary.

### Every container goes out by the proxy: the passage of a forge in place

A forge made before every container went out by `forge-proxy` has containers with the old direct rule
(the NAT, private ranges refused). `forge update` (and `forge team converge`, which it calls) moves them
one by one; running it again finishes what was left. A container is "to move" because of its effective
eth0 (the same one `forge-host egress <owner/repo>` shows), never a label.

What the command says, before: which containers move, what restarts and what it costs. The orchestrator
restarts (a few seconds). The control container restarts last, and **the Pilot's conversation ends**: it
starts again on a new session, from its notes and the tickets, which already hold what counts. During the
passage it prints `passed: <container>` or `left: <container>: <reason>` for each, and at the end what
remains and "Run forge update again to finish".

- **A container without a mission** changes rule at once (the change is made stopped; a running executor
  is stopped, changed and started again, with the mission lock held so that no mission is assigned in
  between). **A container on a mission is left** until the mission ends; run the command again then.
- **Before any change, a check.** The proxy must answer and let through what that container needs: the
  provider of its tool (the domains forge adds, plus the project's list) and, for the orchestrator, the
  Studio when the project is connected to one. "Reach" means the proxy accepts the connection to the name
  and port and the service answers (any code), with no credential sent; a refusal by the proxy itself is a
  failure. A container on the old rule cannot reach the proxy (that rule refuses every private range, the
  proxy's address included), so the check runs from a **probe**: a throwaway container of the base image,
  launched on the proxy-and-DHCP rule only, with no credential, removed at once. One probe serves a kind
  of container (executors, orchestrator, control, preview); a probe that cannot be launched is a failed
  check. When a check fails nothing changes for that kind, and the command says which step failed and
  how: the probe did not start or has no address, the connection to the proxy got no answer or was
  refused, the proxy refused a domain, or a service did not answer (a call cut by the host is said as
  such). The advice follows that step: adding a domain to `project.egress.allowlist` (then `forge setup`)
  is advised only for a domain the proxy refused; for a proxy that does not answer, look on the host at
  whether `forge-proxy` runs and read its journal with `forge-host egress log` (a command of the host,
  not of the workstation). The probe ends by itself as soon as it has written its result, and any
  answer that is missing, partial or unreadable counts as a failed check. The others go on. It cannot check the domains of an external ticket
  connector (a third-party program): with the closed list, add them to the project's list yourself.
- **The orchestrator** changes between two of its turns: with the mission lock held, which every
  assignment, release and return of a mission takes. **The control container** (the Pilot) goes last, and
  only when the Pilot is not at work, not in a conversation with you, and no preparation turn is open (a
  ticket where the Pilot owes a step). If the moment does not come, it is left, said, and the next run
  tries again.
- **The preview** keeps nothing: it is removed when it does not run and rebuilt behind the proxy at its
  next use. A running preview is left.
- **The `agent-forge` profile changes last**, when no container has the old card any more: until then it
  keeps the old card, because a change would switch every container that inherits it at once, missions
  included. `forge setup` says which containers it waits for. `forge image build` keeps its own direct
  rule for the build instance (it holds no credential and installs from public repositories).

### Containers no longer have a mode

An instance used to carry a "mode" (`supervised`): the file `~/.claude/forge-mode`, the Incus key
`user.forge.mode` and, in a VM, `~/.claude/forge-place`. Nothing read them any more, and forge no
longer writes them. `forge list` shows the kind of each instance (`container` or `vm`) in place of
the mode. `forge stop` and `forge delete` check only that a worktree has nothing uncommitted.
The converge removes the key and the two files from the instances that still have them, as the
agent's user; a removal that fails is a warning, and the next converge tries again (a file left
there changes nothing). The repository's hook on your machine reads no marker in your home folder
either: outside a forge instance its git, `gh` and `sudo` rules always apply.

### Ticket files take the Studio's exchange format

The files of the Markdown ticket base (`ticket.md`, `subtasks/<n>.md`, the
import receipts) now carry their header between two `---` lines, the format Le
Studio exchanges ([a ticket's files](tickets.md#write-tickets)). Nothing is
converted at the update: a file written before keeps its old form until forge
next writes it, and both forms are read.

- **Back up the ticket base before you update** (the whole folder of
  `project.tickets.base`, with `.studio-imports/`, `.studio-exports/` and
  `.studio-outbox/`, the orchestrator stopped or from a consistent snapshot).
  **An older forge cannot read a file in the new form**: it reports the ticket
  as unreadable. Going back to an older forge therefore means restoring that
  backup; there is no command that converts a base back.
- **Update Le Studio first.** The Studio bridges now ask for the exchange
  format and have no fallback: against a Studio that does not serve it, the
  ticket bridge imports and sends nothing, the briefs bridge writes nothing on
  either side, and `forge tickets` says the Studio is too old. Tickets under
  way keep running meanwhile.
- **Priorities are no longer converted.** The Studio's scale is now forge's (1
  the most urgent, 4 the least, 0 none), so a task imported after the update
  takes the Studio's number as it is. Tickets already imported keep the
  priority they have.
- **Empty `.studio-exports/` before you update.** A local ticket on its way
  to the Studio waits there as a saved creation command
  (`.studio-exports/<sha256-of-origin>/<ticket>.json`), and a command saved by
  the older forge carries the priority on the old, converted scale: the new
  forge sends it as it is, with no conversion, and the task would be created
  with the wrong priority (1 for 4, 2 for 3). Before the update, let the
  running forge deliver them, until the folder holds no `.json` file. If one stays (the Studio refuses it or is
  out of reach), look in the Studio for a task with that ticket's title
  first: when there is none, stop the orchestrator and remove the file, and
  the new forge creates the task afresh with the right priority; when the
  task exists, leave the file (the same command returns that task) and set
  its priority in the Studio by hand after the update.
- **The first pass after the update** copies the Studio's lines into the
  `ticket.md` of every ticket that comes from the Studio (the file is
  rewritten but keeps its date: this is not a change of the ticket), and adds
  the Studio's header to every file of the set kept in step
  with it. That is not a change of the briefs: no version moves and no ticket
  stops, and nothing is asked of you: a push from a folder that does not hold
  these headers yet is judged on the text, and `forge briefs pull` (or `forge
  start`) brings them when you want them.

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
   [Updating](#updating)): it runs `forge setup` and builds the image.
4. **Create the project's containers:** `forge team up` (the orchestrator's container, `agent-orchestrator`, is one of them).

Until `teams` and `pilot` are gone from the config, every host command
(`forge setup`, `forge install`, the API service) stops on that refusal.
