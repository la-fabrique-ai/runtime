// L'aide de la machine de l'humain (first install, §6.2, décision 71) : une aide courte, en trois blocs
// (plan de la petite CLI, tâche 5), toutes ses commandes groupées par moment (forge help all), et
// celles que forge appelle lui-même de ce côté. Celles de l'hôte sont dans le programme
// de l'hôte, forge-host (host/src/services/help.ts) : `forge help host` le dit en une ligne (décision 4).

const SHORT = `Usage: forge [<command>] [args]   (on your computer)

  forge                     The loop: what waits for you, then every ticket, briefs and the Pilot
Set up
  init                      From nothing to a Pilot that knows what to build
  start                     Back to your forge after closing everything
  console                   Open the console (macOS, Linux; once forge init set it up)
  install                   Install or update a forge host, its system included
  update                    Deploy this checkout's forge on an installed host
  project                   Declare the host's project, or change it
Work and deliver
  tickets                   The tickets under way, and what waits for you
  ticket <id>               One ticket whole
  briefs                    The brief sets on the host
  pilot [<ticket>]          Open a ticket with the Pilot
  fetch [<ticket>]          Fetch the agents' branches into this clone
  review <ticket>           Fetch a ticket's stack, then open your review command on it
  review setup              Set your review command, from a model or your own words
  ship <ticket>             Re-sign a ticket's stack, push it, one PR per sub-task
  comments <ticket>         Hand the members' new PR comments to the Pilot
  hosts                     The forge hosts of this computer
forge help all: every command`;

const ALL = `Usage: forge [<command>] [args]   (on your computer)

The loop
  (no command)                      At a terminal: what waits for you, then every ticket, a new ticket, the
                                    briefs and the Pilot; a gesture the host offers appears there

Start
  init [--json] [--host <name>] [--agent <claude|codex|opencode>]
                                    From nothing to a Pilot that knows what to build: the tools, the machine,
                                    its size, the install, the project, the team, the agents (pilot, dev and
                                    qa run the chosen agent from the first mission), the first brief; run again,
                                    it resumes at the first step not done (--json: each step's state). --agent
                                    chooses the agent that runs the forge and stores the choice on this machine
  start [--fresh [--yes] [--bypass-permissions]] [--host <name>]
                                    Back to your forge after closing everything: start the VM if it is stopped,
                                    bring the team up if it is not, sync Le Studio (tickets and briefs, the
                                    briefs pulled here), start the Pilot, open the console on it
                                    (--fresh: the Pilot in a new session even if one runs; asks first when it works, --yes says yes)
  console                           Open the console that forge init set up (macOS, Linux); not set up, says how
  install [--remote <address>] [--host <name>] [--ssh-persist <duration>] [--ask-again] [--reinstall]
                                    Install or update a forge host, its system included: the local Lima VM
                                    by default, a new remote VM with --remote, an installed host with --host;
                                    the shared SSH connection lasts 8h after its last use, or --ssh-persist
                                    (30m, 2d); --ask-again asks the questions answered no before; a host that is
                                    already a forge stops it (forge attach), --reinstall installs over it
  update [--host <name>] [--force]  Deploy this checkout's forge on an installed host, run forge setup, then
                                    what team up does (forge install also updates the system); it refuses a
                                    checkout that does not contain what the host runs, --force goes on after a yes
  project [--json] [--host <name>]  Declare the host's project, or change it: its repositories and their
                                    clones here, its size, where the briefs live (--json: the project as it is)
  project app-link <organisation>   Contributor mode: the link that creates the GitHub App, filled in (creates nothing)
  project app-key <key-file>        Contributor mode: send the App's key to the host over SSH, never shown or kept
  project app-check <owner>/<name> [--branch <name>] [--app-id <number>]
                                    Contributor mode: is this repository ready? Each refusal with its cause and remedy
  project contributor <repository> on|off [--app-id <number>]
                                    Contributor mode: set it for a repository of the project (on only when it is ready)
  project app-remove [--yes]        Contributor mode: erase the App's key from the host and put every repository back to delivery by you
  project prepare send <folder>     Send the script that prepares each executor (prepare.sh and its files), played in root before any secret; says its effect first
  project prepare show [<file>]     Read the script and the state of each executor, or one file of it
  project prepare output <executor> The whole output of the script on one executor, shown as data
  project prepare remove [--yes]    Remove the script (asks first); the executors that played it are redone
  connect studio [--host <name>]    Import a Studio epic's tasks as tickets: its URL and an API token, then
                                    pick the epic; run again to change the token, or to disconnect
  add codex [--host <name>]         Store this machine's Codex login (codex login) on the host, then converge
  add claude [--host <name>]        Store a Claude token (claude setup-token) on the host, replacing its own,
                                    then converge
  add opencode [--host <name>]      Store this machine's OpenCode login (opencode auth login) on the host, then
                                    converge
  agents [models] [--json] [--host <name>]
                                    The tool (claude, codex or opencode), model and effort of the Pilot, development, QA
                                    and of tickets; what each container runs; the models on offer
  agents set <target> <claude|codex|opencode> [--model <name>] [--effort <level>] [--small-model <name>] | agents unset <target>
                                    Target: pilot, dev, qa, T-3 (its development and QA), T-3/dev, T-3/qa;
                                    an OpenCode model is provider/model (anthropic/claude-sonnet-5-5)
  team up [--host <name>]           Converge the project on the host, then add each container as a Herdr App machine

Work
  briefs [--host <name>]            The brief sets on the host
  briefs show <set>[/<path>] [--json] [--host <name>]
                                    A set's files, or one text file
  briefs entries <set> [--host <name>]
                                    The entries of a set (a file, or a folder) and where each stands
  briefs push [<folder>] [--name <set>] [--brief <brief>] [--force] [--chain] [--host <name>]
                                    Send the briefs that changed here (or the one named) to the host, each replacing
                                    its own copy; the host refuses a brief it changed since you last saw it, and a
                                    push never removes a brief. --force replaces what the host holds of a brief
                                    you have not seen, after a yes. Without a folder, the one forge project set
  briefs pull [<folder>] [--name <set>] [--host <name>]
                                    Bring back the briefs the host changed since you saw them (the Pilot's,
                                    another machine's), never over a brief you changed too: it is said, left as is
  briefs remove <set>[/<brief>] [--host <name>]
                                    Remove a brief, or a whole set, from the host, after a yes; never the
                                    Studio's, nor one that tickets under way come from
  briefs set-columns <set>/<path> ['<json>'] [--expect <revision>] [--host <name>]
                                    Write column values of a brief filed in a database of Le Studio:
                                    a JSON object, one key per column name; null clears a value
  pilot [<ticket>] [--fresh [--yes] [--bypass-permissions]] [--host <name>]
                                    Open a ticket with the Pilot: refresh the mirrors, then tell the Pilot
                                    (--fresh: in a new session, asked first when it works); without a ticket, start the Pilot on none
                                    when its session is not running; --bypass-permissions: the new session
                                    runs without auto mode's checker, until its next restart
  tickets [<status>…] [--json | --watch] [--host <name>]
                                    The tickets under way, and what waits for you
  ticket <id> [--json] [--spec|--answers|--split] [--host <name>]
                                    One ticket whole: briefs, sub-tasks, requests, comments
  ticket <id> depend|undepend <ticket> [--json] [--host <name>]
                                    Make <id> wait for another ticket, or stop (until <id> is launched)
  ticket <id> priority <urgent|high|normal|low|none | 0-4> [--json] [--host <name>]
                                    Change a ticket's priority, by word or by number (1 urgent, 4 low, 0 none):
                                    it counts at the next hand-out
  ticket <id> chain on|off [--host <name>]
                                    Let a ticket start from the work of the one it waits for as soon as that
                                    one passes its QA, not once it is delivered; says its price, asks first
  ticket <id> pass on|off [--host <name>]
                                    Pass a ticket now: it goes before every rank of the queue until it ends; if
                                    no executor is free it stops the worst placed mission of an unmarked ticket
                                    (commits kept); says which first, asks first
  ticket <id> pause | resume [--host <name>]
                                    Pause a ticket ("not now"): nothing is handed out for it and its running
                                    missions are stopped (nothing lost); resume it, or launch it, to go on
  ticket <id> accept [--host <name>]
                                    A ticket held for you after a refusal of the QA: accept it despite the refusal
                                    (names the defects, asks first; the defects go to the notebook)
  ticket <id> relaunch [--host <name>]
                                    A ticket held after three refusals of the QA: send its remaining defects back
                                    to work with your instruction (read on stdin); the refusals count restarts
  ticket <id> merged [--host <name>]
                                    Say a ticket is merged, in any state: the host checks each branch is in its
                                    base, says what it undoes, and asks before it does
  ticket <id> replace [--json] [--host <name>]
                                    Put a ticket in review back on the QA path: its stack is replaced on its
                                    base, then the QA runs again (forge leaves a ticket where it is when what
                                    arrived on the base does not touch it)
  ticket <id> prs [--json] [--host <name>]
                                    Each pull request of a ticket: its state, its checks, its review and its
                                    merge, read with gh on this machine
  team status [--json | --watch] [--host <name>]
                                    Each container: its mission, its session, the orchestrator's state
  team assign <executor> <sub-task> [--repository <name>] [--base <ref>] [--host <name>]
                                    Your hand on an executor, without the orchestrator: give it a sub-task
                                    (the instruction is read from stdin)
  team release <executor> [--host <name>]
                                    Free an executor
  team pause <executor> [--host <name>]
                                    Give its memory back to the host: waits until it rests, then stops it; nothing is lost
  team resume <executor> [--host <name>]
                                    Start a paused executor again, its agent back in its own conversation
  team abandon <executor> <branch> [--repository <name>] [--host <name>]
                                    The way out of an assign refused with « has commits that team/… does not
                                    have, and the reverse »: drop that branch in the executor's clone (it says
                                    how many commits, asks first, and a no does nothing); irreversible
  team remove <executor> [--host <name>]
                                    Remove an executor left after their number went down, after a yes
                                    (never one that holds a mission; its workspace stays on the host)
  team sync <repository> [--host <name>]
                                    Refresh a repository's mirrors on the host

Ship
  fetch [<ticket>] [--json] [--host <name>]
                                    Fetch the agents' branches into this clone and list the sub-tasks (with a
                                    ticket, its stack; --json: its clone and the two commits of its stack)
  preview <ticket> [--yes] [--host <name>]
                                    After a yes (--yes: no question), run a ticket's stack on the host in
                                    its preview container, by its repository's launch list; forward its ports to
                                    this Mac and show the first page in the console. Ctrl-C stops it
  preview --main [--yes] [--host <name>]
                                    Same, for the project's first repository at its base branch (origin/<base>),
                                    noted on no ticket
  review <ticket> [--host <name>]   Fetch a ticket's stack, then run your review command on it (docs/commands.md)
  review setup                      Set your review command: a tool that takes a range, one run in the folder
                                    of the top of the stack, or your own words; a yes before replacing one
  ship <ticket> [--host <name>]     Re-sign a ticket's stack, push its branches bottom first, one PR per
                                    sub-task linked as a stack (gh-stack, optional), the ticket in pr-review
  comments <ticket> [--host <name>] Hand the members' new comments on its PRs to the Pilot; all merged: done
  sync [--watch [<minutes>|<seconds>s]] [--json] [--host <name>]
                                    Refresh the host's mirrors (those without a deploy key, through
                                    your SSH agent) and tell it which pull requests are merged; --watch
                                    repeats it every 5 minutes (or <minutes>, 1 to 60, or <seconds>s, 10s to 3600s;
                                    the mirrors at most once a minute)

Machines
  hosts [--json]                    The forge hosts of this computer and their project, without connecting
  --version [--host <name>]         The commit and date of this computer's forge and of each host's
  attach [<user>@]<address>         Attach this computer to a host another computer installed: its key checked
                                    (a certificate, else a fingerprint you confirm), the project, your clones and
                                    briefs; it only reads the host
  detach <name>                     Take a host off this computer (asks first); the host is not touched
  hosts --fingerprint <name>        The key fingerprint this computer pinned for a host, to compare when attaching
  remove [--host <name>] [--force]  Uninstall a machine from this computer (asks first; refused while work was
                                    not fetched): a local VM is deleted, a remote one is left as it is
  destroy [--force]                 Uninstall forge from this computer: each machine as remove does, then what
                                    forge put here (asks first); the tools and this checkout stay

A bracketed argument is asked for when you leave it out, as a numbered menu.
With no terminal on stdin (scripts, CI) nothing is asked and the command
exits with this usage instead.
forge help host: the commands the host runs`;

const INTERNAL = `The commands forge itself calls (a human seldom types them)

  hc-via <host alias> <container> <line>
                                    The computer's end of a Herdr App machine (Herdr App runs it)
  call <verb> [--params-file <file|->] [--by <name>] [--host <name>]
                                    One request of the protocol to a host, its answer line (forge call hello)
  connection open|close [--host <name>]
                                    The shared SSH connection to the host(s), opened once without the agent (the
                                    console's launcher does it) or closed; brings the SSH alias up to date
  team summary --json               Every installed host's executors, as one line of JSON (read by the Herdr App bar)`;

export type HelpList = "all" | "host" | "internal";

/** The short help (forge, forge --help). */
export const usage = (): string => SHORT;

export function help(list: HelpList): string {
  return list === "all" ? ALL : list === "host" ? "The host's commands: ssh <host> forge-host help" : INTERNAL;
}
