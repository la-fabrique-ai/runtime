# host

What runs on the host: the VM that holds Incus. Ansible provisions it; `forge-host` runs on it.

## What it does

- `ansible/`: the playbooks (`site.yml` for a host, `contributor.yml` for the contributor's dev VM,
  `relay.yml` for the relay, `image.yml` for the image's build instance), their roles, the Lima
  template (`ansible/lima/`) and their tests. See [its README](ansible/README.md).
- `forge-host` (`src/forge-host.ts`, run through `forge-host` → `../shared/launcher.sh`; on the
  host `/usr/local/bin/forge` leads there too): the host's commands.
  - `src/commands/runtime/`: `setup`, `image`, `egress`, `stop`, `delete`, `list`.
  - `src/commands/team/`: one file per verb of `forge team` (converge, status, assign, sync…).
  - `src/commands/internal/`: what forge, systemd or git call, never a human (`api serve`,
    `notify`, `hc-exec`, `upload-pack`).
  - `src/commands/pilot.ts`, `completion.ts`.
- `src/container-api/`: what the host offers the containers. One Unix socket per container; the
  caller is the socket. Internal: the verbs of a mission (`assign`, `release`, `status`, `events`,
  `stack`, `ask`, `done`…).
- `src/workstation-api/`: what the host offers the human's machine. `forge-host rpc` reads one
  request on stdin and writes one answer line.
- `src/services/`: what the commands share, by what they talk to (`incus/`, `egress/`, `project/`,
  `config/`, `git/`, `briefs/`, `sessions/`).

## Where it runs, and whom it trusts

On the host, as the forge user (never root: `forge-host` refuses to run as root). It trusts the
human who reaches it over SSH, and the repository's release it runs from. It does not trust the
containers: an agent's request comes through its own socket, and is checked as coming from that
container.

## What crosses its boundary

- From the human's machine, over SSH: `forge-host rpc` (one request, one answer line) and the host
  commands.
- To and from the containers: the container API's sockets; `incus exec` with an argv, never a
  shell; files pushed into a container (`incus file push`).
- To GitHub: the host clones and fetches with the human's forwarded SSH agent, or with a read-only
  deploy key that stays on the host. No credential ever goes into a container.
- Briefs: an archive from the human's machine, checked entry by entry.
- To the network: the firewall (nftables, table `inet forge_host`) and the Incus ACLs; in strict
  mode, the proxy container and its allowlist.

## Imports

`shared/` only (and `node:*`), with one exception (design §7.4): `src/forge-host.ts` loads the
relay's command from `contributor/` when `forge relay` is typed, and says where it runs when the
host has no `contributor/`.

## Critical files

A change to one of these needs a human review, and the report says so.

- `src/container-api/` — the whole folder.
- `src/services/egress/` — the whole folder (strict mode).
- `src/services/incus/objects.ts` — the objects setup owns: project, bridge, ACLs, profile, idmap.
- `src/services/project/provision.ts` — creating the control and the executors: mounts, ACLs, sockets.
- `src/services/project/agent-files.ts` — what forge puts into a container.
- `src/services/project/studio-write.ts` — storing the Studio's token in a private file.
- `src/services/git/mirror.ts` — the bare mirrors: never git in a folder an agent writes.
- `src/services/briefs/receive.ts` — receiving an archive from outside, entry by entry.
- `src/services/sessions/hc-session.ts` — driving a session through `incus exec`: an argv, never a shell.
- `src/services/config/host-paths.ts` — resolving `~/`, following links, testing inclusion.
- `src/commands/internal/hc-exec.ts` — Herdr App's transport, on the host's side.
- `src/commands/internal/upload-pack.ts` — serves the human's machine's `git fetch`.
- `ansible/roles/hardening/`, `ansible/roles/firewall/`, `ansible/roles/forge_users/`.

## Tests

`pnpm run test:unit`, `test:contract` and `test:bash` here, or at the root for every project.
The playbook: `pnpm run test:ansible` and `ansible-lint host/ansible/` at the root, and
`ansible/tests/vm-test.sh` on a throwaway VM.
