// L'aide de la machine de l'humain (first install, §6.2, décision 71) : une aide courte, en trois blocs
// (plan de la petite CLI, tâche 5), toutes ses commandes groupées par moment (forge help all), et
// celles que forge appelle lui-même de ce côté. Celles de l'hôte sont dans le programme
// de l'hôte, forge-host (host/src/services/help.ts) : `forge help host` le dit en une ligne (décision 4).

const SHORT = `Usage: forge [<command>] [args]   (on your computer)

  forge                     The loop: what waits for you, then every ticket, briefs and the Pilot
Set up
  init                      From nothing to a Pilot that knows what to build
  start                     Back to your forge after closing everything
  install                   Install or update a forge host, its system included
  update                    Deploy this checkout's forge on an installed host
  project                   Declare the host's project, or change it
Work and deliver
  tickets                   The tickets under way, and what waits for you
  ticket <id>               One ticket whole
  briefs                    The brief sets on the host
  pilot [<ticket>]          Open a ticket with the Pilot
  fetch [<ticket>]          Fetch the agents' branches into this clone
  ship <ticket>             Re-sign a ticket's stack, push it, one PR per sub-task
  comments <ticket>         Hand the members' new PR comments to the Pilot
  hosts                     The forge hosts of this computer
forge help all: every command`;

const ALL = `Usage: forge [<command>] [args]   (on your computer)

The loop
  (no command)                      At a terminal: what waits for you, then every ticket, a new ticket, the
                                    briefs and the Pilot; a gesture the host offers appears there

Start
  init [--json] [--host <name>]     From nothing to a Pilot that knows what to build: the tools, the machine,
                                    its size, the install, the project, the team, the first brief; run again,
                                    it resumes at the first step not done (--json: each step's state)
  start [--fresh [--bypass-permissions]] [--host <name>]
                                    Back to your forge after closing everything: start the VM if it is stopped,
                                    bring the team up if it is not, sync Le Studio (tickets and briefs, the
                                    briefs pulled here), start the Pilot, open the console on it
                                    (--fresh: the Pilot in a new session even if one runs)
  install [--remote <address>] [--host <name>] [--ssh-persist <duration>] [--ask-again]
                                    Install or update a forge host, its system included: the local Lima VM
                                    by default, a new remote VM with --remote, an installed host with --host;
                                    the shared SSH connection lasts 8h after its last use, or --ssh-persist
                                    (30m, 2d); --ask-again asks the questions answered no before
  update [--host <name>]            Deploy this checkout's forge on an installed host, run forge setup, then
                                    what team up does (forge install also updates the system)
  project [--json] [--host <name>]  Declare the host's project, or change it: its repositories and their
                                    clones here, its size, where the briefs live (--json: the project as it is)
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
  agents set <target> <claude|codex|opencode> [--model <name>] [--effort <level>] | agents unset <target>
                                    Target: pilot, dev, qa, T-3 (its development and QA), T-3/dev, T-3/qa;
                                    an OpenCode model is provider/model (anthropic/claude-sonnet-5-5)
  team up [--host <name>]           Converge the project on the host, then add each container as a Herdr App machine

Work
  briefs [--host <name>]            The brief sets on the host
  briefs show <set>[/<path>] [--json] [--host <name>]
                                    A set's files, or one text file
  briefs push [<folder>] [--name <set>] [--host <name>]
                                    Deposit a folder as a brief set (without .git nor what .gitignore ignores);
                                    without one, the briefs folder forge project set
  briefs pull [<folder>] [--name <set>] [--host <name>]
                                    Bring back the briefs the Pilot wrote, never over a file you changed
  pilot [<ticket>] [--fresh [--bypass-permissions]] [--host <name>]
                                    Open a ticket with the Pilot: refresh the mirrors, then tell the Pilot
                                    (--fresh: in a new session); without a ticket, start the Pilot on none
                                    when its session is not running; --bypass-permissions: the new session
                                    runs without auto mode's checker, until its next restart
  tickets [<status>…] [--json] [--host <name>]
                                    The tickets under way, and what waits for you
  ticket <id> [--json] [--spec|--answers|--split] [--host <name>]
                                    One ticket whole: briefs, sub-tasks, requests, comments
  answer <ticket> <n> [--host <name>]
                                    Answer a request (the answer on stdin, or typed at the terminal)
  ticket <id> prs [--json] [--host <name>]
                                    Each pull request of a ticket: its state, its checks, its review and its
                                    merge, read with gh on this machine
  retry <ticket> [--by <name>] [--json] [--host <name>]
                                    The orchestrator tries a stuck ticket again at its next turn (forge tickets
                                    says why it is stuck)
  cancel <ticket> [--yes] [--by <name>] [--json] [--host <name>]
                                    Cancel a ticket (asks first; --yes: confirmed elsewhere, no question): its
                                    executor is released, its branches stay; --json needs --yes
  team status [--json] [--host <name>]
                                    Each container: its mission, its session, the orchestrator's state
  team assign <executor> <sub-task> [--repository <name>] [--base <ref>] [--host <name>]
                                    Your hand on an executor, without the orchestrator: give it a sub-task
                                    (the instruction is read from stdin)
  team release <executor> [--host <name>]
                                    Free an executor
  team sync <repository> [--host <name>]
                                    Refresh a repository's mirrors on the host

Ship
  fetch [<ticket>] [--json] [--host <name>]
                                    Fetch the agents' branches into this clone and list the sub-tasks (with a
                                    ticket, its stack; --json: its clone and the two commits of its stack)
  preview <ticket> [--yes] [--host <name>]
                                    Fetch a ticket, put the top of its stack in a worktree apart from the clone, then,
                                    after a yes (--yes: no question), run its web project here and show it in the console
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
  remove [--host <name>] [--force]  Uninstall a machine from this computer (asks first; refused while work was
                                    not fetched): a local VM is deleted, a remote one is left as it is
  destroy [--force]                 Uninstall forge from this computer: each machine as remove does, then what
                                    forge put here (asks first); the tools and this checkout stay
  cloud create [--host <name>]      Create the dev VM and its relay on AWS and install them (or resume
                                    that install)
  cloud start|stop|rebuild [--host <name>]
                                    Start the VMs and open herdr, stop them (disks kept), or replace
                                    the dev VM with a new one (its disk is lost)
  cloud rebuild-relay [--host <name>]
                                    Replace the relay with a new one: a new bot token, push key and
                                    signing key
  cloud destroy [--host <name>]     Destroy the dev VM, its relay and every AWS resource they use (asks
                                    first); then forge remove forgets the host

A bracketed argument is asked for when you leave it out, as a numbered menu.
With no terminal on stdin (scripts, CI) nothing is asked and the command
exits with this usage instead.
forge help host: the commands the host runs`;

const INTERNAL = `The commands forge itself calls (a human seldom types them)

  hc-via <host alias> <container> <line>
                                    The computer's end of a Herdr App machine (Herdr App runs it)
  call <verb> [--params-file <file|->] [--by <name>] [--host <name>]
                                    One request of the protocol to a host, its answer line (forge call hello)
  team summary --json               Every installed host's executors, as one line of JSON (read by the Herdr App bar)

The gestures of a screen (each takes --by <name>, --json and --host <name>; --json prints the protocol's
answer line, as forge call)
  ticket new --title <title> --body-file <file> --gesture <id> [--repository <name>] [--base <branch>]
                                    Create a todo ticket; --repository when the project declares several
  prepare <ticket>                  Open a todo ticket for the screen: the Pilot interviews you by questions
  ticket note <ticket> --body-file <file> --gesture <id>
                                    Add a precision to the ticket
  tell <ticket> --body-file <file> --gesture <id>
                                    Tell the Pilot something
  spec request <ticket>             Ask for the spec, once the interview is ended and every question answered
  request-change <ticket> <spec|split> --revision <r> --body-file <file> --gesture <id>
                                    Ask for a change on the last version
  approve <ticket> <spec|split> --revision <r>
                                    Approve the last version; the split's approval launches the ticket
  answer <ticket> <n> (--accept | --body-file <file>) --revision <r>
                                    Answer a question of the Pilot on a ticket prepared on a screen
  ticket <id> revision <spec|split> <n> [--json] [--host <name>]
                                    One version of the spec or the split, whole
  pilot send [--conversation <uuid>] [--host <name>]
                                    Send chat text from stdin to the Pilot (pilot.send, within 300 s), optionally
                                    only to the named conversation; says whether it left, did not, or is unknown
  pilot messages [--json] [--host <name>]
                                    Read the current Pilot session and its recent messages`;

export type HelpList = "all" | "host" | "internal";

/** The short help (forge, forge --help). */
export const usage = (): string => SHORT;

export function help(list: HelpList): string {
  return list === "all" ? ALL : list === "host" ? "The host's commands: ssh <host> forge-host help" : INTERNAL;
}
