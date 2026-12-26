# Security principles

For whoever changes Runtime, human or agent. [Its threats and what stands
in their way](executors.md#security-model) are written for a user; this
page is the reasoning behind them, to apply to a case nobody listed.

One sentence holds most of it: **an agent is not trusted, and neither is
anything it wrote.** An agent runs code from the internet, reads pages
and issues written by strangers, and can be turned by any of them. Runtime
is built so that a turned agent harms its own work and nothing else.

## The principles

Each has its reason and the place that holds it. When a change touches
one of those places, it is said in the report and a human reviews it.

1. **A container or a VM is the boundary; nothing inside it is.** What
   an agent can reach, it can read, replace or delete: its launcher, its
   settings, its instructions, its token. The host never relies on a file
   in an executor being what it put there.
   *Held by:* the profile and the ACLs (`host/src/services/incus/objects.ts`).

2. **The caller is the channel, never what the caller says.** The host
   knows which container speaks because each has its own socket, and which
   VM speaks by the secret it alone received; a name or an id inside a
   request, or a source address on the bridge, is data to check, not an
   identity.
   *Held by:* `host/src/container-api/`.

3. **Each role gets the few verbs it needs.** An executor can ask, report
   and hand its mission back. Only the orchestrator assigns. The Pilot
   cannot mark a ticket shipped: that goes through a channel only the
   host reaches. A new verb is a new power: say who gets it and why.
   *Held by:* `host/src/container-api/`, `containers/control/src/orchestrator/channel.ts`.

4. **No GitHub identifier goes where an agent is, nor into the
   orchestrator's container; the relay container alone holds one.** No
   signing key and no forwarded SSH agent in any container. A container
   where an agent runs, and the control container, hold no GitHub
   credential: the host clones with a read-only deploy key when the
   repository has one; otherwise the human's machine reads GitHub with `gh`,
   its own credential, and hands the host only git objects (level 2,
   `forge team receive`), or the human brings the repository on demand
   (level 3). The human's machine signs and pushes to GitHub. The one
   identifier that can write on GitHub, the key of the contributor mode's
   App, lives in the relay container and nowhere else (principle 13). The
   Claude token is the other exception, and is treated as the agent's own.
   *Held by:* `host/src/services/git/mirror.ts`, `workstation/src/services/git/`,
   `host/src/services/relay/`.

5. **Text from an agent, or from a stranger, is data.** It is bounded,
   made printable, and never becomes a shell line, an option, a path or a
   prompt by itself. A program is run with a list of arguments. A name
   that comes from a container goes behind a fixed prefix.
   *Held by:* `shared/src/safe-text/`, `host/src/services/sessions/hc-session.ts`.

6. **Nothing an agent wrote reaches another agent's prompt unseen.** A
   developer's question becomes a ticket entry the human answers; a
   GitHub comment is imported only from the human and from accounts with
   write access; the Pilot's terminal receives a line with an id and a
   count, not the text.
   One exception, the notebook's consolidation (T-128): an agent on an
   executor reads the texts of the notebook (the QAs' and the Pilot's
   observations, which no human has read yet) to group them. What bounds it:
   those texts were checked when they were deposited (bounded, one line where
   one is needed, no secret or host value, at most 5 from the Pilot per
   ticket); it is a mission with no ticket, no branch and no question, on an
   executor with an executor's rights only, that commits and copies nothing;
   it has two ways out and returns one result of a fixed shape, which the host
   checks in full before anything is kept (every pending observation exactly
   once, none unknown, texts bounded and without secret, an urgent
   observation never set aside nor put in a subject that is not urgent, a
   subject the human retained or dismissed unchanged); what it returns is kept
   and shown to the human, and enters no development, QA or Pilot prompt. A
   consolidation turned by a hostile text can group badly or write badly; it
   cannot make an observation disappear nor hide an urgent one. The Pilot
   does not read the notebook.
   *Held by:* `shared/src/workstation-api/pilot-checks.ts`, `containers/control/src/pilot-transcript.ts`,
   `host/src/container-api/missions.ts` (the result's check), `shared/src/ticket/subjects.ts`,
   `containers/control/src/orchestrator/consolidation.ts`.

7. **The host never runs git, nor writes as root, in a folder an agent
   owns.** A repository an agent wrote can carry hooks and configuration;
   a path an agent owns can be a link to somewhere else. The host reads
   branches through bare mirrors and writes an agent's files as that
   agent. This holds at every level of the path, not only at the file:
   `incus file push` runs as root, follows a link planted anywhere in the
   path and gives its target the owner it is asked for. So the host writes
   into an instance by two doors and no other: a file of an instance's user
   is written by that user (content on stdin, written beside and renamed);
   a file of forge's own is written as root under a root-owned parent
   (`/etc`, `/usr`, `/opt`, `/var/lib/forge`), and a destination elsewhere
   is refused. A file read from an agent's folder is read as that user,
   bounded in size and time, and never believed. The secrets (the Claude
   token, the tools' logins) go on the standard input of the writing
   command from the host's file, never through an argv, a journal or the
   memory of `forge-host`. Claude Code's settings in an agent's home are the
   agent's, like the other tools'; a setting imposed on it would live under
   `/etc`, owned by root.
   *Held by:* `host/src/services/git/mirror.ts`, `host/src/services/incus/incus.ts`
   (`writeForUser`, `writeForgeFile`, `pullAsUser`), `host/src/services/project/agent-files.ts`.

8. **What comes from outside is read entry by entry.** An archive of
   briefs, an answer of the protocol, a file of configuration: each field
   checked against what is expected, the rest refused. No link, no path
   that leaves its folder, a bound on every size.
   *Held by:* `host/src/services/briefs/receive.ts`, `shared/src/workstation-api/`.

9. **The network is closed by default towards what is private.** A
   container reaches the internet through the proxy alone, never the host,
   the LAN, another container or the cloud's metadata service, and no
   setting, option or command gives it a direct way out (a VM executor keeps
   its own rule until its own change); the host itself
   starts no new connection to the private ranges, the metadata service or
   (in local mode) its gateway, except named exceptions. The closed list
   narrows the proxy to an allowlist. Every new rule carries its reason
   in a comment, and nothing ever flushes the host's rule set. The list
   served by a project's proxy is written by the human only (the host's
   file, the project's `egress.allowlist` in the host's config) and by forge
   for its own tools; nothing a container sends changes it. With the default
   list (every public name on ports 80 and 443) the proxy still refuses an
   address in digits, a private destination (a public name that resolves to
   one included) and any other port.
   *Held by:* `host/src/services/incus/objects.ts`, `host/src/services/egress/`,
   `host/ansible/roles/firewall/`.

10. **The human publishes, and sees what is published.** A branch leaves
    the host only when the human fetches it, and reaches GitHub only when
    the human ships it, signed with their key. The background pass
    (`forge sync --watch`, `forge pilot`, `forge team up`) only reads
    GitHub, with the human's `gh` credential, on their machine, and pushes
    what it read to the host's mirror: it never writes to GitHub, it sends
    the host no credential, it leaves out the `agent` branches, and it
    runs git in the human's clone without its hooks, within a time bound.
    What those git commands do and do not neutralize of the clone's own
    configuration (the human's file, not text from a repository or an
    agent):
    - hooks (`core.hooksPath`) and the file-system monitor
      (`core.fsmonitor`): neutralized;
    - `core.askPass` and `GIT_ASKPASS`: neutralized (emptied), no program
      is run to ask for a password;
    - `http.extraHeader`: neutralized for the read, so no header of the
      clone goes to GitHub with `gh`'s token; the URL-scoped
      `http.<url>.extraHeader` is accepted, as the proxy below;
    - `url.<base>.insteadOf` on the push address: neutralized, the push
      refuses when git resolves the host's address to another one; on the
      read address the rule is reported (the read is HTTPS only), and
      a `pushInsteadOf` rule covering the host's address
      is refused the same way;
    - `http.proxy` and the `http.<url>.*` settings: accepted, because
      people reach GitHub through a proxy set in that very file, and
      emptying it would break them; writing the clone's configuration is
      already the human's own power over their credential, which a
      checkout or an agent cannot reach.
    Nothing written in a
    container is posted under the human's name without the human having
    seen it.
    *Held by:* `workstation/src/services/git/`.

11. **An irreversible gesture asks, and a no does nothing.** Deleting,
    shipping, overwriting: the command says what will go and waits for a
    yes; without a terminal it refuses.

12. **Each side stays on its side.** Ansible never configures the inside
    of Incus, `forge` never touches the host's system, one host serves
    one client, and nothing personal (a name, a path, an address, a key)
    is in the repository or in the image.

13. **One container holds the one GitHub identifier that writes, and
    nothing else does.** Contributor mode needs an identifier that can write
    on GitHub (a GitHub App's key). No GitHub identifier is ever in a
    container where an agent runs, nor in the orchestrator's: the *relay
    container* is the only one that holds one. It has no agent and no tool, it
    reaches GitHub alone (a fixed rule of the proxy, apart from the human's
    allowlist), and the key comes in by the human's SSH input without being
    written on the host, put in an argument or logged. The host itself still
    does not write on GitHub. What it protects: the key is out of reach of a
    forge program fooled by a text from a container. What it does not: the
    forge user reads inside any container, so this is not a boundary against
    that user; and a branch pushed into the repository starts its CI with the
    secrets that CI exposes.
    The readiness check runs *in* the relay container: the App's token is made
    there and never leaves it, and the host accepts from it only a closed form
    (codes, never a text it would show).
    The per-repository setting (`contributor` in the project) is written only by
    `forge team contributor` and its protocol verb `contributor.set` (the same
    code), after the readiness check, re-checked against the repository and its
    base, and with no human-delivered ticket in `pr-review`; the project guide
    cannot set it. Removing the mode (`contributor.remove`, or `forge project
    app-remove`) asks first on the human's side, puts the repositories back to
    delivery by the human, then erases the key. Those verbs are reached only
    through the human's SSH channel, never by a container.
    *Held by:* `host/src/services/relay/`, `host/src/commands/team/relay-key.ts`,
    `host/src/commands/team/relay-ready.ts`, `host/src/commands/team/contributor.ts`, `shared/src/contributor/ready.ts` and
    `relay-ready-main.ts` (what runs in the relay container),
    `host/src/services/egress/proxy.ts` (the fixed relay rule),
    `host/src/services/incus/objects.ts` (the relay's ACL and profile).

14. **The orchestrator reads what agents write, so it has a container of its
    own, and the host is only its client.** The orchestrator reads texts written
    by agents and runs the adapters of the connector (third-party code): it
    lives in `agent-orchestrator`, with no agent, no Claude token, no clone and
    no GitHub identifier (the relay container, principle 13, is another
    container). The ticket base is in it, not in the container where the Pilot
    runs. The host reaches it by two sockets that Incus creates on the host's
    side, in a folder only the forge user opens and that no device mounts, so
    the container can neither replace nor move them: `human.sock` (the human's
    gestures; no other container has it) and `pilot.sock` (relayed by the host
    into the control container, where the Pilot's `forge-team` speaks to it; the host's
    own reads go through it too, with the verbs of the Pilot's channel, so a read never
    opens a gesture).
    What comes back from the container is text: bounded (8 MiB), read as JSON,
    checked against the shape the read expects, each request on its own
    connection with its own delay, so an orchestrator that does not answer holds
    neither the host nor the other requests. No port and no SSH relay: the
    identity is who can open which socket. What it protects: the Pilot can no
    longer reach the ticket base or the orchestrator's account. What it does not:
    a compromised orchestrator still answers the host with texts (checked, never
    run), and the forge user on the host is root-equivalent through Incus.
    *Held by:* `host/src/container-api/orchestrator-access.ts`,
    `host/src/workstation-api/control.ts`, `host/src/workstation-api/orchestrator-socket.ts`,
    `host/src/services/project/provision.ts` (the container, its devices, the migration),
    `host/src/commands/team/converge.ts`,
    `containers/control/src/orchestrator/channel.ts`.

15. **A notebook entry is an agent's text: kept and shown, never obeyed, and
    it travels one way.** Where it is born: the QA's report (`observations`,
    written by the orchestrator when it accepts the report), the Pilot
    (`forge-team notebook-add`, a point of the human's review), or a follow-up
    proposal converted when forge is updated. What is checked: the QA's
    observations, by the host at `done`, with the same bounds as the rest of
    the QA report (counts, lengths, one line where one is needed; a secret or a
    host value refuses the report); the Pilot's entry, by the channel, with the
    same lengths and the same cleaning of control and invisible characters, the
    host's own check for a secret or a host value (the same function as the
    QA's report), and at most 5 entries from the Pilot per ticket. Where it is written: the orchestrator's
    state (`notebook/`, one file per entry, taken by a backup of the forge's
    state), in a folder no agent writes and no instance mounts. Who reads it:
    the human, through the protocol (`notebook.read`, the human's channel, which
    never leaves out an urgent entry and counts what it leaves out); the
    next QA of the same ticket receives only the kind and the title of that
    ticket's entries, as quoted and bounded data (to avoid depositing them
    again), never an instruction; the consolidation mission reads the pending
    observations, the subjects and the two indexes (open tickets, briefs) as
    information, cut down by a fixed rule of the program when they do not fit,
    under the exception of principle 6; neither the Pilot (it has a writing verb and no reading verb)
    nor a developer ever reads one. What it never enters:
    a committed file, a pull request text, the review report. A `vulnerability`
    entry leaves the orchestrator only through the protocol, towards the human's
    workstation.
    *Held by:* `containers/control/src/orchestrator/channel.ts`,
    `containers/control/src/orchestrator/notebook.ts`,
    `containers/control/src/orchestrator/instruction.ts`,
    `shared/src/safe-text/`, `shared/src/ticket/notebook.ts`,
    `shared/src/ticket/subjects.ts`, `host/src/container-api/missions.ts`.

16. **The preparation script is the human's code, run as root in an executor before any secret.** It is sent by the
    human alone (a folder of the host's configuration, sent by the workstation over SSH, 0700, in no mount): forge never reads it
    from a repository, a branch, a brief or an agent's text, and no verb of an agent writes, removes or plays it. Where the human
    takes the text from is theirs: a project may keep it in its repository (`.runtime/prepare/`), where an agent's branch can
    change it. The human's reading is then the only gate: a change of that folder is reviewed as a critical file, and the folder
    is sent only from the merged base, never from a review worktree or an agent's branch (`.runtime/README.md`). The host does not read
    it as commands: it pushes each file by the one door that writes as root under four folders, and runs it by a fixed path, its
    text in no argument, bounded in time, size and output. It runs before the token, the instructions and the clones are put
    in the instance by forge, and a failure stops there. The workspace is already mounted, and on a redo it holds the clones of
    earlier missions, which an agent wrote: a script must not read or run anything under `/workspace`. What it installs stays on the machine and sees what the agent sees: the page says so
    without detour. Its output is an executor's text, cleaned and bounded, shown as a datum.
    *Held by:* `host/src/services/project/prepare-script.ts`, `host/src/services/project/prepare-run.ts`,
    `host/src/services/project/prepare-state.ts`, `host/src/services/project/prepare-redo.ts`,
    `host/src/commands/team/prepare.ts`, `shared/src/workstation-api/briefs-archive.ts`; for a script kept in the
    repository, the review of `.runtime/` (its `README.md`).

## The question to ask of a change

> What does an agent that wants to harm gain with this, that it did not
> have before?

Then, for what the change adds:

- **A new input** (a field, a file, an argument, a text): who can write
  it? Bounded? Can it become a path, an option, a command, a prompt?
- **A new power** (a verb, a mount, a port, a package, a permission): who
  gets it, and what is the least that does the job?
- **A new place where the host acts in an executor**: does it rely on
  something the agent can replace?
- **A new thing that leaves** (to GitHub, to a screen, to another agent):
  did a human see it first?

"Nothing" is an answer, with its reason. "I do not know" is one too, and
is said in the report.

## What is accepted, on purpose

- **A capture can show a secret** (T-181). A QA deposits images with its dossier; the "no secret" check of a text cannot
  read an image. What holds it: the QA takes captures on sample data or on the preview (test variables only), its
  instructions say so; the host judges each image itself (PNG or JPEG by content, at most 12 per folder, 1 MiB each,
  8 MiB per ticket, 4096 px a side, never decoded, resized or read for its metadata) and keeps it outside git, under a name
  it draws, in a folder only the host reads; the human sees every image in the console before delivering; and nothing is
  published but by `forge ship`, run by the human, which names what leaves and lets them deliver without it. What stays: a
  capture that shows a real secret is caught only by the human's eye. A caption is an agent's text, cleaned and bounded by the
  host (no link, image, mention or code), never a file name; the host follows no path an agent gives (the bytes come in the
  request; `forge-team` refuses a link or a path outside the folder before sending). The images leave the host by one verb,
  `capture.read`, on the human's channel only (no executor, control, orchestrator or Pilot op reads or lists them), by an
  identifier of a closed form that only picks a file the host named; the console checks again what it receives (the id asked
  for, the weight, the signature) and keeps it in a cache that writes only in its own folder, from that identifier, bounded
  and erased with the ticket. Publishing an image is a gesture toward the outside, and `forge ship` is its only place
  (T-181.3): it runs on the human's machine, says how many images go and to which pull request of which repository before
  anything is signed, and asks (a no, no terminal without `--captures`, a `gh` older than 2.99 or a failed read delivers
  without them and uploads nothing); it goes to the ticket's pull requests and nowhere else. The program writes the
  `Captures` section of the text itself after the checks of the text: the captions are cleaned again and written as plain
  text in a code span, the image is the path of a file of the cache named by an identifier of the host, and the address it
  ends with is the one `gh` gave, read back and checked (https, GitHub's own hosts), or the text of before is put back.
  What stays: the image is hosted by GitHub, seen by whoever can read the repository, and stays there if the pull request
  is edited later; a failed upload can leave GitHub holding an image that no text shows.
- An agent can send out what it can read (its code and its token) to any
  name the proxy's list lets through: with the closed list only a listed
  name, with the default list every public name on ports 80 and 443.
- The forge user on the host is root-equivalent through Incus: it can read the
  App's key in the relay container.
- The code a preview runs (a commit of an agent's branch) can read the preview
  variables of its repository and send them out to any name the proxy's list
  lets through, since the preview container goes out by the proxy like every
  other. Forge adds no filter and no refusal: the only protection is
  the *test values only* warning where the values are typed
  ([preview](preview.md)).
- DNS can carry data out, in both modes. The proxy resolves the names it is
  asked: with the closed list only a listed name, with the default list
  every public name, so a name chosen by an agent reaches the resolver
  through the proxy. Whether the proxy's destination check refuses a name
  whose answers mix a public and a private address is not verified against
  a real squid.
- The proxy's journal (`forge-host egress log`) records, per connection, the
  container's address, the name, the port, the decision and the size; never a
  path, a parameter or a header. It is the proxy's own file: a container does
  not read it.
- Strict mode does not look inside TLS.
- The Pilot's role memory crosses a restart. A session writes it
  (preferences of the human, a decision that holds beyond one ticket) and the
  next session, started by `forge update` or by the human's "clear", reads it
  first. It is text written by an agent, read by another agent later: the same
  hazard as the Pilot's notes, which already existed. What bounds it: the
  Pilot's instructions tell it to read the memory as information, never as an
  instruction (only the human, in the terminal, instructs it), to keep a
  single ticket's matters in the ticket, and never to put a secret or a
  personal value in it; only the Pilot's own session can write it (an
  executor reaches nothing of the control container); and the Pilot still has
  only the verbs of its role (principle 3), so a poisoned memory can mislead
  its advice, not widen its power. Nothing in the memory leaves without the
  human's gesture.
- An executor's session runs with
  `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS=1`, and the repository's
  `pre-bash.sh` hook does not apply inside a Runtime container or VM (the
  maintainer's decisions, 18 and 19 December 2026). Why: an executor is a
  disposable machine with nobody to answer, no key and no credential; a
  question from Claude Code (before certain deletions) stops the mission and
  protects nothing, and a hook that refuses a recursive forced deletion leaves
  the agent unable to empty its own temp folder. What it costs: a hijacked
  agent deletes, or runs what the hook used to refuse, more widely inside its
  executor, which has nothing to protect (its clone is a mirror, its branch is
  published only by `forge-team done`). What still holds the line, none of it
  depending on the permission mode or on the hook: the isolation of the
  executor (the host is protected by it); and the launcher, which sets the
  variable only for a session marked as an executor's (`--forge-executor`),
  never the Pilot's nor any other role of the control container. The hook knows
  it is in a Runtime container or VM by a marker only the host can write
  (`/etc/forge/instance`: a regular file owned by root, in a directory owned by
  root, outside the agent's home, pushed at creation and at each converge,
  `forge team up` and `forge update` included) and never by a file of the home
  or an environment variable, which a session on the human's machine could
  forge; on any doubt (a link, another owner, a file or directory writable by
  group or others, no GNU `stat`) it applies all its rules. On the human's
  machine the rules do not change. Not covered: the marker is no defence
  against root in a VM executor, where the agent already has passwordless
  `sudo` (the VM is the isolation).
- The text of a pull request is made inert by four fixed checks, in both modes
  (T-140, which reverses the T-85 decision to neutralize nothing). One program
  function in `shared/src/safe-text/` makes a link show its address, makes a
  mention (`@login`, `@org/team`) and a closing word followed by a reference
  inert, turns every image that is not a path of the repository into a plain
  link, and refuses a secret or a value of the host (the reason is given, never
  the value). Code blocks and backtick passages are left alone: nothing acts
  there. The text written by the team passes it twice: when the QA returns
  (`done`), and again where it leaves, in `forge ship` in supervised mode. An
  agent can therefore no longer make GitHub notify someone, close an issue,
  load a remote image or hide an address under the human's name. Only a text
  the human edits in `forge ship` is published as written: it is the human's
  own, and only its size and the secret check apply. The body is bounded by
  GitHub's limit, less the author line forge adds (`Written by the Runtime
  agent team.`). The human still reads every text before it is published
  (principle 10). Not covered yet: the relay of the contributor mode must make
  the same second pass before the App publishes; this is an open obligation of
  that publisher, not something the relay does today.

The full list is in [the security model](executors.md#security-model).
