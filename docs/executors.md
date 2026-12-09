# Executors, egress and the security model

## Executors and the host

Each container of the project gets a channel to the host: a Unix socket,
`/var/lib/forge/api.sock` in its container, in a directory of root. In an
executor only `aiuser` (the agent) can open it; in the control container only
the orchestrator's user, `forge-orch`, can, and the agent's own user cannot read
the orchestrator's state or the ticket base. The host side is `forge api
serve`, a systemd user service of the forge user that Ansible installs and
`forge-host team converge` restarts.

The orchestrator assigns, releases and reads the executors' state through it.
An executor has two verbs, through the command `forge-team`:

| Command | What it does |
|---|---|
| `forge-team done` | The mission is finished: the host checks that `agent/<sub-task>` has commits beyond its base, copies it to the agents' mirror and records it |
| `forge-team status` | The mission the executor holds, or none |

The host knows who calls by the socket the request arrived on, never by what
it says. Every request that changes something, accepted or refused with its
reason, is a line of `~/.local/share/agent-forge/api/journal.jsonl` (readable
by the forge user only), and so are `forge team assign` and `release`, under
the caller `human`. A mission that holds the Claude token is refused.

## Strict egress mode

By default a container reaches the internet, but not private, link-local,
CGNAT or multicast ranges (your LAN, the cloud metadata service, the host, the
other containers). Strict mode is per container: it reaches only the domains
on your allowlist, through a filtering proxy (`forge-proxy`) that
`forge-host setup` manages, and it fails closed: a program that ignores the proxy
reaches nothing.

- **The allowlist** is `~/.config/agent-forge/egress-allowlist` on the host,
  one domain per line (`example.com`, or `.example.com` for its subdomains
  too). `forge-host setup` creates it with Claude Code's own domains active and
  common ones (GitHub, npm, PyPI, Docker Hub) commented out, each with what
  it lets a hijacked agent do. Edit it, then run `forge-host setup` to apply it.
- `"strict": true` on `project.executors` makes the executors strict from
  their first boot.
- `forge-host egress <owner/repo> strict` or `open` switches a stopped container
  (`forge-host stop` first); `forge-host egress` alone shows it.
- `forge-host egress log` shows what was allowed and refused: use it to find the
  domain to add.
- Docker in a strict container pulls through the proxy; builds and containers
  get no proxy unless you pass `HTTPS_PROXY` to them.
- Strict mode needs Incus 7.0.2 or newer on the 7.0 LTS line, or 7.5.0 or
  newer. Zabbly's lts-7.0 channel, which the playbook installs from, has
  published 7.0.2 since October 2026, so a host provisioned now has it. On an
  older host, `forge-host setup` prints a notice and skips the strict objects, and
  a strict executor is refused:

  ```
  NOTICE: Incus 7.0.1 is too old for strict mode, which needs 7.0.2 or later on the 7.0 LTS line ...
  ```

  Re-run the playbook (see [Updating](updating.md#updating)) to upgrade Incus, then
  `forge-host setup`.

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

## Security model

| Threat | What stands in the way |
|---|---|
| An agent escapes its container | Unprivileged container, seccomp, capability drops, Incus' AppArmor profile. It lands in the host VM, not on your machine |
| A container reaches your LAN, the cloud metadata service, the host or another container | The `forge-egress` network ACL rejects private, link-local, CGNAT and multicast ranges; IPv6 is off on the bridge |
| An agent sends code or tokens out | Accepted in the default open mode. Strict mode limits egress to your allowlist |
| An agent publishes to GitHub | No GitHub credential in containers, and `origin` is a read-only mirror; only `forge ship`, on your machine, pushes. An optional deploy key stays on the host, read-only, one repository per key |
| An agent drives other agents' terminals | Each container has its own `hc` core; the host's `forge-host hc-exec` serves only the project's containers, from your SSH session, never from a container |
| An agent abuses the channel to the host | An executor's socket answers three verbs, `ask`, `done` and `status` (`ask` and `done` hand the mission back, nothing more); only the control container's, owned by the orchestrator's user, can assign or release; every request read field by field, a mission that holds the Claude token refused, every change in a journal |
| An agent edits the tickets | The ticket base and the orchestrator's state (its cursor) are mounted in the control container only, under the orchestrator's user's home, which the agent's user cannot enter. The Pilot's session reaches it only through the orchestrator's few verbs, on a local socket executors do not have; nothing a developer writes enters the control container: a question becomes a request in the ticket, for you |
| An agent rewrites a brief or plants a file in a deposit | The brief store is mounted read-only for the Pilot; it writes a brief only through the orchestrator's `write-brief`, checked and bounded, and a pull never overwrites a file you changed. A deposit is checked entry by entry before it replaces a set: no link, no path leaving it, bounded. Executors get only their ticket's briefs, read-only |
| A stranger writes to the Pilot through GitHub | `forge comments` imports only your comments and those of accounts with write access to the repository, never a bot's, capped and stored as text in the ticket; what it leaves out never leaves your machine; the Pilot's session gets one line with a ticket id and a count, and the Pilot acts on a comment only with your agreement |
| The Pilot marks a ticket shipped or merged | Those gestures go through a reserved channel only the orchestrator's user reaches, which the host uses for `forge ship` and `forge comments`; the Pilot's channel has no such verb |
| An agent turns forge's own writes against it | A mission's writes never go as root into a folder the agent's user owns: a session's instruction is written by that user, from stdin; the mission files' copy is under `/etc/forge`, owned by root. (`incus file push` follows a symbolic link planted in the path and gives the target the owner it is asked for.) Not yet for `forge-host team converge`, which still pushes `CLAUDE.md`, the kit, `settings.json` and the credentials as root into the agent's home: la-fabrique-ai/runtime#196. |
| An agent reads your Claude token | The token is a file in the agent's own container (mode 600, a directory only the agent can read) and in your host's home, exported to the agent's process alone; it covers model requests only and is revocable in claude.ai. An agent can use it, so treat it as the agent's |
| SSH brute force on the host | Keys only, fail2ban (not in local mode), a connection rate limit (`public`), an optional source restriction |
| Your forwarded agent is abused on the host | Containers never receive it; a hardware key asks for a touch per use |
| A program on your machine opens sessions on the host | While the shared SSH connection lives (8 hours after its last use by default), a program under your account can open sessions without a touch; signatures with the forwarded agent still ask. `forge install --ssh-persist` shortens it |

Known limits:

- **Local mode:** the Lima VM can reach your machine's localhost and your LAN
  (containers cannot). An agent that escaped its container into the VM could
  too.
- **DNS:** a container can still tunnel data through DNS queries to the
  bridge, in both modes.
- **Strict mode** does not inspect TLS: an allowed domain that accepts uploads
  (a package registry, an API with another key) is still a way out.
- **Escape sequences:** agent output reaches Herdr App and your terminal
  (window titles, clipboard).
- The forge user on the host is root-equivalent through Incus (one user per
  VM).
