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
runs `forge-host hc-exec` on the host over your shared SSH connection: a byte pipe
that carries no secret, and that serves only the project's containers.

### Commands

Run on your machine, from the checkout (or through the `~/.local/bin/forge`
link):

| Command | What it does |
|---|---|
| `forge init [--json] [--host <name>]` | From nothing to a Pilot that knows what to build: the tools, the machine, its size, the install, the project, the team, the first brief (see [Installing Runtime](install.md)); run again, it says what is done and resumes at the first step that is not; `--json` prints each step's state and asks nothing |
| `forge start [--fresh [--bypass-permissions]] [--host <name>]` | Back to your forge after closing everything: start the local VM if it is stopped, run `forge team up` only when the team is not up, sync Le Studio when the project has a bridge (a pass now, its briefs pulled into the host's briefs folder when that folder holds the bridge's set), start the Pilot (`--fresh`: in a new session even if one runs, as `forge pilot --fresh`), then open the console on it (see [Coming back later](install.md#coming-back-later)) |
| `forge project [--json] [--host <name>]` | Declare the host's project, or change it: the repositories and their working clones, how each is refreshed, the size, the briefs folder, the Studio connection (see [Set up a project](project.md#set-up-a-project)); `--json` prints the project as the host has it |
| `forge connect studio [--host <name>]` | Import the tasks of a Studio epic as tickets: give the instance's URL and an API token, then pick the epic (a single backlog or repository is taken without a question); the token goes to a private file on the host, then the team converges. Run again to change the token or the epic, or to disconnect (see [Import tasks from Le Studio](project.md#import-tasks-from-le-studio)) |
| `forge add codex [--host <name>]` | Copy this machine's Codex login (`~/.codex/auth.json`, from `codex login`) to the host, then converge the team; `forge agents` then says who runs Codex (see [Choose the agent](project.md#choose-the-agent-claude-code-codex-or-opencode)) |
| `forge add claude [--host <name>]` | Ask for a Claude token (`claude setup-token`, run here, or pasted) and store it on the host in place of the one `forge install` stored, then converge the team, which copies it into each container |
| `forge add opencode [--host <name>]` | Copy this machine's OpenCode login (`~/.local/share/opencode/auth.json`, from `opencode auth login`) to the host, then converge the team; `forge agents` then says who runs OpenCode |
| `forge agents [models] [--json] [--host <name>]` | The tool (Claude Code, Codex or OpenCode), model and effort of the Pilot, development, QA and of tickets, what each container runs, and the models on offer |
| `forge agents set <target> <claude\|codex\|opencode> [--model <name>] [--effort <level>]`, `forge agents unset <target>` | Change a setting; target: `pilot`, `dev`, `qa`, `T-3` (its development and QA), `T-3/dev`, `T-3/qa`; an OpenCode model is `provider/model`. The next mission takes it; `forge start --fresh` switches the Pilot now |
| `forge install [--remote <address>] [--host <name>] [--ask-again]` | Install or update a host, its system included: the local VM by default, a new remote VM with `--remote`, an installed host with `--host`; `--ask-again` asks the questions answered no before |
| `forge update [--host <name>]` | Deploy this checkout's forge on an installed host, run `forge-host setup`, then what `forge team up` does (see [Updating](updating.md)) |
| `forge hosts [--json]` | The forge hosts of this computer and their project, read on this machine without connecting (see [Reading from your machine](reading.md#forge-hosts---json)) |
| `forge remove [--host <name>] [--force]` | Uninstall a machine from this computer, after a question that shows what goes; refused while a ticket holds work not fetched (see [Uninstalling](install.md#uninstalling)) |
| `forge destroy [--force]` | Uninstall forge from this computer: each machine as `forge remove` does, then what forge put here, after a question; the tools and the checkout stay |
| `forge team up [--host <name>]` | Converge the project on the host (with your SSH agent forwarded), then add each container as a Herdr App machine |
| `forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>]`, `release <executor>`, `status [--json]`, `sync <repository>` | The same commands as on the host, over SSH; `assign` reads the instruction on stdin |
| `forge team summary --json` | Every installed host's executors, one line of JSON (what the Herdr App bar reads) |
| `forge fetch [<ticket>] [--json] [--host <name>]` | In your clone: fetch the executors' branches from the agents' mirror and list the sub-tasks, or show a ticket's stack (needs no `gh`); with a ticket, `--json` prints one line after a fetch that succeeded: the clone and the two commits of the stack (see [Reading from your machine](reading.md#forge-fetch-ticket---json)) |
| `forge preview <ticket> [--host <name>]` | Fetch a ticket, put the top of its stack in a worktree apart from your clone, then, after a yes, install and run its web project on this machine and show its local address in the console's browser (the console's **Voir**) |
| `forge ship <ticket> [--host <name>]` | In your clone: re-sign a ticket's stack, push it, one pull request per sub-task linked as a stack, the ticket in `pr-review`; needs `gh auth login` (`gh-stack` optional) |
| `forge comments <ticket> [--host <name>]` | In your clone: hand the members' new comments on the ticket's pull requests to the Pilot; every pull request merged, the ticket is `done`; needs `gh auth login` |
| `forge briefs push [<folder>] [--name <set>] [--host <name>]` | Deposit a folder as a brief set (without `.git` nor what `.gitignore` ignores); lists what changed and the tickets a change touched; without a folder, the one `forge project` set |
| `forge briefs pull [<folder>] [--name <set>] [--host <name>]` | Bring back the briefs the Pilot wrote, never over a file you changed since your last push; without a folder, the one `forge project` set |
| `forge briefs [--host <name>]` | The brief sets on the host: files, size, date, and what the Pilot wrote that you have not pulled |
| `forge briefs show <set>[/<path>] [--json] [--host <name>]` | A set's files with their size, or one text file |
| `forge pilot [<ticket>] [--fresh [--bypass-permissions]] [--host <name>]` | Open the ticket with the Pilot. With `--fresh --bypass-permissions`, the new session runs in `bypassPermissions`, like an executor: nothing checks its commands any more, the container stays the boundary. Use it when auto mode's checker gives no verdict; the next restart (`forge pilot --fresh`, `forge team up`) puts it back in `auto`. If a conversation change or conditional send holds the lock, `--fresh` exits 1 with `pilot_busy` before replacing the Pilot. Retry in a moment. After an attempted opening, exit 2 means the session or ticket notice could already have changed. Check the Pilot terminal before retrying, especially with `--fresh`. An SSH disconnect can return 255 |
| `forge tickets [<status>…] [--json] [--host <name>]` | The tickets under way and what waits for you |
| `forge ticket <id> [--json] [--spec\|--answers\|--split] [--host <name>]` | One ticket whole, or one of its mission files |
| `forge answer <ticket> <n> [--host <name>]` | Answer a request, the answer on stdin (or typed at the terminal) |
| `forge ticket <id> prs [--json] [--host <name>]` | Each pull request of a ticket: open, merged or closed, its checks one by one, its review and what keeps it from merging, read with `gh` on your machine at that moment, kept nowhere ([reading](reading.md#forge-ticket-id-prs---json)) |
| `forge sync [--watch [<minutes>\|<seconds>s]] [--json] [--host <name>]` | Refresh the host's mirrors (those without a deploy key, through your SSH agent) and tell it which pull requests are merged; `--watch` repeats it every 5 minutes (1 to 60 minutes, or 10s to 3600s; the mirrors at most once a minute, the pull requests at every pass); needs `gh auth login` for the pull requests |
| `forge cancel <ticket> [--yes] [--by <name>] [--json] [--host <name>]` | Cancel a ticket (it asks first): the executor working on it is released, its branches stay; `--yes` cancels without the question, for a confirmation given elsewhere (a console), even without a terminal; `--json` needs `--yes` and answers as a gesture of a screen |
| `forge retry <ticket> [--by <name>] [--json] [--host <name>]` | Try a stuck ticket again at the orchestrator's next turn: it forgets its waits for that ticket; changes no status; `--json` answers as a gesture of a screen |

With `--json`, the commands that read or write a ticket (`tickets`, `ticket`, `briefs show`, `answer`, `cancel`, `retry`, `agents` and the commands of a screen below) print the protocol's answer line, as `forge call` does, a refusal included, with its exit codes; the others that fail end their standard error with one JSON line, `{"version": 1, "error": {"code", "message"}}`, in place of their `Error:` line (see [Reading from your machine](reading.md#the-json)).

The commands written for a screen (a console) are listed by `forge help internal`, no longer by `forge --help`. Each sends one request of the protocol and takes `--by <name>`, `--json` and `--host <name>`:

| Command | What it does |
|---|---|
| `forge pilot send [--conversation <uuid>] [--host <name>]` | Send plain chat text on stdin to the Pilot, by `pilot.send` within its 300 s. The optional UUID from the reading conditions delivery on that conversation (a different one: `pilot_conversation_changed`; an invalid one: `pilot_conversation_invalid`). One sentence says whether the message was sent (exit 0), was not (exit 1: the reason, `pilot_busy`, `pilot_lock_error`…, or the 300 s ran out before the Pilot took it), or whether that is unknown (exit 2: read the conversation before you send it again) |
| `forge pilot messages [--json] [--host <name>]` | Read up to 100 recent Pilot messages, oldest first (`pilot.messages`). JSON includes the session state, its verified `conversation` UUID when available, `accepts` for sending, `truncated` for earlier history and, when the host provides them, `actions`: the kinds of the Pilot's tool calls after each message |
| `forge answer <ticket> <n> (--accept\|--body-file <file>) --revision <r> [--by <name>] [--json]` | Answer a question of the Pilot on a ticket prepared on a screen |
| `forge ticket new --title <title> --body-file <file> --gesture <id> [--repository <name>] [--base <branch>] [--by <name>] [--json]` | Create a `todo` ticket from a screen, without the Pilot; the same `--gesture` sent twice creates one ticket; `--repository` when the project declares several |
| `forge prepare <ticket> [--by <name>] [--json]` | Open a `todo` ticket for a screen: the Pilot interviews you by questions, then proposes a spec and a split you approve ([tickets](tickets.md#prepare-a-ticket-on-a-screen)) |
| `forge ticket note <ticket> --body-file <file> --gesture <id>` | Add a precision to a ticket, `todo` or in preparation |
| `forge tell <ticket> --body-file <file> --gesture <id>` | Tell the Pilot something about a ticket in preparation |
| `forge spec request <ticket>` | Ask for the spec, once the interview is ended and every question answered |
| `forge request-change <ticket> <spec\|split> --revision <r> --body-file <file> --gesture <id>` | Ask for a change on the last version of the spec or the split |
| `forge approve <ticket> <spec\|split> --revision <r>` | Approve the last version; the split's approval creates the stack and launches the ticket |
| `forge ticket <id> revision <spec\|split> <n> [--json]` | One version of a prepared ticket's spec or split |

`forge ship`, `forge comments`, `forge pilot`, `forge ticket`, `forge cancel`
and `forge retry` take a ticket, which can be left out: at a terminal, the
command offers the tickets it applies to (for `ship`, those in
`human-review`), the only one directly; in a script, it prints its usage with
those tickets. `forge pilot` without a ticket first starts the Pilot on none
when its session is not running (without your SSH agent: it refreshes no
mirror), and offers the tickets only when the session runs. `forge ship`, `forge fetch <ticket>` and `forge comments` work
in the ticket's repository's clone recorded on this machine, wherever they
are run from (see [The working clone](project.md#the-working-clone)).

The Pilot lock on the host is `~/.local/share/agent-forge/api/pilot.lock`,
or `$XDG_DATA_HOME/agent-forge/api/pilot.lock` with a custom data directory.
`mission.lock` lives alongside it. On Linux, Runtime records the boot ID and
process start time at acquisition and reclaims a dead owner's lock even if its
PID has been reused. Each recovery leaves a small `.dead-<token>` directory
beside the lock. Runtime retains these directories because an older claimant
can resume at any time and try to move the current owner's lock.

If `pilot_busy` persists, read the first field of `pilot.lock/owner` on the
host and inspect that PID with `ps -p <pid> -o user,pid,lstart,args`. Older
locks record only the PID and a token. Runtime waits while that PID exists,
including when a different process has reused it. Leave the lock in place
while a command or service might own it. To recover a confirmed abandoned
legacy lock, first stop all Runtime commands and services that can acquire
it. Verify the owner again, then move the directory aside before restarting
them. For `pilot_lock_error`, check the
named directory, its owner file and permissions on the host.

A conditional send, an explicit `--fresh` restart and a Pilot action with a
console deadline use a host time budget. A plain manual send, a notice, or
an implicit startup during `forge team up` or `forge pilot <ticket>` keeps
its usual wait. If the workstation cannot read the host clock over SSH for
a console action, `forge` exits 2 with `pilot_host_unreachable` before sending
the action. Check the SSH connection and the host’s `/proc` filesystem.

After hc has accepted a request, a timeout releases the Pilot lock even if
a paste is still waiting for the terminal draft. Another conditional send or
`--fresh` can then proceed while the earlier paste is pending. Check the
Pilot terminal before sending again or replacing the session.

Run on the host, over `ssh`, with `forge-host` (on the host, `forge` leads to `forge-host` too: both names run the host's commands):

| Command | What it does |
|---|---|
| `forge-host team converge` | Create the missing containers of the project, start the stopped ones, bring every container's files and the orchestrator up to date, and list them; a container the configuration no longer declares is reported and left alone |
| `forge-host team assign`, `release`, `status`, `sync` | Give an executor a sub-task (your hand, without the orchestrator), free it, show each container's mission and session and the orchestrator's state, refresh a repository's origin mirror |
| `forge-host team briefs-changed <n>` | Tell the orchestrator and the Pilot again of a recorded brief change, when a push could not reach them |
| `forge-host rpc` | Answer one request of a screen: the request in JSON on stdin, one answer line on stdout ([the protocol](superpowers/specs/2026-12-06-host-rpc-design.md)). `forge call <verb>` reaches it from your machine |
| `forge-host list` | Every container: repository, mode, egress, state, image build |
| `forge-host stop [<owner/repo>] [--force]` | Stop a container; refused while a task has uncommitted changes, unless `--force`. Commits are not checked: fetch them first |
| `forge-host delete [<owner/repo>] [--force]` | Delete a single-agent container, with the same guard. Its workspace and the host's mirror stay |
| `forge-host egress [<owner/repo>] [strict\|open]` | Show or switch a stopped container's egress |
| `forge-host egress log [<owner/repo>]` | The egress proxy's recent requests |
| `forge-host image build` | Rebuild `agent-base` |
| `forge-host completion bash` | Bash completion (already installed on the host by Ansible) |

A bracketed argument left out is asked for, as a numbered menu.

`forge --help` lists your machine's commands, grouped by moment (start, work,
ship, machines); `forge-host help`, on the host, the ones a human runs there.
`forge help host` says where those are (`ssh <host> forge-host help`).
`forge help internal` and `forge-host help internal` list the commands each
program calls itself (on your machine `hc-via`, `call`, the screen's gestures;
on the host `api serve`, `notify`, `upload-pack`, `hc-exec`, the `forge team`
verbs your machine's commands read). A host command typed on your machine says
where it runs and what does it for you from here.

The single-agent `forge start`, `forge attach`, `forge resume` and
`forge finish`, and the herdr tabs, popups and key bindings that went with
them, are gone (`forge start` now brings an installed forge back), as is `forge open`
(the herdr TUI), and so are the
teams that replaced them (see [Release notes](updating.md#release-notes-the-ticket-driven-model)).
A host set up before keeps its single-agent containers, which `forge-host list`,
`stop`, `delete` and `egress` still manage; `forge-host setup` removes the old
key-bindings block once from the host's herdr config.
