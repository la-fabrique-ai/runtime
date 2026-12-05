# Commands and daily use

## See the project, take a hand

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
| `forge init [--json] [--host <name>]` | From nothing to a Pilot that knows what to build: the tools, the machine, its size, the install, the project, the team, the first brief (see [Installing Runtime](install.md)); run again, it says what is done and resumes at the first step that is not; `--json` prints each step's state and asks nothing |
| `forge project [--json] [--host <name>]` | Declare the host's project, or change it: the repositories and their working clones, how each is refreshed, the size, the briefs folder (see [Set up a project](project.md#set-up-a-project)); `--json` prints the project as the host has it |
| `forge install [--remote <address>] [--host <name>] [--ask-again]` | Install or update a host, its system included: the local VM by default, a new remote VM with `--remote`, an installed host with `--host`; `--ask-again` asks the questions answered no before |
| `forge update [--host <name>]` | Deploy this checkout's forge on an installed host, run `forge setup`, then what `forge team up` does (see [Updating](updating.md)) |
| `forge hosts [--json]` | The forge hosts of this computer and their project, read on this machine without connecting (see [Reading from your machine](reading.md#forge-hosts---json)) |
| `forge remove [--host <name>] [--force]` | Uninstall a machine from this computer, after a question that shows what goes; refused while a ticket holds work not fetched (see [Uninstalling](install.md#uninstalling)) |
| `forge destroy [--force]` | Uninstall forge from this computer: each machine as `forge remove` does, then what forge put here, after a question; the tools and the checkout stay |
| `forge team up [--host <name>]` | Converge the project on the host (with your SSH agent forwarded), then add each container as a Herdr App machine |
| `forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>]`, `release <executor>`, `status [--json]`, `sync <repository>` | The same commands as on the host, over SSH; `assign` reads the instruction on stdin |
| `forge team summary --json` | Every installed host's executors, one line of JSON (what the Herdr App bar reads) |
| `forge fetch [<ticket>] [--json] [--host <name>]` | In your clone: fetch the executors' branches from the agents' mirror and list the sub-tasks, or show a ticket's stack (needs no `gh`); with a ticket, `--json` prints one line after a fetch that succeeded: the clone and the two commits of the stack (see [Reading from your machine](reading.md#forge-fetch-ticket---json)) |
| `forge ship <ticket> [--host <name>]` | In your clone: re-sign a ticket's stack, push it, one pull request per sub-task linked as a stack, the ticket in `pr-review`; needs `gh auth login` (`gh-stack` optional) |
| `forge comments <ticket> [--host <name>]` | In your clone: hand the members' new comments on the ticket's pull requests to the Pilot; every pull request merged, the ticket is `done`; needs `gh auth login` |
| `forge briefs push [<folder>] [--name <set>] [--host <name>]` | Deposit a folder as a brief set (without `.git` nor what `.gitignore` ignores); lists what changed and the tickets a change touched; without a folder, the one `forge project` set |
| `forge briefs pull [<folder>] [--name <set>] [--host <name>]` | Bring back the briefs the Pilot wrote, never over a file you changed since your last push; without a folder, the one `forge project` set |
| `forge briefs [--host <name>]` | The brief sets on the host: files, size, date, and what the Pilot wrote that you have not pulled |
| `forge briefs show <set>[/<path>] [--json] [--host <name>]` | A set's files with their size, or one text file |
| `forge tickets [<status>…] [--json] [--host <name>]` | The tickets under way and what waits for you |
| `forge ticket <id> [--json] [--spec\|--answers\|--split] [--host <name>]` | One ticket whole, or one of its mission files |
| `forge answer <ticket> <n> [--host <name>]` | Answer a request, the answer on stdin (or typed at the terminal) |
| `forge answer <ticket> <n> (--accept\|--body-file <file>) --revision <r> [--by <name>] [--json]` | Answer a question of the Pilot on a ticket prepared on a screen |
| `forge ticket new --title <title> --body-file <file> --gesture <id> [--repository <name>] [--base <branch>] [--by <name>] [--json]` | Create a `todo` ticket from a screen, without the Pilot; the same `--gesture` sent twice creates one ticket; `--repository` when the project declares several |
| `forge prepare <ticket> [--by <name>] [--json]` | Open a `todo` ticket for a screen: the Pilot interviews you by questions, then proposes a spec and a split you approve ([tickets](tickets.md#prepare-a-ticket-on-a-screen)) |
| `forge ticket note <ticket> --body-file <file> --gesture <id>` | Add a precision to a ticket, `todo` or in preparation |
| `forge tell <ticket> --body-file <file> --gesture <id>` | Tell the Pilot something about a ticket in preparation |
| `forge spec request <ticket>` | Ask for the spec, once the interview is ended and every question answered |
| `forge request-change <ticket> <spec\|split> --revision <r> --body-file <file> --gesture <id>` | Ask for a change on the last version of the spec or the split |
| `forge approve <ticket> <spec\|split> --revision <r>` | Approve the last version; the split's approval creates the stack and launches the ticket |
| `forge ticket <id> revision <spec\|split> <n> [--json]` | One version of a prepared ticket's spec or split |
| `forge ticket <id> prs [--json] [--host <name>]` | Each pull request of a ticket: open, merged or closed, its checks one by one, its review and what keeps it from merging, read with `gh` on your machine at that moment, kept nowhere ([reading](reading.md#forge-ticket-id-prs---json)) |
| `forge sync [--watch [<minutes>]] [--json] [--host <name>]` | Refresh the host's mirrors (those without a deploy key, through your SSH agent) and tell it which pull requests are merged; `--watch` repeats it every 5 minutes (1 to 60); needs `gh auth login` for the pull requests |
| `forge cancel <ticket> [--yes] [--by <name>] [--json] [--host <name>]` | Cancel a ticket (it asks first): the executor working on it is released, its branches stay; `--yes` cancels without the question, for a confirmation given elsewhere (a console), even without a terminal; `--json` needs `--yes` and answers as a gesture of a screen |
| `forge retry <ticket> [--by <name>] [--json] [--host <name>]` | Try a stuck ticket again at the orchestrator's next turn: it forgets its waits for that ticket; changes no status; `--json` answers as a gesture of a screen |

With `--json`, a command that fails ends its standard error with one JSON line, `{"version": 1, "error": {"code", "message"}}`, in place of its `Error:` line; the exit code does not change (see [Reading from your machine](reading.md#the-diagnostic-on-standard-error)).

`forge ship`, `forge comments`, `forge pilot`, `forge ticket`, `forge cancel`
and `forge retry` take a ticket, which can be left out: at a terminal, the
command offers the tickets it applies to (for `ship`, those in
`human-review`), the only one directly; in a script, it prints its usage with
those tickets. `forge pilot` without a ticket first starts the Pilot on none
when its session is not running (without your SSH agent: it refreshes no
mirror), and offers the tickets only when the session runs. `forge ship`, `forge fetch <ticket>` and `forge comments` work
in the ticket's repository's clone recorded on this machine, wherever they
are run from (see [The working clone](project.md#the-working-clone)).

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

`forge --help` lists the commands of the machine it runs on: on your machine,
yours, grouped by moment (start, work, ship, machines); on the host, the ones
a human runs there. `forge help host` and `forge help internal` show the
host's list and the commands forge calls itself (`api serve`, `notify`,
`upload-pack`, `hc-exec`, `hc-via`, the `forge team` verbs the laptop's
commands read). A host command typed on your machine says where it runs and
what does it for you from here.

`forge start`, `forge attach`, `forge resume` and `forge finish`, and the herdr
tabs, popups and key bindings that went with them, are gone, as is `forge open`
(the herdr TUI), and so are the
teams that replaced them (see [Release notes](updating.md#release-notes-the-ticket-driven-model)).
A host set up before keeps its single-agent containers, which `forge list`,
`stop`, `delete` and `egress` still manage; `forge setup` removes the old
key-bindings block once from the host's herdr config.
