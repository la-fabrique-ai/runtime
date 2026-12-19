# The orchestrator in its own container, reached by a socket: the finding (T-75.1)

Written before any code, as the ticket asks. No production code changes in this
sub-task. Scope: part 2 of `lectures-rapides-design.md` (sections 3, 4 and 7,
"La sécurité", and the part-2 half of "À vérifier d'abord").

**Verdict: the design holds, and it asks for no right the host or a container
does not already have** (the forge user is in `incus-admin` already; the proxy
device is the same Incus object `access.ts` uses today, in the other
direction). Nothing here needs `forge-team ask`. But five things the Pilot's
text takes for granted are wrong or incomplete, and two of them decide how
sub-task 2 is built (section 6): the host folder of the socket must be
persistent, and the Pilot's relayed socket cannot live under `/run`.

## 0. How this was tried

On a real Incus (6.0.5, Ubuntu 26.04 VM, `dir` storage), with containers from
`images:ubuntu/24.04`, Node 24.24 from NodeSource (the version the image
installs, `host/ansible/roles/forge_image/defaults/main.yml:4`), and, for the
sizes and the Pilot's relay, the **real** `orchestrator.ts` run as a systemd
unit with `RuntimeDirectory=forge-orch` (as `orchestratorUnit` writes it,
`host/src/services/project/provision.ts:1272`) on an empty ticket base. Two
containers played the orchestrator and the control. Every number below is from
that run; the instances and the two images pulled for it were deleted after.

Not reproduced, and said so: the host's Incus is **Zabbly lts-7.0**
(`host/ansible/roles/incus/defaults/main.yml:4`), not 6.0.5, so V6 on a real
host is still the proof; the `agent-forge` profile (`raw.idmap`, egress ACLs)
is absent here, so file ownership across the idmap was not tried (section 4
says what that leaves open); the tests ran with a root-owned daemon and the
forge user played by `aiuser`.

## 1. The `proxy` device in `bind=host`, from a Unix socket to a container

`incus config device add <c> orch-human proxy bind=host
listen=unix:<host path> connect=unix:<container path> uid=<n> gid=<n> mode=0600`

### Rights of the socket on the host side

- **The defaults are open.** Without `uid`, `gid` and `mode`, the socket is
  `0:0 644` (tried). `mode=0600` and the owner are mandatory, unlike what the
  Pilot's text suggests by saying the pattern is `api.sock`'s.
- **`uid` and `gid` mean host ids in `bind=host`**, container ids in
  `bind=instance` (`access.ts:29-30` gives 1001 / 1002 inside the container).
  For the human's socket they must be the forge user's real ids
  (`process.getuid()`, as `apiRuntimeDir()` does,
  `host/src/services/config/paths.ts:98`), never a constant. With them set:
  `aiuser:aiuser 600 socket`, in a folder `0700 aiuser` (tried).
- **Who listens.** The `forkproxy` process of a `bind=host` device runs on the
  host as the container's mapped root (uid 1000000 here), not as host root
  (`ps`: `incusd forkproxy -- … unix:/tmp/t75/run/human.sock … 1001 1001 0600`,
  uid 1000000). It creates the socket and then drops. The instance-side
  `forkproxy` of `bind=instance` runs as host root (uid 0), as it does for
  `api.sock` today.
- **The container cannot replace or move the socket**: the file is in the
  host's tree; no path of the container leads to it, and the `forkproxy` is
  in another PID namespace. A file or a symlink already at the listen path is
  *replaced* by the socket (a symlink to `/etc/passwd` became a socket, the
  target was untouched), so nothing a container does leaves a stale object
  that keeps the old rights.
- **A folder that a container can write is not the folder.** The state
  folder (`orchestratorStateDir()`, `provision.ts:1211`) is mounted
  read-write in the container as the `orch-state` device
  (`provision.ts:1249`): a socket put there could be unlinked or renamed
  by the orchestrator. The socket folder is a **sibling that no device
  mounts**.

### The folder must exist, and must survive a reboot of the host

- The host folder must exist **before** the device: `device add` fails with
  `Failed to listen on …: bind: no such file or directory`, and **leaves no
  device behind** (tried). Incus does not create the parent.
- **A missing folder keeps the container from starting.** With the folder
  moved away, `incus start` failed with `Failed to receive fd from listener
  process` and the instance stayed `STOPPED` (tried). So the folder cannot be
  `apiRuntimeDir()`'s `/run/user/<uid>/forge-api` (a tmpfs, empty after every
  reboot; the API service creates it, `server.ts`, when it starts, which is
  after Incus has autostarted the containers). It has to be on disk, next to
  `orchestratorDataDir()` (`paths.ts:71`), created by forge in `0700` before
  the device (the same order `ensureOrchestratorState` follows,
  `provision.ts:1228`), and short: a Unix socket path holds 107 bytes
  (`server.ts:26`).
- **Nothing is needed in the container for the device to be added.**
  `/run/forge-orch` exists only while the service runs, and that does not
  matter in `bind=host`: the container-side path is resolved at each
  connection. With the service stopped, the host's connect is accepted by the
  `forkproxy` and closed at once (the client sees `ECONNRESET` / `EPIPE`, tried).

### Restart, stop, deletion, recreation

| Event | What the host side sees (tried) |
|---|---|
| Service stopped, container up | socket file stays; connect accepted, closed at once (`ECONNRESET`/`EPIPE`) |
| Service back | next request answers; nothing to redo |
| `incus restart` | the `forkproxy` is recreated; answers again as soon as the service is up (first poll, under 100 ms after `restart` returned) |
| `incus stop` | `forkproxy` gone; **the socket file stays**, connect gives `ECONNREFUSED` |
| `incus delete` | same: **stale file stays**, `ECONNREFUSED` |
| recreate + same device, file stale | Incus replaces it (new inode), works |
| `incusd` restarted (`systemctl restart incus`) | the sockets keep answering, containers keep running |
| device removed | the stale file stays |

So the host client tells three states apart and must keep them apart:
`ECONNREFUSED`/`ENOENT` (no `forkproxy`: container stopped, deleted, not
migrated), accepted-then-closed without a line (container up, service down),
and an answer. A stale file is never proof of a living orchestrator: forge
removes the file when it removes the device or the container.

### Cost per request

Each request is one connection (the channel answers and ends it:
`channel.ts:2095`, `:2111`). Node client, 1 connection per request, in
sequence:

| Path | n | p50 | p90 | p99 |
|---|---|---|---|---|
| stub server, host → proxy → container | 1000 | 1.21 ms | 2.49 ms | 5.35 ms |
| stub server, inside the container | 1000 | 0.13 ms | 0.53 ms | 3.08 ms |
| **real orchestrator, `tickets` verb**, host → proxy | 300 | 0.75 ms | 1.63 ms | 4.06 ms |
| real orchestrator, `tickets` verb, inside | 300 | 0.40 ms | 0.94 ms | 3.03 ms |
| 196 KB reply (the size the brief gives for `ticket.read`), host → proxy | 100 | 2.40 ms | 8.01 ms | – |

The proxy adds about **0.35 to 1.1 ms** a request and about 2 ms for a
196 KB reply, against about 130 ms for the three `incus exec` of today (the
brief's figure, not measured again here). The cost of the link is gone; what
is left of the 300 ms budget is the orchestrator's own reading and the SSH hop.
The proxy does no size limit and no timeout of its own: both stay the host
client's job (sub-task 3). Note that `containers/control/src/human-client.ts` bounds its input
(`INPUT_MAX`, `:12`) and its time (`TIMEOUT_MS`, `:11`) but not the reply.

## 2. What the extra container costs in memory

Measured as `memory.current` of the container's cgroup, after a boot with 30 s
to settle:

| State | Container | of which anon / file / kernel |
|---|---|---|
| ubuntu 24.04, systemd only | **28 MiB** | 11 / 8 / 8 |
| plus the real orchestrator, idle, empty base | **73 MiB** | 55 / 8 / 10 |

The orchestrator itself (node, about 95 MiB RSS, 45 MiB of cgroup) is in the
control container today, so it **moves** and is not new. What is new: the bare
container (about **28 MiB**) and the `forkproxy` processes on the host. One
`bind=host` `forkproxy` is **47 MiB RSS, 31 MiB PSS** (tried; a Go program).
Three new devices (human `bind=host`; the Pilot's relay: `bind=host` plus
`bind=instance`) make about **90 MiB PSS**, the instance-side two not measured
separately (same binary). Total new: about **120 MiB** on a host that has the
control and its executors; the existing `forge-api` device moves with the
orchestrator and does not add one.

Two cautions for sub-task 2:

- The numbers are for an `images:ubuntu/24.04` container with an empty base;
  `agent-base` boots more (not measured: no `agent-base` image here), and a
  15-ticket read holds a 196 KB reply plus its parse. Set an explicit
  `limits.memory`, **mandatory** for another reason: the memory rule of T-18
  promises, to an instance with no limit of its own, the profile's limit (75 %
  of the RAM, `team-memory.ts:119-129`); a container added to `projectMembers` without its own limit
  would blow the total at once. `memberLimitBytes` knows only `control` and
  `executor` (`team-memory.ts:119`).
- The default is under 100 MiB; the limit is a number to choose after reading
  a 15-ticket ticket under it, not in this sub-task.

## 3. What the relay container of T-34 already shares with this

Read on `team/agent/T-34.3` (the top of T-34's three sub-tasks;
`host/src/services/relay/relay.ts`, `objects.ts`). It is not on `main`.

**There is no proxy device in it yet**: the host reaches the relay container by
`incus exec` (`execArgv`, `relay.ts:47` of that branch; the key goes in by
stdin). The decision of 18 December that the relay follows the same mechanic is
not in the code. So today they share patterns, not code:

| | Relay (T-34) | Orchestrator (T-75) |
|---|---|---|
| Created by | `forge setup`, once per Incus project (`convergeRelay`) | `forge team up` → converge, per project |
| Image | `images:ubuntu/26.04`, **no package installed** (its network reaches GitHub only) | needs Node 24: not installable offline (see section 6, point 2) |
| Profile / network | its own `forge-relay` profile and ACL, GitHub only | the control's today: `agent-forge` (`raw.idmap` for the ticket base) and the project's egress |
| Holds | the App key, `/etc/forge-relay` 0700 root | nothing secret of GitHub, never; the Studio credential and the adapter's file, as the control does now |
| Recreation | a recipe stamp (`user.forge.relay_recipe`); the key carried over in memory | the base lives on the host; nothing to carry |
| Host channel | `incus exec` | the socket |

What can be shared without either waiting: **one helper** that makes the host
socket folder (`0700`, forge's ids, short path), adds the `bind=host` device
with `uid`/`gid`/`mode=0600`, and removes the file with the device; and
**one bounded client** for a host-side socket (a connect with a delay, a size
limit, one JSON line, three outcomes of section 1). Put in new files under
`host/src/services/incus/` (nothing in `access.ts`, `objects.ts` or `setup.ts`,
which T-34 also changes), they can be written by either ticket and imported by
the other. What stays separate and must: two containers, two names
(`relayInstance()` and `agent-orchestrator`), two folders, two profiles, and
**the key never in the orchestrator's container**; the orchestrator's container
has no device or mount shared with the relay's.

## 4. A safe order for the migration of an installed host

Facts the order rests on:

- The base is a **host folder** mounted by a disk device (`tickets`,
  `provision.ts:1128-1131`); moving the mount moves no byte. Tried: the same
  host folder was mounted read-write in two running containers at once (Incus
  allows it), removed from one while it ran, added to a stopped one; the
  sha256 of a file in it never changed. "No ticket lost or rewritten" is thus
  structural as long as nothing copies the folder, and testable by hashing the
  tree before and after.
- That also means **Incus will not stop a second writer**: two orchestrators on
  the base is possible and wrong. Stop the old one before the new one starts.
- What moves with the orchestrator, not only the base: the `briefs-orch`
  read-only device, `orch-state` (`provision.ts:1249`), the `forge-api`
  device (its owner `ORCH_SOCKET`, `access.ts:30`), the code and the unit
  under `/opt/forge` and `/etc/systemd/system`, the adapter file and its
  credential (`provision.ts:198-213`), the Studio credential (`:176-193`). The
  last four are **pushed from the host** (nothing needs copying from the old
  control's disk); the control keeps `briefs` (read-only, under `/workspace`).
- A failed `device add` leaves nothing in the config (tried), so each step is
  all-or-nothing on its own.
- `forge update` reaches this by itself: it runs `forge setup` then `forge team up`
  (`workstation/src/commands/machine/update.ts:193` and `:201`;
  `up.ts:70` runs `forge-host team converge`). It does **not** build an image
  (`update.ts:194-200`: only `forge install` does, #230): the migration may not
  count on a new image.

The order, with the way back at each step. Every step is detected from the
state (which container holds which device), so a converge that was cut resumes:

1. **Look, change nothing.** Refuse when the base is mounted in both
   containers (as `ensureOrchestratorState` does for the state,
   `provision.ts:1240-1243`). Nothing to undo.
2. **Make the socket folder** (on disk, `0700`, forge's). *Back: remove it
   (empty).*
3. **Create `agent-orchestrator`**, running, **without** the base, without
   sockets, service not started; marked as provisioning like the others
   (`PROVISIONING_KEY`) so a failure deletes it. *Back: delete the instance.*
   The old orchestrator still serves.
4. **Push** code, unit, adapter, credentials; install the unit, do not start it.
   *Back: delete the instance.*
5. **Quiet the old one**: `systemctl disable --now forge-orchestrator` in the
   control (`stopOrchestrator`, `provision.ts:230`, plus `disable`; a unit
   that stays enabled would start at the control's next boot with no base).
   *Back: `enable --now`.* The base is still mounted there; nothing was moved.
   The Pilot and the host API lose the orchestrator for seconds; it is a poller
   with a cursor on the host (`orch-state`), so no event is lost.
6. **Move the mounts**: remove `tickets`, `briefs-orch`, `orch-state` and
   `forge-api` from the control, add them to the new container, add the three
   sockets (section 5). Each `device add` is reversible alone. *Back: the same
   moves in reverse, then step 5's way back.*
7. **Start the new service and check it**: a read-only verb through the human
   socket from the host must answer, with the same ticket count as before
   step 5. *Back on failure: stop it, reverse step 6, reverse step 5.*
8. **Only then retire the old one** in the control (unit, `/opt/forge`, adapter
   and Studio credential: a credential that is no longer needed does not stay,
   as `dropAdapter` and `installStudioCredential` already argue). This step has
   no way back and is the only one that is not reversible: do it **after step 7
   has passed**, and make the tests for it separate. The `forge-orch` user stays
   in the image until an image is built (Ansible, `orchestrator.yml`); it is
   unused, and nothing in the control runs as it.

A host **already migrated** is recognised at step 1 (the base is in
`agent-orchestrator`, the unit is not in the control) and left alone.

## 5. How the Pilot keeps `forge-team`

Tried end to end, with the real orchestrator: the orchestrator container's
`channel.sock` (`bind=host`, host file `0600 forge-user`), and in the
control a `bind=instance` device `listen=unix:/var/lib/forge/orch.sock
connect=unix:<host file> uid=1001 gid=1001 mode=0600`. A request from the
control got the orchestrator's own refusal (`{"ok":false,"error":"op must be a
string","code":"refused"}`), then `{"op":"tickets"}` answered.

Identity stays "which socket you can open" (`channel.ts` reads no peer
credentials): the Pilot's socket (`0600`, aiuser) and the human's socket (host
only) are two devices, and the executors get neither (the same rule
`tests/integration/channel.test.ts:56-57` checks today). The orchestrator's own
socket modes inside its container stop being the barrier (the `forkproxy`
connects as root there); the two host-side modes and the instance-side owner
are.

What the Pilot's text got wrong here:

- **`forge-team` does change, a little.** It looks for
  `/run/forge-orch/channel.sock` by default, and its mode is chosen by
  `existsSync` of that path (`containers/common/forge-team:33-38`). The device
  cannot listen there: `/run` is a tmpfs, `/run/forge-orch` does not exist when
  Incus starts the device, and the container then **fails to start** (tried:
  `bind: no such file or directory`, `STOPPED`, after a plain `incus restart`).
  The socket goes in the persistent folder `access.ts` already uses
  (`/var/lib/forge/`, `access.ts:18`), and `forge-team`'s default path (or the
  `FORGE_CHANNEL_SOCKET` it already reads) follows.
- **`existsSync` no longer says "the orchestrator runs".** The device's socket
  exists whenever the control runs, orchestrator or not. `forge-team` must treat
  a connection closed without a line as "the orchestrator does not answer"
  with a clear message, not fall to `API_SOCKET` as it does for a missing file.
- The sequence is `mkdir` in the running control first, then `device add`
  (`access.ts:34` does this for `/var/lib/forge`): a device added before the
  folder exists stops the container at its next start.

## 6. What the Pilot's spec has wrong, or leaves out

1. **"The host folder must exist before the device"**: true, and not enough. It
   must be on disk, outside any mounted folder, and outside `/run/user`
   (sections 1 and 4); otherwise the container does not start after a reboot.
2. **The new container's image.** The text does not say. `agent-base` has Claude,
   the agent tools (and rootless Docker, my inference), which the spec says the
   container must not have; `images:ubuntu/…` has no Node and the relay's trick (no package)
   does not work for it; `forge update` cannot build an image. **Open question
   for sub-task 2, with a recommendation**: launch from `agent-base` (already
   there, has Node, `setfacl`, `forge-orch`), push no token, no agent files, no
   clone, and say in the report that the binaries are present and unused; a
   dedicated small image is a follow-up that `forge install` can build. A
   decision about the boundary, so it goes to the human in the review of
   sub-task 2 rather than silently.
3. **"Le Pilote garde `forge-team`, sans changement"**: its default path and its
   reading of a missing socket change (section 5).
4. **"api.sock ne change pas"**: for the executors, yes. The `forge-api` device
   that today sits in the control with `ORCH_SOCKET` as owner is the
   *orchestrator's* link to the host API, under the member name `agent-control`
   (`listeners()`, `server.ts:63-68`; `projectMembers`, `project.ts:34`). It
   moves to the new container, so the host API must serve that member's socket
   for the new container; the memory rule (`team-memory.ts`) and
   `host/src/workstation-api/reads.ts:133` know two kinds of member only.
5. **"Le dossier de l'hôte déjà monté change de conteneur"**: the base is one of
   four devices and four files that move (section 4).
6. **The new container's network.** The relay's container reaches GitHub only;
   the orchestrator's must reach what the control reaches now (the Studio, the
   adapters' services) and nothing else. The relay's ACL is not a model.
7. **Smaller:** `up.ts:70` does not call `provisionControl`; it runs
   `forge-host team converge`, which does (`converge.ts:77`, `:100`).
   `forge update` migrates "sans geste" only because it runs `team up`.

Right as written: the line references of the Pilot's list for `provision.ts`,
`control.ts`, `access.ts`, `channel.ts:2124-2126`, `reserved-channel.ts:4`,
`forge-host.ts:75-77` and `setup.ts:41`, and that the base is a host-folder
disk device.

## 7. For the next sub-tasks

- **Sub-task 2** (container and sockets): the order of section 4 steps 2-4 and
  6; the memory member and its limit (section 2); the image question
  (point 2 above, to the human); `forge-team`'s path and message (section 5);
  the file of a socket removed with its device (section 1); the two
  host-side modes asserted in a test, as `project.test.ts:97-170` asserts the
  control's.
- **Sub-task 3** (the host session): a client that tells the three outcomes
  of section 1 apart, with a delay and a size limit on the reply (the proxy
  gives neither), JSON and schema check, one request per connection.
- **Sub-task 4** (migration): section 4 is its test plan: inject a failure at
  each of steps 3-7 and assert the old service active, the devices where they
  were and the hash of the base tree unchanged.
- **Sub-task 5**: `docs/executors.md`, `docs/updating.md`, `docs/project.md`,
  `docs/connector.md`, `SECURITY.md` and `containers/control/README.md` all
  speak of `forge-orch` in the control (grep `forge-orch`); and
  `docs/security-principles.md` gets the new boundary and the rule of the
  folder (not mounted, on disk, `0700`).
- **V6 on a real host remains the human's** (Incus 7.0 LTS from Zabbly, the
  `raw.idmap` ownership of the base, `agent-base` memory).
