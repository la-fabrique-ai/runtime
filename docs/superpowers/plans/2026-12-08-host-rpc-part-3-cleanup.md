# Host RPC, part 3: the clean-up

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (inline) or superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every laptop command that reads or writes a ticket goes through the protocol (`callHost`, one `forge rpc` request); the `forge team` verbs the protocol replaced go, with the tests that pinned them; the commands written for a screen leave `forge --help`; the words follow. Two defects of part 2's acceptance are fixed first.

**Spec:** `docs/superpowers/specs/2026-12-06-host-rpc-design.md`, §5 (the CLI, the host), §7 step 3, §9 (tests). Parts 1 and 2 are merged (la-fabrique-ai/runtime#298, la-fabrique-ai/runtime#302).

**Starts after:** the maintainer's OK on this plan, and the answers to the questions at the end. The branch starts from `origin/main`.

## Global constraints

- The design is the authority. A step that contradicts it, or code that does not fit what a step assumes, stops the work: ask the maintainer.
- No dependency other than `zod`; no pnpm setting loosened.
- No change to security: no port, daemon, privilege, nftables rule or ACL. The reserved channel, its verbs and `human-client.ts` do not move; `forge rpc` reaches them as the removed verbs did.
- The verbs that are not replaced stay: `team converge`, `status`, `summary` (the Herdr bar), `sync`, `assign`, `release`, `ticket`, `shipped`, `merged`, `peer-comments`, `pr-states`, `for-repo`, `task-base`, `upload-pack`, `repositories`, `briefs-*`, `project-read`, `project-write`, `repo-check`, `studio-write`. Delivery (`fetch`, `ship`, `comments`, `preview`, `sync`) does not change.
- The protocol (`cli/lib/protocol/`) gains no verb and no field, except where a question at the end is answered so.
- Tests stay light (CLAUDE.md, "Tests"). A test goes only as §9 says, and each one that goes is listed in the pull request with the protocol test that covers its behaviour, or "gone" (the table below is the starting list). Every fix gets a test seen red first.
- `README.md` and `README.en.md` change together; `CLAUDE.md` follows what changes.
- The pull request says what ran (`pnpm test`, `pnpm run check`, `FORGE_INTEGRATION=1 pnpm run test:integration`), what did not, the deviations from this plan, and what to check by hand.

## Task 1: `callHost` when the shared connection refuses a session

Seen during part 2's acceptance: during `forge update`, the shared SSH connection (`ControlMaster`, set up by `forge install`) refused a session (`mux_client_request_session: session request failed`), and the command went on over a new connection. The engine now makes every call through `callHost`, a `status` per host in parallel.

What the code does today: `callHost` (`cli/lib/laptop/rpc-client.ts`) runs `ssh -o BatchMode=yes -o ForwardAgent=no <alias> -- forge rpc` through `remoteExec`, and has no case of its own for the multiplexer. Whether it falls back depends on `ssh` itself. My reading of OpenSSH (not yet measured): when the master refuses the session, the client prints that line and opens its own connection, the command not having run; so `callHost` should get the answer line as usual, the multiplexer's line on stderr. Two things could still make it answer `unreachable` (or `outcome-unknown` on a write): the fallback connection needs what the shared one spared (a touch of a hardware key, under `BatchMode`), and it costs a full SSH handshake within the verb's budget.

- [ ] **Step 1: Measure** on the integration VM (Lima): a master to it, its sessions exhausted (sshd's `MaxSessions`, 10 by default, held by `sleep` sessions), then `forge call hello` and `forge call ticket.retry` (on a test ticket). Record what `ssh` prints and what `callHost` answers.
- [ ] **Step 2a, if `ssh` falls back:** no code. A unit test pins what `callHost` makes of it: the fake `ssh` prints the multiplexer's line on stderr, then the answer line, exit 0 → the answer, never `unreachable`. It should pass at once; the pull request says so, and that the measure of step 1 is what proves the fallback.
- [ ] **Step 2b, if it does not:** the failing test first (the fake `ssh` prints the line and exits 255 when it is called through the master, answers when called with `-o ControlPath=none`), seen red; then `callHost` retries once with `-o ControlPath=none` when stderr holds `mux_client_request_session` and no answer line came. This retry is safe for a write: the master refused the session, so `forge rpc` never started. Any other failure is not retried.
- [ ] **Commit** `fix(rpc): une session refusée par la connexion partagée se rabat sur une connexion neuve` (or `test(rpc): …` for 2a).

## Task 2: one label for a host without `forge rpc`

Seen during part 2's acceptance: a host without `forge rpc` is "injoignable" in the projects list, and "forge doit être mis à jour" on the other pages. The cause: the screen marks a host down after any failed reading (`lists.up = !("error" in reply)`, `herdr/console/screen/main.ts`, `readIssues` and `readMissions`), whatever the error, and `projectLine` then says `injoignable`.

- `herdr/console/engine/contract.ts`: `ErrorCode` gains `host_outdated`. `says()` (`engine/rpc.ts`) gives it to `host-outdated`, `unknown-verb` and `version`, with today's sentence.
- `herdr/console/screen/main.ts`: a reading that fails with `host_outdated` keeps the host up and marks it outdated; `projectLine` then says `forge à mettre à jour · <host>`. A host that does not answer keeps `injoignable`.

- [ ] **Step 1: Write the failing tests:** the engine answers `host_outdated` for a host without `forge rpc` (`tests/console-engine.test.ts`, the existing `outdated` fixture); `projectLine` of an outdated host names the update (`tests/console-screen.test.ts`).
- [ ] **Step 2: Run them to see them fail**, then make them pass.
- [ ] **Commit** `fix(console): un hôte sans forge rpc est dit à mettre à jour, partout`.

## Task 3: the laptop reads on the protocol

`cli/lib/laptop/reading.ts` keeps its functions and their callers; their body calls `callHost` instead of `forge team <verb>`, and the host's answer is checked by the verb's schema instead of the `version` field.

| Laptop function | Today | After | Callers |
|---|---|---|---|
| `readTickets` | `forge team tickets-read [<status>…]` | `tickets.list` | `forge tickets`, the ticket menus (`pick-ticket.ts`), `sync`, `remove`, `project` |
| `readTicketWhole` | `forge team ticket-read <id>` | `ticket.read` | `forge ticket <id>`, `ticket <id> prs`, `answer`, `sync` |
| `readRevision` | `forge team revision-read <id> <file> <n>` | `ticket.revision` | `forge ticket <id> revision` |
| `readBrief` | `forge team brief-read <target>` | `brief.read` | `forge briefs show` |

`Unreachable` stays the error a caller catches; it is raised for `unreachable`, `control-unreachable` and `timeout`. `host-outdated` says `forge update --host <name>`, as part 2's engine does.

- [ ] **Step 1: Write the failing tests:** the fake host of the laptop tests (`tests/laptop-remote.test.ts`'s fake `ssh`, or the console fixture's, whichever the existing tests use) answers `forge rpc`; `forge tickets`, `forge ticket <id>` and `forge briefs show` print what they print today from a protocol answer; a host without `forge rpc` says to update it.
- [ ] **Step 2: Run them to see them fail**, then move the four functions.
- [ ] **Commit** `refactor(cli): les lectures de la machine de dev passent par le protocole`.

## Task 4: the laptop writes on the protocol

| Laptop command | Today | After |
|---|---|---|
| `forge answer <t> <n>` (terminal) | `forge team answer <t> <n>`, the text on stdin | `request.answer` `{ id, request, text }` |
| `forge answer <t> <n> --accept\|--body-file --revision <r>` | `forge team gesture` `{op:"answer",…}` | `request.answer` `{ id, request, revision, accept\|text }` |
| `forge retry <t>` | `forge team retry`, or `team gesture` with `--json` | `ticket.retry` |
| `forge cancel <t>` | `forge team ticket` (read) then `team cancel`, or `team gesture` with `--yes` | `ticket.read`, then `ticket.cancel` |
| `forge ticket new` | `team gesture` `{op:"new"}` | `ticket.new` |
| `forge prepare <t>` | `team gesture` `{op:"prepare"}` | `ticket.prepare` |
| `forge ticket note <t>` | `team gesture` `{op:"note"}` | `ticket.note` |
| `forge tell <t>` | `team gesture` `{op:"tell"}` | `ticket.tell` |
| `forge spec request <t>` | `team gesture` `{op:"spec-request"}` | `ticket.spec-request` |
| `forge request-change <t> …` | `team gesture` `{op:"request-change"}` | `ticket.request-change` |
| `forge approve <t> …` | `team gesture` `{op:"approve"}` | `ticket.approve` |
| `forge agents [models]` | `forge team agents-read [models]` | `agents.read` |
| `forge agents set\|unset …` | `forge team agents-write`, the change on stdin | `agents.write` |
| `forge pilot send` (laptop) | ssh `forge pilot send [--conversation] [--bounded-pilot]` | `pilot.send` |
| `forge pilot messages` (laptop) | ssh `forge pilot messages --typed-only --checked-send --json` | `pilot.messages` |

What each prints stays what it prints today, from the answer's `data`; a refusal prints the protocol's `message`. Exit codes: 0 done, 1 refused, 2 for every unknown outcome (`timeout`, `connector`, `control-unreachable`, `internal`, `outcome-unknown`, the three `pilot-*-unconfirmed`), as `forge call` does. `--by` goes in the request's `by`. `sendGesture` and `requestOf` (`cli/lib/commands/gestures.ts`) become one `callHost` per verb.

`forge pilot [<ticket>]`, `forge start` and `forge init` are question 2 below; until it is answered, this task leaves them as they are.

- [ ] **Step 1: Write the failing tests**, one per command family (an answer, a gesture, retry, cancel, agents, pilot send and messages): the request the fake host received (verb, params, `by`), what the command prints, its exit code on a refusal and on an unknown outcome.
- [ ] **Step 2: Run them to see them fail**, then move each command.
- [ ] **Commit** `refactor(cli): les gestes de la machine de dev passent par le protocole`.

## Task 5: the replaced verbs go

Removed from `cli/lib/commands/team.ts` (the dispatch, `TEAM_VERBS`, and the wrappers): `gesture`, `tickets-read`, `ticket-read`, `revision-read`, `brief-read`, `answer`, `retry`, `agents-read`, `agents-write`; `cancel` if question 1 says so. Also `legacyGesture`, `retryCommand`, `gestureCommand` and what only they use. The handlers behind the table (`cli/lib/rpc/`) do not change.

Removed from the host's `forge pilot`: `send` and `messages` (their laptop forms use the protocol after Task 4, and nothing else calls them), with `--typed-only` and `--checked-send` (`cli/forge.ts`). `--bounded-pilot` and `cli/lib/pilot-deadline.ts` stay while `forge pilot`, `start` and `init` start the Pilot by the host command (question 2).

The tests go as the table below says; the handlers' tests that called a removed verb call the table instead (`forge rpc`, or the handler).

- [ ] **Step 1: Write the missing protocol test first:** `ticket.read` on a stopped control is `control-unreachable` (`tests/protocol.test.ts`); it passes at once (the code exists), since it replaces the half of a removed test.
- [ ] **Step 2: Remove the verbs, their wrappers and the tests of the table; move the kept tests to the table.**
- [ ] **Step 3: Run** `pnpm test && pnpm run check` — PASS.
- [ ] **Commit** `refactor: les verbes de forge team remplacés par le protocole disparaissent`.

## Task 6: `forge --help`

As §5 of the design says:

- **Leave `forge --help`, listed by `forge help internal`** (each with its options, under "The gestures of a screen"): `ticket new`, `prepare`, `ticket note`, `tell`, `spec request`, `request-change`, `approve`, `ticket <id> revision`, `answer … --revision` (the form for a Pilot's question), `pilot send`, `pilot messages`. `forge call` is already there.
- **Stay in `forge --help`**: `tickets`, `ticket <id>`, `ticket <id> prs`, `answer <ticket> <n>` (typed at the terminal), `retry`, `cancel`, `briefs`, `pilot [<ticket>]`, `agents`, and everything outside tickets.
- **`forge help internal`** loses the lines of the removed `team` verbs (`answer`, `cancel` if removed, `tickets-read`, `ticket-read`, `brief-read`, `retry`, `agents-read`, `agents-write`).
- `--json`, `--by` and `--gesture` stay accepted by the commands that take them today; only the listing changes.

- [ ] **Step 1:** `tests/forge-help.test.ts`: the failing assertion that `forge --help` no longer lists `prepare` and that `forge help internal` does; seen red.
- [ ] **Step 2:** move the lines in `cli/lib/help.ts`.
- [ ] **Commit** `docs(cli): les commandes d'écran sortent de forge --help`.

## Task 7: the words

- `docs/reading.md`: it describes the protocol for the commands now on it (the request, the answer line, the codes, the exit codes; the verbs table by reference to `cli/lib/protocol/verbs.ts` and to §4 of the design), and keeps the `--json` lines that do not move (`sync`, `project`, `init`, `hosts`, `fetch`, `ticket <id> prs`). What `--json` prints for the moved commands is question 3.
- `docs/commands.md`: the rows of the moved commands, the screen's commands in a section of their own (internal), `pilot send`'s row without the engine's codes (`pilot_deadline_unavailable`, `pilot_conversation_unavailable`).
- `docs/console.md`: `forge cancel … --yes` (line 128) is now `ticket.cancel`; the "Forge reading contract" link names the protocol.
- `README.md` and `README.en.md`: the table row for `docs/reading.md` ("La sortie `--json` de …") names the protocol.
- `CLAUDE.md`: the CLI paragraph and the "Runtime v2" one no longer say that `forge tickets`, `ticket`, `briefs show` and `answer` go through `forge team tickets-read`, `ticket-read`, `brief-read` and `answer`; they say `forge rpc`. The `forge pilot messages --json` sentence follows.
- [ ] **Commit** `docs: les commandes de la machine de dev sur le protocole`.

## Task 8: acceptance, by hand

The maintainer's, or the pull request says it did not run. Kept from part 2 (not run there):

- the `pilot-not-told` sequence: a ticket in preparation, its Pilot stopped, an answer from the console;
- the screen's buttons for the gestures (an answer, a Pilot question validated and replied, retry, cancel, a message to the Pilot, opening a ticket with the Pilot);
- depositing a brief from the console.

Added by this part:

- `forge tickets`, `forge ticket <id>`, `forge briefs show`, `forge answer`, `forge retry`, `forge cancel`, `forge agents` and `agents set` at the terminal, on an updated host;
- the same on a host not updated: one sentence, `forge update --host <name>`;
- the console's projects list on a host without `forge rpc` (Task 2);
- `forge --help` and `forge help internal`.

## The tests that go

From the inventory of the tests that reach a removed verb (§9: those pinning a laptop argv, a stderr text or an exit code of a replaced verb go; a handler's behaviour keeps its test, called through the table). Each line: the test, then what covers its behaviour now, or "gone".

`P` is `tests/protocol.test.ts`, `RC` is `tests/rpc-client.test.ts`. Line numbers are those of `origin/main` at 045b000.

**Removed, covered by a protocol test (9):**

| Test | Covered by |
|---|---|
| `team-command` 547, team gesture: a wake-up that fails after the gesture was applied is a warning… | P « a gesture applied whose wake-up fails is ok, with a warning » |
| `team-command` 555, team gesture: a refusal with a code ends stderr with the diagnostic line… | P « a refusal of the channel keeps its code and current » |
| `team-command` 749, with the control container stopped, tickets-read and ticket-read exit 2… | P « tickets.list: …; a stopped control is control-unreachable » (the `ticket.read` half: see Task 5, step 1) |
| `team-command` 761, team answer sends the answer read on stdin through the reserved channel… | P « each write verb sends its op », « ticket.tell: … never in an argv » (see below for what changes) |
| `team-command` 965, team retry sends retry for the ticket… and prints the count | P « each write verb sends its op »; `cleared` is checked by Task 4's `forge retry` test |
| `gestures` 37, forge approve T-1 spec --revision 2 --json sends the gesture… | RC « forge call prints the answer line and maps the exit code », and Task 4's request test |
| `gestures` 45, a stale gesture ends stderr with the code stale… | RC « a refusal comes back as it is » |
| `pilot` 404, SSH forwards the UUID and never retries a refused option… | RC « a refusal comes back as it is », « no answer: … outcome-unknown for a write », « a host without forge rpc is host-outdated » |
| `laptop-remote` 55, an older host's usage becomes one line naming forge update… | RC « a host without forge rpc is host-outdated » |

**Removed, behaviour gone (7, and halves of four `pilot` tests):**

| Test | What goes |
|---|---|
| `tickets-command` 33, Pilot messages request JSON without forwarding the agent… | the laptop's handling of hosts without `--typed-only`/`--checked-send` |
| `tickets-command` 147, a reply of another version is refused with the update hint… | the `version` field of a reading line (the envelope's `v` replaces it); its exit-2 half is RC « no answer: unreachable for a read » |
| `tickets-command` 332, Pilot messages recognize both structured host diagnostics across SSH | parsing the host's stderr for `pilot messages` |
| `tickets-command` 348, Pilot messages report the host's unsupported reply version… | the `version` field of the conversation line |
| `gestures` 84, a refusal forge team gesture raises itself reaches the diagnostic without… `Error:` | stripping `Error:` from `forge team gesture`'s stderr |
| `pilot` 688, a manual chat keeps waiting for a draft after 120 seconds… | a send with no time limit: `pilot.send` has a budget of 300 s (see below) |
| `pilot` 758, the laptop relays only a confirmed pre-action probe failure from the host | relaying `pilot_host_unreachable` from `forge pilot send`'s stderr |
| `pilot` 216 (laptop half), 516 (laptop half), 739 and 787 (their `send` cases) | parsing `pilot_*` from SSH's stderr, and the clock probe and `--bounded-pilot` on `pilot send`; the host halves and the `--fresh` cases stay |

**Kept, their call changes (95):** they test a handler's behaviour, or a laptop command's output, through a removed verb; they go through the table (`forge rpc`, or the handler) or the fake host answers the protocol. By file: `team-command` 14, `tickets-command` 15, `gestures` 2, `answer` 3, `retry` 2, `cancel` 2, `pilot` 23 (the host's `pilot send`: `pilotSend` is the `pilot.send` handler), `pilot-messages` 1, `pick-ticket` 4, `sync` 7, `remove` 7, `destroy` 5, `project-command` 4, `ticket-prs` 5, `forge-help` 1. Most of what `ticket.read`, `tickets.list`, `brief.read`, the gestures, `pilot.send` and `pilot.messages` do is tested only by these (P checks schemas, keys and op names): none of them may become a removal without a protocol test in its place.

**Not tested today, added by this part:** `agents.read` with `models`, and the laptop's `forge agents` (no test exists for `team agents-read`, `agents-write`, `team cancel`, nor `forge agents`); `ticket.read` on a stopped control (the half of 749).

**Two changes of behaviour these tests show**, kept unless the maintainer says otherwise:
- `forge answer` at the terminal: `team answer` trimmed the text's trailing newlines and never woke the Pilot (`tell: false`). On `request.answer` the laptop trims the text itself, so the text stays the same; the wake follows `wake`, which is never true for a developer's request (part 2), so nothing changes in practice.
- `forge pilot send` at the terminal had no time limit on the host; on `pilot.send` it has the verb's budget, 300 s.

## Left to the second chantier (the split into sub-projects)

- **The import cycle** between `cli/lib/rpc/pilot.ts` (`refreshOriginMirror`, from `commands/team.ts`) and `cli/lib/commands/team.ts` (which imports `rpc/gestures.ts` and `rpc/reads.ts`); also `rpc/agents.ts` → `commands/agents.ts` and `rpc/reads.ts` → `commands/team.ts` (a type). Resolving it means moving the mirror refresh and the status types out of `commands/`, which is the split's work.
- **What stays of `commands/team.ts`**: the verbs listed under "Global constraints" keep their argv and their tests.
- **The Pilot's start by the host command** (`forge pilot` on the host, `--bounded-pilot`, `pilot-deadline.ts`), if question 2 keeps it.
- **Whether each laptop command survives** (`tickets`, `ticket`, `answer`, `retry`, `cancel`, `pilot`), and the guided command at the terminal (`@clack/prompts`): the CLI design's (§5).
- **The engine's own sentences**: `OUTDATED` (« sur cette machine ou sur l'hôte », for an answer in an unexpected shape) and `says()`'s update sentence are two texts; Task 2 touches only the projects list.
- The unstable test of the Studio bridge (`tests/studio-publish.test.ts`, « a killed publisher releases its lock… »): not here, as asked.

## Questions for the maintainer

1. **`forge team cancel`.** The design (§5, "The host") lists the replaced verbs without `cancel`, but its only caller, `forge cancel`, moves to `ticket.cancel` in Task 4. Should `team cancel` go with the others? My proposal: yes; otherwise it stays with no caller.
2. **`forge pilot [<ticket>]`, `forge start`, `forge init`.** The design says `pilot [<ticket>]` is rewritten on the protocol. `pilot.open` and `pilot.start` have no `bypassPermissions` (part 2 left it out: the console never asks for it), and today `forge pilot [<ticket>] --fresh --bypass-permissions`, `forge start --fresh --bypass-permissions` and `forge init` start the Pilot through the host's `forge pilot`, with `--bounded-pilot`. Two ways:
   - (a) `bypassPermissions` added to `pilot.start` and `pilot.open` (a field of the protocol that weakens the Pilot's checks: a security decision, yours), and the three commands move;
   - (b) they stay on the host command in this part, left to the second chantier with `pilot-deadline.ts`.
   My proposal: (b). Nothing in the security changes, and none of them goes through a replaced `team` verb.
3. **What `--json` prints for the moved commands** (`tickets`, `ticket`, `ticket <id> revision`, `briefs show`, `answer`, `retry`, `cancel`, `agents`, the gestures, `pilot messages`). Today: a line of `version: 1`, and the diagnostic line on stderr. Two ways:
   - (a) the protocol's answer line, as `forge call` prints it (`{"v":1,"ok":…}`); `docs/reading.md` then describes one format, and the `version: 1` lines remain only for the commands that do not move;
   - (b) today's `version: 1` lines, rebuilt from the answer's `data`.
   My proposal: (a); no client of this repository reads those lines any more (the engine is on the protocol, the Herdr bar reads `team summary`).

## Decided with the maintainer

1. `forge team cancel` goes with the others (Task 5); the design's §5 ("The host") lists it, in the same commit.
2. (b): `forge pilot [<ticket>]`, `forge start` and `forge init` stay on the host command, with `--bounded-pilot` and `pilot-deadline.ts`; no `bypassPermissions` in the protocol. The design's §5 ("Rewritten on the protocol") says `pilot [<ticket>]` is left to the second chantier; the pull request notes the deviation.
3. (a): `--json` of the moved commands prints the protocol's answer line, as `forge call` does, with the same exit codes. `docs/reading.md` describes one format for them, and says in one sentence that their `version: 1` lines are gone.
4. Task 1, step 2b: the retry with `ControlPath=none` happens only when stderr holds exactly `mux_client_request_session: session request failed` and no answer line came. Another error of the multiplexer (an interrupted read, a dead master) may come after `forge rpc` started, and a write is not replayed then: a test for that case (no retry, `outcome-unknown`). Step 1's measure also notes what happens when the new connection asks for a touch of a hardware key under `BatchMode`.
5. `forge pilot send` gets the verb's 300 s. At the limit, it says in one sentence whether the message left, did not, or is unknown, by the code returned; a test for that case.
6. The pull request has a table per file of the kept tests: their count before and after, and for each difference the test's name and the reason. None becomes a removal without a protocol test in its place.
