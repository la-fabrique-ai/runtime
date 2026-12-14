# A preview that runs on the host

Follows the launch list (`launch.json`, the console's Lancement page) and the
`autoPreview` setting, on branch `agent/po-auto-preview`. The "HTTP preview"
that `2026-10-20-dx-chapter-design.md` and `2026-11-11-dx-5-herdr-core-design.md`
left for later.

## 1. Why

Today `forge preview` (the console's **Voir**, **Lancer main**, `autoPreview`)
runs the project **on the human's Mac**: the ticket's stack, or `origin/main`,
is put in a worktree under `~/.local/share/agent-forge/previews/`, and the
launch list's steps and services run there with `/bin/sh -c`, as the human,
with the human's rights and network.

Two problems follow, both for the product owner the console now serves:

- **Isolation stops at the preview.** The agents write their code in a
  container (principle 1), behind the firewall (principle 9). The preview
  then runs that same code, `npm install` scripts included, outside any
  boundary, on the machine that holds the human's SSH agent, files and
  sessions. The only guard is the yes, and `autoPreview` turns it into a
  standing yes.
- **A blank machine cannot run it.** The Mac needs every tool the project
  needs: the right Node, pnpm or yarn, Docker, a database. `forge init`
  installs none of them. A product owner who installed only forge stops at
  the first step of the launch list.

The host already has what the preview needs: the agents' image, which the
QA uses to run the ticket's stack (`containers/executor/executor-prompt.md`,
QA), and the team mirrors with every branch. So the preview moves there.

## 2. Goals, non-goals, anti-goals

Goals:
- The launch list runs **in a container of the host**, a preview container
  of the project, built like an executor. Nothing of the project runs on
  the Mac.
- The Mac reaches each service at the address the list gives
  (`http://localhost:3000`), through the SSH connection it already has to
  the host. The console's browser opens it as today.
- A Mac with only forge and the console can preview: **Voir**, **Lancer
  main** and `autoPreview` work on a blank machine.
- The preview of a ticket is the code the QA tested: the top of its stack,
  from the team mirror.

Non-goals:
- A preview shared by several people at once, or a public URL (a demo
  link): later, and a design of its own (it opens the host to the outside).
- Several previews running together on one host: one per project at a
  time, as one per machine today.
- Hot reload of code the human edits on the Mac: the preview shows what the
  agents or GitHub have, not the human's working tree.

Anti-goals:
- **No port of the host or of a container opened to the LAN or the
  internet.** The only way in stays SSH, for the forge user.
- **No change to sshd's forwarding.** The tunnel goes through a forge
  command, not through `ssh -L` (§5).
- **No credential in the preview container**: no Claude token (no agent
  runs there), no GitHub credential, no SSH agent.
- **No new way for an agent to reach the human's Mac.** Traffic only goes
  from the Mac to the container, opened by the Mac.

## 3. What the human sees

Nothing changes in the console: **Voir**, **Lancer main** and `autoPreview`
start the same terminal, and the console's browser opens each service's
address. What changes is where the code runs and what the terminal says:

```
T-24 at 6c579b72a99f, in the preview container of demo-presences on forge-local
install: pnpm install
[Portail externe] ready on :3000
[Portail interne] ready on :3001
Forwarding localhost:3000 and localhost:3001 to the preview (Ctrl-C stops it)
Showing http://localhost:3000 in the console's browser.
```

Ctrl-C, or closing the terminal, stops the services in the container and
the forwarding on the Mac.

The question before a run stays: the gesture is the yes (**Voir**, **Lancer
main**, `autoPreview`), a run by hand asks. What it says changes: the code
now runs on the host, in a container, not on the Mac.

## 4. The preview container

One per project, named `agent-preview` (the control is `agent-control`, the
executors `agent-exec-<n>`). The name is fixed in code, never an argument.

- **An image and a network like an executor's, nothing more.** The same
  image (`agent-base`), the same profile (`agent-forge`, the idmap), the
  same network ACL (`forge-egress`, or the strict one when the project's
  executors are strict, with the executors' allowlist: no wider one,
  principle 9). Always a container, even for a project of VM executors: a
  VM's profile lets the bridge's port 7070 through to the host's container
  API (`host/src/services/incus/objects.ts`), which the preview must not
  reach.
- **Its own provisioning, not the executors'.** `provisionExecutor`
  (`host/src/services/project/provision.ts`) marks the role `executor`,
  pushes the Claude, Codex and OpenCode logins, the executors' `.env` and
  plugins, and the `forge-team` socket or the VM's secret. The preview gets
  none of these: a provisioning function of its own, the role
  `user.forge.role=preview` (so `upload-pack`, `team remove` and converge,
  which accept `executor`, never take it for one), and it is never in
  `projectMembers` (`host/src/services/project/project.ts`), so the
  container API never gives it a socket or a proxy device.
- **What it holds**: the read-only mounts of an executor, the GitHub
  origins (`/forge/origins`) and the team mirrors (`/forge/teams`), and its
  home. Nothing else.
- **A clean state at each preview.** Once created, the container is stopped
  and snapshotted (`clean`); each preview restores that snapshot before it
  starts. Nothing a ticket's code wrote (`~/.npmrc`, a package store,
  `~/.config`, a global git hook) reaches the next preview, `--main`
  included: what the product owner validates is only that ticket's code.
  The cost: no package cache between previews; the steps install afresh.
  Keeping caches (a volume) would be a later choice, said in §7 if made.
- **Its code**: the host resolves the ref to a commit first (§6), then asks
  the container to clone that commit, as `aiuser`, from the mounted mirror:
  the top of the ticket's stack, or `origin/<base>` for `--main`. The host
  never runs git in it (principle 7): the clone is the container's own
  gesture, through `incus exec --user 1001` with an argv.
- **Its life**: created at the first preview (`forge-host team preview`,
  §6), stopped when the preview stops, or after 30 minutes without a
  connection through the pipe (an `autoPreview` console left open), removed
  by `forge-host team converge` when the project no longer wants previews.
  Which preview runs (the ticket, the commit, the ports) is a file of the
  forge user on the host, never read from the container.
- **Its size**: `project.preview.memory`, 2 GiB by default, counted by
  `forge project`'s sizing (`workstation/src/services/install/sizing.ts`)
  whenever the project offers the preview, not only while it runs:
  `autoPreview` would otherwise overbook the host, and the memory watchdog
  would take it from the executors. `forge project` asks whether to offer
  the host preview, and says what it costs.

## 5. The tunnel

The hardening role leaves sshd's TCP forwarding off (the devsec default:
only agent forwarding is allowed, for the forge user; to verify on a host),
so `ssh -L` does not work, and turning it on would let the forge user's key
reach any address the host reaches. Instead, a forge command carries one
connection over its standard input and output:

```
browser → localhost:3000 on the Mac (forge preview listens, 127.0.0.1 only)
        → ssh <host> forge-host team preview pipe 3000      (one per connection)
        → incus exec agent-preview --user 1001 -- <pipe 127.0.0.1:3000>
        → the service, on the container's loopback
```

- **On the Mac**, `forge preview` listens on `127.0.0.1:<port>` for each
  service of the list, the port of its address, **read from `launch.read`,
  never from the run's output**: a service could print a line that looks
  like forge's. Each connection the browser
  opens starts a pipe over the SSH connection forge already keeps open
  (ControlMaster and ControlPersist, `ssh-config.ts`): a new channel, not a
  new handshake. A port already taken on the Mac is refused, with the
  process that holds it, before anything runs on the host: the services
  keep the same ports on both sides, so links between them (the external
  app calling the internal one at `localhost:3001`) work in the container
  and in the browser alike.
- **On the host**, `forge-host team preview pipe <port>` accepts only a
  port of a service of the preview that runs now, and only from the forge
  user. It runs the pipe in the container, never a connection from the
  host to the container's address: the service may listen on `127.0.0.1`
  only, as most dev servers do, and no rule of the firewall changes.
- **The pipes have their own SSH connection**, a second ControlMaster
  (its own `ControlPath`), so that pipes held open by a page (keep-alive,
  server-sent events, WebSockets) never take the sessions the console's
  protocol, herdr and `team preview stop` need: sshd allows 10 sessions per
  connection (devsec's `MaxSessions`). The Mac caps the pipes open at once
  at 8, closes one idle for 10 minutes, and closes them all when the
  preview stops. Every pipe, and `team preview run`, starts with
  `ssh -a`: the human's SSH agent is not forwarded to them (the console's
  configuration forwards it by default, `ssh-config.ts`).
- **The port**, on the host: a strict decimal from 1024 to 65535, one of
  the running preview's services (the host's state file), else refused.
  The container is the fixed `agent-preview` of the project.
- **In the container**, the pipe is a small program of
  `containers/common/` (`forge-pipe`, Node, no dependency) that connects
  to `127.0.0.1:<port>` and copies both ways until either side closes.

The cost is a channel and an `incus exec` per connection, a few hundred
milliseconds for the first request of each. A browser keeps its
connections, and a dev server's live reload holds one open, so a page
loads in about the time of one round trip more than today. If it proves
too slow, a single multiplexed pipe per preview can replace it later,
without changing what crosses each boundary.

## 6. The commands

- **`forge preview <ticket>`, `forge preview --main`** (the Mac): on a
  project whose host offers the preview there (§4), ask the host to run
  it, then forward the ports. `--here` keeps today's behaviour, on the
  Mac, for a developer who wants it; it says what it runs where.
- **`forge-host team preview run <ticket|--main>`** (the host, over SSH,
  attached to the terminal): checks the ticket and the launch list, starts
  the container if needed, clones the ref in it, runs the steps one after
  the other and the services together, each with `incus exec --user 1001
  --cwd <folder> -- /bin/sh -c <command>`, stdin from `/dev/null` (the
  human's keystrokes never reach the services), its output prefixed with
  its name. That output is the agents' code writing to the human's
  terminal: each line goes through `printableText`, bounded, so no escape
  sequence (a clipboard write, a link, a fake forge line) reaches the
  console's pane. It ends when the terminal closes: SIGHUP stops the
  services, then the container.
- **The commit** the preview runs is resolved on the host before anything
  runs, printed first (§3), and kept in the host's state file: for a
  ticket, the top of its stack as the QA tested it when the ticket
  records it, else the mirror's tip at that moment, never a branch that
  moves under the running preview. `forge fetch` and `forge ship` can then
  say whether what ships is what was previewed.
- **Readiness** is the Mac's: it waits until each service's address answers
  through the tunnel, as `forge preview` waits today, then opens it in the
  console's browser. Host mode never guesses an address from a service's
  output: every service has one.
- **`forge-host team preview pipe <port>`** (§5).
- **`forge-host team preview stop`**: what the next preview does first,
  and what `forge-host team converge` does for a project that turned the
  preview off.

The launch list does not change: a folder stays relative to the project
and confined to it, a command is one line, an address is local. One rule
are added for the host preview: **each service needs its address with an
explicit port**, from 1024 to 65535, since the port to forward comes from
it, and **no two services share a port**. A list that breaks them is
refused for the host preview, with the service it names. The folder rule
is checked lexically on the host (no `..`, no absolute path): the host
does not read inside the container (principle 7), and a link the agents'
commit makes there stays inside the container, the boundary.

`launch.read` and `launch.write` stay. No verb of the protocol is added:
the preview streams a terminal, which `forge rpc` (one answer line) is
not made for.

## 7. Security

The question of `docs/security-principles.md`: what does an agent that
wants to harm gain with this, that it did not have before? Compared with
today's preview on the Mac, it **loses** almost everything. Compared with
an executor, it gains nothing: the preview container is one more executor
with fewer powers.

By principle:

1. **The boundary**: the project's code runs in a container, where an
   agent's code already runs. The host relies on nothing in it: the clone,
   the services and the pipe are inside; the host reads nothing back but
   the terminal's output, made printable. Each preview starts from a clean
   snapshot, so one ticket's code cannot shape the next preview.
2. **The caller is the channel**: `team preview pipe` is called over SSH
   by the forge user's sessions, never from a container. The container has
   no socket to the host: it is not a project member, and it is never a
   VM (§4).
3. **The few verbs**: the preview container has none, not even
   `forge-team`, and its role (`preview`) opens none of the gestures an
   executor's opens (`upload-pack`, `team remove`).
4. **No credential**: none in the preview container: no Claude, Codex or
   OpenCode login, no `.env`, no plugin (§4). The SSH agent stays on the
   Mac: pipes and runs start with `ssh -a`.
5. **Text is data**: the port comes from the launch list (written by the
   human, checked by the schema), read by the Mac from `launch.read`, and
   checked again by the host against its own state file; nothing the run
   prints decides a port. The run's output reaches the terminal made
   printable. The commands are shell lines the human wrote,
   never an agent's text. The ref to clone is built by the host from the
   ticket (`validateGitRef`).
7. **No git in an agent's folder**: the host never runs git in the
   container; the container clones from read-only mirrors.
9. **The network**: the container has the executors' ACL, open or strict.
   Strict mode needs the package registries in its allowlist for the
   steps, as it does for the executors. Nothing opens towards the host,
   the LAN or the Mac: the Mac's listener is on `127.0.0.1`, and only the
   Mac opens connections.
10. **The human publishes**: the preview publishes nothing, and runs a
    commit it names, so what the product owner validates is what the
    maintainer ships, or forge says it is not.
11. **Irreversible gestures**: stopping a preview stops processes; nothing
    is deleted but the container's working folder, which is rebuilt.
12. **Each side on its side**: Ansible changes nothing (no sshd rule, no
    firewall rule). The container is an Incus object forge creates, as it
    creates the executors.

What stays, on purpose:
- **The browser runs the agents' JavaScript on the Mac**, as any web page:
  it can call other services on the Mac's `localhost` (another dev server,
  a local API) and share `localhost` cookies across ports. That was true
  before and stays true; a page cannot read the Mac's files.
- **The Mac's listener on `127.0.0.1`** can be reached by any local
  process, and by a DNS-rebinding page in another browser of the human, as
  today's preview already can.
- **The launch list's commands** run with an agent's rights in the
  container, not the human's on the Mac: whoever can write the host's
  settings still chooses them, as today.

Files this touches that are critical: `host/src/services/project/provision.ts`
(the preview's provisioning: mounts, role, nothing pushed). Relied on,
without change: `host/src/services/incus/objects.ts` (the container
profile and ACLs), `host/src/container-api/server.ts` (sockets only for
members), `host/src/commands/internal/upload-pack.ts` and
`host/src/commands/team/remove.ts` (the `executor` role),
`workstation/src/services/install/ssh-config.ts` (the masters). Each is said in
the report and reviewed by a human; the security reviewer runs before
publishing.

## 8. Tests

Under the rules of `CLAUDE.md`:
- **Boundaries (1)**: `team preview pipe` refuses a port that is not a
  service of the running preview, a port that is not a strict decimal,
  and any port with no preview running; the preview container has no
  Claude, Codex or OpenCode login, no `.env`, no `forge-team` socket nor
  `forge-api` proxy device, the role `preview`, the executors' ACL, and is
  never a VM (the fake Incus); `upload-pack` refuses it; it is restored to
  its clean snapshot before each preview; the run's output is made
  printable and its stdin is `/dev/null`; the Mac listens on `127.0.0.1`
  only, caps its pipes, and starts them with `ssh -a` on their own master.
- **Contracts (2)**: the ports the Mac forwards are those of `launch.read`;
  the commit the host prints first, which the Mac parses and shows.
- **State (3)**: the container's life (created, started, stopped, reset);
  one preview per project, a new one stops the one before.
- **One nominal and one failure per command (5)**: `forge preview` on the
  host, and a step that fails (nothing else runs, the container stops).
- Not tested, on purpose: the wording of the terminal's lines; the real
  Incus and SSH path (`FORGE_INTEGRATION=1`, on the dev VM).

## 9. Decided, and still open

Decided with the security review:
- The run's output is made printable, bounded per line; the services' stdin
  is `/dev/null`.
- Strict mode: the executors' allowlist, strict when the executors are.
- Always a container from `agent-base`, even for VM executors.
- An idle preview stops after 30 minutes without a connection.

Still open:
1. **Where the preview runs by default** once the host offers it: the host
   for everyone, or a choice per machine? Proposed: the host; `--here`
   keeps the Mac, by hand only, never from the console.
2. **The commit the QA tested**: does the ticket record it today, or does
   the QA's report need to carry it (`forge-team done --qa-report-file`)?
   Until it does, the preview runs the mirror's tip, resolved once and
   printed.
3. **The SSH multiplexer at its limit**: what OpenSSH's mux client does
   when sshd refuses a session (fails, or opens a connection of its own),
   to check before choosing the cap.

## 10. Steps

1. The preview container: its own provisioning, its role, its clean
   snapshot, created, started, stopped by `forge-host team preview`, with
   the executors' profile and ACL, and its tests (provision, a critical
   file).
2. `forge-host team preview run`: the clone and the launch list in the
   container, the terminal streamed.
3. `forge-pipe` and `forge-host team preview pipe`, then the Mac's
   listener in `forge preview`.
4. `forge project`: offering the host preview, its memory in the sizing.
5. The docs (`docs/console.md`, `docs/commands.md`, `docs/executors.md`'s
   security model) and the README's mention of the preview.
