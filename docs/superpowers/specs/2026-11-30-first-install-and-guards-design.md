# A first install that works, and a forge that says why it is stuck — design

Follows the ticket-driven forge, the briefs and the conflicts designs.
Decisions are numbered after theirs.

## 1. Intent

A colleague installs the forge for the first time and gets to a first ticket
being developed, without reading a thousand lines of README, without writing
JSON on a server, and without a session on the host to find out why nothing
moves.

The model of this document is one real first install (2026-11-30). What went
wrong, in order:

1. The tools to install were found one at a time, from three sources, some only
   at first use (`gh` at the first ship, `hc` at the first `forge team up`).
2. The local VM came with 6 GiB, written in the template; the team's containers
   did not fit, and the VM was resized by hand and the team cut to one executor.
3. The project was a JSON file written by hand on the host.
4. The first ticket was nearly written as a file over SSH, as the README says.
5. The repository was new and empty. The Pilot created tickets and a stack on
   `main`, which did not exist; every assign failed with a git message
   (`invalid reference: origin/main`), retried every five minutes, visible only
   in the orchestrator's journal inside the control container.
6. `forge` was not on the host's path where the diagnostic commands expected
   it, and an SSH key had left the agent.
7. Every update of the host replayed the whole playbook, needed a second
   command the documentation does not name, and ended in a terminal interface
   nobody uses any more.

## 2. Decisions made by the maintainer (2026-11-30)

53. **One guided command, `forge init`**, takes a newcomer from nothing to a
    first ticket. Each of its steps is also a command of its own.
54. **The guide lists every prerequisite first**: everything needed up to
    shipping, not only what the next step needs.
55. **The guide asks whether the machine is local or remote.**
56. **The guide asks for a size**, from which the VM, the containers and the
    number of executors follow.
57. **The project is set up by a guide**, from the human's machine, not by a
    JSON file written on the host.
58. **`forge update` updates a host** without replaying the whole playbook.
59. **The terminal interface (herdr TUI) goes**: `forge install` opens
    nothing, and `forge open` is removed.
60. **A command run without its ticket, or outside the right clone, helps**
    instead of failing on its usage.
62. **The working clone of each repository is in the local configuration**:
    a command no longer depends on the directory it is run from.
63. **A repository must exist and hold a first commit: the human does it.**
    The guide says so and checks; it creates no repository and pushes nothing.
64. **`forge remove` uninstalls a machine; `forge destroy` uninstalls the
    forge from the human's computer**: it offers to remove every machine, then
    removes everything forge put on that computer.
72. **By default, a team is one executor and the control container.** More
    executors are a choice the human makes.
65. **Sizes have a minimum, and the human confirms the containers' sizes.** A
    small project runs with smaller executors than the size offered.
68. **The Pilot introduces itself at the first meeting**: it says hello,
    explains the flow (brief, ticket, spec, split, development, QA, review,
    shipping), says that steps can be skipped, and can launch a task directly.
69. **The README is short and makes one want to try**; how the forge works
    moves to pages of their own, for whoever digs.
71. **The help shows only the commands of the machine one is on.** Today
    `forge --help` lists the host's commands first, on the human's machine
    too, and the ones forge itself calls among them.
70. **The human can fast-forward all or part of a ticket's preparation**: the
    Pilot asks what the human leaves it to decide.
66. **The guide's last step asks what the human wants to build.** The answer
    is the brief, which can also be written with the Pilot. A command line for
    a demo comes later.
67. **Where the briefs live is asked**: a folder of the working repository, or
    a folder of its own.
61. Order of delivery: the guards first, then `forge update` and the TUI, then
    `forge init`.

## 3. Calls made while writing (to check)

- **Missing tools: the guide lists them all, then offers to install what
  Homebrew can install, after a yes.** It never runs anything that needs
  `sudo` (on Ubuntu it prints the commands). For what no package manager does
  (Herdr App, the SSH key in the agent, `gh auth login`), it says what to do,
  waits, and checks again without being run again. This relaxes "forge install
  never installs anything on your machine" to "nothing is installed without a
  yes".
- **The size starts from the machine**, not from the team: the guide reads the
  machine's memory and CPUs and offers two or three lines to pick from.
- **The repository's base branch is its default branch**, read when the
  repository is declared, never assumed to be `main`.
- **The control container gets a memory limit of its own**
  (`project.control.memory`), so that a size can be chosen for it.

## 4. Goals, non-goals, anti-goals

Goals: a first install in one sitting, with one command to type; every stop
says what to do next with a command that can be pasted as it is; a stuck
ticket says why, from the human's machine.

Non-goals: screens in Herdr App (they will sit on the same checks, through the
JSON forms); several hosts set up at once; a ticket over several repositories.

Anti-goals: a guide that hides a failure to keep going; a guide that installs
or pushes without asking; a second source of truth beside the host's
configuration.

## 5. Approaches

1. **One command that chains the steps, `forge init`** (chosen). It resumes
   where it stopped. Each step is a command the experienced human keeps using
   directly, and each can say its state as JSON.
2. **Separate guided commands**, each ending on "next: …". Less code, but it is
   what exists today: one must know where to start, and the thread is lost at
   the first error.
3. **The guide as screens of Herdr App.** Probably where it ends up, but it
   depends on the console under way, and needs the same checks underneath.

## 6. Design

### 6.1 Part 1: the guards

**The base branch.** `project.repositories.<name>.base`, optional. When
missing, the host asks the remote for its default branch
(`git ls-remote --symref`, the mirror's own `HEAD` is set once at the clone and
never follows) at converge and at each refresh, keeps it beside the mirror,
and uses it. The channel's `create-tickets` no longer falls back to `main`: a
ticket without a base gets its repository's. A ticket keeps the base it was
created with: nothing is migrated, and a ticket whose base is gone is refused
as below.

**An empty repository.** A mirror with no branch is said as such by
`forge team converge`, `forge team sync` and `forge project`:
`<name> (<owner/repo>) has no commit yet: push a first commit, then forge team
sync <name>`. Nothing else stops: the other repositories converge.

**No stack on a base that is not there.** `create-stack` and `create-tickets`
ask the host whether the base branch is in the origin mirror, and refuse with
the same sentence. The host's `assign` says it too, in place of git's message.

**A stuck ticket says why.** The orchestrator's problems are plain strings
today, and its waiting times are kept per sub-task, in memory. They become
structured (`{ ticket, subtask, text, retryAt }`, the ticket and the sub-task
null for a problem that names neither), and those of a ticket are
attached to it in `forge team tickets-read`: each ticket line gains
`problems: [{ "text", "retryAt": <ISO date or null> }]`. `forge tickets` prints
them under the ticket, with `next try in <n> min`. `forge team status` keeps
its `PROBLEMS` section.

**`forge retry <ticket>`**, on the human's machine, through the reserved
channel: the orchestrator forgets its waiting times for that ticket's
sub-tasks and its QA, and tries at its next turn.

**Messages carry the real command.** Every message that tells the human to run
something names the repository, the ticket and the host it is about.

**Commands that help when a piece is missing** (decision 60):
- `forge ship`, `forge comments`, `forge pilot`, `forge ticket` and
  `forge cancel` without a ticket (`forge fetch` without one keeps fetching
  every branch, as today): at a terminal, a menu of the tickets the
  command applies to (for `ship`, those in `human-review`), the only one
  offered directly; without a terminal, the usage, with those tickets listed.
- `forge ship`, `forge fetch` and `forge comments` no longer depend on where
  they are run (decision 62): the configuration of the human's machine holds,
  per host and per repository, the path of the working clone. `forge project`
  asks for it when a repository is declared (the current directory offered
  when it is a clone of that repository; otherwise a path, or the offer to
  clone it), and `forge project` changes it later. The commands always work in
  that clone, and say which. A repository with no path yet: the command takes
  the current directory when it is a clone of that repository, records it and
  says so; otherwise it says which repository it needs and the command that
  sets its path. A configured path that is no longer a clone of that repository
  is an error naming the path and that same command, never a silent fallback.

### 6.2 Part 2: `forge update`, and no terminal interface

**`forge update [--host <name>]`**, on the human's machine: deploys the
checkout's forge on the host and nothing else of the playbook, runs
`forge setup`, then does what `forge team up` does. It says when the Pilot's
instructions changed (`forge pilot <ticket> --fresh`), refuses a host whose
install is not finished (`forge install` resumes it), and warns when the whole
playbook last ran more than 30 days ago (the system's own updates come with
it). `forge install` keeps the whole playbook.

**`forge remove [--host <name>]`** (decision 64), on the human's machine,
uninstalls a machine: for a local host, the Lima VM is deleted; for any host,
its record, its inventory, its SSH alias, its known-hosts entry and its
machines in Herdr App are removed from this machine. It shows what it will
delete and asks. It refuses while work was handed back and not fetched, and
says which tickets. A remote machine itself is left as it is: what forge
installed on it is listed, not undone.

**`forge destroy`** uninstalls the forge from the human's computer. It lists
the machines and offers to remove each as `forge remove` does (the same check,
the same question per machine), then removes what forge itself put on this
computer: its configuration and data folders, its SSH file and the `Include`
line it added, its known-hosts file, the `~/.local/bin/forge` link, and the
forge mod of Herdr App. It shows the whole list and asks once more before
deleting. It does not uninstall the tools (Lima, Ansible, `gh`…): it names
them. The checkout it runs from stays, and it says so.

**The terminal interface goes.** `forge install` ends on its summary and one
line saying what comes next. `forge open` is removed, and herdr leaves the
prerequisites of the human's machine. What still depends on herdr on the host
is listed by the builder before anything is removed from the playbook; the
playbook is not changed in this part.

**The help by machine** (decision 71). On the human's machine, the help lists
the laptop's commands, grouped by moment (start, work, ship, machines); on the
host, the commands a human runs there. The host's commands and the ones forge
calls itself are two other lists (`forge help host`, `forge help internal`).
A host command typed on the human's machine says where it runs and what does
it from here.

**A question answered no is not asked again** by `forge install` (the link, the
telemetry, the layout); the summary says how to come back to it.

### 6.3 Part 3: `forge init`

One command, resumable, whose state is the state of what it sets up (the
tools present, the host recorded, the project on the host): run again, it
skips what is done and says so. In order:

1. **Prerequisites.** One table of everything, present or missing, with the
   version when one is required: git, ssh and a key GitHub accepts loaded in
   the agent, Lima (local) or the remote's address (remote), Ansible, Herdr App
   and its `hc`, `gh` logged in, `gh-stack` (optional, said as such), `claude`.
   Then, for what is missing, the offer of §3.
2. **The machine.** Local (a VM on this machine) or remote (an address, an
   admin account, its exposure). The questions `forge install` asks today come
   here; the flags stay for who knows them.
3. **The size.** The guide reads the memory and the CPUs (this machine's for a
   local VM, the host's for a remote) and offers lines such as
   `2 executors: a VM of 12 GiB, 4 GiB each` and
   `4 executors: a VM of 20 GiB, 4 GiB each`, never more than the machine can
   give with room left for itself. The first line, offered by default, is one
   executor (decision 72); the others are what the machine can hold beyond.
   The lines are built with 4 GiB per
   executor, the size offered. The human then confirms the size of the
   containers or changes it, down to a minimum of 2 GiB per executor
   (decision 65): the guide says that a small project runs in less, and that
   an executor too small for its project has its work killed mid-mission. A
   machine that cannot hold one executor at the minimum is told so before
   anything is created. The choice sets the Lima VM's memory and
   CPUs, `project.executors.count`, `project.executors.memory`, and a new
   optional key, `project.control.memory` (today the control container takes
   the profile's limit, shared by every container). The choice is not kept
   anywhere of its own: the project step, two steps later, derives the same
   line from the memory of the VM or of the host, and shows it. The figures per executor and for the control
   container are constants in one place, to be measured on a real host before
   release (starting values: 4 GiB offered and 2 GiB at least per executor,
   2 GiB for the control container). One measure backs them, on a real host
   after two days of small tickets with QA in a browser, containers without a
   tight limit: a peak of 1.54 GiB for the control container, 2.36 GiB for the
   executor that did the work (file cache included, which a limit reclaims),
   0.79 GiB for an executor that never worked. A larger project needs its own
   measure. An existing VM that is too small is resized after a yes (it is
   stopped and started).
4. **The install**, as `forge install` does it.
5. **The project** (`forge project`, also a command of its own):
   - the repositories: the one of the current clone offered first, then
     "another?"; the short name derived from the repository's, shown, editable;
     for each, the guide checks that the host can read it and reads its
     default branch;
   - a repository that does not exist, or that has no commit (decision 63):
     the guide says so, shows the commands that create it and push a first
     commit, waits for the human to do it, and checks again. It runs none of
     them;
   - where the briefs live (decision 67): a folder of the working clone (a
     path inside it, `docs/briefs` offered), or a folder of its own (a path).
     It is kept in the local configuration with the set's name, so that
     `forge briefs push` and `forge briefs pull` need no argument;
   - how each repository is refreshed: from this machine, or by a deploy key,
     in which case the key is created on the host, its public half and the
     address of the repository's deploy-keys page are shown, and the guide
     waits for the human to say it is added, then checks by fetching;
   - a summary, then the write: the host validates the whole configuration
     before replacing the old one, which it keeps as a copy, and keeps the keys
     the guide does not know (the adapter, `specDir`, plugins, `env`).
   With a project already there, `forge project` shows it and offers to add a
   repository, change the size or change how a repository is refreshed;
   `--json` prints it, versioned, without any key's path.
6. **The team**: what `forge team up` does.
7. **What to build** (decision 66): the guide asks what the human wants to
   develop. Typed there, the answer is written as a first brief in the briefs
   folder and deposited (`forge briefs push`); the Pilot's session is then
   started and told to read it, and the guide says where to find it in Herdr
   App. Left empty, the guide starts the Pilot on nothing and says that the
   brief is written with it (its `write-brief`). Either way the tickets come
   from that brief, with the verbs the Pilot already has: no verb is added to
   its channel, and the human writes no ticket file.

**The Pilot at the first meeting** (decision 68). The Pilot's prompt gains a
first-meeting part, used when it has no memory of this human and the base
holds no ticket: a hello, then the flow in a few lines (a brief says what is
wanted; the Pilot makes tickets from it; for each ticket, a spec and a split
written with the human; the executors develop; a QA tests; the human reviews,
then ships), and what can be skipped. It then asks what the human wants to do.

**Fast-forward** (decision 70). When a ticket is opened, the Pilot asks what
the human leaves it to decide, in one question with these parts, any of which
can be given or kept:
- the answers to its own questions (it takes the answer it would recommend);
- the approval of the spec;
- the approval of the split.
Everything given is a ticket launched directly: the Pilot writes the spec and
the split and creates the stack without stopping. Nothing given is the flow as
it is today. The human can say it once for several tickets ("all the tickets
of this brief"), and can take a part back at any time.

What the Pilot decided in the human's place is written in the ticket's
`answers.md`, each decision marked as the Pilot's, with its reason: the
executors read it as they read the human's answers, and the human finds it at
the review. A doubt the Pilot cannot settle from the brief and the code is
still asked, whatever was delegated. Review and shipping are not part of this:
they stay the human's.

It uses the verbs the Pilot already has; the reference skills change, not the
channel. A request for one small thing with a go-ahead ("just do it") is read
as everything given, for that ticket.

Without a terminal, `forge init` asks nothing and prints what is done and what
is missing, as JSON with `--json`.

### 6.4 Part 0: a short README

The README today is 1,250 lines. It becomes a page that makes one want to try
(decision 69): what the forge is in a few lines, what a ticket's life looks
like, the quick start, and where to read more. Around 150 lines.

Everything else moves, as it is, to pages under `docs/`, one subject each:
installing (local, remote, what `forge install` changes on the machine), the
project and its configuration, briefs, a ticket's life (the Pilot, the spec,
the QA, the review, shipping), the commands, the executors (egress, Docker,
the browser, the image), updating, troubleshooting. `SECURITY.md`,
`docs/connector.md` and `docs/reading.md` stay where they are. The move
changes no content: each later part then edits its own page.

The quick start is rewritten with part 3: clone, run `./cli/forge init`.

## 7. Security

- Installing a tool, creating a deploy key, removing a machine and destroying a
  team each
  happen only after a yes, and each says exactly what it will run.
- The human's machine writes the host's project configuration: the host
  validates it whole before replacing anything. It is no new power: that
  human has a shell on the host.
- `forge retry` changes no status: it only shortens a wait.
- The clone paths stay on the human's machine.

## 8. Delivery

Four pull requests, in this order, one plan each. The README is split first
so that the three others each edit a page, not the same long file (a call made
while writing: the maintainer's order was the three that follow):
0. `agent/readme-pages`: §6.4, the move only.
1. `agent/guards`: §6.1.
2. `agent/install-dx`: §6.2.
3. `agent/forge-init`: §6.3.

## 9. Left to the builder

- How the playbook deploys only forge (a tag, or a playbook of its own).
- The exact wording of the menus and messages, in English.
- Where the size constants live, and how the guide reads a remote host's
  memory before forge is installed on it.
