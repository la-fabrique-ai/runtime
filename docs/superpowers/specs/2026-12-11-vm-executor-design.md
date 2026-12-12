# An executor as an Incus VM

Issue `la-fabrique-ai/runtime#347`. First of the steps that bring the
contributor's set-up back into the model of the forge.

## 1. Why

Runtime is developed today by an agent on a VM of its own, outside the
forge: one agent, no ticket, no Pilot, a relay that publishes. That set-up
replays the forge's roles by hand: the agent is an executor, the session
that writes specs and reviews is the Pilot, the maintainer who carries the
messages and the relay are the orchestrator.

The agent is on a VM, and not in a container, for one reason: developing
Runtime means running Incus, Lima and the playbook's tests, which a
container cannot do. So the missing piece is an executor that has a whole
machine: **an executor that is a VM created by Incus on the host**, where
the agent is root. With it, Runtime becomes an ordinary project of a
Runtime host, and the separate set-up can go.

The target is the machine that develops Runtime: a host dedicated to that
work, full time. Client hosts keep their containers.

## 2. Goals, non-goals, anti-goals

Goals:
- A project can ask for executors that are Incus VMs. The orchestrator,
  the tickets, `forge fetch` and `forge ship` do not tell the difference.
- In its VM the agent is root: it installs and runs what it needs (Incus,
  Lima, Docker).
- The layout of today (one host, executors in containers) stays the
  default and does not change.

Non-goals:
- The autonomous mode (a host that publishes with a bot's account,
  #273): the next design. Here the human still ships from his machine.
- Moving the contributor's set-up onto this (retiring `forge relay` and
  the `forge_contributor` role): a plan of its own, after this one works.
- Executors on another machine than the control's (the distributed
  layout): later.
- The memory watchdog for a VM, and telling a VM's agent that a process
  was killed (#333 b).
- A control in a VM.
- Strict mode for a VM executor (see 5.7).

Anti-goals:
- A host that trusts anything inside a VM where the agent is root.
- QEMU installed on a host that asks for no VM.
- A credential in a VM: no GitHub credential, no signing key, as in a
  container.

## 3. What was measured

The spike of #347, on a real forge host (in a Lima VM, with the full
`incus` package), with an Incus VM as the executor:

- **Works as in a container:** `incus exec`, `incus file push` and
  `pull`, the user `aiuser` (1001), `/workspace` shared by virtiofs with
  `raw.idmap` applied in both directions, the read-only mirror, the ACL
  `forge-egress` (internet reachable; the host, the gateway and
  169.254.169.254 blocked).
- **Nested virtualisation:** `/dev/kvm` is in the VM; Incus installs
  there and starts a container. A VM started inside the executor works
  three levels below the cloud's hypervisor and does not start at the
  fourth. On a cloud VM host the executor is at level 2 and the VMs of
  its tests at level 3, which works. Consequence: from such an executor,
  a VM executor can be tested with Incus directly, not inside a Lima test
  host (level 4).
- **Differs:**
  - no host can start a VM today: the `incus` role installs `incus-base`
    on purpose, without QEMU;
  - 1.5 to 3 minutes from start to the first `incus exec` (measured at
    level 3), and `exec` is refused until the VM's agent runs;
  - a disk share cannot be added to a running VM, and a change of
    `limits.memory` applies at the next start;
  - about 1 GiB held at rest;
  - the keys of a container are ignored (`raw.lxc`, `security.nesting`,
    `security.syscalls.deny_default`); the NIC is `enp5s0`, not `eth0`;
  - no `lxc.payload` cgroup: the memory watchdog does not see a VM;
  - root in the VM cannot write in `/workspace` (root is not in the
    idmap) nor in the read-only mirror.

Not measured by the spike, and read in the code since:

- **The API channel.** Each container reaches the host through an Incus
  `proxy` device with `bind=instance` between two Unix sockets
  (`host/src/container-api/access.ts`); "the caller is the socket". Incus
  offers a VM only the NAT form of that device (TCP or UDP, towards the
  instance). The channel does not carry over as it is.
- Also not measured: building the image as a VM, an `hc` session in a
  VM, Lima inside the executor, a physical host.

## 4. Approaches

1. **An executor kind, `container` or `vm`, on the same host** (chosen).
   Incus drives both with the same commands, network and rules, so the
   orchestrator and everything on the human's side stay as they are. The
   new work is the image, the profile, the API channel and the host's
   package.
2. **A privileged container with nested Incus.** This was the "super"
   mode of the v1, removed: weaker isolation than today's containers, and
   it starts no VM, so Lima and the playbook's tests still do not run.
3. **An executor on another machine.** It needs a link between two hosts
   for the branches, the sessions and the instructions: a new security
   boundary and the expensive part. The maintainer postponed it; this
   design does not close the door on it.

## 5. Design

### 5.1 The project's setting

`project.executors.kind`: `"container"` (default, when absent) or
`"vm"`. It holds for every executor of the project, not one by one. The
control is always a container.

`forge project` asks it only when the host can start VMs (5.2), and says
what it costs (start time, memory held). `count`, `memory` and `cpu`
keep their meaning; for a VM, `memory` and `cpu` are what the machine
has, and a change applies when the VM restarts.

Changing the kind of a project that has executors does not convert them:
converge refuses, names them, and says to remove them first
(`forge team remove`, which keeps the workspace) then `forge team up`.

`project.executors.packages`: a list of apt package names (each checked
against a strict pattern), installed as root in a VM executor when it is
created, and again at each converge (apt installs only what is missing;
a name taken off the list is never uninstalled). A failed install fails
that executor's provisioning, with apt's last line. This is the declared
tooling; what the agent installs itself with `sudo` lasts as long as the
VM. Refused with `kind: container`.

`project.executors.disk`: the size of a VM executor's root disk; absent,
the profile's. An executor that runs Incus, Lima and Docker images needs
more than a container's. Refused with `kind: container`.

Whether the host can start VMs reaches `forge project` in the answer of
the project's read: a new field of the protocol, probed live by the
host.

### 5.2 The host

The `incus` role gains a variable (false by default) that installs the
full `incus` package, with QEMU, in place of `incus-base`. The inventory
of a host sets it; `forge install` asks. No other role changes for this.

`forge setup` records nothing new. Converge, before it creates a VM,
checks that the host's Incus has the `qemu` driver and that `/dev/kvm`
exists, and otherwise refuses with the variable to set and the command to
rerun.

### 5.3 The image

`forge image build --vm` builds a second image, `agent-base-vm`, from the
VM variant of the same Ubuntu, with the same `forge_image` role, and
publishes it beside `agent-base`. Three additions, for the VM image
only:
- `aiuser` may `sudo` without a password;
- zram swap in the guest (the Ubuntu generator, sized from the guest's
  memory). A VM has its own kernel: this is inside the guest and changes
  nothing on the host;
- the Incus agent enabled at boot.

The role today removes every sudo rule and its verification fails the
build on any file in `/etc/sudoers.d`. The VM variant is a variable of
the role; the verification is split so that the container image's checks
stay exactly as they are. This touches the image's security checks and is
reviewed as such.

As today, an image is built by `forge install`, and `forge update` only
says that it is stale.

Measured on a build with a VM as the build instance: the role runs
entirely (about 10 minutes, then 5 for the publish; an image of about
2.7 GiB), with two corrections the VM variant carries:
- the build instance needs a home that exists before `aiuser` does: the
  profile's `HOME` is overridden for the build;
- a VM has its own kernel, where unprivileged user namespaces are
  restricted by default (the host lifts that in its `hardening` role,
  and containers share the host's kernel). The image sets it itself, in
  a file that survives a restart: without it Chrome's sandbox and
  rootless Docker do not start. With two images, the host reads and stamps a
commit for each: an executor is stamped from the image of its kind.

### 5.4 The profile

A second profile, `agent-forge-vm`, owned by `forge setup` like the
first: `limits.memory`, `limits.cpu`, the root disk, `environment.HOME`,
a NIC with the same default actions, `raw.idmap` (it applies to the
virtiofs shares). It carries none of the container-only keys, and not
`limits.memory.swap`.

Its ACL is a new one, `forge-egress-vm`, owned by `forge setup`.
Measured: an allow added to `forge-egress` does not win over its reject
of the private ranges. The hole is cut in the rejects themselves: the
private ranges minus the bridge's address; for that address, a reject of
every TCP port but the channel's, of UDP and of ICMP; then the allow of
the channel's port. With it, a VM reaches that one port and nothing else
that was tried (another instance, the host's SSH, 169.254.169.254), and a
container under `forge-egress` does not reach the port. A new object at a
security boundary, not one more rule.

The host reads an instance's address from `eth0` today (the egress log,
the proxy's address check); a VM's NIC has another name. The address is
read from the instance's NIC whatever its name, and the instance's type
is read too (the status, the refusal of a change of kind).

The NIC of a VM carries Incus's address filtering
(`security.mac_filtering`, `security.ipv4_filtering`,
`security.ipv6_filtering`). Measured: Incus accepts the three keys beside
the ACL; with them, a root that changes its MAC or takes another
instance's IP reaches nothing at all; without them, both pass (the ACL
follows the NIC, not the address, so the host and the private ranges stay
closed, but the borrowed address reaches the internet and the channel's
port). Root in a VM can change its address, which an agent in a container
cannot: the filtering is not optional there.

### 5.5 Creating and updating a VM executor

Same steps as for a container (`provision.ts`), with these differences:
- every disk share (the workspace, the mirrors, the team's remotes) is
  set **before the first start**. Adding one later (a repository added to
  the project) means stopping the VM: converge does it only for an
  executor without a mission, and otherwise says which executor waits and
  for what;
- after a start, the host waits for the VM's agent before the first
  `exec`: the wait that exists for a container, with a bound of its own
  for a VM and a message that says the VM is starting;
- a VM executor is meant to stay running (it starts with the host). When
  `assign` finds one stopped, it starts it and waits within the mission
  lock's own delay; past it, the assignment is refused as "starting" and
  the orchestrator tries again at its next tick;
- a change that needs a restart (a share added, memory, cpu, disk):
  converge restarts an executor without a mission. For one that holds a
  mission, converge does everything else, marks the instance as waiting
  for a restart and says so; `assign` refuses a marked executor, and the
  next converge after its release restarts it.

`forge team status`, `stop`, `remove` and `forge-host list` show and
handle a VM as an executor; the kind appears in the status.

### 5.6 The API channel of a VM

The rule that stays: the host knows who calls without believing the
caller.

The host's API service listens, for the VM executors, on a TCP port of
the bridge's address; the VM's client (`forge-team`)
sends a secret that the host created for that executor and pushed into
the VM at converge (a file of mode 600, like the Claude token). The
secret is the identity: an agent that is root in its VM knows only its
own. The ACL of 5.4 lets a VM reach that port and nothing else on the
host. The host's firewall gets the matching rule, with its reason in a
comment: its input chain drops by default and accepts only DHCP and DNS
from the bridge, so it needs an accept of that TCP port from the bridge.
That rule cannot tell a VM from a container (both arrive on the bridge):
the ACL is what keeps containers out, and the secret is what names the
caller. Address filtering (5.4) is the second barrier.

My calls, to confirm by the spike: one port for all VM executors, a
constant shared by the firewall role and `forge-host`; the secret is
created with the executor, kept on the host in a private file (mode 600,
beside the host's other private state), never rotated while the instance
lives, removed with it; the API service reads the secrets when it starts,
and converge already restarts it.

Containers keep their Unix socket. The verbs and their answers are the
same on both transports. A TCP listener that cannot bind (the bridge not
up yet at boot) must not close the containers' sockets, as one failed
listener does today: it is retried on its own.

### 5.7 What the host believes of a VM

Nothing. In a VM the agent is root, so every file there can be its own:
the launcher `forge-agent`, `forge-team`, the settings, the instructions.
Each thing the host does to or reads from an executor is checked against
that (section 6): changing it must harm only the VM's own agent.

What does not depend on the VM stays as today: the mission of an
executor is a key of the instance, on the host; the branches are read
from the workspace on the host's side, by the bare mirrors, never by git
in a folder an agent writes; a commit carries the host's git identity and
no signature.

Reviewed, call by call, in the code: what the host writes into an
executor only configures that executor's own agent, and what it reads
back is compared, counted or parsed into a fixed shape, never used as a
path or a command. Three requirements come out of that review, for a VM
executor and, since they cost nothing more, for a container too:
- **every call into an executor is bounded**, in time and in the size of
  what it returns. In a VM the agent also owns the program that answers
  the host: an answer may never end, or never come, and today most calls
  of a converge have no bound;
- **what an executor says about itself is believed for that executor
  only**: its session's state, its clone's state, its usage. Nothing it
  says chooses what the host does for another;
- **a commit id or a branch name read from an executor never chooses what
  the host copies.** The branches are read by the bare mirrors. Each
  place where the host acts on such a value gets a dedicated review when
  this is built.

No check on the host may trust a source address on the bridge; the
filtering of 5.4 is what makes an address mean something.

What an executor's terminal shows reaches Herdr App and the human's
terminal, as for a container; in a VM the agent also owns the program
that runs the human's line. This stays the known limit on escape
sequences.

The symbolic link of #196 gives an agent that is root nothing it does not
have: #196 stays open for containers only.

Strict mode: converge refuses `strict: true` with `kind: vm` in this
first version. The spike saw no difference between a VM and a container
under the strict ACL, but the path through the proxy was not measured,
and a refusal is cheaper than a boundary nobody tried.

### 5.8 Memory

A VM holds its memory; the host's watchdog does not see it. In the
guest, zram gives room and the guest's kernel kills a process at the
limit. `forge project` counts a VM executor as it counts a container, at
its full limit; nothing changes there.

## 6. Measured before building

The second spike made these measurements; sections 5.3, 5.4 and 5.6 carry
its facts. What it could not measure is listed after.

1. The API channel: a TCP listener on the bridge's address reached from
   a VM, and nothing else on the host; whether an allow added to
   `forge-egress` wins over its reject of the private ranges, or a
   separate ACL is needed; what the host's firewall needs.
2. Address filtering on the VM's NIC: whether Incus accepts the three
   keys on this bridge with ACLs, and whether a root in the VM that
   changes its MAC or IP still reaches anything.
3. An `hc` session in a VM: the core starts, the host drives it through
   `incus exec`, Herdr App reaches it.
4. `forge image build` with a VM as the build instance: the role runs,
   `incus publish` gives an image a VM starts from, the time it takes.
5. The start time at level 2 (a VM on the cloud VM itself), and Lima
   inside the executor at level 3.
6. For each thing the host writes to, reads from or runs in an executor
   (`agent-files.ts`, `provision.ts`, `hc-session.ts`, the mission files
   and the usage script of `container-api/missions.ts`,
   `commands/internal/hc-exec.ts`): what a root agent that replaces it
   gains outside its VM.

Still not measured, each with where it will be:
- the channel end to end, from a VM to a listener on the host: the
  firewall's rule needs root on the host. Measured by adding the rule to
  the `firewall` role on a branch and running the playbook on a throwaway
  host, the way a rule reaches a host;
- Herdr App reaching a session in a VM (the line it has the host run
  works): at the first real use;
- a VM at level 2 and Lima inside it at level 3, the target on a cloud
  VM: it needs the full `incus` package on that machine, which is step 2
  of the order below. The first spike started an Incus VM at level 3;
  Lima at level 4 does not start, as expected;
- a start at level 3 takes 1.5 to 4.5 minutes: the playbook's tests in an
  executor will be slow there. Accepted for a machine dedicated to it.

The review of item 6 (what a root agent gains by replacing what the host
writes, reads or runs) is kept off GitHub with the maintainer; 5.7
carries its requirements.

## 7. Order

1. The spike of section 6.
2. The host's package and the check; the image; the profile.
3. Creating a VM executor, the API channel, sessions; `forge project`.
4. A real ticket on a VM executor, on the machine that develops Runtime.

Then, each with its own design: Runtime as a project of that host and the
end of the separate set-up; the autonomous mode.

## 8. Critical files and tests

Critical files this touches, each named in its report and reviewed by
the maintainer: `host/src/container-api/` (a second transport),
`host/src/services/incus/objects.ts` (a profile),
`host/src/services/project/provision.ts` and `agent-files.ts`,
`host/src/services/sessions/hc-session.ts` if a VM needs another call,
`host/ansible/roles/firewall/` (one rule). The `forge_image` role's
verification is split (5.3). The `incus` role is not in the
list but changes what the host can run: reviewed the same way.

Tests, by the rule of `CLAUDE.md`:
- reason 1: a call with a wrong or another executor's secret is refused;
  the kind `vm` is refused on a host without QEMU; `strict` with `vm` is
  refused; a package name outside the pattern is refused;
- reason 2: the two transports answer the same verbs with the same
  shapes;
- reason 3: converge on a VM executor that needs a restart, with and
  without a mission;
- reason 4: nothing here deletes more than `forge team remove` already
  does;
- real VMs run only under `FORGE_INTEGRATION=1`, on a host with KVM.

## 9. Left to the builder

The name of the role's variable and of the question in `forge install`;
the port numbering and the secret's format; the bound of the wait at
start; the pattern of a package name; the wording of every message.
