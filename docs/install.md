# Installing Runtime

## Choose your setup

| | Local | Remote |
|---|---|---|
| Where the host runs | A Lima VM on your Mac (Apple Silicon) or Ubuntu machine | A cloud VM or a machine on your LAN |
| Best for | Trying Runtime, working on one machine | Agents that keep running while your laptop is off |
| Guide | [Quick start: local](#quick-start-local) | [Remote host](#remote-host) |

Both start with one command, run from a checkout of this repository on your
machine:

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge init
```

## `forge init`

`forge init` takes you from nothing to a Pilot that knows what you want to
build. Each step first reads whether it is done; run again, it prints
`<step>: already done (…)` for each one that is, and resumes at the first that
is not. A step that fails stops there, with the command that resumes. In
order:

Before step 1, `forge init` asks once which agent runs the forge — `claude`
(the default), `codex` or `opencode` — unless `--agent <kind>` gives it, and
stores the choice on this machine (`~/.config/agent-forge/agent.json`); every
later step reads it. Also before step 1, after a yes, it embeds the pinned
Node.js in the checkout (`node/bin/node`, git-ignored; its sha256 is pinned in
the repo): the launcher runs it before the PATH's node, so forge works even
where the PATH is restricted (`hc`, ssh into the Lima VM). A no does not stop
the init: it continues with the PATH's node when that one is 24 or newer. The
launcher itself needs a Node 24+ on the PATH to run `forge init` the first
time, before anything is embedded. In order:

1. **Tools**: one table of everything, up to shipping: git, ssh and a key
   GitHub accepts in your SSH agent (seen in the agent, without connecting to
   GitHub), Lima for a VM on this machine, Ansible, Herdr App's `hc`, the
   GitHub CLI logged in, `gh-stack` (optional), the chosen agent's CLI
   (`claude` by default; `opencode` with `--agent opencode`; `codex` needs no
   binary, its login is a file), the other two agent CLIs (optional),
   `terminal-browser` (the console's
   browser). What Homebrew can
   install, it offers in one question that shows the whole command
   (`brew install lima ansible gh terminal-browser`), run only after a yes. For the rest (Herdr
   App, `ssh-add`, `gh auth login`, the Ubuntu commands), it says what to do,
   waits, and checks again. It never runs anything that needs `sudo`.
2. **Machine**: a VM on this machine (Lima), or another machine, by its
   address; `forge install`'s own questions follow.
3. **Size**: for a VM on this machine, from its memory and CPUs, up to three
   lines such as `1 executor of 4 GiB, the control container 2 GiB: a VM of
   8 GiB, 4 CPUs`, one executor first, leaving 6 GiB to your machine; then
   you confirm each executor's size (2 GiB at least, see
   [Set up a project](project.md#set-up-a-project)). An existing VM smaller
   than the line is resized after a yes (it is stopped and started). For
   another machine, the size is asked at the project step, from its memory;
   one too small for the control container and one executor of 2 GiB is told
   so right after its first connection, before the playbook. A preview takes
   2 GiB more while it runs, taken from the executors (paused, after your
   yes) when the host is full: see [Previewing a ticket](preview.md#memory).
4. **Install**: what `forge install` does (below), with the VM's size.
5. **Project**: `forge project`'s first run (see
   [Set up a project](project.md#set-up-a-project)).
6. **Team**: what `forge team up` does.
7. **Agents**: pilot, dev and qa are set to the chosen agent on the host
   (`agents.json`, written through the protocol), so the first mission already
   runs it; with `opencode`, the model is asked once (`provider/model`, empty
   for OpenCode's own default).
8. **Console** (macOS, Linux): after a yes, the [console](console.md) is set
   up in a separate Herdr App (`~/.mc1`, a copy of your Herdr App — the
   `Herdr.app` bundle on macOS, the `herdr-app` binary on Linux; yours is not
   touched), then opened on the Pilot: you tell it there what you want to
   build, and step 9 is not asked. Asked again at the next run while it is not
   set up; once set up, `forge init` only opens it.
9. **What to build**, without the console: when the project has a briefs
   folder, a few lines typed there (ended by a line holding only a dot) become
   your first brief, written to the folder (`first-brief.md`, never over a
   file), deposited (`forge briefs push`) and named to the Pilot. The guide
   then says where the Pilot is: `Open Herdr App, machine <host>-control,
   terminal agent.`

The Pilot's session is started by step 6 (`forge team up`); `forge init` only
checks that it runs.

## Coming back later

After closing everything (the machine turned off, Herdr App quit), one command
brings the forge back:

```sh
forge start
```

It starts the local VM if it is stopped, runs `forge team up` only when the
team is not up, syncs Le Studio when the project has a bridge (see
[Import tasks from Le Studio](project.md#import-tasks-from-le-studio)), starts
the Pilot, then opens the console on it (macOS, Linux, once
`forge init` has set it up; otherwise it says where the Pilot is in Herdr App).
It installs nothing: a forge that is not fully installed sends you to
`forge init`. `--host <name>` picks another installed host.

`forge init --json`, or `forge init` without a terminal, asks nothing and
prints each step's state (see [Reading the tickets from your machine](reading.md#forge-init---json)).

`forge install` remains the command `forge init` runs, and the one to update a
host (or `forge update`). It provisions the host, logs Claude Code in and
builds the image, then ends on a summary and the line that says what comes
next. It opens nothing.

## Quick start: local

About an hour, most of it waiting for the playbook and the image build. The
VM takes the size `forge init` offers (`forge install` alone: 4 CPUs and
6 GiB), and a sparse 60 GiB disk (about 11 GiB used after the first image
build); change them with `limactl edit` while it is stopped.

Validated on an Apple Silicon Mac. The Ubuntu 24.04 path is
**not yet validated** on a real machine: report what breaks.

### Install the tools on your machine

**macOS:**

```bash
brew install lima ansible terminal-browser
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
(`HC_MIN_VERSION` in `workstation/src/services/herdr/hc.ts`; `hc --version` shows yours): Herdr
App's own updates within 0.x are fine. It refuses to add machines to Herdr
App with an older `hc`, a 1.x or later one, or an `hc --version` it cannot
read, and says what to do.

To ship a ticket's work and read its pull requests' comments (`forge ship`,
`forge comments`), install the GitHub CLI and log it in (`gh auth login`,
https://cli.github.com). Its `gh-stack` extension is optional
(`gh extension install github/gh-stack`): with it, a ticket's pull requests are
linked as a stack on GitHub. `gh` 2.99 or newer is needed to send the QA's captures with a
ticket (`forge ship` uploads them to the pull request, after asking); `forge init` lists it as
optional, and with an older `gh` the delivery goes on without the captures and says so.

**Both:** you need git, and an SSH key that GitHub accepts, loaded in the
agent that ssh uses for `github.com` (`ssh-add -L` lists it). The host clones
your repositories with it, through agent forwarding. If that key lives in
another agent (a hardware key's, a password manager's), point `IdentityAgent`
at it in your `~/.ssh/config`, in a `Host github.com` block.

### Run the install

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge install
```

With no option, and no host installed yet, `forge install` sets up the local
VM `forge-local`. It never installs anything on your machine: when a tool is
missing it prints the command to run and stops (`forge init` offers to install
it, after a yes). It does not embed the Node.js of the checkout either — only
`forge init` does (see above); until then, the launcher needs a Node 24+ on the
PATH to run `forge`. Run it again afterwards.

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
- the chosen agent's login, once: for `claude`, either forge runs
  `claude setup-token` in your terminal (it opens your browser to sign in) and
  reads the token it prints, in memory, never in a file; or you paste one you
  already have (it is not echoed). If forge finds no token in what it printed,
  it asks you to paste it. The token lasts a year, covers model requests only
  and is revocable in claude.ai. For `opencode` or `codex`, forge copies the
  `auth.json` of this machine when it exists, or runs `opencode auth login` /
  `codex login` in your terminal and copies what it wrote; "none" is offered
  too (OpenCode's free models, or a Codex-only host). The file travels through
  ssh's stdin, mode 600 on the host, never in an argv or a printed line.

In between it does, in order:

1. checks the prerequisites;
2. creates and starts the Lima VM from `host/ansible/lima/forge.yaml` (plain mode:
   no shared folder, no port forwarding besides SSH on `127.0.0.1:60022`, or
   a free port if that one is taken; workspaces live inside the VM);
3. writes the host's inventory, once, and runs the playbook from the checkout
   (see the table below);
4. writes the SSH alias `forge-local` to `~/.ssh/config.d/agent-forge.config`,
   a file that is forge's own, with forge's own `known_hosts`
   (`~/.config/agent-forge/known_hosts`);
5. gives the host your git identity (`user.name`, `user.email`), the one the
   agents' commits carry;
6. stores the chosen agent's login on the host, unless it is already there
   (`~/.config/agent-forge/claude-token`, `codex-auth.json` or
   `opencode-auth.json`, mode 600); every new container gets
   its own copy, as a file only the agent can read;
7. runs `forge setup` there: forge's Incus objects and the egress proxy
   with its allowlist, in every project; it refuses an Incus that is too old
   before creating anything (see
   [Strict egress mode](executors.md#strict-egress-mode));
8. builds `agent-base` (about 10 minutes) when it is missing or older than the
   checkout's image inputs;
9. turns Herdr App's telemetry off, if you say yes: it is a setting of your
   machine's app, not of the host; and, if the layout Herdr App shows is one it
   ships, copies it so that the forge bar can anchor there (see
   [the forge mod](commands.md#see-the-project-take-a-hand)). A no to one of
   these questions, or to linking `~/.local/bin/forge`, is remembered and not
   asked again: the summary lists it, and `forge install --ask-again` asks
   again;
10. prints a summary (with the VM image, `agent-base-vm`, when the host starts VM executors), then what comes next: `forge team up`, or
   `forge project` first ([Set up a project](project.md#set-up-a-project)).

What step 3 writes and replays, under `~/.config/agent-forge/hosts/<name>/`
(`<name>` is `forge-local` for the local VM):

| What forge install changes | Written | Your edits | Replayed |
|---|---|---|---|
| `inventory.yml`, the host's inventory | Once, at the first install | Kept | The playbook runs again on every `forge install` of a finished host, and on a resume after a failure when the inventory changed since the last deployment |

After editing an inventory, run `forge install` again (`forge install --host
<name>` for a remote host).

A run that fails stops with the step to fix; run `forge install` again and it
resumes. `forge install` refuses a `forge-local` Lima VM or a `Host` entry it
did not create, and says what to remove.

With a touch-to-use hardware key, a first install asks for a few touches, each
in front of a message that says so. When the key you choose comes from a card
(its comment says `cardno:`), forge says so before it starts. The admin
account's connection is opened once, before the playbook (the touch), and the
playbook and every call of forge to the admin account reuse it until the
install ends, where it is closed.
The setting goes through Ansible's environment (`ANSIBLE_SSH_ARGS`), not the
inventory, and the agent is never forwarded to the admin account. A Lima VM
keeps its own connections: its key is a file, with no touch to save. If a
connection is refused with `agent refused operation`, the PIN was not entered
or a touch was missed: run the command again. Once installed, one touch opens a connection
that every later command reuses for 8 hours after its last use
(`forge install --ssh-persist 2h` changes the duration). forge opens that
connection itself, once, before anything else reaches the host (two commands
started together share it: the second waits for the first), and without your
agent. `forge team up` and `forge team sync`, which forward your agent, open
their own connection: one touch each. The console's launcher opens it before
the app starts and closes it when no console of its installation runs any more.
A host installed by an earlier forge gets the current alias at the next command
that reaches it, or with `forge connection open`; no reinstall.

#### What `forge install` changes on your machine

| Path | What | Mode | Asked |
|---|---|---|---|
| `~/.config/agent-forge/hosts.json` | The hosts this machine installed | 0600 | No |
| `~/.config/agent-forge/hosts/<name>/` | Per host: `inventory.yml`, the generated inventory, written once (your edits are kept; they apply when you run `forge install` again, `forge install --host <name>` for a remote host, which replays the playbook), and `forge-key.pub`, the public half of your GitHub key | 0700; 0600 and 0644 | No |
| `~/.config/agent-forge/known_hosts` | forge's own `known_hosts`: the hosts' keys, for the alias and for Ansible | Written by ssh | No |
| `~/.local/share/agent-forge/collections` | The Ansible collections the playbook needs | Written by `ansible-galaxy` | No |
| `~/.ssh/config.d/agent-forge.config` | forge's own SSH file: one block per host, rewritten on every run | 0600; 0700 for a directory forge creates | No |
| `~/.ssh/forge-cm/` | The sockets of the shared SSH connections (see `ControlMaster` below), each host's open lock, and its retry ladder (`<host>.ladder`, 0600) shared by forge's processes | 0700 | No |
| `~/.ssh/config` | One line at the top, `Include config.d/agent-forge.config`, and a blank line before your own first line, only when no `Include` there reads forge's file for every host with forge's values in effect. Nothing else changes | Kept; 0600 if forge creates it | Yes |
| `~/.config/herdr-app/settings.json` | `"telemetry": false`, the file's other settings kept; a file that is not a JSON object is left alone | 0644 if forge creates it | Yes |
| `~/.local/bin/forge` | A link to the checkout's `cli/forge` | A link | Yes |
| `node/bin/node` in the checkout | The pinned Node.js (sha256 in the repo) the launcher runs before the PATH's node; posed by `forge init` after a yes (git-ignored) | 0755 | No |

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
  ForwardAgent no
  ControlMaster auto
  ControlPath ~/.ssh/forge-cm/%C
  ControlPersist 8h
  ServerAliveInterval 5
  ServerAliveCountMax 3
```

- forge writes your home's full path where this shows `~`.
- `HostKeyAlias` and `accept-new`: the VM's port and host key change when it
  is recreated, so its key is pinned under a stable name. A remote host's
  block has neither, and says `StrictHostKeyChecking yes`: its key is the one
  `forge install` or `forge attach` pinned, or one its certificate vouches for,
  and a key ssh does not know is refused, never asked about.
- `IdentityFile` names the public half of your GitHub key, which stays in
  your agent; `IdentitiesOnly` offers only that key.
- An `IdentityAgent` line comes before `ForwardAgent` when your ssh uses
  another agent than `SSH_AUTH_SOCK`'s for `github.com`.
- `ControlMaster`, `ControlPath`, `ControlPersist`: one connection per host,
  shared by forge's commands and Herdr App's machines, opened by the first and kept for the
  time `ControlPersist` says (`forge install --ssh-persist` sets it). While it
  lives, a program running under your account can open sessions on the host
  without a touch. Signatures with your forwarded agent still ask for one each.
- `ServerAliveInterval`, `ServerAliveCountMax`: a shared connection that died (a
  sleep, another network) is seen after 15 seconds, not 45: the reads of Herdr App
  fail at once and the console says the list is old. The probes ride inside the
  encrypted session and open nothing.
- `ForwardAgent no`: the alias never hands your agent to the host, and the
  shared connection is opened without it (OpenSSH gives a session through a
  connection only the agent the connection was opened with: none). The commands
  that need it, `forge team up` and `forge team sync`, ask for it themselves, on
  a connection of their own. Containers never get it.

The tools write their own files: Lima keeps the VM in `~/.lima/forge-local`
(and its SSH key, which the inventory uses, in `~/.lima/_config`), and
Ansible its own in `~/.ansible`. Set `LIMA_HOME` to keep them elsewhere — on a
local filesystem, not a shared or encrypted mount (ecryptfs, virtiofs, 9p,
NFS, SMB): limactl copies
the downloaded image into the VM's directory with `copy_file_range(2)`, which
such mounts do not support (see [Troubleshooting](troubleshooting.md)).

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

### The local VM day to day

- `limactl stop forge-local` / `limactl start forge-local`. Agents stop with
  the VM; after a start, the containers start again by themselves, the
  orchestrator with them, and it hands the missions out again (a lost session
  is resumed on its branch). `forge team up` is not needed for that.
- To start over: fetch every branch you want first (workspaces live in the
  VM), then `limactl delete forge-local`. The next `forge install` offers to
  forget the old VM and installs a new one.

### How a workstation knows the host's key

The first `forge install` of a remote host cannot be certified yet: OpenSSH shows the host's
fingerprint and you compare it (your provider shows it for a cloud VM), as before. The same
run then makes the key checkable without a question:

- forge signs the host's SSH key with your login key (the one your SSH agent offers to the
  host), through the agent: with a hardware key, one touch. The result is an SSH **host
  certificate** for the host's address and alias, valid 52 weeks. Ansible installs it
  (`HostCertificate`); the private half of your key never reaches the host.
- forge adds `@cert-authority <address> <your public key>` to its own `known_hosts`, for that host
  only. Your pinned plain key stays, so an expired certificate does not lock you out.

A host installed before this release receives its certificate at the next `forge update`.
forge signs again when fewer than 90 days remain, or when the host key or address changes.
If the signing does not happen (no agent, a refused touch), the host keeps its pinned key and
`forge update` tries again. A host key that changes without a valid certificate is refused.

**What this means for your login key.** The key that signs is the same key that logs in, and
every workstation that trusts it trusts the certificates it signs. Whoever can make that key
sign (anyone who holds it, or who can use your SSH agent with it, for example through a
forwarded agent on a machine they control) can issue a host certificate for the addresses forge
knows, and a workstation of yours would then accept a server of their choosing at one of those
addresses without a question. Guard the key as the authority it is: keep it on a hardware key
that asks for a touch, do not forward your agent to machines you do not trust, and treat a lost
or exposed key as a compromise of the hosts' identities too: replace it, install the new one,
and let `forge update` sign again. The certificate is valid for the addresses forge lists in
it only, and for 52 weeks.

## A second workstation

A host that one computer installed is reached from another with `forge attach <address>`. `forge
install` does not know which hosts are forges: it stops, before any question and pointing here,
only when the address's SSH key is certified by one of your agent's keys. A host with no
certificate (installed before certificates, or whose signing did not happen) is not recognised:
`install` treats it as new, so use `attach` for it yourself. `forge install --remote <address>
--reinstall` installs over a recognised host after a yes.

`forge attach` needs the same SSH key as the first computer (in your agent): it asks the forge
user and the name the host has on this computer, then trusts the host's key in this order:

1. **A certificate** your key signed (see above): forge reads the certificate the host shows and
   checks the signing authority (your key), the host type, the address as principal and the dates;
   OpenSSH then checks the host holds it. forge asks nothing, and no decision rests on a line of
   ssh's log.
2. **The fingerprint**, when there is no certificate: forge shows it, and `forge hosts --fingerprint
   <name>` on the first computer shows the one it pinned. A yes pins the key; a no writes nothing.

If the host refuses your key, `attach` says so and undoes what it wrote: adding a second key to a
host does not exist yet. `attach` then reads the project, asks where your clone of each repository
is (or "not here"), writes the brief set's text files into a folder you choose (never over a file
that exists) and, on macOS, offers the console. Nothing runs on the host but reads of the protocol.
`forge detach <name>` takes it all off this computer, after a yes, and leaves the host alone.
A host attached this way is updated from the computer that installed it: `forge update` here refuses it, and says so
(see [updating](updating.md)).

## Remote host

The same install, on a VM that you create:

1. **The VM.** Ubuntu 26.04, at least 2 vCPU, 4 GB of memory and a 40 GB disk
   (more for several agents), with an admin account that has passwordless
   sudo and that your key can log in to (`ubuntu` on most cloud images). Let
   SSH (port 22) through the provider's firewall.
2. **The install**, from a checkout: `./cli/forge init`, then "another
   machine" and its address; or, directly, with the VM's address:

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
   - whether the host can start VMs for executors (default no): yes installs
     QEMU, the full `incus` package, which adds it to `incus-base`. It is for a
     machine dedicated to agents that run Incus, Lima or the playbook's tests,
     and it needs `/dev/kvm` on the machine (nested virtualisation on a cloud
     VM). The install then also builds the VMs' image, which needs about
     5.1 GiB of the host's memory at its peak; what a VM costs is in
     [VM executors](executors.md#vm-executors);
   - the key the admin account accepts: your GitHub key, or a private key
     file.

   Then it follows the steps of the local install. The first connection shows
   OpenSSH's own host-key question: check the fingerprint with your provider
   before you answer. If that first connection never succeeds, the next
   `forge install --host forge-acme` offers to retry or to forget your
   answers. An admin account with a sudo password, or other playbook options:
   see "Installing by hand" in `host/ansible/README.md`.

   If you connect over Tailscale and preflight reports that the SSH address
   belongs to a different interface, add `forge_ssh_interface: tailscale0`
   under `all.vars` in `~/.config/agent-forge/hosts/forge-acme/inventory.yml`
   (use your host's name). Run `forge install --host forge-acme` again.
   Containers still use the host's external interface for Internet access.

   To give an installed host VM support, add `incus_vm_support: true` under
   `all.vars` in its inventory, then run `forge install --host forge-acme`
   again: the playbook installs the full `incus` package and restarts Incus
   once, without stopping the containers. Then build the VMs' image on the
   host, `ssh forge-acme forge-host image build --vm` (about 25 minutes, and
   about 5.1 GiB of the host's memory at its peak): see
   [Enable VMs on an installed host](executors.md#enable-vms-on-an-installed-host).
   Setting it back to false does not remove QEMU from the host, which can
   still start VMs: see "VM support" in `host/ansible/README.md` to take it
   away.

`forge team up --host forge-acme` builds its project, and
`forge fetch --host forge-acme` fetches its work (see
[Get the work back](tickets.md#get-the-work-back)). With several hosts
installed, a command without `--host` asks which one. `forge install`
with no option goes to `forge-local` when it is listed, and asks which host
only when just remote hosts are listed.

### A host that `forge cloud` created

forge no longer creates a VM at a provider: `forge cloud` is gone, and a host
is created by `forge install` on a machine that already exists. A host an
earlier forge created with it stays in your list as an ordinary remote host.
`forge install --host <name>` updates it (and runs the steps a remote host has
and the old dev VM did not: your git identity, `forge setup`, the images), like
any remote host. What forge cannot do any more is start, stop, rebuild or
destroy its VM: do it at your provider, in its console or with its tools.

If that VM was a contributor's dev VM, treat it as retired rather than as a
host to keep: it still holds the old agent's clone and the bot's credentials
(the relay's client key, the Claude token), which no playbook of this release
removes, and, as a remote host, it receives your SSH agent for the commands
that need it (`forge team up`, `forge team sync`, `forge pilot`). Destroy it
at your provider, and revoke those credentials, rather than updating it.

Its folder under `~/.config/agent-forge/hosts/<name>/` still holds what
`forge cloud` wrote there (`cloud.json`, the OpenTofu state `terraform.tfstate`
and its variables, `relay-inventory.yml`, `relay-link.json`, `relay-client.pub`).
Nothing reads those files. The state is the only record of the AWS resources
`forge cloud` created: destroy those resources first, then run `forge remove`
or `forge detach`, which delete the folder.

## Updating

`git pull`, then `forge update`: see [Updating](updating.md). `forge update` refuses a checkout that is behind the host, wherever it was installed from.

## Contributor mode (optional)

A repository can publish its own pull requests with a GitHub App of your
organisation. The App's key lives in a *relay container*, made only on a host
that has a repository in contributor mode (or when `forge project` starts the
guided path), and only where Incus can run `forge-proxy` (7.0.2 or later); once
made, `forge setup` and `forge update` keep it converged. See
[Contributor mode](contributor.md).

## Uninstalling

From your machine, in the Runtime checkout:

- `forge remove [--host <name>]` uninstalls one machine from this computer.
  It first reads the host's tickets: while one that is neither `done` nor
  `cancelled` holds a sub-task `done` or `in-dev`, it refuses and names the
  tickets. It reads the tickets on the host, not what your clone has, so the
  refusal stays after a fetch: `forge fetch <ticket>` brings each ticket's
  work to your clone, then `--force` removes the host, after a question that
  names them. A
  host that does not answer is refused the same way, as forge cannot tell.
  Then it shows what it will delete and asks: for the local host, the Lima VM
  and everything in it; for every host, its folder under
  `~/.config/agent-forge/hosts/`, its SSH alias, its keys in forge's
  `known_hosts` and its Herdr App machines. Its shared SSH connection is
  closed first (`ssh -O exit`).
- `forge destroy` uninstalls forge from this computer: it offers to remove
  each machine as `forge remove` does (a machine you keep stops it there),
  then shows what forge put on this computer and asks once more: its
  configuration and data folders, `~/.ssh/config.d/agent-forge.config`, the
  `Include` line it added to `~/.ssh/config` (that line only), the
  `~/.local/bin/forge` link when it points to this checkout, and the forge
  mod of Herdr App.

Neither runs anything without a terminal to ask at. Neither undoes:

- what forge installed on a remote machine, which is left as it is and
  listed: the forge user and its home, forge under `/opt/agent-forge`, Incus
  with its containers, the firewall table `inet forge_host`, fail2ban, the SSH
  hardening;
- a VM at a provider: it is destroyed there, by you (see "A host that `forge cloud` created");
- the tools (Lima, Ansible, `gh`, Herdr App), your clones, and this checkout;
- Herdr App's telemetry setting, and a layout copied for the forge bar.
