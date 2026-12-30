# Commands and daily use

## `forge`: the loop

`forge`, typed alone at a terminal, opens a loop of menus on your host (with
several hosts installed, it asks which one first; `--host <name>` picks it).
Esc or Ctrl-C goes back one level; at the home, it quits:

- **What waits for you**, first: the tickets waiting for your answer, your
  review, your approval or the merge, then the stuck ones, the oldest first,
  each with what it waits for and since when. Picking one opens it. The
  orchestrator's own problems are printed above.
- **All tickets**, **New ticket** (a title, a text, the repository when the
  project has several), **Briefs** (the sets, a file, push a folder, pull what
  the Pilot wrote), **Pilot** (its last ten messages, then write to it; start
  it when its session is not running), **Open the console** (as `forge
  console`), **Quit**.

A ticket's menu reads the ticket, then offers what the host says the ticket
accepts now (answer a request or a question, review the spec or the split
and approve it or ask for a change, comment on the ticket (tell the Pilot something and add a note, for a host that does not know the comment),
retry what is stuck, cancel the ticket, **Cancel sub-task** for a ticket in development, a ticket with a problem included: it asks "Reason for the cancellation" by name, asks again after an empty answer, then the yes that names the sub-tasks stacked on it…), then what runs on this machine
(fetch, preview, ship for a ticket in `human-review`, and **Review the diff**
when you set a review command, **Set up a review command** otherwise; the pull requests'
comments and ship in `pr-review`). It asks for what each action lacks, asks
yes or no before a change where nothing was typed, and reads the ticket
again after each action. After an answer, the next open question of the
same ticket follows (the Pilot's questions, or the executors' requests), until
the last; each can be skipped and stays open. After a gesture whose next step comes back to you
within minutes (preparing, answering a question of the Pilot, asking for the
spec, approving the spec, asking for a change), it says what it waits for and reads the ticket every
3 seconds until what the ticket waits for from you, or its status, changes,
for 5 minutes at most; a key stops waiting and shows the menu at once.
Approving the split keeps the plan and creates nothing: the loop then offers **Launch the ticket** (it sends at once: a launched ticket is paused or cancelled). After an executor's request is
answered, or a retry, the loop says the work resumes and shows the menu. A gesture the host learns appears there with no new
command; one this checkout does not know yet says to run `forge update`.

Without a terminal on stdin (a script, CI), `forge` alone prints the short
help and asks nothing. A script sends a gesture with `forge call <verb>` (the
verbs and their parameters are in [Reading from your machine](reading.md)).
`forge --help` is the short help; `forge help all` lists every command.

## See the project, take a hand

```bash
forge team status --watch  # the same reading, drawn again in place every few seconds until Ctrl-C (see `forge tickets` in the table below)
forge team status          # each container: its mission (dev, rebase or qa), its session (an executor that runs the repository's CI check says `CI check of <branch>` where it said `free` ([reading](reading.md#an-executor-that-runs-a-ci-check-t-189)), an executor that is removed or being created again says `rebuilding since …` with its step, and one to redo that waits says `waits its turn behind agent-executor-<n>`, never free: [reading](reading.md#an-executor-to-redo-or-being-rebuilt-t-184)); the orchestrator's state; the repositories in contributor mode; the preparation of each executor by the project's script (its state, the version it played, and for an executor out of service the end of the script's output, shown as a datum) when it has one; the tickets (--json for a program; it adds `pilotStale: true` when the Pilot's session runs on old instructions, and `pilotRestart` with the note's reason, date and, past an hour, `since`, plus the last fresh start; the text form says "to restart since …"; see [Updating](updating.md))
```

Under the table, `TICKETS` lists the tickets under way (from `spec` to
`pr-review`), most urgent first, with how many answers each waits for
(`tickets: unavailable` when the orchestrator does not answer). Then
`PROBLEMS` lists what the orchestrator could not do at its
last turn (an assign the host refused, an unreadable ticket, a free executor
whose state is unknown), read from the orchestrator itself, and the host's own
`memory:` problem when the running instances' limits pass its RAM
([troubleshooting](troubleshooting.md));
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

The pull request texts are not a command of yours: the QA of the ticket deposits them with `forge-team done --pr-texts-file` ([executors](executors.md)), and `forge ship` shows each one before anything is published. `forge-team done` refuses a text with a hole where a shell ate words (an empty list item, a `:,` or `,,` run, two spaces between words, outside code): the message names the fragment. For a hole it asks to write the file with the file-writing tool or a quoted heredoc (`<<'EOF'`); for a double space, only to remove the extra space with a small edit, not to rewrite the text. Two spaces after a final period or after the quote sign of a line pass. The check is narrow and can still refuse legitimate prose (`,,` in a URL); the agent fixes the fragment and gives the file again. The QA may also deposit captures of the screens the change touches (`forge-team done --captures-file`, [executors](executors.md#the-qas-captures-t-181)): the host judges each image, a refused image never fails the verdict, and the images are kept outside git. The same QA gives its stack review, the required reviews, its attention points and its observations for the notebook in its report (`--qa-report-file`, [the QA report](reading.md#the-qa-report)); you read the notebook in the console or with `forge call notebook.read`, there is no `forge` command for it.

**Deploy the host and the kit together.** `forge update` does both in one run: it deploys the host's `forge`, then `forge team up` pushes the kit (`forge-team`, the `qa` skill, the instructions) into the containers. Nothing falls back at `done` when only one side is new, and only an `ok` QA is affected: a `ko` carries no text, and the host leaves `prs` out of the journaled report when it is empty (a `ko`, or an `ok` on a stack with nothing left to ship), so an older orchestrator sees no unknown field and a `ko` passes on either side:

- host new, kit older (an executor not yet converged, or a QA session started before the update): the QA's `ok` has no text and `forge-team done` is refused by the host (`qa.prs: an ok report carries the pull request text…`), naming a `--pr-texts-file` the older `forge-team` does not know. The QA cannot pass until `forge team up` brings the kit; nothing is written to the ticket.
- kit new, host older: the host refuses the `ok` (`unknown field: "prs"`); `forge update` fixes it.
- a ticket whose QA passed before the update, or an adapter that drops the notes, has no text: `forge ship` uses the mechanical text (the sub-task's title, its commits' subjects) and never refuses for it.

To give an executor's memory back to the host without losing anything,
**pause** it:

```bash
forge team pause agent-executor-2
forge team resume agent-executor-2
```

- `pause` waits until the executor rests, and never stops an agent that is
  working: it is free, or its mission ends, or (Claude Code) its session is
  `idle`, its turn over. Meanwhile the orchestrator gives it no new mission,
  and the command says what it waits for. Ctrl-C stops the wait; the
  executor stays marked, and gets no mission until `resume`.
- At rest, its container is **stopped, not deleted**: its memory comes back
  to the host, and its disk keeps the clone with its uncommitted files, the
  mission, and the agent's conversation. The orchestrator sees it `paused`:
  not free, not lost, nothing to resume. `forge team converge` leaves it as
  it is.
- The pause has an owner and a date: `forge team status` shows an executor
  `paused by the human since …` or `by a preview`, and its mission; `forge tickets`
  says on the line of a ticket that a sub-task waits behind it. The pause of the
  human is never lifted by the host; the pause of a preview is, as soon as that
  preview no longer exists (it was killed, the host restarted). An executor
  whose session is gone (exited, lost, absent) is at rest: it pauses at once,
  and when it resumes, the orchestrator starts its mission again.
- Every gesture leaves a line in the API journal (`pause`, `resume`): the pause
  asked for, done, failed or cancelled, the wait stopped by Ctrl-C (the executor
  then stays marked and gets no mission), the resume, and who did it (the human,
  or the preview by its pid). A pause that fails halfway is undone: the executor
  runs again and the error says so; when it cannot be undone (the instance is
  stopped and marked), the error gives the command, `forge team resume`. A VM that was stopped for the pause is started again by that undo only when the
  memory rule of the host lets it, the same check as `resume`; otherwise it stays
  stopped and marked. A journal that cannot be written never fails or interrupts a gesture.
- `resume` is atomic. The marks go before the agent starts, so an executor
  never runs with a pause mark: either it runs unmarked, or it is stopped and
  marked. If a mark cannot be cleared, the executor is stopped again and
  `forge team resume` is run again; if its agent does not start, it is free with
  its mission and the orchestrator starts a new session on it. A VM is resumed
  only when the memory rule of the host lets it (`forge team resume` says what
  is missing and starts nothing). Nothing but `resume` starts a paused executor:
  not `forge team converge`, not the read of its clone's branch (`executor.branch`,
  `forge team abandon`), not the host's restart.
- `resume` starts it again. An agent paused in the middle of its mission
  goes on in its own conversation (`claude --resume`, the session id the
  host gave it), with a line saying it was paused. Codex and OpenCode
  sessions cannot be resumed by forge: their executor pauses only when its
  mission ends. `resume` on a pause that is still waiting cancels it.
- Releasing a paused executor (`forge team release`, or the orchestrator
  for a cancelled ticket) frees its mission; it stays stopped until
  `resume`.
- The orchestrator's release that keeps the commits (`publish`) does not start a
  stopped paused executor to copy them: it is refused, the mission is kept, and
  it is released or returned once the executor has been resumed.
- A paused executor counts as busy for a change of settings: `forge project` and
  `forge team apply install|restart` mark it (packages, restart) and never start
  it, so they never need its memory; the restart is done after its `resume`, at
  the latest when the next mission is assigned. One gesture of yours still starts
  a stopped executor without `resume`, and without the memory check: a
  `git fetch` of its clone (`forge-host upload-pack`, a plain `incus start`).

When an assignment is refused with « has commits that `team/<branch>` does not
have, and the reverse » (new work of a development or fix mission, never handed
back), the refusal names the way out, with no SSH into the executor:

```bash
forge team abandon agent-executor-1 agent/T-1.1 --repository web
```

It reads what the clone carries, says the branch and how many commits it
drops, and asks first; a no, or no terminal, does nothing. A yes drops them
(they are not recoverable) and the next assign starts the branch again from
the team mirror. It refuses an executor that holds a mission (`release` it
first: `release` alone never abandons a branch), a clone with uncommitted
changes, and a branch with nothing to drop. It is the protocol's
`executor.branch` and `executor.abandon` ([reading](reading.md#forge-team-abandon-executorbranch-executorabandon)).

After the number of executors goes down (`forge project`, « change the
size »), `forge team up` leaves the executors beyond it as they are, and names
the command that removes each: `forge team remove agent-executor-2`. It asks
first, and the host refuses an executor still in the config, the control, and
an executor that holds a mission (release it first). Its container goes; its
workspace stays on the host, and an executor of that name takes it up again.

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
| `forge init [--json] [--host <name>] [--agent <claude|codex|opencode>]` | From nothing to a Pilot that knows what to build: the embedded Node (posed after a yes, after the agent choice), the tools, the machine, its size, the install, the project, the team, the agents (pilot, dev and qa run the chosen agent from the first mission), the first brief (see [Installing Runtime](install.md)); run again, it says what is done and resumes at the first step that is not; `--json` prints each step's state (`node` first) and asks nothing; `--agent` chooses the agent that runs the forge and stores the choice on this machine |
| `forge start [--fresh [--yes] [--bypass-permissions]] [--host <name>]` | Back to your forge after closing everything: start the local VM if it is stopped, run `forge team up` only when the team is not up, sync Le Studio when the project has a bridge (a pass now, its briefs pulled into the host's briefs folder when that folder holds the bridge's set), start the Pilot (`--fresh`: in a new session even if one runs, as `forge pilot --fresh`, which asks first when the Pilot is working), then open the console on it (see [Coming back later](install.md#coming-back-later)) |
| `forge console` | Open the console that `forge init` set up (macOS, Linux); without one, it says how to set it up |
| `forge project [--json] [--host <name>]` | Declare the host's project, or change it (T-174: its summary says, for each repository without a CI command, that the branches of a stack are not checked one by one there, at every pass; 'the host does not say' when the host has no capability `project.ci`): the repositories and their working clones, how each is refreshed, the size, the briefs folder, the Studio connection (see [Set up a project](project.md#set-up-a-project)); `--json` prints the project as the host has it |
| `forge project` → "the CI command" | Set, change or remove (empty answer) the command a repository's CI runs and the seconds it is given (`project.repositories.<name>.ci`, see [the project](project.md#the-ci-command)). Needs the host capability `project.ci`; without it the command says to run `forge update --host`. Runs nothing |
| `forge project` → "contributor mode (the GitHub App)" | Contributor mode, guided: link, key, App's id, "ready?" and the per-repository setting in one path that resumes at the first step not done, and the removal (asks first, says what goes). Needs the host capabilities `contributor.state`, `.link`, `.key`, `.check`, `.set`, `.remove`; the commands below are its scripted form |
| `forge-host setup [--relay]` | On the host: converge what forge owns in Incus (see [Updating](updating.md)). The relay container of contributor mode is made only when a repository is in contributor mode, or with `--relay` (the first step of the contributor path); once there it is kept converged and never removed by setup |
| `forge project app-link <organisation>` | Contributor mode ([guide](contributor.md)): print the link that creates the GitHub App in your organisation, filled in (name with the host's name, private, no webhook, the closed list of permissions). Creates nothing on GitHub |
| `forge project app-key <key-file>` | Contributor mode: send the App's private key (the `.pem` GitHub downloaded) to the host over SSH's input, into the relay container. Needs the host capability `contributor.relay-key`. The key is never shown, never an argument; delete the downloaded file afterwards |
| `forge project app-check <owner>/<name> [--branch <name>] [--app-id <number>]` | Contributor mode: is this repository ready? The host asks the relay container, which reads GitHub with the App's token (it never leaves the container): the App installed on it, the installation's permissions equal to the closed list, and a ruleset on the branch where the work ends that requires a pull request with an approval and that the App cannot bypass. Each refusal comes with its cause and remedy; exit 0 when ready, 1 when not; `--json` prints the host's line. `--app-id` is given once and kept beside the key. Needs the host capability `contributor.relay-ready`. Reads GitHub, writes nothing |
| `forge project contributor <repository> on\|off [--app-id <number>]` | Contributor mode: set it for a repository of the project (its name, not `owner/name`). `on` runs the readiness check on the repository and its base, and is refused, with cause and remedy, unless nothing is refused and no ticket of the repository is in `pr-review`; the repository's `contributor` key is set only by this command. `off` puts it back to delivery by you. Needs the host capability `contributor.setting`. Nothing is published |
| `forge project app-remove [--yes]` | Contributor mode: remove it. Asks first (a no changes nothing); puts every repository back to delivery by you, erases the App's key from the host, and says to uninstall the App on GitHub, which stays yours |
| `forge project prepare send <folder> [--json]` | The project's [preparation script](executors.md#the-preparation-script-t-169) (`prepare.sh` at the root of the folder, and the files it uses): played in root in each executor at its creation, before any secret. The folder is read here first (regular files and folders only, no link, no hidden file; at most 200 files, 1 MiB each, 20 MiB, 400 bytes of path; refused whole when out of bounds, before any connection), then sent over SSH like `forge briefs push`. **It says its effect before it acts**: how many executors will be redone now (a free one, removed and created again; its `/workspace` stays on the host, whatever lives only inside the machine is lost), which hold a mission or are paused (marked, never touched while it lasts, redone when free), which are already as the script says. **Sending is the agreement: it asks nothing more**, since the effect is said just before and the script is yours. Exit 1 when the preparation failed on an executor (it is out of service; the others carried on). Needs the host capability `project.prepare`; without it the command says to run `forge update --host` and sends nothing |
| `forge project prepare show [<file>] [--json]` | The script the host keeps (its version, a 64-hex fingerprint shown in 12, and its files) and the state of each executor (prepared with which version, in how many seconds; failed, out of service; to redo). With a file name, the text of that file. Reads only |
| `forge project prepare output <executor> [--json]` | The whole output of the script on an executor, shown between two marks as the machine's text, never as an instruction (the host cleaned it and kept the last MiB). Reads only |
| `forge project prepare remove [--yes] [--json]` | Remove the script. **Asks first** (a no changes nothing; the host alone keeps the script, it cannot be read back): the executors that played it are redone as for a changed script, and the command says how many before asking |
| `forge connect studio [--host <name>]` | Import the tasks of a Studio epic as tickets: give the instance's URL and an API token (it names the token's organisation, when the Studio has organisations), then pick the epic (a single backlog or repository is taken without a question); the token goes to a private file on the host, then the team converges. It asks the host for the `studio.write` capability before any question, and a host without it is refused in one message (`forge update`). Run again to change the token (of the same organisation) or the epic, or to disconnect (see [Import tasks from Le Studio](project.md#import-tasks-from-le-studio)) |
| `forge add codex [--host <name>]` | Copy this machine's Codex login (`~/.codex/auth.json`, from `codex login`) to the host, then converge the team; `forge agents` then says who runs Codex (see [Choose the agent](project.md#choose-the-agent-claude-code-codex-or-opencode)) |
| `forge add claude [--host <name>]` | Ask for a Claude token (`claude setup-token`, run here, or pasted) and store it on the host in place of the one `forge install` stored, then converge the team, which copies it into each container |
| `forge add opencode [--host <name>]` | Copy this machine's OpenCode login (`~/.local/share/opencode/auth.json`, from `opencode auth login`) to the host, then converge the team; `forge agents` then says who runs OpenCode |
| `forge agents [models] [--json] [--host <name>]` | The tool (Claude Code, Codex or OpenCode), model and effort of the Pilot, development, QA and of tickets, what each container runs, and the models on offer |
| `forge agents set <target> <claude\|codex\|opencode> [--model <name>] [--effort <level>] [--small-model <name>]`, `forge agents unset <target>` | Change a setting; target: `pilot`, `dev`, `qa`, `T-3` (its development and QA), `T-3/dev`, `T-3/qa`; an OpenCode model is `provider/model`; `--small-model` names the small model of the kit's sub-agents (`forge agents` shows it per profile). An option not given keeps the value the host holds; another tool puts the model, the small model and an effort it lacks back to the default, in one line said. The next mission takes it; `forge start --fresh` switches the Pilot now |
| `forge --version [--host <name>]` | The commit and date of this checkout, then of each installed host (or the one `--host` names), as each host says them in `hello`; a host older than the capabilities says it does not say its version, and `forge update --host <name>` is the way out (see [Updating](updating.md#what-the-host-can-do)) |
| `forge install [--remote <address>] [--host <name>] [--ask-again] [--reinstall] [--steps-file <path>]` | Install or update a host, its system included: the local VM by default, a new remote VM with `--remote`, an installed host with `--host`; `--ask-again` asks the questions answered no before. On a host that is already a forge, `install` stops before any question and points to `forge attach`; `--reinstall` installs over it after a yes. `--steps-file <path>` (absolute) is for a program that follows the command, the console's engine: the steps the command runs (`vm`, `inventory`, `playbook`, `ssh`, `identity`, `claude`, `setup`, `image`; one already done is not announced) are written there as `steps/1 begin\|end\|fail <step>` lines, never to the terminal, which says what it said. The playbook's roles are not announced: the playbook prints no line that says them without changing its output, so a program shows the steps of the command, not its roles. On an installed host that announces `host.update-lock`, `install --host` takes the same lock as `forge update` before its first gesture (see `forge update`). See [the steps file](#the-steps-file-and-the-answers-given-in-advance) |
| `forge update [--host <name>] [--force] [--steps-file <path>] [--answer <question>]` | Deploy this checkout's forge on an installed host, run `forge-host setup`, then what `forge team up` does; when it has run to its end it keeps, in the host's folder on this computer, `last-update.json` (date, commits before and after, the « to do next » list, the VMs left waiting for a restart, the command's output: at most 200 lines of 200 characters, cleaned of control characters and of lines that look like a secret; mode 0600, written in one move; an update that stops early writes nothing, an attached host has none), and a successful `forge install --host` empties its list; its summary also gives the commit and date of this machine and of the host (see [Updating](updating.md)). It goes forward only: a checkout that does not contain the commit the host runs is refused, with that commit named; `--force` goes on after a yes that says it goes back or diverges. `--steps-file` and `--answer` are for a program that follows the command (see [the steps file](#the-steps-file-and-the-answers-given-in-advance)). When the host announces `host.update-lock`, the command takes its update lock before its first gesture on the host (the same lock as `forge install --host`: one run at a time, from any computer), gives it back at the end, and refuses to start, changing nothing, when another computer holds it, saying which one and since when; the hold ends by itself after two hours. A host without the capability has no lock |
| `forge hosts [--json]` | The forge hosts of this computer and their project, read on this machine without connecting (see [Reading from your machine](reading.md#forge-hosts---json)) |
| `forge connection open\|close [--host <name>]` | The shared SSH connection to the host(s): open it once, without your agent, before anything else (the console's launcher does), or close it. A host whose last request for a signature got no answer "waits for you": no background process (the console, `forge sync --watch`, `forge hc-via`) asks again, they fail at once naming this command; `open` is your gesture, it makes one request and lifts the wait (it starts again if the request fails the same way; see [troubleshooting](troubleshooting.md#a-signature-was-asked-and-never-answered-requests-waiting-in-your-agent-when-you-come-back)); `open` also brings the SSH alias up to date (`ForwardAgent no`) on a host installed by an earlier forge. Commands that reach a host open it first by themselves |
| `forge attach [<user>@]<address>` | Attach this computer to a host that another computer installed (see [A second workstation](install.md#a-second-workstation)). It asks the host's name on this computer, the forge user and the key, checks the host's key (a certificate your key signed, else a fingerprint you confirm), reads the project, asks where your clone of each repository is, brings the brief set into a folder you choose and offers the console. It only reads: no playbook, no `forge setup`, no write verb. A Lima VM cannot be attached |
| `forge detach <name>` | Take a host off this computer, after a question that shows what goes (its key, its record, its block in the SSH file, its pinned key, its Herdr App machines). The host is not touched; your clones and briefs folders stay |
| `forge hosts --fingerprint <name>` | The fingerprint of the key this computer pinned for a host, to compare with the one `forge attach` shows on another computer. A certified host has none |
| `forge remove [--host <name>] [--force]` | Uninstall a machine from this computer, after a question that shows what goes; refused while a ticket holds work not fetched (see [Uninstalling](install.md#uninstalling)) |
| `forge destroy [--force]` | Uninstall forge from this computer: each machine as `forge remove` does, then what forge put here, after a question; the tools and the checkout stay |
| `forge team up [--host <name>]` | Converge the project on the host, then add each container as a Herdr App machine. The repositories your machine can push (level 2: `gh` and a known clone) are pushed first, the first copy included, with no agent and no touch; your SSH agent is forwarded only when a repository has no other way (no deploy key, no `gh` login or clone), in a connection of its own |
| `forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>]`, `release <executor>`, `pause <executor>`, `resume <executor>`, `status [--json]`, `sync <repository>` | The same commands as on the host, over SSH; `assign` reads the instruction on stdin |
| `forge team abandon <executor> <branch> [--repository <name>]` | Drop a branch of an executor's clone that the team mirror does not have, after a question that says how many commits go (irreversible; a no does nothing); by the protocol, no host command |
| `forge team summary --json` | Every installed host's executors, one line of JSON (what the Herdr App bar reads) |
| `forge fetch [<ticket>] [--json] [--host <name>]` | In your clone: fetch the executors' branches from the agents' mirror and list the sub-tasks, or show a ticket's stack (needs no `gh`); with a ticket, `--json` prints one line after a fetch that succeeded: the clone and the two commits of the stack (see [Reading from your machine](reading.md#forge-fetch-ticket---json)); it also brings the QA's captures of the ticket (T-181) to this machine, into a cache of its own (`<data folder>/agent-forge/captures/<host>/<ticket>/`, bounded, nothing in git), and says how many came; a capture that does not come, or a host that does not read them (capability `ticket.captures`, `forge update`), is said and never stops the fetch |
| `forge preview <ticket> [--yes] [--host <name>]` | After a yes, run the ticket's stack on the host, in the project's preview container, by the launch list of the ticket's repository (a repository without one is refused); forward each port the list names to a port of this Mac on `127.0.0.1` and show the first page in a Chrome with a throwaway profile, deleted when it stops (the console's **Voir**). Ctrl-C stops it. The repository's preview variables are test values the previewed code can read and send out when the network is open ([preview](preview.md#the-environment-of-a-repository)). A second `forge preview` of the same host from this Mac is refused while the first lives. Nothing of the project runs on this machine |
| `forge review <ticket> [--host <name>]` | Fetch a ticket's stack (as `forge fetch <ticket>`), then run your own review command in its clone, from the ticket's base (for a ticket that starts from another ticket's branch, the top of that ticket) to the top of its stack (see [Your review command](#your-review-command)) |
| `forge review setup` | Set your review command: from a model (a tool that takes a range, or one run in the folder of the top of the stack) or your own words; a command already set is replaced only after a yes (see [Your review command](#your-review-command)) |
| `forge preview forget <repository> [--yes] [--host <name>]` | Remove the preview variables the host keeps for a repository the project no longer declares (they stay in `preview-env.json` otherwise). It says how many files and variables go, values with them, asks for a yes (`--yes` skips it; a no, or no terminal, removes nothing), and removes only that repository's entry. A repository still in the project is refused: clear its variables in its settings. A host that does not announce `preview.env-forget` answers unknown verb and nothing is removed |
| `forge ship <ticket> [--host <name>]` | In your clone: re-sign a ticket's stack, push it, one pull request per sub-task linked as a stack, the ticket in `pr-review`; a ticket whose last QA verdict is a refusal ships only once you accepted it with `forge ticket <id> accept` (T-155): `forge ship` asks no "ship it anyway?" question, it refuses and names that command; a ticket that starts from another ticket's branch (T-23) ships after it and signs only its own commits, however the awaited ticket was merged. The ticket stands on the awaited ticket's branch when the common point of that branch and the ticket's bottom branch is not already in the repository's base (a fix added under the awaited ticket, or its merge, squash or rebase, changes nothing); otherwise the base is the limit. `forge fetch` and `forge review` use the same rule. It shows the title and body the team proposed for each pull request and lets you edit them first, asks before publishing them and before replacing the text of an open pull request, and checks it, also after your edit: control and invisible characters are removed, a title or body out of bounds and a secret (only the eight forms it recognizes: a GitHub token, an AWS access key, an `sk-` API key, a Slack token, a private key, a JSON web token, a credential in a URL, a `password=`-style assignment; it is not a scan, any other secret passes) are refused, and the four checks of the pull request text apply (the same function the host applied when the QA handed the text in, [executors](executors.md)): a link shows its address in clear, a mention and a closing word (`closes #12`) are made inert (written in a `<code>` element, readable, no longer acting), only an image whose address is a path of the repository stays an image (any other becomes its address in clear), and a text with a secret or a value the host handed out is refused, not masked, naming the kind and never the value. The text shown is the text published, whole (the mechanical text too, which the commits' authors wrote and which gets the same checks), as it will leave, with a line when the checks changed it; the checks run again on what leaves, just before `gh` is called, and a text that is not the one shown is refused and nothing is created. What you retouch yourself in the editor (`Edit it`) is your text: only the size and the secrets are checked, it is published as written, and a closing word in it is said apart; the editor opens on the text as it was shown. The title gets no check beyond size and secrets (GitHub neither notifies nor closes from a title). An open pull request keeps the text GitHub has unless the team's text differs from it (then you are asked); the text already on GitHub is never checked or rewritten by itself. The text shown is the text published, whole (the mechanical text too), with, when the ticket has a walkthrough, a summary of it that forge composes after the checks (titles, sensitivity and files of the steps that touch the branch, links to the files at the published commit when its tree is the tested one; shown whole before the question, with the commit as zeros: [tickets](tickets.md#the-walkthrough-and-the-sensitivity-t-156)) and with the line `Written by the Runtime agent team.` that forge adds once at the end of every pull request (not doubled on a redelivery); it says apart when a text you wrote closes an issue (`Fixes #12`) ([tickets](tickets.md#ship)); a stack the team replaced on a newer base is shipped again by the same command: the first branch is replaced too when its base moved, even with identical changes, and so is the first branch above a merged one (under a lease; the commits of someone else on GitHub's branch are shown, and a question comes before signing), and a branch whose base did not move is neither signed nor pushed again; before any question it replays every commit in memory (a trial merge, nothing written) and, if one would conflict, names the branch, the commit and the files and stops with nothing signed or pushed (the stack has to be restacked by the team, not fixed by hand, unless the conflict comes from a commit someone else pushed on GitHub, which is never replaced: it is named, with what to do); before the first signature it says how many commits are signed and that the key must be touched, then signs every commit of every branch in one run, each branch on the signed tip of the one below, then pushes every branch, and only after the last push opens or updates the pull requests and links them (three times, in this order: signed, pushed, pull requests); a branch already on GitHub as the team's is not touched and the command says so, and a branch that holds GitHub's own commits (the team took the signed commits back) is only pushed what it grew, even when the branch below was merged; a sub-task whose branch is already in the default branch is merged by ancestry (the comparison of changes stays the fallback for a squash merge); a signing failure leaves nothing pushed (running again signs everything again); a stop while opening the pull requests says which have one and which do not, and running again signs and pushes nothing; a replay that still stops says apart a conflict, a commit that became empty and a signing failure, and, for a push that stops, what already left (the branches pushed and those left, nothing when none; running the command again resumes there); needs `gh auth login` (`gh-stack` optional). After the pull requests, for each branch it pairs, from the trees in your clone, each commit of the team with the signed commit that replaces it (`agent/T-1.1: 3 commits, 3 signed, the team takes them back`) and sends those lists with the ticket marked shipped, when the host has the capability `git.align`: the host checks every pair itself and moves the team's branch onto the signed commits ([tickets](tickets.md#ship)); a branch whose commits do not pair one for one, or a host without the capability, sends nothing and the command says so. It also tells the host (T-182), with the capability `git.shipped-tip`, the signed tip each branch is at on GitHub after the run; the host keeps the last one of each branch. **From a second machine of yours** (a clone with no trace of its own, `refs/forge/shipped/agent/<sub-task>`), a ticket the first machine shipped and the team then replaced is shipped again by the same command: before it decides, it asks the host for that tip, and when GitHub's branch is exactly it, the branch counts as shipped by you and is replaced under that tip as the lease, with a line saying where the proof comes from. Anything else (a commit more on GitHub, another tip, a host without the capability, a host that does not answer or answers something that is not a 40-digit commit id) keeps the refusal that names the commits, and a trace in your clone always wins over the host. When there is neither a trace nor a tip of the host (a delivery whose « shipped » was refused, or from a host without the capability), the commits of GitHub's branch are shown and each is checked as yours (T-198): git must find a valid signature made by the key of this machine (`user.signingkey`; for SSH its public key, given in clear or by the `.pub` file next to the private one, and never the private key; for gpg the fingerprint of the key or of one of its subkeys), and the author's name proves nothing. If every commit is proved, the command lists them, says they are yours and by which proof, and asks, with no as the default answer (an empty answer is no, and without a terminal nothing is replaced); a no signs and pushes nothing; a yes replaces them under the lease of the value it read, so a branch that moved since is not overwritten. A single commit without proof (not signed, another key, an invalid signature, no readable public key, a check that fails or takes too long) keeps the refusal above, whole, with the commits named and the reason. There is no proof by content. With the capability `git.shipped-tip-on-refusal` it also tells the host the signed tip of each branch right after the branch is pushed, so that a delivery stopped by a refusal of « shipped », or by a failing push, still lets another machine of yours deliver it again; a host that does not answer does not stop the delivery, and the command says so. Nothing is copied by hand between your machines. When the top of the stack is not the last commit previewed (`forge preview`), or nothing was previewed while the host has a launch list, it says so and asks first; a no ships nothing. | | It also says (T-56) that the stack is behind its base and by how many commits since its last QA (the commits its first branch's base gained since the commit the QA tested; nothing when the host cannot say), and the reasons "nothing to do" an agent gave since that QA (at most 20 lines of 300 characters, a commit and the agent's words as data). It refuses nothing for it: GitHub merges a pull request without a text conflict, and its CI tests the merged result. It also says (T-174), before its questions and refusing nothing, which branches the host does not hold as green on their current tip (no CI command, red base, out of time, breakdown, not run, or a result for another commit: 'not verified on the current tip') and any red branch, one line per reason; a host that does not send the field ([reading](reading.md)) leaves it silent | | **The QA's captures (T-181).** Before anything is signed it reads the captures of the ticket's last QA folder and, when there are some to send, says how many go and to which pull request of which repository (a capture goes to the pull request of the sub-task it shows, one without a sub-task to the top of the stack's), then asks `Upload N images to <owner>/<repo>?`: a no delivers without them and uploads nothing. Without a terminal nothing is asked and nothing goes, unless you said so on the command line: `--captures` answers yes up front, `--no-captures` reads and sends nothing. Once the pull requests are open it adds a `### Captures` section to the text of each (the images, uploaded by `gh pr edit --attach`, and their captions as plain text in a code span: no link, image or mention) after the checks of the text, which do not apply to it because the program writes it, then reads the text back: if GitHub does not hold the images at addresses of its own, the text of before is put back. An upload that fails never stops the delivery: the pull request stays open without the image and the command says which and why. It needs `gh` 2.99 or newer for this (`forge init` lists it; an older `gh` delivers without captures and says so). A pull request whose text already carries a captures section gets no second one (a run again uploads nothing and says so). Nothing of an image enters git; GitHub hosts the image, and whoever can read the repository sees it Once the ticket is marked shipped it closes the pull requests of cancelled sub-tasks the way `forge sync` does (T-221); the stack is linked from the open pull requests only, so a closed one is no longer part of it. |
| `forge comments <ticket> [--host <name>]` | In your clone: hand the members' new comments on the ticket's pull requests to the Pilot; when every pull request is merged it says so and marks nothing (run `forge sync`: the host proves the branches and closes the ticket); needs `gh auth login` |
| `forge briefs push [<folder>] [--name <set>] [--brief <brief>] [--force] [--approve-spec] [--approve-plan] [--launch] [--chain] [--host <name>]` | Send the briefs of a folder that changed since your last push or pull (or the one `--brief` names; without `.git` nor what `.gitignore` ignores) to the set, each replacing its own copy on the host; lists what changed and the tickets a change touched. The host refuses a brief it holds in a version you have not seen (`forge briefs pull` first); a push never removes a brief missing from your folder; `--force` replaces what the host holds of such a brief, after a yes that names the briefs and their tickets (a no sends nothing); a brief changed here whose host copy holds a file the Pilot wrote and nobody pulled is refused, and `--force` then asks the same way and sends again with force; a brief the host had removed and this push brings back is accepted and said (`recreated`, an optional field of the host's answer: an older host or machine just does not say it); without a folder, the one `forge project` set (see [Briefs](briefs.md)); `--approve-spec`, `--approve-plan` and `--launch` (T-133, host capability `briefs.options`) tick those options of [the preparation](preparation.md) on every ticket created from the briefs this push sends: a parameter of the push, never a line of a brief, and a push without them unticks them for its briefs; `--chain` (T-136, host capability `briefs.chain`) sets the chain option of [the tickets](tickets.md) the same way, only when every brief a ticket cites has it |
| `forge briefs pull [<folder>] [--name <set>] [--host <name>]` | Bring back the briefs the host changed since you saw them (the Pilot's, another machine's), never over a brief changed on both sides: that one is said, left as it is, with how to see the host's version, and the pull exits 1; without a folder, the one `forge project` set |
| `forge briefs [--host <name>]` | The brief sets on the host: files, size, date, and what the Pilot wrote that you have not pulled; then each brief of the folder `forge project` set, where it stands (up to date, changed here, changed on the host, on both sides, absent here, no longer on the host) and both versions (`version 3 here, 4 on the host`) |
| `forge briefs remove <set>[/<brief>] [--host <name>]` | Remove a set, or one brief of it, from the host, after a yes that says what goes and the tickets that come from it; a no removes nothing. Refused for the Studio's set and for what a ticket under way comes from (see [Briefs](briefs.md)). When the host lists the verb `briefs.remove` with the capability `briefs.protocol` (T-160), the command sends it after the yes ([the protocol](reading.md)), with the same refusals; `forge briefs pull` acknowledges what it wrote by `briefs.sent` and `forge briefs` reads the versions by `briefs.versions` the same way; the host's commands otherwise. Sending and bringing back a set stay on SSH |
| `forge briefs set-columns <set>/<path> ['<json>'] [--expect <revision>] [--json] [--host <name>]` | Write column values of a brief filed in a database of Le Studio, by the verb `briefs.columns` (capability `briefs.columns`; a host without it is refused, nothing sent): a JSON object, one key per column name, `null` to clear, read from stdin when it is not given; a refusal of the Studio writes nothing and is said once (see [The columns of a Studio database](briefs.md#the-columns-of-a-studio-database)) |
| `forge briefs entries <set> [--host <name>]` | The entries of a set, each with where it stands (no ticket, under way, all done) and its tickets: a file at the set's root, or a folder with its main text and annexes (see [Briefs](briefs.md)); read from `brief.read` and `tickets.list`, no verb of its own |
| `forge briefs show <set>[/<path>] [--json] [--host <name>]` | A set's files with their size, or one text file |
| `forge pilot [<ticket>] [--fresh [--yes] [--bypass-permissions]] [--host <name>]` | Open the ticket with the Pilot. The Pilot opens the ticket's preparation (`forge-team open`), the same for every ticket ([the preparation](preparation.md)): a ticket in preparation opens as any other, and the Pilot has no verb that creates the stack, approves, launches or answers for you (T-133). `--fresh` is a "clear": a new session with the current instructions, no ticket to name (`forge pilot --fresh`). When the Pilot is working it cuts nothing, says what a new conversation loses and asks; a no does nothing and exits 1 (the host command exits 4, `PILOT_WORKING`, when it says it); `--yes` answers yes in advance. A message waiting for the Pilot, or sent during the restart, is kept and typed once into the new session. With `--fresh --bypass-permissions`, the new session runs in `bypassPermissions`, like an executor: nothing checks its commands any more, the container stays the boundary. Use it when auto mode's checker gives no verdict; the next restart (`forge pilot --fresh`, `forge team up`) puts it back in `auto`, and a restart by `forge team up` says so when it leaves that mode. If a conversation change or conditional send holds the lock, `--fresh` exits 1 with `pilot_busy` before replacing the Pilot. Retry in a moment. After an attempted opening, exit 2 means the session or ticket notice could already have changed. Check the Pilot terminal before retrying, especially with `--fresh`. An SSH disconnect can return 255. Opening a ticket first pushes the mirrors your machine can push (level 2), then opens the Pilot even if a repository is not up to date: a `WARNING` names each such repository with the date of its last refresh. Only a repository with no mirror at all refuses the opening. Your SSH agent is forwarded only when a repository has no other way; The pushes share half of the opening's time budget: a push not done by then leaves its repository late |
| `forge tickets [<status>…] [--json] [--watch] [--host <name>]` | The tickets under way and what waits for you (each with its priority as a word, `urgent` to `low`; the last line says how many of them await your review, the number that sets the pace, as the host counts it: nothing is said by a host that does not); **`--watch`** (`forge tickets --watch`, `forge team status --watch`): the same reading, drawn again in place every five seconds until Ctrl-C; no new protocol verb. It needs a terminal (without one it is refused: a program reads the plain form or `--json`, which does not go with `--watch`). It uses the host's shared SSH connection that the command opened at its start, never a new one per turn and never your hardware key in the background: if that connection is closed, the watch says so and stops, it does not reopen it. A line that just changed is marked with `*` for a few seconds; in `forge tickets --watch` the terminal bell rings when a ticket starts to wait for you. A host that does not answer is shown with the time of the last successful reading, and the watch reads again by itself, more and more slowly while the host stays silent. Each line ends with `[stage …, state (reason) since …]` when the host gives the stage and the state of the ticket ([stages and states](stage-and-state.md)); a host that does not give them leaves the line as it was. `forge ticket <id>` prints the same clause on a line of its own. |
| `forge ticket <id> [--json] [--spec\|--answers\|--split] [--host <name>]` | One ticket whole (in `human-review` or `pr-review`, its review report first, and the proposed title and body of each pull request after the sub-tasks), or one of its mission files; `--spec` on a ticket prepared on a screen gives the last version of the spec, saying when it is not approved yet; while the ticket is replaced on its base, what each sub-task waits for (to be replaced, waiting for an executor, being replaced, to be rechecked by the QA) and where the replacement stands ([reading](reading.md)); for a started ticket whose change has a plan waiting for your approval, one line per item (sub-task, fate, title as data) and the same summary as the loop (T-164); for a ticket held after three refusals of the QA, first what the last QA round reproaches (each defect with its sub-task, the commit tested), then the earlier rounds apart with the one fate the program states ("a fix was delivered: T-x.y", never "fixed") (T-173, optional `lastRound` field of `--json`: [reading](reading.md)); `forge-team ticket <id>` on the Pilot's side prints the same lines |
| `forge ticket <id> depend <ticket>` / `forge ticket <id> undepend <ticket>` `[--json] [--host <name>]` | Make `<id>` wait for another ticket (it counts as satisfied once that ticket is `done`; a ticket that waits for that one alone, of the same repository, starts from its branch once it has passed its QA), or stop waiting. Only while `<id>` is not launched (a started ticket only while it waits for a cancelled ticket). Refused: an unknown ticket, a ticket of another repository (for a started ticket), the ticket itself, a loop, a cancelled ticket, or a ticket base that does not keep the data ([the connector](connector.md#what-a-ticket-waits-for-optional)) |
| `forge ticket <id> chain on\|off [--host <name>]` | Set or remove the "chain" option of a ticket (capability `ticket.chain`; a host without it answers with the capability it lacks): by default a ticket that starts from the work of another waits until that ticket's review is validated (it is delivered, `pr-review` or `done`); with the option it starts as soon as the QA of the other passes. On that ticket only. A gesture in two steps, as `merged` is: the host first says what it would change (the ticket starts now, will start at the QA of the other, or goes back to waiting for its delivery) and its price (a review that changes the ticket below makes this one replaced), and the command asks before it does; a no changes nothing. A ticket already begun on another's branch stays there. Refused, saying so, when the ticket manager's adapter does not keep the option. Only the human's channel carries it, with the name given: the Pilot has no such verb ([the order of the queue](queue-order.md#chaining-an-option-of-the-ticket)) When the host lists the verb in `hello` (`ticket.chain`, `ticket.pass`, `ticket.merged`), the command sends it ([the protocol](reading.md)), the two steps by the same verb, with the same rule and the same refusals; the host's command otherwise, so nothing changes for you. |
| `forge ticket <id> pass on\|off [--host <name>]` | Pass a ticket now (capability `ticket.pass`; a host without it answers with the capability it lacks): the ticket gets a mark, with the name given and the time, and goes before every rank of the queue until it is `done` or cancelled, or until `pass off` removes it. If an executor is free the ticket takes it; if not, forge stops the worst placed mission among the tickets that are not marked (the agent has 60 seconds to commit, its commits and interim report are kept, the sub-task goes again at its rank). A marked ticket is never stopped: when every executor carries one, nothing is stopped and the ticket waits, first of the queue. It launches no ticket, answers no question and lifts no wait. A gesture in two steps, as `merged` is: the host first says what it would do (which mission of which ticket it would stop, or that the ticket waits) and the command asks; a no changes nothing. `forge ticket <id>` says that the ticket passes now and which mission was stopped for it. Refused, saying so, when the ticket manager's adapter does not keep the mark. Only the human's channel carries it, with the name given: the Pilot has no such verb, and its `priority` verb stops nothing ([the order of the queue](queue-order.md#pass-now-the-gesture-of-the-human)) When the host lists the verb in `hello` (`ticket.chain`, `ticket.pass`, `ticket.merged`), the command sends it ([the protocol](reading.md)), the two steps by the same verb, with the same rule and the same refusals; the host's command otherwise, so nothing changes for you. |
| `forge ticket <id> pause [--host <name>]` / `forge ticket <id> resume [--host <name>]` | Pause a ticket ("not now", capability `ticket.pause`; a host without it answers with the capability it lacks), or resume it; when the host announces the capability and lists the verbs `ticket.pause` and `ticket.resume` in `hello`, the command sends those verbs ([the protocol](reading.md)), and the host's command otherwise: nothing changes for you ([pause a ticket](tickets.md#pause-a-ticket)). A pause puts a mark on the ticket (your name, the time), hands nothing more out for it, and stops the missions it has under way with the stop of a cancellation (60 seconds to commit, the commits and interim report kept, the sub-task goes `ready` again, the executor is freed). Launching the ticket, or passing it now, lifts the pause too; answering, approving and commenting do not. `resume` removes the mark: the ticket goes back to its rank. Not the pause of an executor (`forge team pause <executor>`). On the host: `forge team pause-ticket <ticket>` and `forge team resume-ticket <ticket>`, one JSON line, with `stopped` (the missions stopped) and `pilot` (`told`, `not told`, or `null`) |
| `forge call ticket.resume-cancelled` (and **Resume the cancelled ticket** in the loop of `forge`) | Resume a cancelled ticket as a new, linked ticket that starts from its branches (capability `ticket.resume-cancelled`, [resume a cancelled ticket](tickets.md#resume-a-cancelled-ticket)): `id` is the cancelled ticket, `gesture` makes the call replayable; the answer names the new ticket |
| `forge call ticket.decide-brief` (and the entry of the loop of `forge` on a ticket whose brief changed) | Decide what a changed brief does to a ticket (capability `ticket.brief-change`, [a changed brief](briefs.md)): `decision` `continue` (no effect, the transitions resume), `change` (a new version of the spec or the plan: `file`, `revision`, `text`, `gesture`, as `ticket.request-change`) or `cancel`. The loop sends a `gesture` only with `change`, and the orchestrator ignores one sent with `continue` or `cancel`. Reserved to the human. |
| `forge call ticket.request-change` / `forge call ticket.withdraw-change` (and **Ask for a change** in the loop of `forge`) | Ask a change of the spec or the plan of a ticket that has started, or withdraw it (capability `ticket.change`, [change after the launch](tickets.md#change-the-spec-or-the-plan-after-the-launch)). The change is open: the ticket's transitions are held (no sub-task, no QA, nothing shipped; `forge ship` is refused), no mission is stopped, and the ticket is `you` with the reason `change`. `forge call ticket.request-change` takes `{id, file, revision, text, gesture}` on the last version of the file; `ticket.withdraw-change` takes `{id}` and lets the transitions resume. A host without the capability only accepts the change in review, before the launch |
| `forge call ticket.approve` after the launch (and **Approve** in the loop of `forge`) | Approve the version the Pilot deposited for an open change (capability `ticket.plan-fates`, [the fate of the sub-tasks](tickets.md#the-fate-of-the-sub-tasks-applied-when-you-approve-the-plan)). `{id, file, revision}` as before the launch, and for a plan `discard` (the redone sub-tasks that start from their base) with `confirm: true`. Only the approval of a plan stops a mission, and only that of a redone or removed sub-task; the transitions resume at once. In the loop, each item of the version says its sub-task and its fate (kept, to redo, removed, new) on a line of its own, apart from its text, and a summary computed by forge (never the Pilot's text) comes before the menu: the count by fate, the missions that will be stopped (fixes included), which sub-tasks already have commits (`unknown` for one not finished and with no branch: forge never says "no commits"), a removed sub-task with commits under a kept one of the same repository (those commits stay in the kept branch and ship with it), and that the ticket goes back to development. An approval that redoes or removes a sub-task, or stops a mission, asks a yes that repeats the summary; a no sends nothing. A plan that only keeps and adds asks no more than before. Approving the spec of a started ticket no longer waits for the Pilot: forge writes it and closes the change. A host without the capability `ticket.plan-fates` shows the plan as before |
| `forge ticket <id> accept [--host <name>]` | Accept a ticket held for you after a refusal of the QA, and ship it despite it; or, after a first or a second refusal, accept it earlier (capability `ticket.accept`, and `ticket.accept-early` for the second; it then says which fixes it stops and cancels, and the ticket waits for the dossier that a short QA produces before it comes to you: [tickets](tickets.md#qa); a host without it answers with the capability it lacks). It reads the last verdict and its defects, names them (the security ones first, apart) and asks; a no changes nothing. A yes carries the verdict it read: the orchestrator refuses it if it is no longer the ticket's last one. The defects go to the notebook, who accepted and when stay in the ticket, the review report and the pull request texts say it ([tickets](tickets.md#qa)). A gesture of the human alone. On the host: `forge-host team accept-ticket <ticket> [<verdict> confirm]`. |
| `forge ticket <id> relaunch [--host <name>]` | Relaunch a ticket held after three refusals of the QA with an instruction (capability `ticket.relaunch`; a host without it answers with the capability it lacks). The instruction is read on stdin (at most 8192 bytes, no secret). The fixes of the remaining defects start with it quoted as your words, the ticket goes back to `dev`, the refusals count starts again at zero, and the instruction is kept in the ticket with your name and the time ([tickets](tickets.md#qa)). A gesture of the human alone: the Pilot and the executors have no such verb. On the host: `forge-host team relaunch-ticket <ticket>`, the instruction on stdin. |
| `forge ticket <id> merged [--host <name>]` | Say a ticket is merged, from `dev`, `qa`, `human-review` or `pr-review` (capability `ticket.merged`; a host without it answers with the capability it lacks and `forge update --host`). The host proves, in its own repository, that the branch of every sub-task is in its repository's base (the one proof of "merged": its tip is there, or merging it into the base changes nothing in the base's tree, whatever the commit ids, a squash too; a note written after that proof, or on your word, is not proven again); it never takes this machine's word. It then says what it undoes (an executor released, the QA that will not start) and asks before doing it; a no changes nothing. If the base does not contain a branch it refuses, naming the branch, the base and what is missing, and writes nothing. If the host cannot prove a branch (a mirror out of date, a conflict of the proof), it shows the reason and asks whether to close the ticket on your word; the ticket's journal then says it was closed by you without proof. Then the ticket is `done` with no QA. `forge sync` does the same by itself for pull requests it reads as merged, and never on "not proven"; this is the gesture when it cannot. When the host lists the verb in `hello` (`ticket.chain`, `ticket.pass`, `ticket.merged`), the command sends it ([the protocol](reading.md)), the two steps by the same verb, with the same rule and the same refusals; the host's command otherwise, so nothing changes for you. |
| `forge ticket <id> option <approve-spec\|approve-plan\|launch> <on\|off> [--json] [--host <name>]` | Ticks (`on`) or unticks (`off`) an option of [the preparation](preparation.md) (`ticket.option`, T-133; needs the host capability `ticket.options`): the version the Pilot deposits next is approved by forge (one version, then the option unticks itself), or the ticket launches as soon as its spec and split are approved. What an option approves is an agent's text that no person read; the ticket and the review report say so. Refused by a ticket base that does not keep options |
| `forge ticket <id> launch [--json] [--host <name>]` | The third gesture of [the preparation](preparation.md) (`ticket.launch`, T-133; needs the host capability `ticket.launch`): the spec and the split in progress are approved, the ticket is `ready`; launching creates its sub-tasks and starts the development. It asks nothing (a launched ticket is paused or cancelled), with or without `--json`. Refused while the spec or the split is not approved; a ticket already launched answers `already` |
| `forge ticket <id> replace [--json] [--host <name>]` | Put a ticket in review back on the QA path (`ticket.replace`, T-56): its stack is replaced on its base, an agent reads what arrived on the base against what the stack does, then the QA runs again. forge leaves a reviewed ticket where it is when its base moved without a text conflict, and a delivered ticket in text conflict is replaced without it (T-199); this is how you ask for the replacement when there is none. Nothing else starts it. It asks first (the QA and the review start over): a no, or no terminal, sends nothing; `--json` sends without asking. When the host says the stack is not behind its base, nothing is replaced and only the QA and the review run again: the command says so (a `not-behind` warning) and does not refuse. A ticket that is not in `human-review` or `pr-review` is refused |
| `forge ticket <id> priority <urgent\|high\|normal\|low\|none \| 0-4> [--json] [--host <name>]` | Change a ticket's priority (`ticket.priority`), by word or by number: 1 `urgent`, 2 `high`, 3 `normal`, 4 `low`, 0 `none` (the French words `urgente`, `haute`, `normale`, `basse`, `aucune` are taken too). The host always receives the number; the numbers stay the data of the ticket and of the protocol, the words are for reading and typing. It counts at the next hand-out; a mission under way keeps its executor. Refused, saying where to change it, when the ticket manager's adapter does not take it. `forge tickets` shows it and lists the tickets in the order they will go; a ticket that another ticket waits for goes with the priority of that one, shown `(high for T-70)` after its own priority word ([a ticket waits for other tickets](tickets.md#a-ticket-waits-for-other-tickets)), also in `forge ticket` and the console |
| `forge ticket <id> prs [--json] [--host <name>]` | Each pull request of a ticket: open, merged or closed, its checks one by one, its review and what keeps it from merging, read with `gh` on your machine at that moment, kept nowhere ([reading](reading.md#forge-ticket-id-prs---json)) |
| `forge sync [--watch [<minutes>\|<seconds>s]] [--json] [--host <name>]` | Refresh the host's mirrors, by level for each repository: with a deploy key the host refreshes it alone; else, with `gh` logged in and a working clone the project knows, your machine reads GitHub over HTTPS with the `gh` credential (only its `refs/forge/mirror/*` references move in your clone: never your working tree or local branches) and pushes branches, tags, deletions and the default branch to the host's mirror (`forge team receive`), with no touch and no agent; else on demand, through your SSH agent forwarded in a connection of its own (a hardware key asks for a touch). It then tells the host which pull requests are merged, with the merge commit of each (the host keeps them, so a ticket that waits for this one starts as soon as the mirror holds that commit); outside `pr-review` the host only takes the branches it finds in its own base: when GitHub says a pull request merged and the host does not find its branch, `forge sync` names that sub-task and branch with the host's reason, says to run `forge sync` again once the mirror is refreshed and then `forge ticket <id> merged` (which refuses, naming the branch, the base and what is missing, if the base does not contain it, and, when the host cannot prove it, shows why and offers to close the ticket on your word), counts it apart (`2 of 3 merged; T-4.3 not proven by the host, the ticket stays open`; `--json` lists it in `unproven` of the ticket, absent when none or from a host from before), and never says the ticket is done; needs `gh auth login` for the pull requests. `--watch` repeats every 5 minutes (1 to 60 minutes, or 10s to 3600s), and is a background process for the connection: a host that waits for you (see `forge connection open`) is not asked again: its pass fails at once, naming `forge connection open`. It refreshes the deploy-key and the pushed-by-your-machine repositories, never forwards your agent, so it leaves the on-demand ones alone, and says which, why, and the remedy (`gh auth login` and a clone, a deploy key, or a `forge sync` by hand). A repository with `lfs` stays at levels 1 and 3 . A repository pushed by your machine that does not answer for 30 seconds is told on standard error (what it waits for, and since when); Ctrl-C then skips that repository only (`not refreshed: skipped by you…`; the next pass redoes it from the start, forced and complete, so a cut in the middle of the reference updates is repaired then) and goes on to the next. It says what it did for each repository (`refreshed`, `not refreshed: <why>`, or `nothing to do, the host refreshes it by itself`), and, for a repository that holds a ticket back on its mirror alone, which ticket and what lifts it It also closes the pull requests that have no object (T-221, capability `tickets.pr-closing`): those the host lists for a cancelled sub-task or a cancelled ticket, also in a ticket that is `done` or `cancelled` (the list tells it how many each has, so only those are read). Before each `gh pr close` it checks on GitHub that the address is the one noted on the sub-task, on the ticket's repository, with `agent/<sub-task>` as head branch, open and not merged; otherwise it closes nothing and says so in one line. It leaves a fixed comment (the sub-task or the ticket was cancelled, and which sub-task carries its content when the host knows), never deletes a branch, never reopens a pull request, and tells the host (`forge-host team pr-closed`), which notes it in the ticket. A failure is one line, changes nothing, and is tried again at the next pass; a host without the capability closes nothing. |

### The steps file and the answers given in advance

For a program that follows a long command without reading its text (the console's engine), `forge update` and `forge install` take `--steps-file <path>`. The path is absolute and is a regular file (never a folder or a pipe), and belongs to one run: a step is read once, so a second run writes to a new file; the file is created with mode 0600 if it is not there, and lines are added to it. Each line is `steps/1 <begin|end|fail> <step>`: the step that starts, ends or fails, one at a time. Without the option nothing is written and the output, the questions and the exit code are exactly the ones of a terminal. Nothing is written to the terminal either way.

- `forge update` announces five steps: `verify`, `deploy`, `orchestrator-control`, `executors`, `pilot`. The last three are the phases of `forge-host team converge`, which `forge update` runs with `--announce-steps` only when it has a steps file: the host then prints one line `@@forge-step 1 <begin|end|fail> <phase>` at each phase boundary. `forge update` reads exactly those lines (a known phase, the exact format, nothing else), takes them out of what it shows, and writes them to the steps file; no free text is read. A host `forge update` has just deployed is the new one, so no capability is asked. If the check refuses, `verify` is the step that failed. A phase the host does not announce stays unannounced: a reader shows it as not started, never as invented.
- `forge install` announces the steps it runs, listed in its row above.
- A reader that meets a line that is not in the format, a step that is not in the command's list or an event out of order ignores the line: it invents no step.

`forge update --answer <question>` gives in advance a yes to one of the questions `--force` asks, so that a program can run the command with nobody at a terminal. The list is closed, and any other value is refused before anything runs:

| `--answer` | The question |
|---|---|
| `deploy-without-version` | Deploy this checkout without knowing what the host runs (the host did not say its commit) |
| `go-back-or-diverge` | Go back to an older checkout, or diverge from the commit the host runs |

An answer opens only its own question, and does not need `--force`; `--force` is never given blind. A question nobody answered (no `--answer` for it, no terminal) gets no answer, and the command refuses with `Nothing was deployed on <host>`: it never waits. `forge install` has no `--answer`: its questions go back to the terminal.

A command that leaves something for you to do ends on a separate final block: a blank line, a title, then one action per command (what to do and why, its cost, whether it can wait), the full command alone on its line, the host named. Several reasons for one command are one action; nothing to do, no block. `forge update`, `forge install`, `forge project`, `forge team up` (a VM that waits for a restart because it holds a mission), `forge fetch <ticket>` (how to review the stack), `forge ship` (when the host did not mark the ticket shipped) and `forge sync` (a repository not refreshed, a host to update) write it, and `forge attach` too; `forge sync` and `forge attach` also say when this clone is behind the host's forge (`git pull`), without blocking what the protocol still allows. It is coloured only on a terminal, never when piped, with `NO_COLOR` or with `--json`; with `--json` it goes to standard error, so what a program reads does not change.

With `--json`, the commands on the protocol (`tickets`, `ticket`, `briefs show` and `agents`) print the protocol's answer line, as `forge call` does, a refusal included, with its exit codes; the others that fail end their standard error with one JSON line, `{"version": 1, "error": {"code", "message"}}`, in place of their `Error:` line (see [Reading from your machine](reading.md#the-json)).

Cancelling a sub-task under way (**Cancel sub-task** in the menu of a ticket in `dev`) asks which one, why, and a yes that
names the sub-tasks stacked on it; they go on without it. A delivered sub-task (it has a pull request) is cancelled only after a yes that names that pull request: it leaves the stack, and forge closes its pull request from your machine right after the cancellation when `gh` is ready (the command and the console), else at your next `forge sync` (T-221; see `forge sync`). When a fix is under way (the one cancelled, or one that goes with its target), the yes also says that the commits it already made stay on the branch it fixes: nothing is undone, and the ticket keeps a note saying so. If the executor could not be released, the next turn of the orchestrator releases it, again each turn while it still holds the cancelled sub-task. It is not a command of its own either; a script sends
`forge call ticket.cancel-subtask` (see [Reading from your machine](reading.md)). A sub-task that is merged (its pull request is noted merged, or the host finds its branch in the repository's base) is not cancelled, by this gesture of `forge` or of the console: it is refused, with the reason and `forge ticket <id> merged`, which marks it merged instead. Undoing merged code is another sub-task or ticket.

`forge ship` also delivers what is missing of a half-delivered ticket (the bottom merged, a branch never pushed) that the replacement sent back to `dev` or `qa`, as long as what the review saw has not changed: the ticket's last verdict is an ok that sent it to the review, no sub-task is under way, the number of sub-tasks done is the one that verdict noted, and no agent has touched a branch since the verdict (a branch sent to an agent to be replaced, or a development or rebase mission started after it; a branch the host's program replayed without conflict changes its tip, not what the review saw). The host reads this in the ticket (`forge team ticket`, field `review`), and the reserved channel reads it again when `forge ship` reports the pull requests. Otherwise it refuses, saying what changed.

Answering, cancelling, retrying and the gestures of a screen (preparing a
ticket, a comment at any stage (or the older note and message to the Pilot), a change or an
approval, a new ticket, writing to the Pilot or reading it) are entries of
the loop: no command of their own. A script sends them with `forge call
<verb>`, `--by <name>` naming who acted.

**Retry what is stuck** (`ticket.retry`) also lifts `agent-silent`: when an
agent's turn ended twice without handing in the mission (no `forge-team done`,
`ask` or `no-object`), forge releases it, gives the sub-task out once more, then
sets it aside and gives it out no more until this gesture. The same holds for a
QA mission, and for a release that failed three times in a row (the copy of the
commits was refused or too slow): the mission stays held, forge stops trying and
shows the problem until this gesture
([reading](reading.md#the-codes-of-a-problem)). It lifts `no-object-repeated` the same way: a sub-task
with fixes or a pull request, returned as without object after you sent it back twice.

**Cancel a sub-task** is one of them, in the menu of a ticket in development
(`ticket.cancel-subtask`): choose a sub-task that is not done, give a reason,
say yes. The reason is written on the ticket, the executor holding the sub-task
is released and the ticket goes on. The sub-tasks stacked on it are named
before the yes and go on without it; the last live sub-task is refused (cancel the ticket). Only you can do this: the Pilot, asked to
cancel a sub-task under way, tells you this gesture and applies nothing.

### Your review command

Between `forge fetch` and `forge ship`, you read the agents' work. `forge
review <ticket>` (and **Review the diff** in the menu of a ticket in
`human-review`) fetches the ticket's stack, then runs the review command you
set in `~/.config/agent-forge/review.json` (under `$XDG_CONFIG_HOME` when it
is set), in the ticket's working clone, on the terminal. Without that file,
the ticket's menu offers **Set up a review command** instead, and the command
says where to write it.

`forge review setup` (and **Your review command** at the loop's home) writes
that file for you. It offers two models, a tool that takes a range
(`<program> {base}...{head}`) and a tool run in the folder of the top of the
stack (`<program> {tree} {base}`), where you type the program and its options,
or your own command, its words separated by spaces. It shows the file it
wrote. A command already set is shown first, and replaced only after a yes.
A word with a space in it is written in the file by hand.

The file holds one list, the program first, then its arguments, never a
shell line. In each argument, `{clone}` becomes the clone's folder, `{base}`
the ticket's base (`refs/remotes/origin/<branch>`) and `{head}` the top of
its stack (`refs/remotes/<team>/agent/<sub-task>`), both as `forge fetch`
leaves them in the clone. For a tool that compares a folder with a reference
rather than taking a range, `{tree}` becomes a folder where the top of the
stack is checked out, apart from your clone (which does not move): a worktree under forge's data, put back on the top of the stack at
each review, so a change made there does not last. With `{tree}`, the command
runs in that folder; without it, in your clone. `forge review` fetches the
base branch by name before running it, so `{base}` is GitHub's latest even in
a clone that follows a single other branch.

```json
{"command": ["git", "difftool", "--dir-diff", "{base}...{head}"]}
```

```json
{"command": ["<your-tool>", "{tree}", "{base}"]}
```

A diff tool with a guided tour (steps, a summary of each, how much attention
each needs) takes the same shape: its program, then the arguments that open
the range from `{base}` to `{head}` in `{clone}`, or `{tree}` against
`{base}`, as its own documentation writes them. forge adds nothing to your command. Never put in it an option
that shares or publishes the review (a link, an upload, a sync to a
service): the code you review is a client's, and it does not leave this
machine.

`forge ship`, `forge comments`, `forge pilot` and `forge ticket` take a ticket, which can be left out: at a terminal, the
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
| `forge-host team converge [--announce-steps]` | (`--announce-steps`: print one `@@forge-step` line at each of its three phases' boundaries, for `forge update --steps-file`; without it nothing changes.) Create the missing containers of the project, start the stopped ones, bring every container's files and the orchestrator up to date, and list them; a container the configuration no longer declares is reported and left alone |
| `forge-host team preview start\|stop` | The project's preview container, `agent-preview`: `start` builds it if it is missing or its settings changed, puts it back in its clean state (nothing the last preview wrote stays), starts it (it does not get the executors' environment file); `stop` stops it. An instance of that name that is not forge's preview container is refused and left alone |
| `forge-host team preview run <ticket> [--ports <c>=<m>,…]` | Runs the launch list of the ticket's repository in the preview container, on the top of the ticket's stack (from the agents' mirror); the terminal first says the repository, the ticket and the commit. A repository without a list is refused before anything starts, and there is no preview of the base branch. It runs the list's steps one after the other, then its services together, each as the agent's user, with each line of their output on your terminal, made printable. When the host has less free memory than `preview.memory`, it proposes to pause the project's executors one by one (free ones first, then the session started last), each after a yes and its rest, and resumes them when the preview stops; a no, or no terminal to ask, refuses before starting anything and names the executor to pause. `--ports` gives the address the Mac shows for a forwarded port (`FORGE_PREVIEW_URL_<c>`), a port the list forwards only. One run at a time on the host: another is refused while it lives. Ctrl-C, or the end of the terminal, at any step, stops the services and the container; so does a step past 30 minutes, or 30 minutes without a browser connection. Once its pages answer, it notes the commit on the ticket with its repository, once per commit |
| `forge-host team preview pipe <port>` | One connection to a port the running preview forwards, carried by its standard input and output to the service through `forge-pipe` in the preview container. Refused when no preview runs or the port is not one the launch list forwards. `forge preview` runs one per connection of the browser |
| `forge-host team apply install\|restart…` | Apply now, to the VM executors already there, only what a change of their settings asks (called by `forge project`): `install` the apt packages, `restart` for memory, CPUs or disk. A VM that holds a mission, or that is paused, is marked instead (a paused VM is never started here) and done once it is free; no file, clone or token is touched (`team converge` does that) |
| `forge-host team assign`, `release`, `pause`, `resume`, `status`, `sync` | Give an executor a sub-task (your hand, without the orchestrator), free it, pause it at rest and resume it, show each container's mission and session and the orchestrator's state, refresh a repository's origin mirror |
| `forge-host team briefs-push <set> <seen> [force] [options=<json>]` | What `forge briefs push` runs on the host: the archive of the briefs sent on stdin, `<seen>` a JSON object of each brief's name and the version this machine saw (a number, or `null`); the host replaces those briefs if their versions match, else refuses and writes nothing. `force` (after a yes) only lifts the refusal of the files the Pilot wrote and nobody pulled; the versions are always checked. `options=<json>` (T-133, capability `briefs.options`): `{"by", "options": [...]}`, the options of the briefs sent, kept for the tickets that come from them; `"chain": true` (capability `briefs.chain`) is the chain option, kept the same way. `briefs-receive`, its whole-set predecessor, is refused |
| `forge-host team briefs-send <set> [<briefs>]` | The archive on stdout of the files the Pilot wrote and nobody pulled, and of every file of the briefs named (a JSON array of brief names, which `forge briefs pull` fills with those that changed on the host); an older host ignores the names and sends the Pilot's files only |
| `forge-host team briefs-remove <set>[/<brief>]` | Remove a set, or one brief of it (its version goes up, its Pilot marks go), under the refusals of `forge briefs remove`; one JSON line |
| `forge-host team briefs-versions <set>` | The version and file hashes of each brief of a set, as one JSON line (what `forge briefs pull` reads to record the version it saw) |
| `forge-host team briefs-changed <n>` | Tell the orchestrator and the Pilot again of a recorded brief change, when a push could not reach them |
| `forge-host team shipped <ticket>` | What `forge ship` runs on the host once it pushed: `{prs, alignments?, tips?}` on stdin, or `{tips}` alone (capability `git.shipped-tip-on-refusal`, T-198). It marks the ticket shipped through the human's channel and keeps the signed tip of each branch **whether the channel accepts or refuses**; with `tips` it answers `{"marked": true\|false, "tips": <n>}` (see [reading](reading.md)) |
| `forge-host team pr-closed <ticket>` | What the workstation did with the pull requests to close (T-221, capability `tickets.pr-closing`): `[{subtask, state, reason}]` on stdin, `state` `closed`, `already-closed` or `merged`, `reason` the one `prsToClose` gave. The control takes the address from its own sub-tasks, refuses a sub-task it does not ask to close, notes `[forge pr] closed: <sub-task> <address> <reason>` (read by a shared parser, written once) and answers `{"noted": n, "already": m}`; a ticket `done` or `cancelled` is accepted. A failure of the workstation is not sent: nothing is written and the next pass asks again |
| `forge-host rpc [--session]` | Answer one request of a screen: the request in JSON on stdin, one answer line on stdout ([the protocol](superpowers/specs/2026-12-06-host-rpc-design.md)). `forge call <verb>` reaches it from your machine. With `--session` (optional; the console's engine uses it), one connection serves several reads, one JSON line each with an `id`, and closes by itself ([reading](reading.md), « Cost of a call, and the session ») |
| `forge-host list` | Every container: repository, kind (container or vm), egress, state, image build |
| `forge-host stop [<owner/repo>] [--force]` | Stop a container; refused while a task has uncommitted changes, unless `--force`. Commits are not checked: fetch them first |
| `forge-host delete [<owner/repo>] [--force]` | Delete a single-agent container, with the same guard. Its workspace and the host's mirror stay |
| `forge-host egress [<owner/repo>] [strict]` | Show a container's egress (its eth0), or move a stopped container that still has the old direct rule behind the proxy. There is no `open`: no command gives a container a direct way out. `forge update` and `forge team converge` move every old container, one by one ([the passage](updating.md#every-container-goes-out-by-the-proxy-the-passage-of-a-forge-in-place)) |
| `forge-host egress log [<owner/repo>]` | The egress proxy's recent requests |
| `forge-host image build [--vm]` | Rebuild `agent-base`, or with `--vm` `agent-base-vm`, the image of VM executors (a host with VM support) |
| `forge-host completion bash` | Bash completion (already installed on the host by Ansible) |

A bracketed argument left out is asked for, as a numbered menu.

`forge --help` lists your machine's commands, grouped by moment (start, work,
ship, machines); `forge-host help`, on the host, the ones a human runs there.
`forge help host` says where those are (`ssh <host> forge-host help`).
`forge help internal` and `forge-host help internal` list the commands each
program calls itself (on your machine `hc-via`, `call`, `connection`, the screen's gestures;
on the host `api serve`, `notify`, `upload-pack`, `hc-exec`, the `forge team`
verbs your machine's commands read). A host command typed on your machine says
where it runs and what does it for you from here.

`forge team sync <repository>` follows the repository's level: a deploy key, the host reads it (no agent); level 2, your machine pushes it (no agent); otherwise your SSH agent is forwarded, for the gesture you launched. `forge update`, `forge init` and `forge project`'s check of a repository go the same way: `forge update` and `forge init` run `forge team up`, and `forge project` pushes a level 2 repository, its first copy too, before the host checks it, instead of forwarding the agent.

`forge team receive init|pack|default|end <repository>` is on the host too: it is the receiving end of a
repository whose origin mirror your machine pushes (level 2; the protocol is in
[the protocol page](reading.md#forge-team-receive-level-2-a-mirror-pushed-by-your-machine)). `forge sync` calls it.

The single-agent `forge start`, `forge attach`, `forge resume` and
`forge finish`, and the herdr tabs, popups and key bindings that went with
them, are gone (`forge start` now brings an installed forge back), as is `forge open`
(the herdr TUI), and so are the
teams that replaced them (see [Release notes](updating.md#release-notes-the-ticket-driven-model)).
A host set up before keeps its single-agent containers, which `forge-host list`,
`stop`, `delete` and `egress` still manage; `forge-host setup` removes the old
key-bindings block once from the host's herdr config.

## Commands that no longer exist

The first contributor model is gone, and with it two commands:

- `forge cloud` (create, start, stop, rebuild, destroy a VM and its relay at one provider). A host is created
  by `forge install` on a machine that exists. A host `forge cloud` created is an ordinary remote host now:
  see [A host that `forge cloud` created](install.md#a-host-that-forge-cloud-created).
- `forge relay` (publish, pr, comment, reply, read, ci), the client of the relay VM, on the dev VM. Its
  replacement is the GitHub App of [Contributor mode](contributor.md).
