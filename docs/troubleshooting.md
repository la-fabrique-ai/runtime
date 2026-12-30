# When something goes wrong

## Troubleshooting

### Nothing moves

A ticket that stays where it is says why, from your machine:

```bash
forge tickets          # a stuck ticket has a "stuck:" line under it, with its next try
forge ticket T-3       # the same, for one ticket
```

Each `stuck:` line is what the orchestrator could not do at its last turn,
such as an assign the host refused. A mission the host refused waits five
minutes before the next try (`next try in <n> min`). Fix what the line says
(it names the command to run), then try again at once: open the ticket in
`forge` and choose **Retry what is stuck** (the orchestrator forgets its
waits for it and tries at its next turn; `forge call ticket.retry` from a
script). It changes no status. Two lines you may meet:

- `web has no commit yet: push a first commit to it, then run forge sync from your machine`:
  the repository is empty. forge creates no repository and pushes nothing:
  push a first commit yourself, then refresh the host's mirror.
- `web has no branch main: push it, then run forge sync from your machine`: the
  ticket's base branch is not on GitHub (or not in the host's mirror yet).
  A ticket made without a base takes the repository's default branch, so
  this happens with a base named by hand.
- `its mirror does not have the merged work of the tickets it waits for yet`: the
  ticket waits for a merged ticket and the origin mirror does not hold its merge
  commit yet. A repository with a deploy key is refreshed by the host alone (at
  most every five minutes, checked at each orchestrator turn): the ticket shows
  `held back, not launched` with the delay, and it is listed under PROBLEMS only
  when the host did not refresh it within that delay (then read the
  `repository-refresh` problems, or run `forge team sync <repository>` on the
  host). One without a deploy key needs `forge sync` from your machine, and the
  problem says so at once. A host from before this rule does not say which
  repository has a key: the advice then gives both gestures. `its mirror was not fetched since the
  tickets it waits for were merged` is the same wait when forge has no merge
  commit to look for (a ticket merged before `forge sync` recorded them, or a
  host to update): it ends at the next fetch.

One executor refuses every mission (`executor-failing`, `cannot prepare the clone of
web: …`): the host could not prepare its clone, and the mission went to another executor.
Before each mission the host removes the lock files a git leaves behind when it is cut
mid-write (`index.lock`, `HEAD.lock`, `config.lock`, `shallow.lock`, `packed-refs.lock`
and the `*.lock` under `refs/`, in the clone's `.git`, its submodules and its worktrees),
but only when no git runs in the executor, and it follows no link. It writes what it
removed in the journal and in a `[forge host]` note on the ticket. Forge itself runs short
`git status` reads in an executor (the orchestrator's turn, `forge team status`; the console
does not read clones), so the host looks again, for about 2 seconds (4 looks, 0.5 s apart;
never more than 3 seconds of waiting plus the look in progress, which is cut after 8
seconds), before it concludes that a git runs. This wait happens while the host serves one
command at a time, so it is kept short. A git that is still there and is older than 10
seconds is not a read by forge (a read is cut after 8
seconds): the refusal says `a git is still running … for more than 10 s`, nothing is touched,
and it counts against the executor: wait for it to end, or stop it
(`incus exec <executor> -- pkill -u 1001 git`). A young git that is still there at the last look
is refused as `probably a read by forge`: nothing is touched, the mission goes to the next free
executor in the same turn, no delay is put on the sub-task, and this does not count against the
executor; the next turn tries again, so do not stop any git for it. If the same executor is cut
this way 3 times in a row, it is skipped for 5 turns (it gets no mission meanwhile, so the host
does not look at its clone every turn), then tried once more, and one `executor-failing` line says
so, with the turns left; nothing else is set aside. If that extra try is cut again, it is skipped
for 5 more turns, and so on. The count starts again at a turn where the executor is not cut this
way, at a preparation that succeeds, or at a real failure of its preparation: the line goes away
with it. Look at what runs there
(`incus exec <executor> -- ps -u 1001 -o etimes,args`). A git that times out, or a lock the host cannot clear, counts as before. An executor that fails three missions in
a row is set aside for 15 minutes and signalled by one line under its own name; fix
its clone by hand (as `aiuser`, remove the `*.lock` files under `/workspace/<repository>/.git`)
and it takes a trial mission when the delay passes (the delay is the only thing that ends the set-aside; restarting the orchestrator also does).

A session stopped on an error (`agent-silent`, the text says "stopped on an error since …" and how many of 3 relaunches were made): forge relaunches the same mission on the same executor after 2, 5 and 10 minutes of error, then releases it like the case below. Nothing to do unless the problem stays: read the screen (`hc read <machine>/agent`) and **Retry what is stuck**. A paused executor is never relaunched.

A session `working` that consumes nothing (`session-idle`): after 30 minutes without any token moving, forge types one line to the agent (stop the background commands that wait, then finish); 15 minutes later, if nothing moved, it releases the executor (the committed work is published) and the sub-task is given again once. Typical cause: a command that reads input nobody gives (`cat > file` without a heredoc). A second time the sub-task is set aside as `mission-lost-twice`: read the screen, then **Retry what is stuck**.

A sub-task whose agent finished its turn without handing in the mission
(`agent-silent`): after 2 minutes forge types one reminder line in the
session (hand in with `forge-team done`, ask with `forge-team ask`, or return
the sub-task with `forge-team no-object` and its reason; a QA is told to hand in its verdict with `forge-team done --qa-report-file` or to ask), and `forge tickets`
already shows `agent-silent` (QA missions too). Ten minutes after,
with no answer, the mission is released and a note in the ticket says so; the
commits already made are first copied to the team mirror and the sub-task is
given again once. If a second mission ends the same way, forge sets the
sub-task aside and the problem repeats each turn: read the screen
(`hc read <machine>/agent`), fix what stopped the agent, then open the ticket in
`forge` and choose **Retry what is stuck**. Tracked changes the agent left
uncommitted stay in the old clone, which takes no new mission until they are
committed or discarded. The counts are in the orchestrator's memory: restarting
it starts them again.

A problem that names no ticket (a refresh that failed, an executor whose
state is unknown) is under `PROBLEMS` in `forge team status`, and at the end
of `forge tickets`.

The host's own alerts (memory over its limits, a full disk or inodes, a pause too long) are computed by the host service
`forge api serve` every minute and kept in `<data>/api/host-alerts.json` (usually `~/.local/share/agent-forge/api/host-alerts.json`:
`{"version", "computedAt", "lines"}`). `forge team status` prints the last line `host alerts computed N s ago`. If a line says
`host monitoring: not read …`, the result is absent, unreadable or more than 3 minutes old: the service is probably stopped.
On the host, `systemctl --user status forge-api` (or the unit's name on your install) and `journalctl --user -u forge-api` say so, and its
log says `the host alerts were not computed` when a run fails. Read the file with `cat`: `computedAt` is the instant of the run.

A line `the password of the forge account … expires in N days` (or `has expired`) is the symptom of the forge account's password expiry
(SSH says `your password will expire in N days` at each login, and the login fails on the day): rerun `forge update` or the install from
the admin account; the fix of T-260 removes the expiry and the line disappears at the next run (one minute).

Studio import problems use the code `studio-import`. A rate-limit message gives
the wait in seconds. The bridge retries automatically, within an hour. If a
token belongs to another organisation of the Studio than
`project.tickets.studio.organisation`, run `forge connect studio` with a token
of that organisation. If the Studio names no organisation for the token while
the bridge names one, check that the Studio is the right one and still has
organisations, then run `forge connect studio` again. If a ticket belongs to another Studio origin, check the host's `project.tickets.studio.origin`
and `project.tickets.base`. Restore the matching configuration or use a separate
Markdown base for the new origin, then run `forge team up`.
[Studio import settings](project.md#import-tasks-from-le-studio)

### A VM executor stops answering

The host reaches a VM executor through the Incus agent inside it. When that
agent stops (the VM's root stopped it, or the VM hangs), `forge team up`
stops at `Waiting for agent-executor-1's VM agent...`, waits 10 minutes, then
fails with `agent-executor-1 is still starting: its VM agent did not answer
within 600 s`. `forge team status` still answers meanwhile. On the host:

1. Stop the VM by force, then converge, which starts it again (about 3
   minutes, measured on a host that is itself a VM). The executor keeps its
   mission:

   ```bash
   incus --project agent-forge stop agent-executor-1 --force
   forge-host team converge
   ```

2. If it still does not answer, make it again: release its mission, delete
   the VM, converge. The new VM gets a new secret; its workspace stays on
   the host, with the clones and their branches, and a later mission of the
   sub-task resumes its branch:

   ```bash
   forge-host team release agent-executor-1
   incus --project agent-forge delete agent-executor-1 --force
   forge-host team converge
   ```

What the agent installed in its VM outside `/workspace` goes with it; the
project's `packages` are installed again.

### The agent refused to sign (`agent refused operation`)

The host is there; your SSH agent said no: the PIN of a hardware key was not
entered, or its touch was missed. forge says so instead of "does not answer".
Run the command again, enter the PIN if one is asked and touch the key when it
blinks (`ssh-add -L` shows whether the agent still holds the key).

### A signature was asked and never answered (requests waiting in your agent when you come back)

Your SSH agent asks for a confirmation at each signature (a password manager, a hardware key that wants a touch).
When forge opens the shared connection to a host in the background and the signature is refused, or no one answers it,
forge does not ask again: the host is **waiting for you**. No background process (the console, `forge sync --watch`,
the terminals of Herdr App's machines through `forge hc-via`) runs `ssh` for it any more, whatever the time, a wake of
your machine or the return of the network; each says at once, `... waits for you ... run forge connection open`. It is
kept in a file next to the sockets (`~/.ssh/forge-cm/<host>.waiting`), so it survives a restart of any process.

Run `forge connection open` in a terminal and answer the agent's prompt: it makes one request and lifts the wait. If it
fails the same way (the prompt is refused again, or the host does not accept the key), the wait starts again. Any
other command typed in a terminal does the same, once. A host that does not answer (network, machine) is another
case: nothing was signed, forge probes it without authenticating, on the ladder of 2 s, 5 s, 15 s, 60 s, and opens the
connection, once, when it answers. If the file `<host>.waiting` is unreadable it still counts as a wait; delete it, or
run `forge connection open`.

A refusal of the key is not told as "does not answer": `Permission denied (publickey)` means the host is there and the
authentication failed, because the signature did not come or the host does not accept the key (`ssh-add -L` shows the
keys the agent holds).

### An executor is set aside because it loses its missions

`PROBLEMS` (or `forge team status`) says `agent-executor-<n>: set aside …` (problem `executor-aside`): its sessions ended on errors or quit
twice in a row, or an exit check failed. Look at the machine first (`incus exec agent-executor-<n> -- ip route`, a name lookup, the proxy
variables of its environment): a bridge or a route changed by hand is the usual cause.

- *The host redoes it* (`set aside, to be redone`): nothing to do. It is removed and created again as soon as it holds no mission, a CI
  check or a pause; `/workspace` stays. Its two losses no longer count against their sub-tasks.
- *Set aside for the human* (`waiting for the human`): it was redone and lost its first mission. It takes no mission until you bring it
  back: **`forge team remove agent-executor-<n>`, then `forge team converge`** (the instance is created again, prepared, and its mark is
  gone). The remove is the one retained: it is allowed for an out-of-service executor even though it is in the config, and it keeps
  `/workspace`. Fix the cause first, or the new instance will lose its missions too.
- *Rebuilding* (`rebuilding since … , <step>`, T-184): the machine is removed or being created again, from the removal to the end of its
  preparation (the steps: removed, created, packages, script, clones, token). It gets no mission and the state of the team never says it
  is free; nothing to do. *Waits its turn behind agent-executor-<n>*: the host redoes one executor at a time (memory), this one is next. A
  rebuild that does not move for a long time: read the end of the script's output (`forge project prepare show`) and `incus list`; a host
  that restarted in the middle resumes it by its timer or by `forge team converge`.
- *CI check of <branch>* (T-189): the executor runs the repository's CI command, without an agent; it gets no mission and comes back by itself when the
  check ends (its time plus five minutes at most). A mission that waits meanwhile is not a problem: with another executor free it goes there in
  the same turn, without one it waits for an executor. A `mission-refused` line that says `runs a CI check` comes from an older host or
  orchestrator (without `executors.ci-state`): it clears by itself on the next tick; `forge update` brings the capability.
- *The host cannot redo it* (an older host, no `executors.set-aside`): the executor takes no mission from the orchestrator, but the host
  marks nothing, so `forge team remove` refuses it (it is in the config and has no `failed` mark). Fix the cause on the machine, then
  restart the orchestrator (`incus restart agent-orchestrator`): it forgets the set-aside, which lives in its memory only. `forge update`
  brings the capability, so the next time the host redoes it itself.
- *Every executor lost* (« this is not one broken executor »): nothing was redone. Look at what they share: the provider (status page,
  credentials), the network of the host, the proxy. The missions are given again by the usual rule once it works.
- A sub-task already held as « lost twice » before this rule stays held: open the ticket and choose **Retry what is stuck**.

### An agent ended its turn without handing in

`forge tickets` or `forge team status` shows the problem `agent-silent`: the agent's
session finished while it still held a development, rebase or QA mission, and neither
`forge-team done`, `ask` nor `no-object` came. Right after forge's reminder the
problem says the mission is silent and will be released. If it names a second
mission, or says that releasing failed three times in a row (the copy of the
commits was refused or too slow), forge no longer tries: the sub-task is set aside
and, in the second case, the mission stays on its executor. Read what the agent said (`hc read <machine>/agent`).
If the sub-task has nothing to change, **Cancel sub-task** in the ticket's menu
closes it with your reason (if it is the ticket's last live sub-task, cancel the ticket instead); otherwise **Retry what is stuck** gives it out again.
A session that quit is a lost mission (`mission-lost-twice` the second time), not this ([reading](reading.md#the-codes-of-a-problem)).

### A sub-task with fixes or a pull request keeps coming back without object

`no-object-repeated`: you sent it back twice after forge asked, and the agent again returned it as without object. forge sets it aside and asks no third time. Read the agent's reasons in the ticket; **Cancel sub-task** (it names what goes with it) or **Retry what is stuck** to give it out again.

### `forge team up` says WAITING

A VM to create, start or enlarge does not fit (only a VM waits; a container
executor and the control container never do): the limits in place plus
the host's reserve would pass its RAM. This is the rule that keeps the host
answering (a resize from 1 × 24 GiB to 3 × 8 GiB on 32 GiB used to promise 42).
It is not an error. Free the memory the line names (end the mission of the VM
that shrinks, or remove an instance); the host then restarts the VM and creates
what waited. If it did not, run `forge team up` again.

### `PROBLEMS` says `memory: the running instances' limits add up to…`

The limits in place of the instances that run, plus the host's reserve, pass
the host's RAM, and at least one VM is among them: the host can stop answering.
The line says what the total is made of: one limit per running instance (the
`limits.memory` Incus gives it, its own key or else its profile's, as
`incus list -f json` shows in `expanded_config`) and the reserve apart, so a
total can be redone by hand. An instance whose limit comes from its profile
only (the egress proxy) counts at that limit.
If a total still looks wrong, compare the line's
per-instance figures with `incus list -f json` (`expanded_config`).
A host that runs containers only never shows this problem (its overbooking
stays the warning of `forge project` and `forge team up`). Nothing stops by itself. End the
mission of the biggest instance named, stop it (`incus stop <name>`) or lower
`project.executors.memory` / `executors.count`, then run `forge team up`, which
starts only what fits. After a host restart, an executor that stayed stopped
for the same reason is named in the forge service's log
(`journalctl --user -u forge-api`).

### `PROBLEMS` says `<executor> holds a mission and is stopped…`

A VM that holds a mission stayed stopped because its limit would pass the host's RAM (at the host's start, at
`forge team up`, or because the room was taken since). The mission waits with it. Free the memory the line names
or lower `project.executors.memory`; the host starts the VM by itself within a minute (`forge team up` does it at
once). A VM you paused is not in this list: `forge team resume <executor>` checks the room and says what is
missing.

A paused VM stays stopped through `forge project` and `forge team apply`: they treat it as busy, mark it, and
never start it, so they never check its memory. The one gesture that starts it without `resume`, and without the
memory check, is your `git fetch` of its clone (`forge-host upload-pack`): resume it first when the host is short
of memory.

### The host refuses the connection

A host exposed publicly (`public`) that answers `Connection refused` on the SSH
port while the machine is up has probably banned this machine's address:
fail2ban counts SSH connections cut before authentication as failures. forge
adds this to its message when it meets that refusal. From another address (a
phone's hotspot, another network), as the admin account, check and lift the
ban:

```
fail2ban-client status sshd
fail2ban-client unban <address>
```

`status sshd` lists the banned addresses; `unban` takes this machine's. Both
need root on the host (the admin account's `sudo`).

### The host does not answer the connection

`ssh` says `Connection timed out` (or `Operation timed out`), not `Connection refused`, and forge adds a line
to its message. On a host exposed publicly (`public`), the host's firewall drops, without answering, the new
connections of an address beyond 10 a minute, and keeps dropping them until a minute after the last try:
a client that retries keeps itself out. Stop retrying (close the console, so that its engine and the bar stop
trying; Herdr App's machines of this host too) and wait a minute: the block lifts by itself. On any other
host the line only says the connection expired: the host is down, or the network does not reach it.

forge itself spaces its tries after a failure: one connection reopens the shared one, the others wait and
reuse it, and the next tries follow 2 s, 5 s, 15 s, then 60 s, shared by every forge process of the machine
(`~/.ssh/forge-cm/<host>.ladder`). A command typed at the keyboard is not held back by it.

### `Host key verification failed` after the host's certificate expired

A host's SSH certificate lasts 52 weeks, and `forge update` signs a new one when fewer than 90
days remain. Past the expiry, a workstation that relies on the certificate alone refuses the
host. Run `forge update --host <name>` from a workstation that still has the host's pinned key
(the one that installed it), with your SSH agent running.

### `your password will expire in N days`, or `Password change required but no TTY available`

The host's hardening gives every password a 60-day life, and `useradd` copied that limit into the
forge account when it was created. The account has no password (it is locked, you enter by key),
yet once the delay passes SSH asks for a new password, and a login without a terminal fails: no
more `forge`, console or update for that account. Earlier installs left the account like this
(issue `la-fabrique-ai/runtime#120`); the installation now removes the limit on every run.

From the admin account (the only one that keeps its access, because it is exempt), run the
installation or `forge update` again: it repairs the account, even one already expired, and a
second run changes nothing. For a host the installation cannot reach, run this as the admin, with
the forge account's name (`forge` below):

```
sudo chage --maxdays -1 --expiredate -1 --lastday "$(date +%F)" forge
```

No password is set: the account stays locked. Accounts that do have a password keep the 60 days.

### `forge update` says this checkout is older than what the host runs

The host runs a commit this checkout does not contain, most often because another workstation
updated it. Nothing was deployed. Run `git pull` in the checkout, then `forge update --host <name>`.
`--force` deploys this checkout anyway, after a question that says it goes back or diverges.

### A repository renamed or moved on GitHub

Your clone's `origin` still has the old address. GitHub redirects it, so `git fetch` and `git push`
work and nothing shows it is old, but forge compares the repository `origin` names with the one the
project declares, and refuses the clone when they differ (`forge ship` pushes to `origin`, so a
clone of another repository would send a ticket's work to the wrong place). The refusal reads
`origin of <clone> names acme/old, but the project declares acme/new: the two names differ`, and
gives the line that repairs it, in the form (SSH or HTTPS) your clone already uses:

```
git remote set-url origin git@github.com:acme/new.git
```

Run it only if it is the same repository, renamed or moved. forge never changes `origin` itself.
When `origin` names a repository the project does not declare at all and the project has several, the
message gives both ways out: declare that repository (`project.repositories` on the host, then
`forge team up`), or repoint `origin` if it was renamed.

### A session "works" and never answers, after a machine restarted

On a project whose containers go out by the proxy (the default), the Pilot, or an executor, shows
"working" in the console and in `forge team status` and never answers its first message. You may
see "Remote managed settings failed to load" on its screen.

How to recognise it, from the host, by reading only:

- `forge-proxy`'s log has no line from that session;
- the session's process has connections waiting (`SYN-SENT`) to port 443 of outside addresses:
  it goes out directly, and the host blocks that, as it must;
- the terminal program (`herdr-core serve`) was started by the system at boot, not by forge.

Why: a terminal program the system started at boot has not the instance's environment, so it has not
the proxy, and the sessions it starts inherit that. Since then, `forge-agent` (the session's launcher)
reads the proxy settings itself, from the file forge writes as root
(`/etc/profile.d/agent-forge-proxy.sh`), whatever started the terminal program. It sets them for
the agent's process only, never for the terminal program. When that file is absent (nothing is set), the
launcher sets nothing. When it is there but unusable (a link, not root's, writable by others,
a value of the wrong shape), the launcher stops and says so, instead of starting a session that cannot
go out.

What to do: update (`forge update`, or `forge team up`): the converge pushes the new launcher into every
container and VM, with no gesture more, and no image rebuild. A session that was already stuck keeps the
old environment until it is started again: for the Pilot, use `forge pilot --fresh` (the console's **Relancer le Pilote**); an executor's session starts again with its next mission. Nothing here restarts the
terminal program or the other sessions, and nothing opens a direct way out.

### Other cases

- **A preview** that does not start, a page that never answers, an executor
  left paused: see [Previewing a ticket](preview.md#when-something-goes-wrong).

- **An executor stays paused**: `forge team status` says who paused it and
  since when. By a preview that no longer runs, the host resumes it by itself
  within a minute; if it stays, the reason is on the host's service log (often
  the memory: free some, it retries). By the human, it is yours:
  `forge team resume agent-executor-<n>`. The ticket line of a mission that
  waits behind it says so in `forge tickets`. A pause by a preview that still
  runs for more than two hours is listed in the problems, with the mission that
  waits: stop the preview. If a resume says `stays paused` or `was not resumed`,
  it names the cause (memory, a mark that could not be cleared) and the executor
  stays stopped and marked: run `forge team resume agent-executor-<n>` again.
  The API journal (`pause` and `resume` lines) tells who paused and resumed it.
  Two gestures you launch yourself can still start a paused executor without
  `resume` (and so without its memory check): your `git fetch` of its clone, and
  a package change applied to a free VM (`forge team apply`). Resume it first, or
  expect it to run until you pause it again.

- **A container was half provisioned** (provisioning stopped midway):
  `forge-host team converge` reports it and leaves it alone. Delete it
  (`incus --project agent-forge delete <container> --force`; the mirror and any
  workspace stay) and run `forge-host team converge` again.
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
  `Error connecting to agent`): the agent is not forwarded. The alias says
  `ForwardAgent no` on purpose; `forge team up` and `forge team sync` forward it
  on a connection of their own. Check `IdentityAgent` in your SSH config, and that
  your agent runs and holds the key.
- **`forge sync` says a repository was not refreshed from your machine** (level 2:
  your machine reads GitHub with `gh`, then pushes to the host's mirror). The
  message names the cause, and it is the same on every pass until you fix it:
  - *the account `gh` is logged in with cannot read the repository*: run
    `gh auth login` with an account that can (`gh auth status` shows the current one);
  - *the git configuration rewrites `https://github.com/` to ssh* (an `insteadOf`
    rule): the read is HTTPS only, by design. Remove the rule from the clone's
    configuration (`git config --show-origin --get-regexp 'url\..*\.insteadof'`);
  - *the clone is shallow*: its history cannot be pushed. Run
    `git fetch --unshallow` in it.

  Each message also gives the way it worked before this level: `forge team sync <name>`
  refreshes that one repository with your SSH key through your agent (a hardware
  key asks for a touch), once, by hand. A deploy key (`forge project`) makes the
  host refresh it alone and ends the question.
- **`forge team up` refuses your hc:** your `hc` is missing, older than
  forge's minimum, of a line after 0.x, or prints a version forge cannot
  read. Do what the message says (update herdr-core from https://herdr.dev,
  or update forge for a newer line), then run it again: the machines are
  added at that second run.
- **`forge update` refuses a host whose install is not finished:** run the
  command it names (`forge install`, or `forge install --host <name>`), which
  resumes the install where it stopped; `forge update` works once it is done.
- **`<host> runs an older forge, which does not know forge team <verb>`:**
  this checkout is newer than the forge the host runs, and a command asked it
  for something it does not know yet. `forge update --host <host>` deploys
  this checkout's forge there.
- **`limactl start` fails with `copy_file_range failed: invalid argument` while it "downloads" the VM image:**
  the download worked; the failure is the copy of the image into the VM's
  directory, which limactl does with `copy_file_range(2)` — unsupported on the
  filesystem of `~/.lima` (or of Lima's download cache, `~/.cache/lima`),
  typically a shared or encrypted mount (ecryptfs home, virtiofs, 9p, NFS, SMB;
  `df -T ~/.lima` shows the type). Point `LIMA_HOME` at a directory on a local
  filesystem (`sudo mkdir -p /srv/forge-lima && sudo chown "$USER" /srv/forge-lima`,
  then `export LIMA_HOME=/srv/forge-lima`, added to your shell's rc file), then
  run `forge install` again. forge detects this before starting the VM, and
  when only `~/.cache` is on such a mount it keeps Lima's download cache under
  `LIMA_HOME` for its own `limactl` calls.
- **A command says the host "does not have" something, with the host's
  commit and date:** the host runs a forge from before that feature (it names
  it, for example the Studio bridge of `forge connect studio`). Run
  `forge update --host <host>`, then the command again. `forge --version`
  prints the commit and date of this machine and of each host, so you can see
  which one is behind; a host that "does not say its version" is older than
  the capabilities.
- **`forge remove` says it cannot tell whether work was left on a host:** the
  host, or its control container, did not answer (exit code 2). Start it (a
  local VM after a reboot: `limactl start forge-local`), check with
  `forge tickets`, then run `forge remove` again; `--force` removes it without
  knowing, after a question.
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
- **`forge-host setup` warns that forge runs directly on this machine:** you ran it
  outside a VM. Use the Lima VM: nothing would stand between an escaped agent
  and your machine.
