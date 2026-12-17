# A preview that runs on the host

Follows the launch list (`launch.json`, the console's Lancement page) and the
`autoPreview` setting, on branch `agent/po-auto-preview`. The "HTTP preview"
that `2026-10-20-dx-chapter-design.md` and `2026-11-11-dx-5-herdr-core-design.md`
left for later. Revised on 2026-12-16 with the maintainer's review (§12).

## 1. Why

Today `forge preview` (the console's **Voir**, **Lancer main**, `autoPreview`)
runs the project **on the human's Mac**: the ticket's stack, or `origin/main`,
is put in a worktree under `~/.local/share/agent-forge/previews/`, and the
launch list's steps and services run there with `/bin/sh -c`, as the human,
with the human's rights and network.

Two problems follow, both for the product owner the console now serves:

- **Isolation stops at `forge fetch`.** The agents write their code in a
  container (principle 1), behind the firewall (principle 9). The preview
  then runs that same code, `npm install` scripts included, outside any
  boundary, on the machine that holds the human's SSH keys, files and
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
- The launch list runs **in a container of the host**, the preview container
  of the project. Nothing of the project runs on the Mac.
- **There is one mode.** Every preview forge starts runs on the host: no
  `--here`, no Mac mode, for developers as for product owners. A developer
  who wants to run the code on their own machine gets the branch with git
  and runs it themself: forge does not do it for them.
- **Several services, several ports, none fixed on the Mac**: each forwarded
  port of the container gets a free port of the Mac, which forge chooses
  and shows, as Docker's port binding does (§5.1).
- Any browser of the Mac reaches the preview while it runs; the page the
  console opens has no bridge to the console (§8).
- The preview starts with the same environment file as the executors
  (`project.executors.env`), which holds test values only (§4.2).
- When the host's memory is short, the human chooses to put the preview
  first, and the executors it needs are paused, then resumed (§7).
- The ticket records the commit the human previewed, and `forge ship` says
  when what it ships is no longer that commit (§6.3).
- A Mac with only forge and the console can preview.

Non-goals:
- A preview shared by several people at once, or a public URL (a demo
  link): later, and a design of its own (it opens the host to the outside).
- Several previews running together on one host: one per project at a time.
- Hot reload of code the human edits on the Mac: the preview shows what the
  agents or GitHub have, not the human's working tree.

Anti-goals:
- **No port of the host or of a container opened to the LAN or the
  internet.** The only way in stays SSH, for the forge user.
- **No change to sshd or to Ansible.** The hosts refuse TCP forwarding
  (seen: `administratively prohibited` on a jump); the tunnel goes through a
  forge command over SSH (§5).
- **No forge credential in the preview container**: no Claude, Codex or
  OpenCode login, no GitHub credential, no SSH agent, no socket to the host.
  The project's own environment file is there, and holds test values only
  (§4.2).
- **No new way for an agent to reach the human's Mac or the console.**
  Traffic only goes from the Mac to the container, opened by the Mac; the
  page has no bridge to the console (§8).

## 3. What the human sees

The console does not change its gestures: **Voir** and **Lancer main** start a
terminal, and the console shows the first page. What the terminal says:

```
T-24 at 6c579b72a99f, in the preview container of demo-presences on forge-local
install: pnpm install
[Portail externe] ready
[Portail interne] ready
Forwarded (the Mac → the preview):
  Portail externe   http://localhost:49213 → :3000
  Portail interne   http://localhost:49214 → :3001
  API               http://localhost:49215 → :4000
  Mailpit           http://localhost:49216 → :8025
Showing Portail externe in the console's browser. Ctrl-C stops the preview.
```

Ctrl-C, or closing the terminal, stops the services in the container and the
forwarding on the Mac. The question before a run stays: the gesture is the
yes (**Voir**, **Lancer main**), a run by hand asks. It says the code runs on
the host, in a container.

`autoPreview` stays a product owner's setting, now only for the host
preview: it starts the preview of `main` when the console opens, and **Voir**
when a ticket in Validation opens. It never pauses an executor (§7).

## 4. The preview container

One per project, named `agent-preview` (the control is `agent-control`, the
executors `agent-executor-<n>`). The name is fixed in code, never an argument.

- **An image and a network like an executor's.** The same image
  (`agent-base`), the same profile (`agent-forge`, the idmap), the same
  network ACL (`forge-egress`, or the strict one when the project's
  executors are strict, with the executors' allowlist: no wider one,
  principle 9). **Always a container**, even for a project of VM executors:
  a VM's profile lets the bridge's port 7070 through to the host's container
  API (`host/src/services/incus/objects.ts`), which the preview must not
  reach. That has a cost: §10.1.
- **Its own provisioning, not the executors'.** `provisionExecutor`
  (`host/src/services/project/provision.ts`) marks the role `executor`,
  pushes the Claude, Codex and OpenCode logins, the executors' `.env` and
  plugins, and the `forge-team` socket or the VM's secret. The preview gets
  only the environment file (§4.2): a provisioning function of its own, the
  role `user.forge.role=preview` (so `upload-pack`, `team remove`, converge
  and `team apply`, which accept `executor`, never take it for one), and it
  is never in `projectMembers` (`host/src/services/project/project.ts`), so
  the container API never gives it a socket or a proxy device.
- **What it holds**: the read-only mounts of an executor, the GitHub
  origins (`/forge/origins`) and the team mirrors (`/forge/teams`), its home,
  and the environment file. Nothing else.
- **A clean state at each preview.** Once created, the container is stopped
  and snapshotted (`clean`); each preview restores that snapshot before it
  starts. Nothing a ticket's code wrote (`~/.npmrc`, a package store,
  `~/.config`, a global git hook) reaches the next preview, `--main`
  included. The cost: no package cache between previews.
- **Its code**: the host resolves the ref to a commit first (§6.3), then asks
  the container to clone that commit, as `aiuser`, from the mounted mirror.
  The host never runs git in it (principle 7): the clone is the container's
  own gesture, through `incus exec --user 1001` with an argv.
- **Its life**: created at the first preview, stopped when the preview
  stops, or after 30 minutes without a connection through a pipe (a console
  left open), removed by `forge-host team converge` when the project no
  longer wants previews. Which preview runs (the ticket, the commit, the
  ports) is a file of the forge user on the host, never read from the
  container.
- **Its size**: `project.preview.memory`, 2 GiB by default. It is not
  reserved: the memory goes to the agents while nobody previews, and the
  preview asks for its room when it starts (§7). The installation guide and
  `forge project` show it beside the control and the executors (§11).

### 4.1 Created from current main

`host/src/services/project/provision.ts` is a critical file, and main now
carries the VM CPU work (la-fabrique-ai/runtime#383: `executors.cpu`,
`hostCpuRange`, `team apply`, the host's restart of a free VM). The preview's
provisioning starts from that main. Checked: a VM restart (`restarts.ts`) and
`team apply` touch only `executor` instances of `projectMembers`, so the
preview is out of their reach as long as its role is `preview`.

### 4.2 Its environment

A real application needs variables to start. The preview takes the
executors' mechanism instead of a new one:
- The file is `project.executors.env` (validated by
  `shared/src/config/project-config.ts`, read by `readEnvFile`: the file
  exists, is not readable by group or others, and parses by
  `host/src/services/project/dotenv.ts`'s strict subset of dotenv).
- After each restore of the clean snapshot, the host pushes it to the same
  path as for an executor (`/home/aiuser/.config/forge/env`, uid 1001, mode
  600).
- Each step and service starts through a small launcher of
  `containers/common/` that reads it by the same rules as `forge-agent` (no
  `source`, no `eval`, no interpolation) and exports it. `FORGE_*`, `HOME`,
  `PATH`, `USER` and the token's name stay refused.
- **The rule, in the spec and in `docs/executors.md`**: the agents' code
  reads these values, in the executors and in the preview. They are test
  values: a test database, a sandbox key. **Never a production key.**

## 5. The tunnel

`ssh -L` is refused by the hosts, and turning TCP forwarding on would let
the forge user's key reach any address the host reaches. Instead, a forge
command carries one connection over its standard input and output:

```
browser → localhost:49213 on the Mac (forge preview listens, 127.0.0.1 only)
        → ssh -a <host> forge-host team preview pipe 3000      (one per connection)
        → incus exec agent-preview --user 1001 -- forge-pipe 3000
        → the service, on the container's 127.0.0.1:3000
```

- **On the host**, `forge-host team preview pipe <port>` accepts only a
  forwarded port of the preview that runs now (the host's state file), a
  strict decimal from 1024 to 65535, and only from the forge user. It runs
  the pipe in the container, never a connection from the host to the
  container's address: the service may listen on `127.0.0.1` only, as most
  dev servers do, and no rule of the firewall changes.
- **In the container**, `forge-pipe` (`containers/common/`, Node, no
  dependency) connects to `127.0.0.1:<port>` and copies both ways until
  either side closes.
- **The pipes have their own SSH connection**, a second ControlMaster (its
  own `ControlPath`), so that pipes held open by a page (keep-alive,
  server-sent events, WebSockets) never take the sessions the console's
  protocol and herdr need (§9). Every pipe and the run start with `ssh -a`
  (the alias already says `ForwardAgent no` since main's shared connection;
  `-a` keeps it so for a host alias written by hand).

The cost is a channel and an `incus exec` per connection, a few hundred
milliseconds for the first request of each. If it proves too slow, a single
multiplexed pipe per preview can replace it later, without changing what
crosses each boundary.

### 5.1 Ports: several services, no fixed port on the Mac

**The launch list declares the ports of the container**, never the Mac's.
One field is added to a service, the existing `url` keeps its meaning:

```json
{ "services": [
  { "name": "Portail externe", "dir": "apps/externe", "run": "pnpm dev", "url": "http://localhost:3000" },
  { "name": "Portail interne", "dir": "apps/interne", "run": "pnpm dev", "url": "http://localhost:3001" },
  { "name": "API", "dir": "apps/api", "run": "pnpm start", "url": "http://localhost:4000/health" },
  { "name": "Mailpit", "run": "mailpit", "url": "http://localhost:8025" },
  { "name": "Postgres", "run": "postgres -D /tmp/pg" }
] }
```

- **`url`**: the address of the service's page **in the container**. Its
  port is forwarded; its path is where the Mac waits for an answer
  (readiness) and what the console opens.
- **`ports`** (optional, at most 4 per service): other ports of the same
  service to forward, without a page (a WebSocket port, a second API).
- **A service without `url` nor `ports` stays inside the container**: a
  database, a queue. Mailpit's web page is forwarded through its `url`; its
  SMTP on 1025 is not declared, so it stays inside, where the services use
  it.
- Each forwarded port is a strict decimal from 1024 to 65535, and no two
  services share one. A list that breaks this is refused, naming the
  service. **Every port relayed is a port the list declares**: the host
  checks it again against its own state file (§5).
- At most **8 forwarded ports** per preview.

**The Mac's port** is chosen by forge, never fixed: for each forwarded
port, forge asks the system for a free port on `127.0.0.1` (port 0), keeps
the listener open from that moment (no race with another program), and
shows the mapping (§3). No collision with a second preview, another
project, or a dev server of the human.

**The services learn the Mac's addresses.** A page's JavaScript runs in the
Mac's browser: an API it calls at `http://localhost:4000` must be called at
the Mac's port. So the Mac chooses its ports **before** the run, sends them
to the host, and the run exports to every step and service, for each
forwarded port, `FORGE_PREVIEW_URL_<port>=http://localhost:<Mac port>`
(`FORGE_PREVIEW_URL_4000=http://localhost:49215`). A project whose front end
hard-codes `localhost:4000` works in the container (the services reach each
other on the container's own ports) but not in the browser: the project
reads the variable at build time instead. This is said in `docs/console.md`.

**At the cap of pipes** (§9): the Mac's listener holds a new browser
connection until a pipe closes, at most 30 seconds, then closes it; the
terminal says it once (`8 connections open to the preview: one waits`). A
pipe idle for 10 minutes is closed.

## 6. The commands

- **`forge preview <ticket>`, `forge preview --main`** (the Mac): read the
  launch list (`launch.read`), choose the Mac's ports, ask the host to run
  it, then forward. There is no other mode: the worktree under
  `~/.local/share/agent-forge/previews/`, the detection of `npm run dev` and
  the processes on the Mac go away.
- **`forge-host team preview run <ticket|--main> --ports <c>=<m>,…`** (the
  host, over SSH, attached to the terminal): checks the ticket, the launch
  list and that each `<c>` is a forwarded port of the list (`<m>` only
  feeds `FORGE_PREVIEW_URL_<c>`, a decimal from 1024 to 65535). Then it
  makes room or refuses (§7), restores the clean snapshot, pushes the
  environment file, clones the commit, and runs the steps one after the
  other and the services together, each with `incus exec --user 1001
  --cwd <folder> -- <launcher> /bin/sh -c <command>`, stdin from
  `/dev/null`, output prefixed with its name. Each line goes through
  `printableText`, bounded: the agents' code never writes an escape
  sequence to the human's terminal. It ends when the terminal closes:
  SIGHUP stops the services, then the container.
- **`forge-host team preview pipe <port>`** (§5).
- **`forge-host team preview stop`**: what the next preview does first, and
  what `forge-host team converge` does for a project that turned the
  preview off.

### 6.1 Readiness

The Mac waits until each `url` answers through the tunnel, then opens the
first service's page. It never guesses an address from a service's output.

### 6.2 The launch list

`launch.read` and `launch.write` stay, with the `ports` field (§5.1); the
schema's rules stay (a folder is relative to the project and confined to it,
a command is one line, an address is local). The folder rule is checked
lexically on the host: the host does not read inside the container
(principle 7). No verb of the protocol is added: the preview streams a
terminal, which `forge rpc` (one answer line) is not made for.

### 6.3 The commit previewed

Read in the code: **a ticket does not record a commit today.** A QA verdict
records the sub-task it tested (`Tested: T-24.3`,
`shared/src/ticket/verdicts.ts`), not a commit; `forge ship` signs and pushes
the stack as the clone has it.

Decided: the host resolves the commit before anything runs, for a ticket
the top of its stack in the team mirror, for `--main` `origin/<base>`; it
prints it first (§3), keeps it in its state file, and, for a ticket,
**records it on the ticket**: a note of forge (`[forge preview] T-24 at
6c579b72a99f`), as the orchestrator records a verdict. Then:
- `forge ship <ticket>` compares the top commit of the stack it is about to
  push with the last commit previewed. Different, or none previewed, it says
  so (`what you ship is not what was previewed: 6c579b7 previewed, 91ae2d0
  now`) and asks before signing; a no ships nothing (an irreversible
  gesture, rule 4).
- `forge fetch` and `forge review` show the commit previewed beside the
  stack's top.

A preview of `--main` records nothing on a ticket.

## 7. Making room: the human puts the preview first

The preview's 2 GiB come on top of a host sized as tight as it can be: the
control takes 2 GiB, each executor at least 2 GiB, and a VM executor holds
all its memory while it runs (`workstation/src/services/install/sizing.ts`).
On a full host the preview does not start, or brings the memory pressure
back.

**The principle: the human's time comes before the machine's.** A gesture
of the human says "the preview first"; the executors it needs are paused,
and resumed when the preview stops. Never `autoPreview`: a setting is not
that gesture.

### 7.1 What was verified

In the code:
- **Freezing an instance does not give memory back.** `incus pause` freezes
  the processes (a cgroup freezer for a container, the vCPUs for a VM): the
  CPU comes back, the memory stays held. Only a stop frees it. **To measure
  on a host** (§7.4) for a container and for a VM, before writing it as
  measured.
- **Stopping an executor keeps its workspace.** The clone, its commits and
  its uncommitted files are on the instance's disk; a stop deletes nothing.
- **What the orchestrator recovers today** (`containers/control/src/
  orchestrator/tick.ts`, `recover`): an executor that holds a mission and
  whose session is `exited` or `lost` gets the **same mission assigned
  again** (`launch(…, stillHeld)`), with a **new session**: the host draws a
  new id at each assign (`missions.ts`, `randomUUID`), so the agent starts
  a new conversation, in the clone as it was. Each such restart counts
  (`MAX_RESTARTS = 3`, then `agent-crashing`). A stopped executor is
  `unknown`: not free, no recovery.

So a stop alone loses the conversation and counts as a crash on resume.
That is why the pause below is not a stop and a recovery.

### 7.2 The pause (done, branch `agent/executor-pause`)

`forge team pause agent-executor-<n>` and `forge team resume
agent-executor-<n>`, a gesture of the human, on the host or from the Mac:
- **It waits for rest.** The host marks the executor `user.forge.drain`:
  assign refuses it, the orchestrator gives it nothing. It stops it at the
  first point of rest: free, its mission ended, or its Claude session
  `idle`. Never while `working`. The terminal says what it waits for.
- **A stop, not a freeze**, without deleting anything (§7.1). The host
  marks it `user.forge.paused` with the session's id, and keeps the
  mission.
- **A visible state, not a failure.** The executor's session is `paused`:
  the orchestrator does not count it free, does not recover it, raises no
  problem; its sub-task stays `in-dev`. `converge`, the host's VM restart
  and `team apply` leave a paused executor stopped.
- **Resume** starts the container, then the session with `claude --resume
  <id>`: the same conversation, the same permission mode, and a fixed line
  saying it was paused. No recovery, nothing counted as a crash. Codex and
  OpenCode have no resume forge drives: their executors pause only at the
  end of their mission.

Still to do for it: the console shows `paused` executors (today only
`forge team status` does), and `forge team summary` counts them.

### 7.3 The preview and the pause

1. **Until the preview asks** (first version): `team preview run` compares
   what it needs with what the host can give (its RAM, less Ansible's
   reserve, less the limits of the instances running). Short, it **refuses
   before starting anything**, with the numbers and what to free: the
   executors, free or busy, and the command (`forge team pause
   agent-executor-2`). Never a start that brings the host down.
2. **Then** (second version): the terminal proposes the pause itself, the
   human's yes being the gesture (`Pause agent-executor-2 for the preview?
   T-31.2 waits; it resumes when the preview stops`), free executors
   first, then those whose mission started last; it waits for their rest as
   `team pause` does. When the preview stops, the host resumes the
   executors it paused, one after the other. `autoPreview` never says yes:
   it refuses with the same numbers.

Never paused: the control container (the orchestrator and the Pilot) and
`forge-proxy`.

### 7.4 To measure on a host

On the dev VM or a Lima host, with a container executor and a VM executor:
the memory the host gives back (`free -m` on the host, `incus info <name>`)
after `incus pause`, after `incus stop`; then `forge team pause`, `forge team
resume` on a busy Claude executor, and that the conversation comes back
whole, with hc's terminal where the console looks for it.

## 8. The browser is isolated

The page the agents' code serves opens in a dedicated view of the console,
or in a private window of the human's browser. **The requirement**, either
way:
- **No bridge to the console**: the page reaches neither the console's
  engine (which runs the `forge` CLI), nor Herdr App's socket, nor any API
  the console gives its own views (no preload, no `postMessage` channel to
  them, no `window.*` object of the app).
- **No storage shared** with the console's other views: cookies, local
  storage, IndexedDB and cache in a partition of their own, emptied when
  the preview stops.
- **No privileged API**: no file access, no notifications or permissions
  granted in advance.

**How it is checked**: a test page, served by a preview, that tries each of
these (reads `window` for the app's objects, posts to `window.parent` and
`window.opener`, reads `document.cookie` and storage after the console set
its own, fetches the engine's and Herdr App's local endpoints); it must reach
none. Run on each Herdr App update. Which view the console uses, a view of
its own or a private window, is a question for the maintainer (§16).

Accepted, as before: the page's JavaScript runs on the Mac and can call
other services on the Mac's `localhost`.

## 9. SSH sessions

Read in the code and the playbook:
- **The limits**: the hardening role passes no session limit to devsec, so
  devsec's defaults hold: `MaxSessions 10` (sessions per connection) and
  `MaxStartups 10:30:60` (connections not yet authenticated).
- **One connection per host**: the alias has `ControlMaster auto`,
  `ControlPersist 8h` (`ssh-config.ts`); every `ssh <alias>` is a session
  of it.
- **What the console holds on it**, for a host with a control and three
  executors: one `forge hc-via` per container Herdr App shows (4), held while
  the console is open; `forge sync --watch 10s`, one short session every 10
  seconds; the engine's `forge-host rpc` calls, short, a few at once on a
  refresh. So **4 held and 1 to 3 short: 5 to 7 of 10**. A host with six
  executors and a busy refresh reaches 10 already, without any preview.
- **So** the preview's pipes take a second connection (§5): its run and up
  to 8 pipes, 9 of 10.

**To measure on a host**, before fixing the cap: the sessions open on the
console's connection (`ss -tp` on the host, `sshd: <user>@notty` processes)
with a control and three executors shown, during a refresh; and what
OpenSSH's mux client does when sshd refuses a session (it should fail with
`Session open refused by peer`, not open a connection of its own).

**What the human sees** at the limit: for a pipe, §5.1 (it waits, then
closes); for the console, a refusal of the host the console already shows
as a host that does not answer. The main connection's case (many executors)
is a limit of today, said in `docs/troubleshooting.md`, not this spec's.

## 10. Known limits

1. **A project of VM executors.** The preview stays a container (§4). A
   project has VM executors because its code needs root, a full Docker or
   Incus: its preview may not start in a container. The preview says so
   when a step fails; it does not switch to a VM.
2. **Docker** in a container of `agent-base`: a project that starts its
   database or Mailpit with `docker compose` cannot do it. The project's
   image carries the binaries instead; nested containers
   (`security.nesting`) would be a security decision of its own.
3. **The network out.** The preview container has the executors' firewall:
   internet open, except in strict mode. It holds no forge secret, but it
   holds the project's code and its test environment. That is an executor's
   risk, accepted the same way.

## 11. The sizing and the guide

The guide's sizing (la-fabrique-ai/runtime#333) shows the preview in its
total, at the same place as the control and the executors: `a preview takes
2 GiB while it runs, taken from the executors (paused) when the host is
full`. `forge project` says the same.

## 12. The maintainer's review, and where it went

| # | Asked | Here |
|---|---|---|
| 1 | Several ports, none fixed on the Mac | §5.1 |
| 2 | No Mac mode | §2, §6 |
| 3 | Pausing executors; verified facts | §7 |
| 4 | An isolated browser | §8 |
| 5 | The executors' environment file, test values | §4.2 |
| 6 | The commit previewed, `forge ship` | §6.3 |
| 7 | SSH sessions | §9 |
| 8, 9 | VM projects, the network out | §10 |
| 10 | `provision.ts` after #383 | §4.1 |
| 11 | The guide's sizing | §11 |
| 12 | The page's sharing | Restricted to the organization; only requirements in a public place |

## 13. Security

The question of `docs/security-principles.md`: what does an agent that wants
to harm gain with this, that it did not have before? Compared with today's
preview on the Mac, it **loses** almost everything. Compared with an
executor, it gains nothing: the preview container is an executor with fewer
powers.

1. **The boundary**: the project's code runs in a container. The host relies
   on nothing in it: it reads back only the terminal's output, made
   printable. Each preview starts from a clean snapshot.
2. **The caller is the channel**: `team preview run` and `pipe` are called
   over SSH by the forge user, never from a container: the preview
   container has no socket, is not a member, is never a VM.
3. **The few verbs**: none in the preview container; its role opens no
   gesture an executor's opens.
4. **No credential of forge**: no login, no SSH agent (`ssh -a`). The
   environment file is the executors' own, test values by rule (§4.2).
5. **Text is data**: each port is one the launch list declares, checked by
   the host against its state file; the Mac's ports only fill variables;
   nothing the run prints decides a port or an address. The ref to clone is
   built by the host (`validateGitRef`).
7. **No git in an agent's folder**: the container clones from read-only
   mirrors.
9. **The network**: the executors' ACL. Nothing opens towards the host, the
   LAN or the Mac: the Mac's listeners are on `127.0.0.1`, and only the Mac
   opens connections.
10. **The human publishes**: the commit previewed is on the ticket, and
    `forge ship` says when it ships another.
11. **Irreversible gestures**: the pause deletes nothing and never stops a
    working agent; the preview's start asks before pausing, `autoPreview`
    never pauses.
12. **Each side on its side**: Ansible changes nothing.

Accepted, on purpose: the page's JavaScript can call other services on the
Mac's `localhost`; the Mac's listeners can be reached by any local process;
the launch list's commands run with an agent's rights in the container.

Critical files: `host/src/services/project/provision.ts` (the preview's
provisioning) and, for the pause, `host/src/container-api/` and
`host/src/services/sessions/hc-session.ts`. Relied on, without change:
`host/src/services/incus/objects.ts`, `host/src/container-api/server.ts`,
`host/src/commands/internal/upload-pack.ts`, `host/src/commands/team/remove.ts`,
`workstation/src/services/install/ssh-config.ts`. Each is said in the report
and reviewed by a human; the security reviewer runs before publishing.

## 14. Tests

Under the rules of `CLAUDE.md`:
- **Boundaries (1)**: `team preview pipe` refuses a port the running
  preview does not forward, a port that is not a strict decimal, any port
  with no preview; the preview container has no login, no socket nor proxy
  device, the role `preview`, the executors' ACL, and is never a VM;
  `upload-pack` refuses it; it is restored before each preview; the run's
  output is made printable, its stdin `/dev/null`; the Mac listens on
  `127.0.0.1` only, caps its pipes, starts them with `ssh -a` on their own
  master; the environment file refuses `FORGE_*` and is never executed.
- **Contracts (2)**: the launch list's `ports` field (`launch.read`), the
  `--ports` argument and `FORGE_PREVIEW_URL_<port>`, the commit line the
  host prints first, the preview note on the ticket that `forge ship` reads.
- **State (3)**: the container's life; one preview per project; the room
  refused with the numbers, then made by the pause and the resume at the
  end; converge clearing a dead preview's marks.
- **Irreversible gesture (4)**: `forge ship` asks when the commit differs
  from the one previewed, a no ships nothing; the preview's pause asks, a no
  pauses nothing, `autoPreview` never pauses.
- Not tested, on purpose: the wording of the terminal's lines; the real
  Incus and SSH path (`FORGE_INTEGRATION=1`, on the dev VM); the browser's
  isolation, checked by the test page of §8 on a real console.

## 15. Steps

1. The pause and the resume of an executor (`agent/executor-pause`):
   done; the console's display of `paused` to add.
2. The preview container: its provisioning, its role, its clean snapshot,
   its environment file, created and stopped by `forge-host team preview`.
3. `forge-host team preview run`: the launch list's `ports`, the clone, the
   run, the terminal streamed, the refusal when memory is short.
4. `forge-pipe`, `team preview pipe`, the Mac's ports and listeners.
5. The commit previewed on the ticket, read by `forge ship`.
6. Removing the Mac preview from `forge preview`; `autoPreview` on the host.
7. The isolated browser and its test page.
8. The pause proposed by the preview (§7.3, second version).
9. The docs (`docs/console.md`, `docs/commands.md`, `docs/executors.md`,
   `docs/install.md`'s sizing) and the README's mention of the preview.

## 16. Questions for the maintainer

1. **The browser**: a view of the console with its own partition, or a
   private window of the human's browser? The first keeps the product
   owner in the console, but depends on what Herdr App lets us set on a
   view; the second is isolated by the browser itself, outside the console.
2. **The Mac's ports**: always a port the system chooses, or the
   container's port when it is free on the Mac and a chosen one otherwise?
   The second keeps the projects that hard-code `localhost:4000` working
   most of the time, at the cost of a port that changes when it is taken.
3. **The environment file**: the executors' (`project.executors.env`), or a
   `project.preview.env` that defaults to it? A preview may need a variable
   the agents should not have (a test account's password for the human).
4. **The note on the ticket**: a comment written by the host (the
   orchestrator's way), or a field of the ticket (a change of the
   connector's contract)?
5. **The pause's first version**: is the refusal with the command to run
   (§7.3, 1) enough to start, with the proposed pause after?
