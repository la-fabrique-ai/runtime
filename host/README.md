# host

- **What it does:** provisions the host (Ansible) and runs on it: the `forge-host` CLI, the
  container API and the workstation API.
- **Where it runs:** on the host, the VM that holds Incus, as the forge user (never root:
  `forge-host` refuses to run as root). The playbooks run from the human's machine.
- **What it may import:** `shared/` and `node:*`, no exception (`tests/import-rule.test.ts`).
- **Critical files to review:**
  - `src/services/relay/`, `src/commands/team/relay-key.ts`, `src/commands/team/relay-ready.ts`, `src/services/relay/contributor.ts`, `src/commands/team/contributor.ts` — the relay container, the GitHub App's key and the readiness service pushed into it, the per-repository setting and the removal of the key (contributor mode).
  - `src/container-api/` — the whole folder. Includes `captures.ts` (T-181): the images a QA deposits, judged by their content, weight and size, kept outside git under a name the host draws.
  - `src/services/git/replay.ts`, `src/services/git/replay-check.ts` — the replay of a branch by the host and the check of a replacement mission.
  - `src/workstation-api/captures.ts` (T-181.2) — the only reading of the QA's images: the optional `captures` field of `ticket.read` and the verb `capture.read`, on the human's channel only, by an identifier of a closed form, never a path.
  - `src/workstation-api/control.ts`, `src/workstation-api/orchestrator-socket.ts`, `src/commands/team/converge.ts` — reaching the orchestrator by its sockets (and when the `incus exec` fallback is closed), and converging it.
  - `src/services/egress/` — the whole folder (strict mode).
  - `src/services/incus/objects.ts` — the objects setup owns: project, bridge, ACLs, profile, idmap.
  - `src/services/project/provision.ts` — creating the control and the executors: mounts, ACLs,
    sockets.
  - `ansible/roles/forge_users/tasks/host_certificate.yml` and `ansible/roles/hardening/` — the host's
    `HostCertificate` in sshd.
  - `src/services/project/agent-files.ts` — what forge puts into a container.
  - `src/services/incus/incus.ts` — the two doors by which the host writes into an instance (`writeForUser`, as the instance's user; `writeForgeFile`, as root, only under a root-owned parent), and the bounded reads.
  - `src/services/project/provision-parts.ts` — the Claude token and the tools' logins, written by `aiuser` from the host's file on stdin.
  - `src/services/project/prepare-script.ts`, `prepare-run.ts`, `prepare-state.ts`, `prepare-redo.ts`, `src/commands/team/prepare.ts` — the project's preparation script (T-169): its folder on the host (0700, written by the human's command only), how it is pushed and played as root before any secret, its closed state per executor, and « redo ».
  - `src/container-api/executor-aside.ts`, `src/services/project/executor-aside.ts` — the orchestrator's verb `aside` (T-183): marks an executor to be redone or out of service, and the exit check run in an executor before a mission; only the control socket has the verb.
  - `src/services/project/preview-env.ts` — the preview's environment values on the host (mode 600): only the human's protocol and the preview container read them.
  - `src/services/git/shipped-tips.ts`, `src/commands/team/shipped.ts`, `src/commands/team/shipped-tips.ts` — the last signed tip of each delivered branch (T-182): written only by the human's delivery, read only by the human's command; a second machine's `forge ship` replaces what GitHub holds when it is exactly that tip.
  - `src/services/project/update-lock.ts`, `src/commands/team/update-lock.ts` (T-241.2) — the small lock that says an update or an install is under way from a computer, with a bounded lease (2 h): a 0600 file in the host's data folder, taken and given back only by the human's command over SSH, never by a container, the Pilot or the orchestrator; its text (computer name, time) is data from a computer, never a key or a path. Announced by the capability `host.update-lock` and read in the optional `updateLock` field of `status`.
  - `src/workstation-api/ticket-workflow.ts`, `src/workstation-api/pilot-wake.ts`, `src/commands/internal/pilot-wake.ts` (T-248.1) — the gestures of the workstation API and the Pilot's wake after them. A gesture request that carries `answerFirst: true` (a strict boolean, capability `ticket.answer-first`) is answered as soon as the orchestrator has written it; the wake continues in a detached `forge-host pilot-wake` program (180 s, one wake per ticket, eight at once, slots in the API's data folder, no SSH environment kept), and the answer's `pilot` is `pending` or `not told`. Without the request, the wake stays in the write. The Pilot's queue of lines and its reminders catch an interrupted wake.
  - `src/services/project/studio-write.ts` — storing the Studio's token in a private file.
  - `src/services/git/mirror.ts` — the bare mirrors: never git in a folder an agent writes; what a push from the human's machine may write (`receivePackArgv`).
  - `src/services/git/replay.ts` — replays a branch on its base by a program, on the team mirror only (plumbing, no working tree): never a conflict resolved, never a signature.
  - `src/services/git/split-branch.ts` — the control-only verb `split` (T-154): moves the last N commits of a replayed branch to the branch of the sub-task of resolution the orchestrator created, only on the top of the stack, never over an existing branch.
  - `src/services/git/replay-check.ts` — at the end of a replacement mission, replays each commit of the earlier branch itself and compares trees with the agent's: only the files in conflict may differ, nothing but commits on top of the top of the stack enters (read only, no work tree). Says what it could not compare.
  - `src/services/git/stack-comparison.ts` — after a replacement, compares the stack before and after, commit by commit, on the team mirror (read only): the changed commits with their files, and the files the stack shares with what arrived on the base. Anything it cannot prove identical is changed; anything it cannot read is `unknown`.
  - `src/commands/team/receive.ts` — receives the human's machine's push into a level-2 origin mirror.
  - `src/services/briefs/receive.ts` — receiving an archive from outside, entry by entry.
  - `src/services/briefs/studio-files.ts` — writing a PDF or an image of Le Studio into a brief set: the path, the size, the type and the fingerprint, and only over a file it wrote itself.
  - `src/services/sessions/hc-session.ts` — driving a session through `incus exec`: an argv, never
    a shell.
  - `src/services/config/host-paths.ts` — resolving `~/`, following links, testing inclusion.
  - `src/commands/internal/hc-exec.ts` — Herdr App's transport, on the host's side.
  - `src/commands/internal/upload-pack.ts` — serves the human's machine's `git fetch`.
  - `ansible/roles/hardening/`, `ansible/roles/firewall/`, `ansible/roles/forge_users/`.

A change to a critical file is said in the report and needs a human review.

## What is here

- `ansible/`: the playbooks (`site.yml` for a host, `image.yml` for the image's build instance), their roles, the Lima
  template (`ansible/lima/`) and their tests. See [its README](ansible/README.md).
- `src/forge-host.ts`: the program, run through `forge-host` → `../shared/launcher.sh`; on the host,
  `/usr/local/bin/forge` leads there too.
  - `src/commands/runtime/`: `setup`, `image`, `egress`, `stop`, `delete`, `list`.
  - `src/commands/team/`: one file per verb of `forge team` (converge, status, assign, sync…).
  - `src/commands/internal/`: what forge, systemd or git call, never a human (`api serve`,
    `notify`, `hc-exec`, `upload-pack`).
  - `src/commands/pilot.ts`, `completion.ts`.
- `src/container-api/`: what the host offers the containers. One Unix socket per container; the
  caller is the socket. The verbs of a mission (`assign`, `release`, `status`, `events`, `stack`,
  `replace`, `ask`, `done`…). `replace` (the control container only) runs `src/services/git/replay.ts` on one branch. The host refuses it itself for a branch an executor holds and for a base other than the one the branch's record notes (`refuseReplace`, `missions.ts`).
  **One proof of "merged"** (T-220, `proveInBase` in `replay.ts`): a branch is merged into its base when its tip is an ancestor of it (with at least one commit of its own), or when merging the branch into an `origin/<b>` base leaves the base's tree unchanged (a merge commit, a squash, a rebase, a rewritten stack). The team's branch is proved against the origin mirror's base. It answers *merged*, *no*, or *not proven* with a closed reason (`mirror-stale` with the mirror's date, `no-common-ancestor`, `conflict`, `no-own-commit`, `no-start-base`, `over-limit`, `git-error`); not proven is never no. Reading (`check`) and the real replacement use the same answer: a branch it says merged is `no-object`, with no replay and no mission; a branch it does not prove keeps the replay. A branch with no commit of its own, or whose commits change nothing, is never merged. Git attributes are neutralised, nothing is written but objects.
  A `check` request that adds `proof: true` gets the three values as `no-object` (merged), `not-merged` (`teamAhead` says the origin mirror holds the branch with another tree) and `unproven` (`reason`, `detail`); without `proof` the answer keeps its old shape. The host announces the capability `replace.merged-proof` in its `status` answer and in `hello`; the orchestrator sends `proof` only after seeing it.
  **A merged pull request** (T-239, `provePullRequest` in `src/services/git/pr-merged.ts`): a `check` request with `pr: {base, merge, tip}` (the branch GitHub merged it into, the merge commit, the tip of its branch at the merge, as the workstation read them; the pull request number and the GitHub repository never reach the host) makes the host redo two checks in its mirrors, read only, every id validated (40 or 64 hex digits, branch names by the git ref rule) before the first git call. The answers: `pr-merged` (the merge commit is in `origin/<base>` of the origin mirror and the team tip is in the tip the pull request had; `leftover` says `count` and at most 10 short ids of the team commits beyond it, never their text: merged, with work not delivered), `pr-other-base` (merged into another branch than the base of the ticket: not said merged) and `unproven` with a closed reason (`merge-not-in-mirror` after one refresh of the origin mirror and one more reading, `pr-tip-not-in-mirror`, `over-limit`, `git-error`). `pr` needs a base `origin/<branch>` and goes with neither `proof` nor `linked`. `check` with `proof` and `linked: true` keeps the tree proof for a sub-task that has a pull request link not yet read: its "no" and its "conflict" are answered `unproven` with the reason `pr-not-read`. Both keys, and the answers they bring, are announced by the capability `replace.pr-merged` (status and `hello`); the orchestrator sends neither to a host without it, and reads the old form.
- `src/workstation-api/`: what the host offers the human's machine. `forge-host rpc` reads one
  request on stdin and writes one answer line (`--session`: several reads, one line each, closed by itself).
- `src/services/`: what the commands share, by what they talk to (`incus/`, `egress/`, `project/`,
  `config/`, `git/`, `briefs/`, `sessions/`).

## Whom it trusts

The human who reaches the host over SSH, and the release it runs from. Not the containers: an
agent's request comes through its own socket, and is checked as coming from that container.

## What crosses its boundary

- From the human's machine, over SSH: `forge-host rpc` (one request, one answer line; or a session of reads) and the host
  commands.
- To and from the containers: the container API's sockets; `incus exec` with an argv, never a
  shell; the files pushed into a container.
- From the human's machine, a push into the origin mirror of a level-2 repository (`forge team receive`): branches and tags only.
- To GitHub: the host clones and fetches with the human's forwarded SSH agent, or with a read-only
  deploy key that stays on the host. No credential ever goes into a container.
- Briefs: an archive from the human's machine, checked entry by entry.
- To the network: the firewall (nftables, table `inet forge_host`) and the Incus ACLs; in strict
  mode, the proxy container and its allowlist.

## Tests

`pnpm run test:unit`, `test:contract` and `test:bash` here, or at the root for every project. The
playbooks: `pnpm run test:ansible` and `ansible-lint host/ansible/` at the root, and
`ansible/tests/vm-test.sh` on a throwaway VM.
