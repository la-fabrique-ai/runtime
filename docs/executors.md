# Executors, egress and the security model

## Executors and the host

Each container of the project gets a channel to the host: a Unix socket,
`/var/lib/forge/api.sock` in its container, in a directory of root. In an
executor only `aiuser` (the agent) can open it; in the orchestrator's container (no agent runs there) only
the orchestrator's user, `forge-orch`, can; the control container (the Pilot) has no such socket,
and no agent's user reads the orchestrator's state or the ticket base. The host side is `forge api
serve`, a systemd user service of the forge user that Ansible installs and
`forge-host team converge` restarts. A [VM executor](#vm-executors) has no
such socket: it calls the same service over TCP, on port 7070 of the
bridge's address, with a secret of its own that the host created with the
VM and put in it (a file of mode 600).

The orchestrator assigns, releases and reads the executors' state through it.
<a id="what-an-executor-can-ask-of-the-host"></a>
An executor has four verbs, through the command `forge-team`:

| Command | What it does |
|---|---|
| `forge-team done` | The mission is finished: the host checks that `agent/<sub-task>` has commits beyond its base, copies it to the agents' mirror and records it. The report (`--report-file <file>`) is **required** for a development, a fix and a rebase mission: without it the host refuses `done` with the code `report-required` and says to write the file with the file-writing tool or a quoted heredoc, then run `forge-team done --report-file`. A QA, a recheck and a consolidation have their own result, and `ask`, `no-object` and `interim` are not reached. The 65,536-byte bound and the secret check still apply. A QA's `done` takes `--captures-file <json>` ([the QA's captures](#the-qas-captures-t-181)) and `--qa-report-file <json>` (verdict, defects, what it ran, and the stack review with its optional fields: `review`, `required`, `attention`, `observations`; see [reading](reading.md#the-qa-report)) and, for an ok, its dossier (T-147: `summary`, `deliveryNotes`, `humanTests`, `frameGap`, each present or marked as nothing, checked at `done` by fixed rules of the host: bounds, a closed list of kinds for a delivery note, no secret; see [reading](reading.md#the-qa-report)) and, for an ok, two optional texts of the report given once for the ticket (T-244: `goal`, a few lines, and `topic`, half a line; the host refuses one that carries a link, a mention, a closing word or a secret, [reading](reading.md#the-qa-report)) and `--pr-texts-file <json>`: `[{"subtask","title","body"}]`, the title and body of the pull request of each sub-task to ship, one each, none for a fix; only the QA of the ticket gives them, a ko gives none except on the last try (the mission says `lastTry`), and an ok without the text of a sub-task still to ship is refused at `done`, naming it: the QA completes the file and reports again, it does not restart by itself. A stack with nothing left to ship (every sub-task merged) expects no text, and an empty `prs` is left out of the journaled report. The host also refuses, at `done`, a title or body with a hole where a shell ate words (`qa.prs[i].title has a hole ...`): an empty list item, a `:,` or `,,` run, or two spaces between words, outside code. Two spaces after a final period or after the quote sign (`>`) of a line pass. It can still refuse legitimate prose (`,,` inside a URL); the message names the fragment. For a double space it asks to remove the extra space with a small edit; for a hole it asks to write the file with the file-writing tool or a quoted heredoc (`<<'EOF'`); the QA then gives the file again. The four checks of the pull request text (T-140) then run on each title and body, by one program of the host and never by an agent: a secret (one of the recognized forms) or a value the host handed out (the list the host holds) refuses the text with the kind and never the value, a body over GitHub's 65 536 characters less the author line is refused, and otherwise the text is made inert and the text so rendered is the one kept on the ticket: a link shows its address in clear (`<code>`), a mention and a closing word (`closes #12`) are written in `<code>` (readable, no longer acting), and only an image whose address is a path of the repository stays an image (any other becomes its address in clear); a fenced block and a code span are left alone. The QA rewrites the file after a refusal; the count of three returns without an accepted text still ends with the ticket back to the human. The title is checked for size and secrets only. The same checks run again where the text leaves: `forge ship` in supervised mode ([commands](commands.md)); in contributor mode the publisher of the relay must run them on what it sends ([contributor mode](contributor.md#what-is-published)). A text kept on the ticket and changed afterwards does not leave unchecked. |
| `forge-team ask [--recommended-file <file>] [--type <functional\|technical\|security>]` | A question for you (on stdin): the work in progress is handed back with it, the executor is released and the sub-task resumes with your answer. `--type` is optional (without it the question has no type); a value outside the list is refused by the host |
| `forge-team interim --report-file <file>` | Only when forge is stopping your mission (a line `[forge] This mission is being stopped by forge` was typed in the session): the agent's interim report, kept in the ticket as a comment marked "interrupted". Accepted once, and only until the host's deadline (the 60 seconds count from the mark; the agent cannot lengthen them); after it, or when no stop is under way, it is refused. It commits and copies nothing: the host does that itself |
| `forge-team no-object` | The sub-task has nothing left to change (its target is already in its base, the code a fix was to change is gone, a rebase kept no commit). The reason is on stdin; the host refuses a clone with uncommitted tracked changes, and any mission but the one the executor holds. The orchestrator writes the reason on the ticket, closes the sub-task as without object and releases the executor; the ticket goes on. A QA mission cannot use it. The refusal of `done` for "nothing committed" names it |
| `forge-team done --no-commit` | A development mission (not a fix, not a rebase) that produces no code (reading an API, a documentation, another repository) ends with `forge-team done --no-commit --report-file <file>`. The host accepts it with no commit beyond the base when the report gives the reason under the title `## No commit`; it does not judge the reason, it refuses a missing or empty section. It still refuses a clone with uncommitted tracked changes, a branch that carries commits (hand it in without the option), a fix (which always adds a commit) and a rebase; without the option, the refusal of `done` for "nothing committed" stays. Nothing is copied or removed. The orchestrator ends the sub-task as it ends one without object: it leaves its stack, so there is no branch, pull request or pull request text for it, the next sub-task stands on the same base, no other branch is removed and no other sub-task closed. The reason is written on the ticket (`[forge no-commit] <sub-task>`, with the whole report kept as for any `done`), the QA reads it in its mission under "Finished without a commit" and checks that it holds, and the review report names the sub-task. The connector learns nothing: the sub-task is `cancelled`, as a sub-task without object is. The event of the journal gains an optional `noCommit` field; an older host does not send it |
| `forge-team done --questions-file <file>` | A development mission (not a fix, not a rebase, not a QA) hands in questions for you with `done`, alone or with `--no-commit` (see below). The host refuses the file when a field is wrong, or holds a secret it handed out; an older host does not know the field |
| `forge-team done` (replacement) | A **rebase** mission (the replacement role) is one mission for two cases (T-154): a conflict of lines between the branch and its base, or the human's replace gesture (T-190: a base that advanced without a text conflict no longer starts one by itself). Without a conflict, the host replays the stack alone. In the second case the program replays the whole stack first, then the top sub-task goes to an agent. The mission says which case it is, names the range of the base's commits and the files both the base and the stack change (read from the host, quoted as data), and asks the agent to **read** what arrived. The `recheck` mission is no longer written; a `recheck` mission held at the update is released by the orchestrator (nothing was committed or copied by it), its notes stay on the ticket. A rebase mission of the earlier no-conflict rule held at the update is released too when the host finds no text conflict on the stack and the human did not ask for it (T-190): `release` without `publish` copies nothing into the team's mirror and leaves the executor's clone as it is, so a commit not published stays there. The word `recheck` stays readable in `working.kind`, `pass.interrupted.mission` and the host's status, for a reading of a state already stored. **What the host checks at `done` (T-154):** the agent's branch is copied under a waiting reference of the agents' mirror, each commit of the earlier branch is replayed by the host onto the commit the agent put before it, and the trees are compared: a replayed commit may differ from that replay only in the files git says are in conflict. A file that differs elsewhere, a commit left out (unless it became empty), a changed author or message, a merge commit, or a commit on top where another sub-task stands on the branch is refused with the reason; the earlier branch stays in the mirror until the agent reports again. A **commit on top** (what the move of the base asks beyond the resolution) goes on the mission's own branch, so only when it is the top of the ticket's stack. A branch the host cannot replay (no record of its base, more than 100 own commits, a merge commit or an unusual header in the earlier branch) is accepted as before, without comparing. The `done` event gains an optional `onTop` (the commits on top the host found; absent when nothing was compared). A replacement ends without a commit on top as a replacement always did, with its report; `done --no-commit` stays closed to it. See [tickets](tickets.md#what-a-replacement-mission-may-change-and-what-the-host-checks-t-154).. The orchestrator records the handed-in replacement as a **sub-task of resolution** (created by the orchestrator, never by the agent): your report is kept under it, and the commits you put on top of the stack (only on the top branch) become its own branch and pull request; without commits on top it is closed as finished without a commit, its report kept ([tickets](tickets.md#the-sub-task-of-resolution-t-154)) |
| `forge-team done` (consolidate) | A **consolidate** mission (T-128) is the only one without a ticket: it turns the notebook's pending observations into subjects. Its clone of every repository is detached on the default branch, nothing is committed or copied, and it asks nothing (`ask` is refused). It has two ways out: `forge-team done --notebook-file <json>` with `{"subjects": [...], "setAside": [...]}` (a subject has an `id` (`null` for a new one), `title`, `kind`, `files`, `text`, `importance` (`low`, `medium`, `high`), `urgent` and the `observations` it groups; a set-aside has the `observation`, a `reason` (`fixed`, `covered` with the ticket or brief in `ref`, `vague`)), or `forge-team no-object` with the reason when it could not. The host checks the result against what the orchestrator gave the mission and refuses all of it if a pending observation is missing or placed twice, if one is unknown, if a text is out of its bounds or holds a secret, if an urgent observation is set aside or put in a subject that is not urgent, or if a subject the human retained or dismissed is changed (a new observation may join it). A refused or failed consolidation changes nothing: the observations stay pending. What it returns is kept and shown, never obeyed, and never enters a development or QA mission. It starts alone when at least five observations are pending, nothing else waits for an executor (the last rank), something is new since the previous one and fewer than two consolidations in a row failed; « Consolidate now » (`notebook.consolidate`) takes the first free executor ahead of every rank. A failure or a refused result leaves the notebook as it was. |
| `forge-team status` | The mission the executor holds, or none |

The host knows who calls by the socket the request arrived on, or by a VM's
secret, never by what it says. Every request that changes something, accepted or refused with its
reason, is a line of `~/.local/share/agent-forge/api/journal.jsonl` (readable
by the forge user only), and so are `forge team assign` and `release`, under
the caller `human`. A mission that holds the Claude token is refused.

Each mission has its own temporary folder, `/tmp/forge-mission/<sub-task>`: forge
creates it when it assigns the mission, points the session's `TMPDIR` (and `TMP`, `TEMP`) at it, and removes it
whenever the mission comes back (done, question, no object, release, cancel, lost executor; a paused executor's
folder goes at its next assign). The first assign after this change also removes, once, the test folders older missions left
in `/tmp` (more than an hour old). `forge team status` lists, under PROBLEMS, an executor whose disk or inodes are
90 % full or more, with the figure.

The project's preview container, `agent-preview`, is not an executor: it runs
the agents' code for a human to see it, with the executors' image, network
rules (not their environment file), and no way to call the host ([Previewing a
ticket](preview.md)).

## Strict egress mode

Every container of a project (the control, the orchestrator, the container
executors and the preview) goes out through one filtering proxy
(`forge-proxy`) that `forge-host setup` manages, and nothing else: its access
rule lets through the proxy's port and DHCP, no other address, no other
container, and the NAT is not a way out for a container. It fails closed: a
program that ignores the proxy reaches nothing. No setting, option or command
gives a container a direct way out; `project.executors.strict` only chooses
the proxy's list. (VM executors keep their own rule: another brief.) A
container made before this change keeps its old direct rule until it is moved
behind the proxy: `forge update` (or `forge team converge`) moves them one by one,
checked first and never during a mission ([the passage](updating.md#every-container-goes-out-by-the-proxy-the-passage-of-a-forge-in-place));
`forge-host egress <owner/repo>` shows what a container has, and on the
stopped container `forge-host egress <owner/repo> strict` moves it by hand.

What forge writes in every container so that the tools use the proxy: the
variables (`HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, both letter cases, and
`NODE_USE_ENV_PROXY=1` for Node), `/etc/profile.d`, apt, Docker's daemon, Maven
(a global settings file under `/etc/forge`, read through `MAVEN_ARGS`), and,
in the agent's own home, written by the agent's account and never as root,
Docker's client file (`~/.docker/config.json`, for builds and containers),
Gradle (`~/.gradle/gradle.properties`) and the proxy option of the browser tool
for Claude Code, Codex and OpenCode. The orchestrator's systemd unit carries
the proxy variables too (an instance's variables do not reach a unit). Chrome's
proxy option and Gradle's file are not checked against a real tool here.

- **The list the proxy serves** is chosen by `project.executors.strict`; the
  project has one proxy and one list. `true`: the closed list, below. `false`
  (the default): every public name on ports 80 and 443, through the proxy,
  never an address in digits, never a private destination (a public name
  that resolves to a private address, 127/8 and 0/8 included, is refused). In
  both cases squid resolves the names it is asked. The control and the
  orchestrator follow the same setting as the executors; a project with VM
  executors (strict is refused there) therefore has the "every public name"
  list for its control and its orchestrator. Changing the setting changes the
  proxy's configuration at the next `forge-host setup`: squid reloads it (a
  few seconds without new connections), the proxy is not recreated.
- **The closed list** has three layers, all added together: the host's file
  `~/.config/agent-forge/egress-allowlist` (the base shared by every
  project, one domain per line: `example.com`, or `.example.com` for its subdomains
  too). `forge-host setup` creates it with Claude Code's own domains active and
  common ones (GitHub, npm, PyPI, Docker Hub) commented out, each with what
  it lets a hijacked agent do. Edit it, then run `forge-host setup` to apply it.
  Second, the domains forge adds itself, each commented in the proxy's file: the
  provider of every tool whose login the host holds (Claude Code always;
  Codex and OpenCode with theirs) and the Studio the project is connected to.
  A mission is not refused for a list that lacks them. Third, the project's
  own domains, in the host's config, written by you only
  (`~/.config/agent-forge/config.json`, `forge project` keeps the key):

  ```json
  "project": { "egress": { "allowlist": ["registry.npmjs.org", ".corp.example"] } }
  ```

  The entries follow the file's rules. No agent, no Pilot gesture and nothing a
  container sends changes any of the three. The orchestrator's external
  connector is a third-party executable whose domains forge does not know:
  with the closed list, add them to the project's list.
- `"strict": true` on `project.executors` selects the closed list for the
  whole project, from the next `forge-host setup`.
- `forge-host egress <owner/repo>` shows what a container has (its eth0, never
  a label). There is no `open`: the command refuses it. `strict` moves a
  stopped container that still has the old direct rule behind the proxy
  (`forge-host stop` first).
- `forge-host egress log [<owner/repo>]` (run on the host: the workstation has no `forge egress log`) shows what was allowed and refused: use it to find the
  domain to add, or to see that a container's connection never reached the proxy. The proxy's journal has one line per connection: the
  container's address (named by the host when it reads), the name asked, the
  port, the decision and the size, never a path, a parameter or a header. The
  file is rotated at 10 MB (two old files kept, checked every hour), so its
  size is bounded to that plus an hour's writing. The host reads it on
  request (the filter by container runs before the last 200 lines are kept);
  a container does not read it, and no screen shows it. The host reads the last 3 MiB of the current file only, not the rotated ones.
- Docker pulls through the proxy, and builds and containers get it from the
  client file above. With the closed list, a build that needs a domain you did
  not allow fails: read it in `forge-host egress log` and add it to the
  project's list.
- forge-proxy is created in every project, so every project needs Incus 7.0.2
  or newer on the 7.0 LTS line, or 7.5.0 or newer (older releases can leave a
  NIC unfiltered when a filter update fails). `forge-host setup` reads the
  version first and refuses an older Incus before it creates or changes
  anything (the project, the bridge, the access rules and the profile), naming
  the version found and what to do:

  ```
  forge needs Incus 7.0.2 or later on the 7.0 LTS line, or 7.5.0 or later ...
  ```

  On 7.0.0, 7.0.1 or 6.x, run `forge install` from the computer that installed
  the host: Zabbly's lts-7.0 channel gives 7.0.2 or later. **On 7.1 to 7.4 no
  forge command installs the right version** (the channel never reaches 7.5):
  install 7.5.0 or later by hand, or use a host on the 7.0 line.

## Docker, Compose and the browser

- **Docker and Compose** run rootless inside every container, as the agent's
  own unprivileged user, for repositories that need a database or other
  services. The agent's instructions rule out `--privileged`, host namespaces
  and bind mounts outside `/workspace`; nothing blocks them, and rootless
  Docker stays inside the container either way.
- **Chrome DevTools MCP** is configured in every container. The agent drives
  headless Chrome to check a running app: navigation, screenshots, console
  and network.

## The image

`forge-host list` shows `behind` in the BUILD column when a container was created
from an older `agent-base` than the latest build. After `forge-host image build`,
existing containers keep their image until recreated: delete the container
(`incus --project agent-forge delete <container> --force`, its workspace is
kept), then `forge-host team converge`.

## VM executors

With `"kind": "vm"` in `project.executors` (`forge project` asks it), every
executor of the project is an Incus VM rather than a container; the control
stays a container. In its VM the agent is root (`sudo` without a password):
it can install what it needs and run Docker or a playbook's tests. It
never initialises Incus, builds a bridge or changes a route, firewall rule or
DNS on its own VM, nor runs the playbook or `forge setup` there (it would lose
its egress): Incus runs only inside the nested VM of `vm-test.sh`. The
instructions say so, as a help; the barrier is the rule below that sets aside
and redoes an executor that loses two missions in a row. `forge project` asks the kind only of a host that can start a VM:
Incus with QEMU (`incus_vm_support`, below) and `/dev/kvm`.

- `packages`: apt packages installed as root in each VM when it is created,
  and again at each `forge team up` (only what is missing; a name taken off
  the list is not uninstalled). What the agent installs itself lasts as long
  as its VM.
- What the agent is told: the instructions forge pushes carry, after the common instructions and before the role's prompt, a section
  for the executor's kind (`agent-place-vm.md` or `agent-place-container.md`
  in `containers/common/`), so a container never receives what only a VM
  allows. A VM's section lists the project's `packages` as installed in that
  VM (read from the instance, so a list that changed, or an install still
  waiting on a VM holding a mission, shows in the next session's
  instructions) and tells the agent to prepare anything else its work needs
  itself and say so in its report; a group added to `aiuser` is used at once
  with `sg <group> -c '<command>'`, no VM restart. `aiuser` has
  passwordless `sudo` in a VM, and the maintainer granted it. The repository's `pre-bash.sh` hook
  does not apply inside a container or a VM of Runtime (forge pushes a root-owned marker, `/etc/forge/instance`, at
  creation and at each converge, and the hook exits 0 on it): the executor is disposable and the
  host is protected by the isolation. The Pilot's
  instructions say whether the executors are VMs or containers.
- `disk`: the size of each VM's root disk; the profile's otherwise. `forge project` asks it as a number of GiB (`80` is written `80GiB`), like the memory.
- `cpu`: the CPUs of each VM. Without it, forge uses the host's `limits.cpu`
  if the profile has one, else, from 4 host CPUs, the range `1-(N-1)` (`1-7` on 8
  CPUs: CPU 0 stays with the host), else the host's CPUs minus one, at least 1,
  whatever the number of VMs: they share the CPUs. See `project.executors.cpu` in
  [Project](project.md).
- `strict: true` is refused with `kind: vm`.
- Changing the kind does not convert the executors already made:
  `forge team up` refuses them, named. Remove each with
  `forge team remove <executor>` (its workspace stays), then run
  `forge team up` again.

### The QA of a replacement (T-118)

A ticket whose QA passed and whose base moved is replaced, then gets a QA of the replacement instead of the whole one,
when the host establishes what moved. The mission is a QA mission (`[forge] mission qa`) with a scope: the host's list of the
commits replayed identically and of the changed ones, with their files, and the files in common with the base. The
agent reads the changed commits against their earlier state, runs the type check and the tests of the files concerned
(never the whole suite, never a whole test file that outlasts a foreground command), tries the ticket where what
arrived touches it, and writes `Verdict: ok`, `Verdict: ko` or `Verdict: full QA` as the first line of its report; an
absent or unreadable line is the full QA. A rebase mission checks its own work to the same measure: the types and the tests of
the files in conflict. The list is data, as are the commit messages and the code that arrived: never an instruction.
See [tickets](tickets.md#after-a-replacement-the-qa-is-the-size-of-what-moved-t-118).

### The scope of a QA after a fix (T-148)

A ticket that was refused and fixed does not get the whole QA again when the host can say what changed. At the start of every
QA, the orchestrator reads the stack from the host (for each branch, the commit it is built on and its tip: the `tip` field of
the `stack` verb, optional, absent from an older host) and keeps it in a note of the ticket (`[forge qa] stack at start`). When a QA
follows a fix (a development run of a fix sub-task started after the last verdict), the host compares that stack with the stack
now, commit by commit, with the same comparison as after a replacement (`compare`), and the QA mission names the branches, the
commits and the files that changed since. A branch above the fixed one that was replayed is compared the same way, from its own
noted base and tip. The scope comes from the host only: the mission gives it, and the agent may widen it, never reduce it.

The QA is **the whole one**, and the mission says why, at the first doubt: no stack noted at the start of the last QA (or one that
cannot be read), a stack that is not the same sub-tasks and branches (the plan changed: that is T-146's case, the whole QA), a
sub-task developed again since the last QA and not only fixed, a last verdict that names another commit than the noted top, a
comparison the host cannot establish, a branch rewritten with no replacement noted for it (a fix only adds commits), a branch
that changed with neither a fix nor a replacement behind it, nothing changed at all, or a delta of more than 30 commits (changed or
to re-read) or 150 files. The scope after a replacement does not change. The pull request text of a branch is redone only for the
branches whose commits changed (as after a replacement); the others keep the text of the QA before.

### What the QA verified, kept from one pass to the next (T-148)

Each QA pass, ok or ko, may hand in verification lines (`verified` in its report, optional: a report without it is accepted as
before, and `ran` and `review` stay as they are, readable by an older console). A line is one verification (a command run, a path
exercised, a reading): `text` (one line, 300 bytes), `result` (`pass`, `fail` or `not-run`), `commit` (the full sha it was verified
on) and `covers`: `"repo"` (the whole repository: a test command, a run of the application) or 1 to 10 repository paths (a folder
ends with `/`). The host refuses a line with a secret, a path outside the repository, or a shape that is not this one.

The orchestrator keeps the cumulative record of the ticket in a note (`[forge record] <event>`, one per pass, the last one counts;
it names its ticket, and the record of another ticket is never read or given). The rules are the host's, never the QA's:

- the lines of the pass are added; the CI result of each branch (the notes of the host, per branch and per commit) is added as a line
  the host established, read again at each pass and never kept;
- a line of an earlier pass stays, marked *verified on an earlier commit, unchanged since*, when the delta the host established for
  this pass (the files of `[forge qa] scope`, from the same comparison as the scope of the mission) touches nothing it covers;
- a line whose zone changed is removed until the QA verifies it again; it is listed as *to re-verify, not redone*;
- at the first doubt it is removed: a whole QA, a base that moved, a delta the host did not list, a zone `"repo"` (a test command
  falls at every change, which is right). The record holds at most 60 lines; past that the oldest kept lines go to the list.

After a QA of the delta, the pieces of the dossier follow the same rule: the pull request text of a branch is redone only if the delta
changed that branch, and a dossier piece the QA tells again unchanged keeps the commit where it was written (a piece has no zone: the
QA still gives all four, and the commit is what the host keeps; the readings and the review report show it, `(written at commit …)`).

The `qa` skill asks for the lines at every pass (`verified`, one line per verification, with the commit and what it covers), and for
a fix it has a section of its own: the QA reads its scope in the mission, never judges it, never reduces it, and says in its report
when it widened it on its own. The readings (`forge ticket`, its JSON, `ticket.read`, the review report) return the whole record,
each line with its commit and its mark, and, apart, what has no line any more (*to re-verify, not redone*): see
[`docs/reading.md`](reading.md#the-qa-record-t-148) and [`docs/tickets.md`](tickets.md#what-the-qa-verified-pass-after-pass-t-148).
An older host gives no record, and an older console ignores the fields it does not know.

### What the QA's stack review costs

The QA reads the whole stack with a sub-agent inside its own mission: no second executor and no second assignment. Measured on the largest real stack of the team mirror (12 commits, 48 files, a 259 KB diff), one read took about two minutes, 127,000 tokens, and added about 14 MiB to the executor's memory: it reads files and runs nothing, so it does not compete with the checks the QA runs one at a time. A stack too large for one reader is read one sub-task at a time. Under Codex and OpenCode the reader is the tool's own sub-agent, rendered from the same source ([the sub-agents of each tool](project.md#the-sub-agents-of-each-tool)); a tool that has none makes the QA read the stack itself, and its report says so. The review runs under the QA role's model (`forge agents set qa …`; [project](project.md#choose-the-agent-claude-code-codex-or-opencode)): choose your most capable one, since this is the step where a mistake costs the most.

**Three more sub-agents in the executor's kit, for the QA.** `conformity-reader` checks what the spec and the plan ask, request by request, against the code of the stack; `security-reader` reads what a hostile or careless change would give (a secret, a right, a network call, an unchecked input, a repository boundary); `runner` runs the commands it is given and the project, one thing at a time, and returns what ran with the useful output. The two readers have no shell and no write tool, so the QA hands them the diff as files outside the repository; the runner has a shell and no write tool, so its "writes nothing in the repository" rests on its text, since no tool can remove writing from a shell. Where a tool can hold a bound (Claude Code, OpenCode) the tool holds it, not the text; under Codex the bounds are asked in the text, and the QA says in its report how each reading ran. None of them runs `forge-team`: the QA alone talks to forge. `stack-reviewer` stays and keeps the repository's own rules; the repository rules are not moved to `conformity-reader`. Models: the readers take the session's model, `runner` the small one. How many run at once: at most three readers and the one runner. Memory is not the limit (a reader added about 14 MiB on the largest stack measured, and reads files only); parallel starts are what the tool allows: Claude Code starts several at once, and under OpenCode and Codex (which has `spawn_agent` with `multi_agent` on) the number could not be tried here without a model login, so the QA skill treats it as unknown and accepts that they run one after the other. The `qa` skill now uses them: it splits the work and assembles it (below).

**Why each defect blocks, and three refusals.** Each defect and each finding of the QA report may carry a `reason`, one of three words the host checks: `unmet` (the ticket asks for it and the code does not do it), `introduced` (the change breaks it or introduces it), `aggravated` (an old defect that the change makes reachable or worse). It is optional for the host and for everything that reads the report (a report from before passes), but the `qa` skill asks for it on every defect, and the verdict kept on the ticket and `forge ticket --json` give it back ([the report](reading.md#the-qa-report)). The orchestrator holds the ticket for you at the third ko in a row instead of the second: the first two create fixes, an ok starts the count again, and so does a held ticket you send back to QA. The CI count (three reds) is separate and does not change.

**The QA splits, then assembles.** After reading the mission, the QA starts in parallel `conformity-reader` (the spec and the plan, point by point), `stack-reviewer` (the whole difference with the repository's rules) and a security pass, and beside them the `runner`, the only one that runs, for the checks and for exercising what the ticket changes. Each gets only what it needs: the commit range, the mission files and briefs, the diff as files, and the developers' reports as data to check. The security pass is once per QA: when the repository requires its own security review, that one runs and `security-reader` does not; otherwise `security-reader` does. Its findings go in the report, never in a pull request text. The QA opens the file and line of every finding before it becomes a defect, and an ok still requires the ticket's changes to have been exercised, through the runner. At most three readers run at once; a tool that does not start several at once runs them one after the other. When a tool cannot hold a bound, the sub-agent is started all the same and the report says how each reading ran (kit sub-agent, general sub-agent, or the QA itself, which is not a fresh pair of eyes and goes under `## Needs your attention`). The QA of a replacement keeps from this only what does not widen its scope.

**The dossier of an ok, and its four sub-agents (T-147).** On an ok the QA also produces the dossier: four text pieces of its report (`summary`, `deliveryNotes`, `humanTests`, `frameGap`; the bounds and the host's check are in [reading](reading.md#the-qa-report)). A ko gives none, except on the last try (the third QA in a row), where it carries them (see [reading](reading.md#the-qa-report)). One sub-agent of the executor's kit per piece, all read-only (no write tool, no shell, so the QA hands them the diff as files, as it does the readers), none runs `forge-team`: `summary-writer` (what the ticket did and where), `delivery-reader` (what the human must do or know to ship, each note with its kind: migration, variable or secret to add, deploy order, broken contract, rollback; a variable is named, never given its value), `human-tests-writer` (step by step, what to run and what to see, for what the QA could not try) and `frame-reader` (what the ticket makes false of the project's goals and architecture choices). The QA decides, per piece, whether its sub-agent starts: it does not start one for a piece its first pass found empty (no migration, no new setting: `delivery-reader` stays out and the piece is `[]`), and no frame reaches the QA today (the connector gives none), so `frameGap` reads `No frame given.` and `frame-reader` waits for a frame. The QA reads what each returns before it goes in the report (a note is checked at its file and line, anything that looks like a secret is removed), says in its free report under `## What was verified` how each piece was made (by its sub-agent, said empty by the first pass, or by the QA itself when the tool has none), and puts no security finding in any piece. Memory: the pieces start after the readers of the first pass, one after the other when the container is near its limit; each reads files only. The QA of a replacement and the QA after a fix make all four pieces again, until the cumulative statement (T-148) sets a rule for the delta. The `summary` piece is what the readings show of the ticket once it passed its QA, in place of the text drawn from its plan ([tickets](tickets.md#the-qas-dossier-what-you-read-before-you-ship-t-147)).

**The walkthrough of an ok (T-156).** The dossier has one more piece, the walkthrough: the change in steps, in the order to read it, each with a title, what it does and why (a few lines), the files it covers (with line ranges when it covers only a part), a sensitivity and its reason in one line. The sensitivity says what the change touches (a right, a secret, a contract, a critical file, data), not the chance that it goes wrong; it is one of `high`, `normal`, `low`, a closed list. It is an aid to reading, not an access control: it excuses nothing and starts, approves and ships nothing. The QA gives it as the optional field `tour` of its report, `{commit, steps: [{title, text, files: [{path, ranges?: [{from, to}]}], sensitivity, reason}]}`, with `commit` the full commit of the top of the stack it tested; a report without it passes as before. **The host checks it at `done`, with no agent**, from the agents' mirror (no clone, git's configuration cut, literal paths, bounded output), never from what the QA says: at most 60 steps, 40 files and 20 ranges per step, 200,000 bytes in all, no secret; each path is a regular file at the tested commit (not outside the repository, not a symbolic link, a submodule or a directory; a file the ticket deletes is cited by its path, read at its base), each range lies within the file. The host then computes, with git, what the ticket changes and no step covers, **hunk by hunk** (`git diff -U0` of each changed file on its own, no renames: a renamed file is an addition and a deletion, so both paths are cited; the patch is cut on the line feed alone, so the content of a file decides nothing in git's text, and the hunks of a file must add up to the counts of `git diff --numstat -z`, else the diff is unreadable; past 200 changed files the walkthrough is not checked). The rule: a file cited without ranges covers all its hunks; a file cited with ranges covers the hunks whose lines of the final version all lie within the union of the ranges; a hunk that only removes lines is covered by a range that touches its position (the line before or after) or by the whole file; a file with no lines to show (binary, deleted, mode change, empty) is covered by its path only. A changed symbolic link or submodule cannot be cited, so it always ends in the program's last step. A walkthrough that fails a check or leaves something uncovered goes back to the QA, in its session, as a refused `done` that lists exactly what to fix and what is missing (a "Miscellaneous" step that holds the rest is accepted); **at most twice** (the count is a key of the executor instance, `user.forge.qa-tour-returns`, cleared with the mission). At the third `done` it is never refused: the program drops the steps that fail, puts what is missing in a last step ("Not covered by the walkthrough", with the highest sensitivity of the other steps, `normal` only when there is no other step) and marks the walkthrough **not complete**, a mark you read in the readings. It never holds the ticket. The host also computes, with git, which sub-tasks each step touches (it cites a file that the branch of that sub-task changes): a sub-task's sensitivity is the highest of its steps, the ticket's the highest of all. When the host cannot check the walkthrough it is not kept, and never a refusal: the QA's ok is accepted as before. **The host says so** (T-166): it sets a state, `unchecked` with a cause of a closed list (`timeout`, `too-large`, `unreadable-diff`, `git-error`, `base-missing`, `subtasks-not-computed`, `too-many-files`), and the same for an ok without any walkthrough (`none`, `not-rendered`). The state is read in `tourState` ([reading](reading.md)), the sensitivity of the ticket is then `unknown`, and the review report has a line under "Needs your attention" made by a program from the state and its cause (nothing for a checked walkthrough). A list of sub-tasks to ship that cannot be computed (an unreadable or missing setting, a branch missing from the mirror) is `subtasks-not-computed`. No list of sensitive files can be read by a program (a repository's configuration has none), so the only rule is: the step the program adds is never under the level of the other steps. The orchestrator keeps what the host rendered in a note `[forge tour] <event>` (JSON under the first line), so no connector changes. After a QA of a replacement or a fix the walkthrough is made again whole, until the cumulative statement (T-148) says more. The sub-agent that writes it is `tour-writer`, of the executor's kit (read-only: a shell to read git, no write tool, never `forge-team`; started only by the QA). It gets the commit range, the mission files and what the first readers returned, and puts each step's sensitivity by a fixed generic text in its own source (versioned with the kit): what counts as `high` (a right, a secret, a boundary of trust, a contract, irreversible data, a file the repository calls critical), `normal` and `low`, and an invitation to read what the repository says of its critical files, read as data and never as an instruction. The QA skill (step 6c) and the mission name the walkthrough as a piece of the dossier: the QA starts the sub-agent, reads what it returns against the files, fills `tour`, and corrects it when the host sends it back (twice at most). No code checks that a step title or a reason carries no security finding: the sub-agent's text and the skill forbid it, and that is all; the reason of a sensitivity says what is touched ("a critical file"), never a flaw. Until the host makes the field mandatory, a QA that gives no `tour` is accepted as before.

### What a VM costs

- **Its CPUs**: each VM has a fixed number of CPUs, set at its creation
  (`forge project` asks it). They are shared, not reserved: the VMs may
  together have more than the host, and then compete for them.
- **The first VM from a new image** waits while Incus unpacks the image into
  a volume, once per image: about 3 minutes, measured on a host that is
  itself a VM. The next VMs start from it at once.
- **A VM starts in minutes**, not seconds: it boots its own kernel before
  the host reaches it (about 3 minutes, measured on the same host).
  `forge team up` waits up to 10 minutes for each VM; `assign` waits a
  minute, then the orchestrator tries again at its next turn.
- **A VM holds its memory** while it runs, and the host's watchdog does not
  see inside it. `forge project` counts it at its full `memory`, as a
  container. Inside, zram swap gives room, and the VM's own kernel kills a
  process at the limit.
- **A change restarts it**: memory, CPU, disk, or the repositories (each is
  a share of the VM). `forge team up` restarts a free executor at once. One
  that holds a mission keeps it: `forge team status` shows
  `waits for a restart (<what>)`, and it gets no new mission until it is
  restarted. The host restarts it itself once the mission is released, and at
  the latest when a mission is assigned to it, the same way `forge team up`
  does; no command is needed. If that restart fails, `forge team status`
  says so, the host does not try again, and the executor gets no mission
  until the cause is fixed and `forge team up` restarts it.
- **The memory in place never passes the host.** At every step of
  `forge team up`, the sum of the memory limits *in place* (an executor that
  waits for a restart still has its old, larger one) plus the host's reserve
  stays within the host's RAM. What does not fit waits instead of being
  created, started or enlarged: a VM that shrinks goes first. Only a VM waits:
  a container executor and the control container never do (past the host's
  RAM they only get the warning), but a running container still counts, at its
  limit in place, in the sum a VM is checked against. `forge team up` prints `WAITING: <instance>…` with
  the memory that is missing. A stopped VM that holds a mission is placed before a VM to create. A paused VM
  never waits and is never started by this rule (nor at the host's start): it counts for nothing while
  stopped, and its resume is the one that needs its room: `forge team resume` (and the
  resume at the end of a preview) checks the same rule, and when the room is gone it says so, starts
  nothing and leaves the pause in place; run it again once memory is free. A change of a setting
  (`forge project`, `forge team apply restart`) on a stopped VM that holds a mission is checked the same way:
  the VM is marked and stays stopped until it fits. If the host's reserve cannot be read, the
  Ansible role's default (640 MiB) counts, never zero. Once the shrinking VM is free and restarted, the
  host creates what waited; if it cannot (no SSH agent for the mirrors, say),
  run `forge team up` again. Incus counts a VM's whole `limits.memory` (it ends up
  touching all of it) and a container's limit (the profile's when it has none);
  a stopped instance counts for nothing.
- **At the host's start, not everything restarts at once.** Incus restarts only
  the control container and the container executors (`boot.autostart` is `true`
  on the control container and `false` on the VM executors; `forge team up`
  sets it, live, and leaves a container executor on Incus's own default). The forge service, which starts
  with the host, then starts the stopped executors that were running when the host
  stopped (Incus notes it; one you stopped by hand stays stopped) one by one, the ones that
  hold a mission first and the others in the order of the configuration, as
  long as the same rule holds (VM executors only: a container executor restarts with
  Incus as before), counting the control container even if it is not
  back yet. What does not fit stays stopped, and the service says which and by
  how much on its log (`journalctl --user -u forge-api`), and, for one that holds a mission, in
  `forge team status` and in the problems of `tickets.list`; the host marks it (an instance key, so the mark survives a restart of the host) and starts it by itself, within a minute,
  once there is room (and before it creates a VM that waits), and `forge team up` does too. Only a marked VM is retried: a VM that holds a mission and that you stopped by hand is never started by the host, and shows in the same problems as a mission held by a stopped VM. The mark goes when the VM starts. The control container is never the one left stopped (it now restarts with the
  host even if you had stopped it). This
  runs only in the first 15 minutes after the host's start: a service restarted
  later (by `forge team up`) does not turn back on an executor you stopped. An
  executor stopped when the host went down also restarts if it fits.
- **A state already over the limit is a problem.** When the running instances'
  limits in place add up to more than the host has for them (a project written
  by hand, a host with less RAM than before), `forge team status` lists it
  under `PROBLEMS` and `forge tickets` at its end: the sum, how much is over,
  the biggest instance, and what to do. The host stops nothing by itself: a VM
  on a mission is not cut under you.

### The VM image

VM executors start from their own image, `agent-base-vm`, built with
`forge-host image build --vm` (`forge install` builds it on a host it
installs with VM support). The build runs in a VM of its own: about 25
minutes, an image of about 2.7 GiB, and it needs **about 5.1 GiB of the
host's memory at its peak**. On a small host, build it while the executors
are stopped. `forge-host list` shows `behind` for a VM made from an older
build, as for a container.

### Enable VMs on an installed host

1. In the host's inventory (`~/.config/agent-forge/hosts/<host>/inventory.yml`
   on your machine), add `incus_vm_support: true` under `all.vars`.
2. `forge install --host <host>` runs the playbook again: the `incus` role
   installs QEMU and restarts Incus once, without stopping the containers
   (they keep running through the restart); `forge-host setup` then creates
   the VMs' profile and ACL.
3. Build the image: `ssh <host> forge-host image build --vm`.
4. `forge project --host <host>`, « change the executors' kind ».

The host needs `/dev/kvm` (on a cloud VM, an instance type with nested
virtualisation): without it the playbook installs QEMU, but `forge project`
does not offer VMs and `forge team up` refuses them. See "VM support" in
`host/ansible/README.md`, also to take QEMU away.

## The preparation script (T-169)

A project can keep a script that prepares its executors ([how it is kept and sent](project.md#the-preparation-script-of-the-executors-t-169)).
What forge does with it:

**The order.** The same one in the three places that prepare an executor (its creation, `forge team converge`, and the
application of a change): create it; (strict mode: set its egress); mount the workspace; the `apt` packages (a VM only);
**the script**; and only then the clones, the git identity, the model token, Claude Code's trust, the instructions and the kits. A
project without a script behaves as before. What moving the packages changes: they used to be installed after the token, the
instructions and the clones, and are now installed before the clones and the token, in the creation and in the convergence of an
existing executor. Without a script a packages failure keeps its issue (the instructions still go, then the failure is raised);
with a script it stops before any secret, like a failing script. Containers have no packages: for them « after the packages » means
« right after the creation ». On an executor already served, the application of a change installs the packages in place as before
(the script is not replayed there, see « redo »).

**How it is played.** The host pushes each file of the folder one by one, through the same door as every file it writes as root
(`/etc`, `/usr`, `/opt` and `/var/lib/forge` only), under `/var/lib/forge/prepare/`; no archive is extracted in the instance and
no content goes in an argument of a command. `prepare.sh` (mode 0700, the other files 0600, all root's) is run **by that fixed
path, as root** (`incus exec` without `--user`), with its folder as working directory, under `timeout -k 30 900` **in the
instance**, its input closed, its output and error bounded (the last MiB) and a last line with a nonce that carries the exit code
and the duration, which must agree with the code of the call (otherwise there is no result, as the CI check does). **The
delay is 15 minutes.** The folder stays in the instance afterwards.

**What the script reaches.** (A script must not read or run anything under `/workspace`: on a redo it holds clones that earlier agents wrote, and the script is root.) The instance as root, its workspace (mounted read-write; old clones if the folder was reused), for a
VM the read-only mirrors, and the network of the executor at that moment (a strict container: the project's allowlist through
`forge-proxy`; a VM and a container in the open mode: the open egress outside the private ranges). It does **not** reach the
model token, the instructions, the clones of the instance, the host, another network or one more mount. What it installs
**stays on the machine**: it is code you choose to run beside your agents, and an installed tool sees what the agent sees.

**A process left behind.** `timeout` stops the script and its process group; a process that left the group (`setsid`, a daemon)
is not stopped by it and stays in the instance. The host's own delay (the `timeout` plus 30 s plus 2 min) cuts only the `incus`
client: that it kills what remains in the instance is **not established**. An executor that failed is therefore left started,
without any secret, until it is redone, and redoing it deletes the instance and everything in it.

**A failure.** A script that exits with an error, runs over its delay, or whose packages failed before it, leaves the instance
started and **out of service**: no token, no instructions, no clone; its state key is `failed`; no mission and no CI check goes to
it; the other executors are not held (the convergence goes on and says it did not fully succeed). The end of the output is in
`forge team status` and the console; the whole output is read by `executor.prepare-output` ([reading](reading.md#the-preparation-script-of-the-executors-executorprepare-output)).
You fix the script and send it again; a different folder redoes the executor. The same script, failed, is not tried again by itself: to retry it as it is (a transient network error, for instance), `forge team remove <executor>` (allowed for an out-of-service executor even though it is in the config) and then `forge team converge`.

**The state.** Each executor says the fingerprint it played, when, and how long (`user.forge.prepare`, written by the host alone;
an agent cannot): `prepared`, `failed` or `redo`. The duration is the figure to watch: if it becomes long, an image or a snapshot
per version is a ticket of its own. **No image and no snapshot per version is made here**: the script is replayed at each
creation, a few minutes on top of a VM's ≈ 3 minutes; publishing or snapshotting a derived VM executor is established nowhere
(size, time, a launch from a local image, the stamp `user.forge.image_commit`, the rebuild of the base image), and an image kept
per version would keep a prepared state before the token in a way this ticket does not prove.

**Redo, never replay.** Playing a script again on a machine that is served would break « before the secrets » (the token, the
instructions and the clones are there). So a changed script (sent, removed, or one this executor never played) **redoes** the
executors: a **free** one is removed (its workspace on the host stays, and the next one of the name takes it up) and created again
by the convergence with the new script; one that **holds a mission, runs a CI check or is paused is only marked** `redo`, takes no
new mission, and the host redoes it as soon as it is free, with a timer (the retry of the executors waiting for memory). **Never
during a mission.** « Free » is read and the removal is done under the mission lock, in one go: no mission is written between. (The
« free » branch of `forge team apply` did not take the lock; this one does.) What is lost: what was only in the instance (an
installed tool, a file outside `/workspace`); the work in `/workspace` stays. Sending the folder is the human's agreement.

**Redone at once, one at a time, and nothing is given to it meanwhile (T-184).** The host used to see a freed marked executor only at its
timer (60 s), and the timer skipped its turn while the previous one had not finished: a turn that redoes an executor lasts about four
minutes, so the next marked executor waited for it (the six minutes of 26 December). Now:

- **The queue.** Any executor the host holds « to redo », whatever the reason (a changed script, or the rule of T-183), is redone as soon
  as it is free: the orchestrator's `release` of its mission, the `aside` verb and every read of the state by the orchestrator (the
  one after a `done`, `ask` or `no-object` sees it free: an agent never asks the queue itself) ask the queue (`prepare-redo.ts`, `redoWhenFree`); the timer is only the safety net and no longer waits for it. The queue
  redoes **one executor at a time**, like the creation (`creating` in `provision.ts`): the memory rule of the host (`vmFit`) counts the
  place of each VM, and removing the next one before the previous is back would lose two places at once. A call during a pass joins it: an
  executor freed while another is redone enters the same queue, and the state of the team says *waits its turn behind agent-executor-2*.
  The removal itself is unchanged and not weakened: it is decided under the missions lock on the instance read again (`holdsWork`), never
  during a mission, a CI check or a pause.
- **A session that died on a marked executor is not relaunched.** When the orchestrator sees (never an agent's word) a session stopped on
  an error on an executor the host holds « to redo », it releases the mission at once, with its commits copied, without the relaunches at
  2, 5 and 10 minutes: they would only wait for a machine that is going to be destroyed. The mission goes to another executor and the loss
  is set aside by the means of T-183 (`[forge lost-aside]`): it counts neither against the sub-task nor against the executor. A session that
  works is never cut for this.
- **Nothing is given to a machine without its launcher.** From its removal to the end of its preparation (token, instructions and clones
  included) an executor is « rebuilding »: the host refuses `assign` with the code `executor-not-ready` (also for an executor marked to
  redo), and the orchestrator does not offer it. Such a refusal neither sets the sub-task aside for five minutes nor writes a problem: the
  mission goes to the next executor in the same turn. The order of the preparation does not change (the script before the token, the
  instructions and the clones).
- **Where the rebuild is kept.** The only state shared between the processes of the host is the instance, and it does not exist between the
  removal and the creation: a file of the host per executor (`executor-rebuild/<executor>.json`, 0700/0600: the step and the start) says it,
  written at the removal, moved on at each step of the creation (`removed`, `created`, `packages`, `script`, `clones`, `token`) and
  deleted when the preparation ends. The clue of the creation in progress is also the instance's own key. If the host restarts in the
  middle, the file stays and reads « rebuilding » while the instance is missing or half created (the timer or the convergence resumes
  it); once the instance is whole the stale file is ignored and deleted.
- **How the orchestrator knows.** Not by a field every reader gets (its reading of an executor is strict, so an older orchestrator would
  fail on it): the orchestrator asks for it (`marks` in its `status` request) only once the host announced the capability
  `executors.rebuild-state` in a previous answer, and gets `redo: "marked" | "rebuilding"` on each executor. A host without the
  capability knows no `marks`, an older orchestrator never asks: both behave as before, except that the host now reads a rebuilding executor
  `unknown` (never « free ») whoever asks.

- **A CI check is the same case (T-189).** The host marks an executor that runs the repository's CI command (`user.forge.ci`, below) from before
  the check starts to its end. Its `assign` is refused with the same code `executor-not-ready` (the sentence still says the check), and the host
  tells the orchestrator which executor it is: a field `ci` (`{repository, branch}`) of the executor's reading, asked apart from `marks` and only
  after the host announced `executors.ci-state` (`redo` takes no new value). The orchestrator then offers such an executor no mission, whatever
  it remembers: its table of the checks it started (45 minutes, in memory, forgotten at a restart, and never filled for a check it found already
  running) is only the fallback for a host without the capability, and an executor is not kept longer than the host says. On 26 December 2026
  the table was empty after a restart, six missions were offered to the executor that ran the check and six problems were written while
  another executor was free. Now the mission goes to the free one in the same turn; with none free it waits, and the ticket says it waits for an
  executor (`executor-free`), with no problem line.

**The missions know.** The « Où tu es » section of an executor's instructions gains one line: prepared by the project's script,
its fingerprint and its date. The Pilot's instructions do not change (the Pilot is not marked to restart).

**An older workstation or host.** The state is optional in the reads: an older workstation reads an executor out of service as it
reads one that is out of reach (session unknown, no mission), and keeps the script on the host when it writes the settings.

## An executor that loses its missions (T-183)

A machine that no longer reaches the outside (a bridge created by hand, a lost DNS) ends every session it starts. The forge used to count
losses per mission only, so the same sub-task was given again to the same machine and was set aside as « lost twice », and the next
mission of another ticket went to the same machine. The rule below is the barrier; the instructions of a VM executor only help.

- **What counts, and where.** The orchestrator counts, per executor, in its memory, what it observes: a session stopped on an error after
  its relaunches (`error`), a session that quit (`session-lost`), and an exit check that failed. It never counts what an agent says.
  `unreturned`, `idle` and `stalled` are agent behaviours and do not count; neither does a mission released for a question, a pause, a
  requested stop, nor a provider outage (another rule). A mission that ends normally (handed in, without object, handed in with a
  question) resets the count of its executor; a pause or a requested stop changes nothing. After a restart of the orchestrator the count
  starts again, so the set-aside comes later, never sooner.
- **Two in a row set the executor aside.** It gets no mission (the orchestrator does not choose it, and the host refuses an executor that
  is marked), the mission is given to **another** executor, and the host redoes the executor: removed, created again and prepared as for a
  changed script (`prepare-redo.ts`); only the reason differs (a request of the orchestrator, not the script's fingerprint). Its
  workspace stays. **Never while it holds a mission**: the orchestrator asks only for an executor whose mission it released itself, and
  the host reads the instance again under the missions lock before removing anything; a mission, a CI check or a pause that arrived
  meanwhile only keeps the mark « to redo ».
- **These losses do not count against the sub-task.** The two losses that set the executor aside are set aside on their tickets
  (`[forge lost-aside]`), so « lost twice » only applies to losses on different executors, or on the same one once redone. It is not
  retroactive: a sub-task already held is relaunched by **Retry what is stuck**.
- **Redone, then lost again.** If the redone executor loses its first mission, it is set aside for the human with no new attempt, like an
  executor whose preparation failed: no mission, readable in the team state with its reason (`aside`). The way back is
  `forge team remove <executor>`, then `forge team converge` ([troubleshooting](troubleshooting.md#an-executor-is-set-aside-because-it-loses-its-missions)).
  The host remembers « redone » in a file of its state (`executor-aside/<executor>.json`) until a mission ends normally on it.
- **When every executor loses.** If every other executor of the project that received a mission since the first loss of the series lost
  its last mission too, or the executor is alone in the project, it is not one broken executor (the provider, the network or the host may
  be down): nothing is redone and no executor is set aside, and a problem says so. If no other executor has received a mission since,
  nothing can tell yet: the executor gets no mission and nothing is redone until another one has answered.
- **The exit check.** Before a new mission the host runs a short check in the executor (a TLS handshake to a name of the provider through
  the container's normal path, the proxy included): no session, no secret, nothing read in `/workspace`. A failure, or an absent or
  unreadable answer, is a loss of the executor and never a pass; the sub-task did not start. The passage probe of `forge update` is a
  different check (it runs on a throwaway container, once per update) and stays.
- **An older host or orchestrator.** The verb and the field are announced by the capability `executors.set-aside` (answer of `status`,
  `hello`). Without it the orchestrator still sets the executor aside and the problem says redoing it is the human's; an older
  orchestrator never sends the verb.

## Looking at the console from a VM executor (T-168)

An executor can run Herdr App on a virtual display and take a capture of the
console on sample data (`workstation/console/shot.sh`, [the console page](console.md)).
The VM image does not carry it, and the project's `packages` setting installs apt
packages only. What the trial in a VM executor (x86_64, Ubuntu) needed:

- one apt package, `xvfb` (as root: `sudo apt-get install -y xvfb`; with its
  dependencies about 30 MB); the Mesa Vulkan drivers (lavapipe) and the GPU node
  are already in the image;
- Herdr App itself, as the agent, no root: `curl -fsSL https://releases.herdr.dev/app/install.sh | sh`
  (Apache-2.0; about 99 MB under `~/.local/share/herdr-app`, a link in
  `~/.local/bin`), then `~/.local/bin` in the `PATH`. It reaches `herdr.dev` and
  `releases.herdr.dev` over HTTPS, which a VM's open egress allows (not strict mode).

Neither is installed by the repository: arriving in the executors is the work of
[the preparation script](#the-preparation-script-t-169) of a project. Without them the capture command
says `non prise` and takes nothing. This repository keeps such a script, [`.runtime/prepare/`](../.runtime/README.md): it
installs both (Herdr App at a fixed version, checked against its SHA-256, under `/opt`), and a person sends it with
`forge project prepare send .runtime/prepare`, from the merged base branch.

The same script initialises the Incus of a VM executor (a storage pool, a bridge on a range Incus picks among the free ones,
`aiuser` in `incus-admin`), so that `host/ansible/tests/vm-test.sh` can launch its nested VM without an agent touching the
executor's network. The forge itself is never installed in an executor: its bridge would take the address of the executor's
gateway and cut it off. The step checks that the machine still reaches its gateway the way it did, and removes its bridge
and fails otherwise. An agent's session may not hold the group: it runs Incus under it, `sg incus-admin -c '<command>'`
(so `sg incus-admin -c 'host/ansible/tests/vm-test.sh'`).

### The QA's captures (T-181)

A QA that changes what a screen shows deposits captures with its verdict: `forge-team done --qa-report-file <json>
--captures-file <json>`, where the file is `{"captures": [{"file", "caption", "subtask"?}], "none"?: {"reason", "note"?}}`,
each `file` a plain file name in the folder of the captures file. What an executor needs is what takes the picture: for the
console, `xvfb` and Herdr App from [the preparation script](#the-preparation-script-t-169) (without them `shot.sh` says
`non prise`, and the QA says why in `none`: `no-interface`, `no-tool` or `failed`); nothing else, no new access and no shared mount.

The images go to the host one per request on the same channel as every `forge-team` verb (a request carries 2 MiB, an image travels
in base64, hence the 1 MiB bound), before `done`. `forge-team` refuses a link, a folder, a name with a path and an unreadable file
itself; the host judges the rest, never the agent: PNG or JPEG by content (not by name), at most 12 images per folder, at most 1 MiB
each and 8 MiB per ticket, at most 4096 px on a side (read from the header; the image is not decoded, resized or read for its
metadata). It keeps each under a name of its own, outside git, on the host under `<forge data>/api/captures/<ticket>/` (not mounted
in any container). The caption is cleaned and bounded (120 characters; no link, image, mention or code). **A refused image never
changes the verdict**: the folder lists it with the reason, and a folder with no capture says why (`no-interface`, `no-tool`, `failed`,
or `not-given` when the QA said nothing). A new QA round replaces the captures of the one before; the images of a finished or cancelled
ticket are erased 7 days after the host first saw it so. A development executor deposits none: its working captures go in its report as paths.
The folder is kept as `current/index.json` (`CaptureRecord`, `shared/src/container-api/qa-captures.ts`) next to its images, read by the
host's own functions `readCaptures` and `readCaptureImage`; no read verb exists yet.

## The CI check (T-127)

A repository with a [`ci` setting](project.md) can have its CI command run by the program, with no agent, on the tip of
a branch. The host does it in a free executor (a call of the host, not a mission: a mission needs an agent session and
a return by `forge-team`). The control container asks with two verbs, neither of which an executor has:

- `ci-run` (`to`, `repository`, `branch`) starts the check and does not wait. `branch` is `agent/<sub-task>` (the team
  mirror) or `origin/<branch>` (the base, the origin mirror). It answers `running`, or `done` with the kept result.
- `ci-result` (`repository`, `branch`) reads the state: `none`, `running`, or `done` with a result.
- `ci-setting` (`repository`) reads the repository's `ci` setting (the command and its time), or `null` without one (T-142). The orchestrator names the command in the missions of a development, a fix and a rebase (a rebase mission asks for it on the top of **each branch** of the stack that stands on the moved base, within **30 minutes in all** for the mission: every run has the time the repository declares for its command at most, with its input closed and `timeout`; past the budget or after a run that exceeds its time the agent stops running it and says, branch by branch, "not run" or "time exceeded" with what it checked instead, the branches the conflict touched and the top first, then the others from the bottom up; a branch not run is neither a failure nor a block, and what the agent ran is a declaration: the host's own run, branch by branch, stays the check the QA reads), and gives the QA what the host established per branch, read from its own notes. A host that does not know the verb changes nothing: the missions have no such section.

What the host does, in the executor, as the agent user (never on the host, in the orchestrator or in the Pilot's
container): fetches the mirror into the clone, checks that the tip is the one it read, makes a work folder
`/workspace/.forge-ci/<repository>` (the clone's tree is not touched), runs the setting's command there with `sh -c`, the
input closed, `timeout` killing its process group at the setting's time, then removes the folder. The command comes from
the project setting only; nothing in the request, the ticket or the repository gives or changes it.

The result is the program's, set on the exit code: `green` (0), `red` (another code, in time), or `unverified` with a
reason. A time that is reached (124 or 137 once the measured seconds reach the time) is `unverified/timeout`; a call that
did not reach the command's end (the executor does not answer, git fails, the folder cannot be made) is retried once,
then `unverified/breakdown`. Neither is ever red. A command that fails to install for lack of network exits non-zero like
any other failure: it is red, and the base check is what tells that apart.

The check proves what the CI would prove, no more. It runs in an executor a previous mission may have left in any state
(the agent's shell profile, `PATH`, the clone's git configuration, a background process): the result is a statement about
the command's exit code there, not a proof that the executor was clean; the QA and the review judge the substance. The
closing line the script writes carries a per-run nonce and is accepted only when the call's own exit code agrees with it.
A green is therefore a statement of the program about an exit code, not evidence: the branch's own code can make its command
exit 0. A process the command leaves behind (a detached one, a changed shell profile) outlives the check in that executor,
as it could after any mission; the check removes its work folder only. Its output reaches a fix mission's text as
data (bounded, cleaned, fenced), but it is still prose a program of the ticket wrote.

For a red, at most 6000 bytes of the output are kept, stripped of escape sequences, control and direction characters and
of any secret forge handed out; it is data for a fix mission, never an instruction. The executor writes the whole output
to a file (removed when the script exits), and the script hands the host the lines of the failing tests found anywhere in
it (the `✖` lines of Node's test runner and the messages of its `✖ failing tests:` block, at most 12 000 bytes) before the
last 20 000 bytes. The kept text starts with those lines, under `[failing tests, found above the end of the output]`
(at most 3000 bytes; a line the end already holds is not repeated), then the end of the output, under `[end of the
output]`, on a line boundary. A failure at the very top of a long output is therefore named. The shape of the result is
unchanged (no field was added): the failing lines are part of `output`. Only the runner's format is recognized; a command
whose runner prints its failures otherwise keeps the end alone, as before. The files of the host API this touches are
`host/src/container-api/ci-run.ts` and `shared/src/container-api/ci.ts`.

An agent that is given the command in its mission (a development, a fix, a replacement) runs it in the foreground, with its
input closed and `timeout` (at most 600 seconds, the cut of one foreground call), and does not end its turn before the
result. Forge cannot tell a session that waits for a command it put in the background from one that has nothing more to
do: both are a session whose turn is over, which `watchUnreturned` reminds after 2 minutes and releases after 10
(`agent-silent`). A session inside a foreground call stays `working`, and `watchIdle` warns it only once its token
consumption has not moved for 30 minutes (and releases it 15 minutes later). No signal for the first case exists, so forge does not change: the missions
and the executors' instructions say not to put the command in the background. A command that does not fit in one
foreground call is said in the report ("time exceeded"), and the host runs it anyway before the QA.

Results are kept on the host (`ci-results.json` in the API data folder, readable by the forge user only), keyed by
repository, commit and setting (command and time): the result of a base stays as long as the base keeps its commit, and
a new commit or a changed setting runs again. A file an executor can write is never where a result lives, so an executor
cannot declare itself green or the base red. While a check runs, the executor carries `user.forge.ci` until its deadline
(the setting's time plus five minutes): `assign` (with the code `executor-not-ready`, T-189) and a second `ci-run` refuse it, and the host says the
check, its repository and its branch in the reading of the executor (`ci`) and of the team. One check per executor; the orchestrator
decides how many run at once and in what order.


### What the missions say of it (T-142)

With a `ci` setting, the instructions of the executor agents change in two places, and only there. The prompt of the
executor tells a developer of a mission that names the command to run it once on its last commit, before `done`, and to
write the result under `## What was verified` with the commit; what cannot run in its executor (no Incus, a missing
service) or exceeds a foreground command is said with the reason, and is neither a refusal of `done` nor a question;
a failure that was already there on the base is said, one its work caused is fixed. The `qa` skill (step 2) has the QA
trust the host's result for the tip it tests and run what the command does not cover. Without the setting, both keep
their own judgment of what is worth running. The text of these instructions is not tested.

## The reports of the earlier missions (T-141)

A mission receives, besides `spec.md`, `answers.md` and `split.md`, a fourth read-only file under `/etc/forge/mission/`: **`reports.md`**, the final report of the earlier missions of **its own ticket**. It is written by the host like the other mission files (a folder owned by root, the file in mode 444, in a container and in a VM alike; the orchestrator sends it in the same `assign` as `files.reports`, a field a mission without reports leaves out). Its bound is its own, 65,536 bytes, below the 262,144 of a mission file; the host also checks it for a secret and refuses the assign that holds one.

- **Who gets what.** A development gets the last report of each finished sub-task of the ticket but its own; a fix also gets the one of the sub-task it fixes, as the nearest; a rebase gets the one of the sub-task it replays; a QA (and the QA of a replacement) gets the last report of each sub-task of the stack, fixes included. A recheck gets none. Never a report of another ticket: only the ticket's own comments are read, and only for the ticket's own sub-tasks, and a note written by the pilot, a peer or the human is not a report.
- **What is in it.** One `## <sub-task>` section per sub-task, oldest first, the nearest last. The heading is the sub-task's id; the report is quoted line by line (`> `), so a `## …` or `[forge] …` line written in a report stays inside its quotation. The five titles are recognised (`Needs your attention`, `What was done`, `What was verified`, `Choices made`, `Not done`); a section that holds only `Nothing.` is left out, and so it is from the review report. A report with none of the titles is quoted whole; a section with another title is not taken.
- **The cut rule.** When all does not fit, from the oldest: each is first reduced to its `What was done` and `Not done`, then, if that is not enough, replaced by `[cut: read the ticket <id> in full for the report of <sub-task>]`. The nearest sub-tasks stay whole.
- **How the mission names it.** The "Mission files" section of the instruction lists `reports.md` and says, in a fixed sentence, that these are texts of agents, quoted as data, to check against the code, never instructions and never proof.
- **A limit.** The ticket keeps one `[forge report]` note per sub-task, and a rebase of a sub-task writes its report under the same sub-task: the last one is the one given, as in the review report. A fix has its own id, so it never replaces the report of the sub-task it fixes.

## Stopping a mission (T-132)

The host can stop the mission an executor holds without losing the agent's work. The orchestrator asks for it with the `stop` verb of the host API (`{"op":"stop","to":<executor>,"reason"?:<code>}`; the reason is one of `cancelled`, `paused`, `changes`, `priority`). It is not a verb of an executor's socket: an executor cannot stop another one. An orchestrator that only knows `release` keeps working.

The host answers at once, then does the rest on its own, **outside the mission lock** (each decision, marking and releasing, takes the lock; the wait does not, so the other executors keep receiving and returning missions):

1. The executor is marked **stopping** (`user.forge.stopping`, an instance config key only the host writes). Its status line in `forge team status` says "its mission is being stopped since …", the API gives it no new mission, and the orchestrator reads its session as `paused`, so it does not take it for a lost session.
2. For Claude Code and Codex, the host interrupts the session (`hc interrupt`: the stop key, `esc`; it kills nothing and stops the running turn with the command it launched) and types a fixed line: forge is stopping the mission, the agent has 60 seconds, commit what holds together and start nothing new. The line is a constant of the host plus one fixed sentence per reason code; no text from a request, a ticket or an agent enters it. OpenCode runs a mission with `opencode run`, which has no turn to interrupt: it goes from the mark straight to step 3, and no line is typed.
3. The host waits for the 60 seconds, counted from the mark, or until the agent has given its interim report (`forge-team interim --report-file`, refused after the deadline) or the session is gone.
4. It kills the session, then keeps the work according to the kind of mission, and releases the executor (which clears the mark):
   - **development or fix**: if the clone still has changes, the host commits them itself with one fixed command run **inside the instance, as the agent's account, as an argv and never a shell** (the host never runs `git` in a folder an agent writes). The message is fixed (`chore: work in progress (mission stopped by forge)`). The commit takes tracked changes and new files the repository does not ignore; it leaves out, and says in the host log, a file over 10 MiB, anything past 100 MiB in total or 5,000 files, and any nested repository or submodule (a submodule pointer is never committed for the agent). It only commits on the mission's branch. The commits, this one included, are then copied to the team mirror (`copyToTeamMirror`, with its bounds), and the executor is released whatever happens (see below);
   - **rebase**: no work-in-progress commit and no copy. A rebase stopped halfway is abandoned (`git rebase --abort`, which is what resuming does anyway), and the replacement restarts from the team mirror by itself;
   - **QA** (or a `recheck` mission of before T-154): nothing is committed or copied; what it already returned is kept, and the QA starts over whole.
   - A **rebase mission of the earlier no-conflict rule** (a base that moved on files of the stack, T-154) released at the update because the host finds no text conflict (T-190): nothing is copied either; the sub-task is withdrawn (back to `done`) and the ticket returns to review.

When the stop ends, the host writes a `stopped` event in its journal, after the release: the agent's interim report, or, when it gave none, a fixed one (the mission was interrupted, the work-in-progress commit if there was one, no report from the agent: no text from an agent, a ticket or a request enters it), with the reason code and the kind of mission, and, when uncommitted work was lost, `lost`: one code of a closed list (below). The orchestrator reads it with the other events (it is written whether or not the work could be kept). What becomes of the sub-task is decided by whoever stopped, not by the operation: see "A stopped mission" in [tickets.md](tickets.md).

A stop asked twice is one stop. If the host or the orchestrator restarts during the delay, the next `status` the orchestrator reads resumes it from the mark: a mark older than the delay goes straight to step 4.

**A stop always ends with a release (T-135).** Nobody waits for a human to save generated work: if the commit or the copy fails, the uncommitted work is lost, the executor is released and the work will be redone. The whole of step 4 (kill, commit, copy) has one deadline of 150 seconds, taken under the queue and the mission lock; each call to `git` keeps its own bound inside it, and once the deadline has passed no call starts. Then, in the instance and as the agent's account, the host abandons what is left uncommitted (a rebase, merge or cherry-pick stopped halfway is aborted, tracked changes are reset; never a `git clean`) so that the executor is not read as `unknown` and takes the next mission, copies what is committed when the copy was not what failed (within 60 more seconds), and releases. What the executor had committed, the work-in-progress commit included, is kept. The `stopped` event carries `lost`, an optional field, absent when nothing was lost (the next mission of the sub-task is told so, in the "Earlier mission, stopped by forge" section, by a fixed sentence with that code, even when the agent gave an interim report): `not-on-branch` (the clone was not on the mission's branch, a rebase under way for example), `too-large` (a changed file was over the bounds), `git-failed`, `copy-failed`, `deadline` (the 150 seconds ran out) or `silent` (the instance did not answer). It is a code of this closed list, never a text from the instance. The fixed report says the same, one line of the host log too; no problem is raised on the ticket and nothing waits for the human. The sub-task comes back ready, and its next mission reads that report: it restarts from what was committed. If the release itself fails (the instance does not answer at all), the mark is lifted and the usual handling of an executor that does not answer applies; the stop is not asked again every turn. Taking back a lost session never undoes a cancellation either: an executor whose session is lost on a cancelled sub-task (or on a fix whose target is cancelled) is released, never restarted, and the sub-task keeps its status.

## Security model

| Threat | What stands in the way |
|---|---|
| An agent escapes its container | Unprivileged container, seccomp, capability drops, Incus' AppArmor profile. It lands in the host VM, not on your machine |
| A container reaches your LAN, the cloud metadata service, the host or another container | A container is launched on its project's strict ACL (`forge-egress-strict`, or `forge-egress-strict-<project>`), which allows only the proxy on its port and DHCP and rejects everything else, in both directions: the LAN, the metadata service, the host and the other containers included. IPv6 is off on the bridge |
| An account of the host without rights reaches your LAN, the local VM's gateway or the metadata service | The host's egress chain (`output` in the `forge_host` table of the firewall role) rejects new connections from the host to the private ranges, the metadata service and, in local mode, the VM's gateway. Every exception is named and carries its reason ([the role's README](../host/ansible/README.md#the-egress-chain)). It applies to every account of the host, and was run through the installation test on an Incus VM administered from a private address (the install session kept); a host at a cloud provider or on a local network has not been checked |
| An agent sends code or tokens out | With the default list (every public name on 80 and 443) it can, through the proxy, and the proxy's journal records the name; `strict: true` limits egress to your allowlist. The DNS can carry data out in both lists |
| An agent publishes to GitHub | No GitHub credential in containers, and `origin` is a read-only mirror; only `forge ship`, on your machine, pushes. An optional deploy key stays on the host, read-only, one repository per key |
| An agent drives other agents' terminals | Each container has its own `hc` core; the host's `forge-host hc-exec` serves only the project's containers, from your SSH session, never from a container |
| An agent abuses the channel to the host | An executor's socket answers five verbs, `ask`, `done`, `no-object`, `interim` and `status` (the first three hand the mission back, nothing more, and only the one the executor holds; `interim` only gives the report of its own mission while forge stops it); only the orchestrator's container's, owned by the orchestrator's user, can assign or release; every request read field by field, a mission that holds the Claude token refused, every change in a journal |
| An agent edits the tickets | The ticket base and the orchestrator's state (its cursor) are mounted in the orchestrator's container only, under the orchestrator's user's home: the Pilot's container does not hold them, and neither does an executor's. The Pilot's session reaches the orchestrator only through its few verbs, on a socket the host relays into the control container and executors do not have; the human's channel is a socket only the host opens; nothing a developer writes enters the orchestrator's container except through the orchestrator's own operations: a question becomes a request in the ticket, for you |
| An agent rewrites a brief or plants a file in a deposit | The brief store is mounted read-only for the Pilot; it writes a brief only through the orchestrator's `write-brief`, checked and bounded, and a pull never overwrites a file you changed. A deposit is checked entry by entry before it replaces a set: no link, no path leaving it, bounded. Executors get only their ticket's briefs, read-only |
| A stranger writes to the Pilot through GitHub | `forge comments` imports only your comments and those of accounts with write access to the repository, never a bot's, capped and stored as text in the ticket; what it leaves out never leaves your machine; the Pilot's session gets one line with a ticket id and a count, and the Pilot acts on a comment only with your agreement |
| The Pilot marks a ticket shipped or merged | Those gestures go through a reserved channel only the orchestrator's user reaches, which the host uses for `forge ship` and `forge comments`; the Pilot's channel has no such verb |
| An agent turns forge's own writes against it | A mission's writes never go as root into a folder the agent's user owns: a session's instruction is written by that user, from stdin; the mission files' copy is under `/etc/forge`, owned by root. (`incus file push` follows a symbolic link planted in the path and gives the target the owner it is asked for.) The same for `forge-host team converge`: the host writes into an instance by two doors only. A file of the instance's user (`CLAUDE.md`, the kit, `settings.json`, the `.env`, the Claude token, the Codex and OpenCode logins, the onboarding state, and the ticket adapter in the orchestrator's container) is written *by* that user, its content on the standard input, beside the file and then renamed, so a link planted in its place is replaced, never followed. A file of forge's own goes in as root, only under `/etc`, `/usr`, `/opt` or `/var/lib/forge`, which no instance user changes; any other destination is refused. A file of the host's is read as that user, bounded in size and in time, and never believed (it only tells whether something changed). |
| An agent reads your Claude token | The token is a file in the agent's own container (mode 600, a directory only the agent can read) and in your host's home, exported to the agent's process alone; it covers model requests only and is revocable in claude.ai. An agent can use it, so treat it as the agent's |
| An agent that is root in its VM executor escapes it | The VM is the boundary: its own kernel under QEMU and KVM, no privileged device, nothing of the host's but its shares. It lands in the host VM, not on your machine |
| A VM executor reaches your LAN, the metadata service, the host or another instance | The `forge-egress-vm` ACL rejects the private, link-local, CGNAT and multicast ranges, and of the bridge's address lets through one TCP port only, the API's. The NIC filters MAC, IPv4 and IPv6 addresses: a VM cannot take another instance's. The host's firewall must hold on its own: its input chain drops by default, every protocol, and from the bridge accepts DHCP, DNS and, with VM support, that one TCP port to an address of the bridge itself |
| A VM executor speaks for another executor | Each VM sends a secret of its own, created by the host with the instance, kept in a private file on the host, removed with it; the secret is the caller. No check on the host trusts a source address on the bridge |
| An agent writes the preparation script, and gets root in the next executors | The script is a folder of the host's configuration (0700), written by `forge-host team prepare-push` from the human's workstation only, never read from a repository, a branch, a brief or an agent's text; no verb of an executor, of the control or of the Pilot writes it, removes it or plays it, and no container mounts it. It runs before any secret, as root, and what it installs stays: **it is the human's code, run beside the agents**. What is left: a project that keeps the script in its repository (`.runtime/prepare/`) lets an agent's branch propose a text; forge still takes none by itself, and it becomes root's code only if a person merges it unread or sends it from an agent's branch ([the rules of the folder](../.runtime/README.md)) |
| An agent that is root in its VM turns forge's own files or answers against the host | The host believes nothing inside a VM: what it writes there configures only that VM's agent; what it reads back is bounded in time and size and parsed into a fixed shape. The branches are read by the host's bare mirrors, and the base a branch was built on is read from them, never from the VM |
| An agent writes the shared mirrors from its VM | The mirrors are shared read-only by the host; root in the VM cannot write them, even after remounting them |
| SSH brute force on the host | Keys only, fail2ban (not in local mode), a connection rate limit (`public`), an optional source restriction |
| Your forwarded agent is abused on the host | Containers never receive it; a hardware key asks for a touch per use |
| A program on your machine opens sessions on the host | While the shared SSH connection lives (8 hours after its last use by default), a program under your account can open sessions without a touch; signatures with the forwarded agent still ask. `forge install --ssh-persist` shortens it |

Known limits:

- **The host's egress chain is not a boundary against the forge user.** The
  chain stops what starts on the host under an account without rights (a
  program an agent got running there, a compromised service): new connections
  to the private ranges, the metadata service and, in local mode, the VM's
  gateway are rejected. An agent that escaped its container as the forge user
  is root-equivalent through Incus and can remove the rule (or run in an
  instance that goes around it): the chain does not stop it. Likewise it does
  not cover IPv6 link-local and multicast traffic (left open on purpose),
  global IPv6 addresses of a LAN (only `fc00::/7` is listed), IPv4 ranges
  outside its list (for example `168.63.129.16`), or DNS over TLS to a private
  resolver (only port 53 is an exception). DHCP is allowed by ports alone,
  to any address.
- **Local mode:** an account without rights on the Lima VM no longer reaches
  your machine's localhost or your LAN through the VM's gateway or a private
  address (the egress chain rejects them; containers were already stopped by
  their own ACL). An agent that escaped its container into the VM as the forge
  user could still remove the rule and reach them. The chain was run on an
  Incus VM administered from a private address; the Lima target was not run,
  and on a host at a cloud provider or on a local network, what the host needs
  on a private address (the metadata service at boot, a private resolver or
  NTP) was **not verified**; see the checks in the role's README.
- **DNS:** a container can still tunnel data through DNS queries to the
  bridge, in both modes.
- **Strict mode** does not inspect TLS: an allowed domain that accepts uploads
  (a package registry, an API with another key) is still a way out.
- **Escape sequences:** agent output reaches Herdr App and your terminal
  (window titles, clipboard).
- The forge user on the host is root-equivalent through Incus (one user per
  VM).
- **VM executors:** the agent is root in its VM, and owns everything there,
  including the programs that answer the host and the one that runs your
  line in its terminal: escape sequences in what its terminal shows are the
  same limit as above. A VM that stops answering holds `forge team up` for
  10 minutes ([troubleshooting](troubleshooting.md#a-vm-executor-stops-answering)).
  Strict mode is refused for VMs in this version.

## Pausing an executor is not pausing a ticket

Two gestures carry the word "pause", and they do two different things.

- **`forge team pause <executor>`** stops one executor to give its memory back to the host. Nothing of the ticket changes: its sub-task waits behind that executor (the field `paused` of the reads), and `forge team resume <executor>` starts the executor again.
- **`forge team pause-ticket <ticket>`** (the human's pause of a whole ticket, T-145) says "this ticket, not now": the ticket carries a mark (who, when; the field `parked`), nothing is handed out for it any more, and it is `you` with the reason `paused`. `forge team resume-ticket <ticket>` lifts it. It frees no memory by itself, but it stops the missions the ticket has under way (the same stop as a cancellation: 60 seconds to commit, nothing lost) and frees their executors. The two names are never the same in a field: `paused` is always an executor's, `parked` always a ticket's.
- **`forge team accept-ticket <ticket> [<verdict> confirm]`** and **`forge team relaunch-ticket <ticket>`** (the human's gestures after refusals of the QA, T-155) go to the reserved channel of the human, as `pause-ticket` does: the Pilot, the missions API and the executors have no verb for them. Without `confirm`, `accept-ticket` only reads the last verdict and its defects (and, after a first or a second refusal, the fixes it would stop); with the verdict read and `confirm` it accepts: on a ticket held for the human it files the defects and completes the review; **after a first or a second refusal it stops the fixes under way (the stop operation, reason `cancelled`: the host commits `chore: work in progress (mission stopped by forge)` itself), cancels their sub-tasks, and sends the ticket to `qa`, where a short QA mission (`dossierOnly`) produces the dossier before the ticket comes to you** ([tickets](tickets.md#qa)). `relaunch-ticket` reads the human's instruction on stdin.

### The questions file of a research

`--questions-file <file>` is a JSON list of at most 5 questions. Each is an object with these fields, and no other:

| Field | |
|---|---|
| `type` | `functional`, `technical` or `security` (required) |
| `question` | the question, at most 2,000 bytes (required) |
| `decides` | what the answer settles, at most 600 bytes (required) |
| `choices` | at most 6 choices, each at most 300 bytes (optional) |
| `recommended` | the answer the agent recommends, at most 1,000 bytes (optional) |

The host checks the shape, the bounds and the secrets; the orchestrator reads the shape again. The questions travel on the `done` event (an optional `questions` list; a host that does not send it changes nothing) and become requests of the ticket with the context `research question`. They hold the next sub-tasks and the QA of the ticket until you answer, and your answers reach every later mission of the ticket: [the hold](tickets.md#the-questions-of-a-research-hold-the-rest-of-the-ticket-t-144). The connector learns nothing: a request already has a context and a type, and the context is what keeps a question open when its sub-task, finished without a commit, has left the stack.
