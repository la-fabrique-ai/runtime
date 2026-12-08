# One protocol between a screen and the runtime — design

First of four pieces of work meant to make the repository something one
person can hold in their head again. The three others follow, each with its
own design: splitting the repository into sub-projects around this protocol,
a small CLI, lighter tests.

## 1. Intent

The console drives the runtime through the `forge` CLI. One click on the
screen starts `engine.sh` (Node), which starts `forge … --json` (Node), which
starts `ssh`, which starts `forge team <verb>` on the host (Node), which, for
a write, starts `human-client.ts` in the control container (Node), which
finally talks to the orchestrator's socket. The CLI is only a pipe there, and
the pipe costs twice:

- **The CLI is unreadable.** `forge --help` mixes what a person types
  (`install`, `start`, `ship`) with what was written for a screen (`approve
  --revision`, `tell --gesture <id>`, `ticket note`, `--by`, `--json`). No
  person types the second kind.
- **Each verb is defined four times**: the console's contract
  (`herdr/console/engine/contract.ts`), the laptop command and its argv, the
  host verb (`forge team …`), the channel verb. Refusals travel as exit codes
  and as texts on stderr that the engine matches by prefix or by whole
  sentence (`engine/forge.ts`, `answerTicket`, `pushBriefs`, the
  `Unknown option '--bounded-pilot'` detection). Deadlines are stacked by
  hand at each layer.

The maintainer's words: the code base is a jumble no human can master; the
CLI is not intuitive; a CLI is not the right link between the console and the
runtime. What he still wants to type: install, open and close a machine,
simple things, a guided command when something is more involved, and
delivery (`fetch`, `ship`, `comments`), which stays at the terminal.

**Goals.**

- One entry point on the host, `forge rpc`, takes a request in JSON and
  gives one answer in JSON, for every verb a screen uses.
- Each verb is described once (name, parameters, result, refusal codes,
  read or write, time budget), in one module the host, the console's engine
  and the CLI all import.
- A refusal is a code in the answer, never a text to match nor an exit code
  to interpret.
- The commands written for a screen leave `forge --help`.
- The engine no longer starts `forge` on the laptop: it starts `ssh` to
  `forge rpc` itself.

**Non-goals.**

- A process that stays alive on the laptop, and events pushed by the host
  (§8). The screen keeps polling.
- Transferring brief archives (`forge briefs push`, `pull`): bytes on stdin,
  kept as it is.
- `forge-team` inside the containers, the Pilot's channel, the mission API.
- Delivery from the console: `fetch`, `ship`, `comments`, `ticket prs` stay
  laptop commands, run in a terminal.
- The final list of CLI commands, the workspace layout, npm dependencies:
  the next designs.

**Anti-goals.**

- A new port, a new daemon on the host, a new privilege for the forge user,
  a verb of the reserved channel reachable from a container. The security
  architecture does not change (§6).
- A second generation of the same mess: a verb reachable both by `forge rpc`
  and by a dedicated `forge team` verb once the migration ends.

## 2. Approaches

1. **One host entry point spoken inside SSH (chosen).** `forge rpc` reads a
   request on stdin and writes the answer on stdout. Same key, same user, no
   port. The verbs are described once.
2. **The host's socket brought to the laptop by an SSH tunnel.** The most
   socket-like, and any tool could connect. It needs a permanent service on
   the host (the reserved socket is locked inside the control container, on
   purpose) and a tunnel to keep alive: more parts for the same result.
3. **Keep the CLI as the pipe, tidy it.** Screen commands under one hidden
   prefix. A few days of work; the help reads well again, the four
   definitions and the text matching stay.
4. **An HTTP API on the host.** Dropped first: a port and an authentication
   to design, a change of the security architecture for no gain here.

The maintainer chose 1.

**What looking closer changed.** The idea was sold with "the console keeps
one connection open". A Herdr App screen cannot: its API
(`herdr/console/herdr-types/herdr.d.ts`) offers `exec` (one process per
call, no stdin, no stream) and nothing that outlives a call; `net.connect`
only takes a TCP host and port. So in this design each action is still one
`exec`, and the connection that stays open is the SSH master the laptop
already keeps (`ControlMaster auto`, `ControlPersist 8h`,
`cli/lib/laptop/ssh-config.ts`): a call opens a channel on it, not a new
connection. A live stream with pushed events needs a local process the
screen reaches by a localhost port; that is §8, not built here.

## 3. The protocol

**Request**, one JSON object on stdin of `forge rpc` (host side, as the
forge user):

```json
{"v": 1, "verb": "ticket.approve", "params": {"id": "T-12", "file": "spec", "revision": 3}, "by": "Ada"}
```

**Answer**, one line on stdout:

```json
{"v": 1, "ok": true, "data": {…}}
{"v": 1, "ok": false, "error": {"code": "stale", "message": "…", "current": 4}}
```

- `forge rpc` exits 0 whenever it wrote an answer line, refusal included.
  Any other outcome (non-zero exit, no line, a line that is not an answer)
  is a transport failure: the client reports `unreachable` for a read and
  `outcome-unknown` for a write.
- `message` is for a person to read; a client never matches it.
- `by` is the name a screen gives, as today (decisions 91 and 98).
- Texts (an answer, a note, a message for the Pilot) are fields of `params`,
  with the limits the host verbs have today. The request is capped at 2 MiB,
  as `human-client.ts` caps it.

**Error codes**, a closed list in the protocol module:

| Code | Meaning |
|---|---|
| `usage` | the request is malformed: unknown field, missing field, wrong type |
| `unknown-verb` | this host does not know the verb: the client says the host must be updated |
| `version` | `v` is not one this host speaks |
| `phase`, `stale` | the refusals of a screen's gestures, unchanged |
| `not-found` | no such ticket, request, revision, brief set or file |
| `refused` | the runtime said no for a reason only `message` carries |
| `connector` | the ticket base, or the adapter of another ticket manager, failed |
| `control-unreachable` | the control container or the orchestrator does not answer |
| `timeout` | the verb's budget ran out on the host |
| `pilot-*` | the Pilot refusals of `cli/lib/pilot-diagnostics.ts`, one code each; `pilot-agent-credential` (the Pilot's tool has no login on the host, the message names the `forge add` to run), where the Pilot's session cannot start; plus `pilot-send-unconfirmed`, `pilot-start-unconfirmed` and `pilot-open-unconfirmed`: the gesture whose outcome is in doubt |
| `agent-settings` | the agents' settings cannot be read: the Pilot's session cannot start, `agents.read` and `agents.write` cannot answer |
| `internal` | a bug |

A verb lists which of these it can return.

**What a write's answer guarantees.** *My calls.*

- `ok: true`: applied. A gesture sent twice answers `ok: true` with
  `data.already: true`, as today: a replay is a success, not a refusal.
- `usage`, `unknown-verb`, `version`, `phase`, `stale`, `not-found`,
  `refused`, `agent-settings` and the other `pilot-*` refusals: nothing was written.
- `timeout`, `connector`, `control-unreachable`, `internal`,
  `pilot-send-unconfirmed`, `pilot-start-unconfirmed` (its message says
  which: the session may have been replaced, or the brief may not have
  arrived), `pilot-open-unconfirmed` and any transport failure: the outcome
  is unknown. The client says so and
  reads the ticket again; it does not retry by itself, except a gesture
  that carries a `gesture` id, which is safe to send again.

**Warnings.** A handler that succeeds but has something to say (the gesture
is applied but the Pilot was not told, a Pilot clone reads older code, the
answer is stored but the ticket manager's adapter failed afterwards) puts
it in `data.warnings`, a list of `{code, message}`; nothing goes to stderr.
This is the one addition to today's result shapes. One code per case:
`pilot-not-told` (the gesture is applied, the Pilot was not told),
`pilot-clone-stale` (a Pilot clone was not brought up to date),
`pilot-mirror-empty` (a repository is empty), `pilot-mirror-lfs` (the LFS
objects of some branches were not fetched) and `pilot-mirror-base` (a
repository's default branch could not be read; the one known is kept).

**Where the codes come from.** Today the reserved channel codes only
`phase` and `stale`; "no such ticket", "already answered" and an adapter
failure are sentences that `human-client.ts` relays. The channel's replies
gain a `code` field on every refusal (`not-found`; `refused` for what the
channel itself checks before writing; `connector` for a failure of the base
or its adapter, which may come after the write), and `human-client.ts` prints the channel's reply line
as it is instead of a sentence on stderr. Only the reply format of the
reserved channel changes: its verbs, its socket, its owner and what each
verb accepts do not. The reads that go through `forge-team … --json` in the
control gain the same `code` on a refusal. The host's forge and the
orchestrator in the control are deployed together by `forge update`; a
reply without a code, from an orchestrator not yet converged, is `refused`.

**Version.** Every answer carries `v`. The verb `hello` returns
`{protocol: 1, commit, verbs: […]}`; a client needs it only to explain a
mismatch, never before each call. A host older than this design has no
`forge rpc`: the client recognises the shell's "command not found" or
forge's usage error and says to run `forge update --host`.

**Time.** Each verb has a budget in the table. The host enforces it and
answers `timeout`; the client waits the budget plus a fixed margin for SSH.
`pilot.send` and `pilot.open` take their deadline from the budget, counted
on the host from the moment the request is read: the clock probe of
`cli/lib/pilot-deadline.ts` (an extra SSH call to read the host's uptime)
goes away. *My call; the builder checks that nothing else relies on the
laptop-side start time.*

## 4. The verbs

One table, in `cli/lib/protocol/`: for each verb, a `zod` schema of its
parameters and one of its result, from which the TypeScript types and the
validation both come. The module imports nothing but `node:*` and `zod`,
so it can become a package of its own in the next piece of work. Names are `<thing>.<action>`.

| Verb | Today | Kind | Host path |
|---|---|---|---|
| `hello` | — | read | none |
| `status` | `team status --json --quick` | read | incus, hc |
| `tickets.list` | `team tickets-read` | read | Pilot channel read, branch records |
| `ticket.read` | `team ticket-read` | read | same, brief store |
| `ticket.revision` | `team revision-read` | read | same |
| `brief.read` | `team brief-read` | read | brief store |
| `ticket.new` | `team gesture` (`new`) | write | reserved channel |
| `ticket.prepare` | `team gesture` (`prepare`) | write | reserved channel |
| `ticket.note` | `team gesture` (`note`) | write | reserved channel |
| `ticket.tell` | `team gesture` (`tell`) | write | reserved channel |
| `ticket.spec-request` | `team gesture` (`spec-request`) | write | reserved channel |
| `ticket.request-change` | `team gesture` (`request-change`) | write | reserved channel |
| `ticket.approve` | `team gesture` (`approve`) | write | reserved channel |
| `ticket.cancel` | `team gesture` (`cancel`) | write | reserved channel |
| `ticket.retry` | `team retry`, `team gesture` (`retry`) | write | reserved channel |
| `request.answer` | `team answer`, `team gesture` (`answer`) | write | reserved channel |
| `pilot.messages` | `pilot messages --json` | read | hc, transcript reader |
| `pilot.send` | `pilot send` | write | hc, pilot lock |
| `pilot.start` | `pilot` (no ticket), `pilot --brief <set>/<path>` | write | hc |
| `pilot.open` | `pilot <ticket> [--fresh]` | write | mirror fetch, hc |
| `agents.read` | `team agents-read [models]` | read | agents' settings, incus, hc (models) |
| `agents.write` | `team agents-write` | write | agents' settings |

- `forge team gesture` already is this idea for seven verbs (a JSON request
  on stdin, a versioned answer, refusal codes): `forge rpc` generalises it,
  and the handlers are the existing functions of `cli/lib/commands/team.ts`
  and `cli/lib/commands/pilot*.ts`, moved behind the table, not rewritten.
- A result keeps the fields of today's `version: 1` outputs
  (`docs/reading.md`), under `data`. `status` gains nothing but the
  envelope.
- `ticket.read` gains `data.actions`: the write verbs this ticket accepts
  in its present state, each with the parameters the host already knows
  (`{verb: "ticket.approve", params: {file: "spec", revision: 3}}`,
  `{verb: "request.answer", params: {request: 2}}`, `ticket.cancel`,
  `ticket.retry` when something waits…). The host computes it from what it
  computes today (`held`, `awaits`, the preparation phase, the open
  requests). It is a hint for a client's menu; the channel still checks
  every gesture, and a verb absent from the list is refused as today.
- `request.answer` always takes what a Pilot question needs (`revision`,
  `accept`) when the request is one: the two forms of `forge answer` become
  one verb. Today the console's `questions.validate` and `questions.reply`
  cannot work (the host read only returns developers' requests, and the
  plain answer sends no revision): making them work is a consequence of
  this verb, to be checked at acceptance, not a separate feature.
- `pilot.start` starts the Pilot's session on no ticket when it is not
  running, optionally on a brief (`brief`, what `forge init` uses), or anew
  even when one runs (`fresh`, the console's "restart the Pilot"); it
  answers `data.running: true` when a session was already there, which is
  what the exit code 3 says today. It needs no agent forwarding and works
  on a cloud host.
- `pilot.open` fetches the mirrors with the forwarded SSH agent. The client
  starts that one verb with `ssh -A -o ControlPath=none`, as
  `remoteAttachForwarding` does today, and refuses it for a cloud host;
  every other verb forces `ForwardAgent=no`.
- `agents.read` and `agents.write` are the console's Agents page (the
  tool, model and effort of each role and ticket): added in step 2 with the
  engine (`docs/superpowers/plans/2026-12-07-host-rpc-part-2-engine.md`),
  and their `forge team` verbs removed in step 3 like the others.
- The list of hosts is not a verb: it is the laptop's `hosts.json`. The
  engine calls `status` on each host itself, in parallel, where `forge team
  summary` goes one after the other.

## 5. The three clients

**The console's engine** (`herdr/console/engine/`). `forge.ts` becomes a
client of the protocol: build the request, run `ssh <alias> -- forge rpc`
with the request on stdin, read one line. Everything that guesses goes: the
OUTDATED heuristics, the refusal texts, the prefix matching on stderr, the
`--bounded-pilot` environment. The engine's own contract with the screen
(`contract.ts`) and what it keeps on the laptop (settings, the hosts it
saw, what it observed on a ticket) do not change. `briefs.push` keeps
calling `forge briefs push`.

The engine finds the hosts and their SSH aliases with the functions of the
checkout it runs from (`cli/lib/paths.ts`, `cli/lib/laptop/state.ts`),
which honour `FORGE_HOME` as `cli/forge` does. The console's `forge`
setting keeps naming the executable for `briefs.push` and for the delivery
commands the screen starts in a terminal, nothing else. *My call: a console
launched from a checkout shows that checkout's hosts.*

The SSH call (alias, options, quoting, the 255 exit) lives in one function
the engine and the CLI share: today's `remoteExec` of
`cli/lib/laptop/remote.ts`.

**The CLI.** Three groups:

- *Kept for now, out of the main help* (the maintainer's decision): the
  commands written for a screen, `ticket new`, `prepare`, `ticket note`,
  `tell`, `spec request`, `request-change`, `approve`, `ticket <id>
  revision`, `pilot send`, `pilot messages`, with their options. Nothing in
  this repository calls the preparation ones today. Each becomes a few
  lines that build a request and print the answer, and they are listed by
  `forge help internal`, no longer by `forge --help` (*my call*). They go
  when the guided command below replaces them.
- *Added*: `forge call <verb> [--params-file <file|->] [--host <name>]`,
  which sends one request and prints the answer line. It is the tool to
  debug or script the protocol without a console, listed under `forge help
  internal`.
- *Rewritten on the protocol, kept for now*: `tickets`, `ticket <id>`,
  `briefs show`, `answer` (typed at the terminal), `retry`, `cancel`.
  Whether each survives is the CLI design's decision. `pilot [<ticket>]`,
  `start` and `init` keep starting the Pilot through the host's `forge
  pilot` (with `--bounded-pilot`): the protocol has no `bypassPermissions`,
  and they are left to the second piece of work, the split into
  sub-projects (decided with the maintainer in step 3).

The maintainer wants a guided command to handle a ticket at the terminal:
it reads the ticket, knows its state, and offers only the transitions that
state allows. Decided with him: a loop of menus (the tickets, one ticket,
its possible gestures, back), written with `@clack/prompts`, a complement
to the console and not a second one, so no full-screen interface and no
build step. It is the CLI design's work, not this one's, but the protocol
carries what it needs: `ticket.read` says which verbs the ticket accepts
now (§4, `actions`), so neither that command nor the console works the
state machine out again.

**The host.** `forge rpc` is a host command (`forge help host`). The `team`
verbs it replaces (`gesture`, `tickets-read`, `ticket-read`,
`revision-read`, `brief-read`, `answer`, `retry`, `cancel`, and
`agents-read` and `agents-write` once step 2 has replaced them) are removed
at the end of the migration (§7).

## 6. Security

Nothing moves:

- `forge rpc` runs as the forge user, reached by the same SSH key, and does
  what that user's `forge team` verbs do today. No sudo, no port, no
  daemon.
- The reserved channel stays a socket of the control container, 0600 to
  `forge-orch`, reached through `human-client.ts`. `forge rpc` is not
  installed in any container.
- The verbs `shipped`, `merged`, `peer-comments`, `pr-states` and
  `brief-changed` of the reserved channel are **not** in the table: they
  belong to `ship`, `comments`, `sync` and the brief deposit, which keep
  their own host verbs.
- A gesture the Pilot must follow still types a fixed line that names only
  the ticket.
- Unknown fields are refused (`usage`), as the channel refuses them.

## 6b. Dependencies

The repository has no runtime npm dependency today: deploying the host's
forge is copying the checkout. The maintainer accepts dependencies, on the
host too, strictly controlled. `zod` is the first. His definition of
"strictly controlled":

- **A living library.** A dependency has had a release in the last twelve
  months, checked when it is added and said in the pull request (he refused
  `proper-lockfile`, six years without one).
- **pnpm, with its supply-chain protections**
  (<https://pnpm.io/supply-chain-security>). The repository moves from npm
  to pnpm: `pnpm-lock.yaml` committed, `package-lock.json` removed, the
  `packageManager` field pins pnpm's version. In `pnpm-workspace.yaml`:
  - `minimumReleaseAge: 10080`: no version younger than a week is
    installed (pnpm's default is a day);
  - `trustPolicy: no-downgrade`: a package whose publishing trust dropped
    since its earlier releases is refused;
  - `allowBuilds` empty, `strictDepBuilds` and `blockExoticSubdeps` left on
    (their defaults): no dependency runs an install script, none comes
    from a git repository or a tarball URL.
  *The week and `no-downgrade` are my calls.*

**On the host, nothing is installed from the registry.** The release is
an archive of the controller's `HEAD`, unpacked root-owned
(`ansible/roles/forge_users/tasks/forge.yml`): the forge user cannot write
in it, and root must not run a package manager. So the controller, where
pnpm and its protections already run, adds the runtime dependencies to the
release before sending it: it unpacks the archive of `HEAD` in its scratch
directory, runs `pnpm install --prod --frozen-lockfile` there, and sends
the result. The host needs neither pnpm nor the registry. This holds while
dependencies are pure JavaScript, which the empty `allowBuilds` guarantees.
*My call, changed while planning: the first version of this design had the
host run pnpm.*

**On the laptop**, forge now needs its dependencies installed: `cli/forge`
says `run pnpm install in <checkout>` when they are missing, and pnpm joins
the tools `forge init` checks.

**In the containers**, nothing changes: the orchestrator and
`human-client.ts` keep importing only `node:*`
(`tests/orchestrator-imports.test.ts`), and the protocol module is not
pushed there.

**Later, maybe: a build.** The maintainer raised building forge into one
file, then into a Node binary (a single executable application). It would
take dependencies, pnpm and even Node off the host: the laptop or the CI
builds, the deploy copies one file. It is not part of this design: it
needs a bundler, changes how forge is deployed and versioned, and Node's
single executables are still marked "active development" (their build
command, `node --build-sea`, came with Node 25.5, and the host runs Node
24). It belongs with releases and the split into sub-projects. Until then
the controller packs the dependencies, which the build would replace.

## 7. Migration

Four steps, each one a pull request that leaves everything working:

0. **pnpm.** The move from npm to pnpm and the settings of §6b, with no
   dependency added yet: the scripts of `package.json`, the CI, the deploy,
   the image build if it runs `npm`, `CLAUDE.md` and `CONTRIBUTING.md`
   where they say `npm ci`.

1. **The protocol and `forge rpc`.** The module, the host command, `forge
   call`. Nothing uses it yet; the old verbs stay.
2. **The engine on the protocol.** `engine/forge.ts` rewritten; the screen
   unchanged. Acceptance on a real host: each page of the console, each
   gesture, a host that is stopped, a host not updated.
3. **The clean-up.** The replaced host verbs go, every laptop command that
   reads or writes a ticket moves onto the protocol, `forge --help`, `docs/reading.md`
   (it now describes the protocol), `docs/commands.md`, `docs/console.md`,
   the READMEs and `CLAUDE.md` follow.

The laptop and the host are updated separately (`forge update`). Between
steps 2 and 3 both paths exist, so a laptop ahead of its host says "update
the host" (`unknown-verb` or no `forge rpc`), and a host ahead of its
laptop keeps answering the old commands. After step 3 a laptop older than
the host fails on the removed host verbs with today's message ("runs
another forge…"): acceptable, one maintainer, one `git pull`.

The Herdr bar (`herdr/mods/forge/main.js`) calls `forge team summary
--json` directly: it keeps doing so, and `team summary` stays.

## 8. Later: a live connection

Not built here, written down so the protocol does not close the door.
`forge rpc --stream` would read one request per line and answer each with
its `id`, and send lines the client did not ask for (`{"v":1,"event":…}`)
when a ticket changes. A process on the laptop would keep one such stream
per host and serve the screen on a localhost port (`net.connect`,
`capabilities.network` in the screen's `mod.json`). A local port any
process of the machine can reach is a change of the security architecture:
it needs its own design and the maintainer's explicit yes. Requests of v1
therefore accept an optional `id`, echoed in the answer and ignored
otherwise.

The progress of a long action is a case it will have to serve. Today the
screen only knows that an action is under way: while an answer waits for
the Pilot to start (`pilot-not-told`, then `pilot.start` and the gesture
again, all inside one call of the engine), it shows « Envoi de votre
réponse… » for the whole sequence. A live connection could tell it each
step as it happens.

## 9. Tests

Fewer than today, at one place:

- **The table** (`tests/protocol.test.ts`): for each verb, one accepted
  request and one refused, through `forge rpc` with the fake `incus`; the
  envelope, `usage` on an unknown field, `unknown-verb`.
- **The engine**: its mapping from protocol answers to the screen's model
  (`from-runtime.ts`) and its handling of a transport failure for a read
  and for a write. No test asserts an argv any more.
- **Removed with their code**: the tests that pin the argv of the laptop
  commands now on the protocol, and those that pin stderr texts and exit codes of the replaced `team`
  verbs. The handlers' behaviour keeps its existing tests
  (`tests/team-command.test.ts`, `tests/orchestrator-channel.test.ts`),
  called through the table.
- One integration test (`FORGE_INTEGRATION=1`): `hello`, a read and a
  refused write on a real Incus.

## 10. Left to the builder

- The names and shapes of the schemas.
- Whether `forge rpc` caches the uid and gid of `forge-orch` (two `incus
  exec` per write today).
- The exact margin a client adds to a verb's budget.
- The order of the verbs inside step 1.

## 11. Decided with the maintainer

- The preparation commands stay for now (§5); nothing outside this
  repository is known to call them.
- `forge briefs push` and `pull` stay CLI commands, and the console keeps
  calling `push`. *My call, not confirmed.*
- For the next pieces of work, not this one: `commander` for the commands
  and their help, `biome` to lint and format, `@clack/prompts` for the
  guided commands; `dotenv.ts` and `ipv4.ts` give way to what Node already
  does; the host's JSON state files are a good candidate for Node's SQLite,
  later; the mission lock stays hand-written.
