# Security policy

## Supported versions

Only `main` (v2) is supported. v1 (LXD) is not maintained.

## Report a vulnerability

Use GitHub's private vulnerability reporting: open the repository's Security
tab and choose "Report a vulnerability" ([how it works](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).
Never report a vulnerability in a public issue or pull request.

Runtime is maintained by a small team on a best-effort basis. We aim to
acknowledge a report within 7 days.

## In scope

For example:

- escaping a forge container;
- bypassing the strict egress allowlist or the `forge-egress` ACL;
- reaching the forwarded SSH agent or the host from a container;
- the laptop commands (`forge fetch`, `forge ship`, `forge comments`) trusting
  data written by an agent, or by a stranger on GitHub;
- the reserved channel of the orchestrator reached by anyone but the
  orchestrator's user, or a ticket marked shipped or merged by the Pilot;
- a forced push that overwrites a commit someone else pushed, or touches a
  branch outside the ticket being shipped;
- weaknesses in the host playbook (`host/ansible/`).

See the "Security model" section of [docs/executors.md](docs/executors.md#security-model) for what the
design is meant to guarantee.

What the shipping of a ticket is meant to guarantee:

- **The reserved channel.** The orchestrator runs in its own container,
  `agent-orchestrator`, and serves a second socket, `human.sock`, mode 600 to
  the orchestrator's user, created under a restrictive umask. A `proxy` device
  in `bind=host` mode exposes it on the host, in a folder that only the forge
  user reads and that no device mounts, so no container can replace or move it;
  `forge-host rpc` connects to it directly, for the human's gestures from their
  machine. No other container has it: the Pilot's channel, `pilot.sock`, is
  relayed into the control container. Its verbs: `shipped` (a reviewed
  ticket's pull request links, then `pr-review`), `merged` (`pr-review` to
  `done`), `pr-states` (the merged pull requests), `peer-comments`, `answer`,
  `cancel` and `retry` (the orchestrator forgets its waits for a ticket: it
  changes no status, it only shortens a wait). The Pilot's channel has none of them, and the
  reserved one has none of the Pilot's.
- **The force push.** `forge ship` rewrites only a branch of the ticket it
  ships, with `--force-with-lease` on the exact commit the last ship of that
  clone pushed (recorded in the clone as `refs/forge/shipped/agent/<t>`), never
  a bare `--force`. Without that record, it shows the commits it would replace
  and asks.
- **Peer comments are text from outside.** `forge comments` imports a comment
  only when its author is the human (the account `gh` is logged in with) or an
  account with write access or more on the repository (its role on the
  repository, read from GitHub), and not a bot; the others are left out on the
  human's machine and never sent; each is capped at 16 KiB, checked field by
  field by the orchestrator, and stored as a comment of the ticket. The Pilot's
  session gets one line that holds a ticket id and a count, never a comment's
  text, an author or a URL; the Pilot acts on a comment only with the human's
  agreement.
- **The orchestrator's state stays the orchestrator's.** Its cursor lives in
  a host folder of the project (`~/.local/share/agent-forge/orchestrator/<project>`,
  the forge user's, mode 0700), mounted on `/var/lib/forge-orch/state` in
  `agent-orchestrator`, not in the control container. Inside, an ACL opens it to the orchestrator's user; the
  folder sits under that user's 0700 home, which the agents' user cannot
  enter, so the Pilot can neither read the cursor nor move it back to replay
  events. forge never chowns it: the host folder stays the forge user's. The
  cursor file is written readable by all (`0644`), so the forge user reads it
  on the host; in the container, only the orchestrator's user reaches it.
- **Briefs are the human's documents, checked at the door.** `forge briefs
  push` sends a folder as an archive on the SSH connection's standard input,
  never a path on a command line. The host reads the archive itself (no `tar`
  listing to interpret) and checks every entry before it replaces anything: a
  regular file or a folder only (a link, a device or a hard link refuses the
  deposit), a path that stays in the set, and the bounds (5,000 files, 25 MiB
  per file, 200 MiB per set, 400-byte paths of `[A-Za-z0-9._ -]`). The set is
  swapped in one move. The host alone writes the store: the control container
  (for the Pilot's user) and the orchestrator's container mount it read-only, so no file
  or link can be planted in it from a container. The Pilot writes a brief only
  through the orchestrator's `write-brief`, bounded to 1 MiB of Markdown,
  which the orchestrator asks the host to write through its API; the host
  checks it again, and its journal keeps the brief's path and size, never its
  text. `forge briefs pull` never overwrites a file the human changed, nor
  writes through a link of the human's folder. A brief is information for the agents, never an
  instruction for forge's code, which reads only paths and hashes.
- **Reading from the human's machine changes nothing.** `forge tickets`,
  `forge ticket` and `forge briefs show` run one host command over the human's
  SSH connection: the host reads the tickets through the Pilot's channel, as
  the Pilot's user (the way `forge team status` does), and reads the brief
  store itself, without following a link. An answer (`request.answer`) is the one write: it
  goes through the orchestrator's reserved channel (`answer`), which the
  Pilot's user cannot reach, the answer on standard input, never in an argv.
- **Briefs enter the execution containers**, as the mission files do: the
  ticket's own brief files only, copied by the host from its store (nothing of
  a brief travels through an API request), owned by root and read-only under
  `/etc/forge/mission/briefs/`, at most 50 MiB per mission.
- **A ticket adapter is third-party code with a credential.** With
  `project.tickets.adapter`, an executable the human chose runs in the
  orchestrator's container as the orchestrator's user, at every operation on the
  tickets, with the ticket manager's credential (its file, mode 600, passed by
  `FORGE_ADAPTER_CREDENTIAL_FILE`). It reads and writes every ticket the
  orchestrator can, and reaches the network as that container does. The
  agents' user can neither read nor run it. Choose it as you would any code you
  give that credential to; whoever may write in the ticket manager is the
  adapter's business (decision 24).
- **A deploy key is a GitHub credential on the host**, optional
  (`project.repositories.<name>.deployKey`): read-only, one repository per
  key, a file of the forge user of mode 600, which `forge team converge`
  checks without following a link and never reads. With it, the host fetches
  that repository's origin mirror with that key alone: none of the forge
  user's ssh config (`-F /dev/null`, so none of its `IdentityFile` entries),
  `IdentitiesOnly`, no agent (`IdentityAgent=none`, `SSH_AUTH_SOCK` removed),
  GitHub's host key checked against the forge user's `~/.ssh/known_hosts`
  (where the playbook writes it; `StrictHostKeyChecking=yes`), from the address
  the config declares, with time limits (`ConnectTimeout`, `ServerAliveInterval`,
  and 120 s for a `refresh` fetch). It never enters a container, and no command
  prints it. The host still cannot push.
- **The project is written from the human's machine.** `forge project`
  sends the project to `forge team project-write` on the host's standard
  input, over the human's SSH connection: no new power, since that human has a
  shell on the host. The host validates the whole configuration as forge reads
  it before it replaces anything, writes it by a temporary file and a rename,
  keeps the old one as `config.json.before`, and keeps every key the guide does
  not change. Its replies (`project-read`, `project-write`) never carry a
  key's path, nor any value of the keys they keep. Every name read back from
  the host is checked on the human's machine before it is shown or used.
- **A deploy key can be created on the host**, after the human chose it in
  `forge project`: `ssh-keygen` there (ed25519, no passphrase), a file of the
  forge user of mode 600 under its configuration folder, `deploy-keys/<name>`
  (a name the configuration accepts, checked before it enters a path). Only
  its public half comes back (in `project-read` too, until the repository
  reads), for the human to add read-only on GitHub; a key file already there
  is kept. The guide shows the `ssh-keygen` command in its summary, before the
  write is asked. A refusal names a key by its repository, never by its path.
- **Nothing is installed without a yes.** `forge init` offers to install
  what Homebrew can, in one question that shows the whole command, and runs it
  only after a yes; it never runs anything that needs `sudo` (it prints it).
  It creates no repository and pushes nothing: a missing or empty repository
  is said, with the commands for the human to run. A `git clone` of a working
  clone, a VM resized, a deploy key created: each after a yes that says what
  it does.
- **`base` answers the orchestrator's container** with a repository's base branch
  and whether the host's origin mirror has a branch: a read of the mirror,
  for declared repositories only, nothing written.
- **`refresh` lets the orchestrator's container make the host fetch**: an API verb
  of that container's socket only, with no field. The host fetches only the
  declared repositories that have a deploy key, only from their declared
  address, at most every five minutes each.
- **`pr-states` changes a status**, so it goes through the reserved channel,
  like `shipped` and `merged`: the merged sub-tasks of a ticket (each an
  implementation sub-task with a pull request), kept in an orchestrator
  comment; every pull request merged, the ticket is `done`. `forge sync`
  reads them with the human's `gh`, on their machine.
- **The spec leaves the ticket base** for the repository when a repository of
  the project has a `specDir`: `forge ship` commits it, signed, on top of the
  stack, so it ends up in the pull request and on GitHub.

## Out of scope

- Vulnerabilities in Incus, Claude Code, herdr, Docker or Ubuntu themselves:
  report them upstream.
- `containers/common/pre-bash.sh` is a guardrail against an agent's mistakes, for the
  sessions of the development machine only (this repository's
  `.claude/settings.json`); containers do not run it. It is not a security
  boundary, so getting past it alone is not a vulnerability.
- What an agent can do inside its own container by design.
