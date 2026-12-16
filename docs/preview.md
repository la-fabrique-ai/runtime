# Previewing a ticket

A preview shows what the agents built, running, before you ship it: a product
owner clicks **Voir** in the console, or you type `forge preview T-24`, and
the app opens in a browser. The agents' code never runs on your machine: the
host runs it in the project's preview container, and your machine only
forwards its pages ([the design](superpowers/specs/2026-12-14-host-preview-design.md)).

## What runs where

- **On the host**, in `agent-preview`: one container per project, built at the
  first preview from the executors' image. It gets the executors' network
  rules (strict when they are) and environment file (`executors.env`), the
  repositories' mirrors read-only, and nothing else: no agent login, no git
  identity, no SSH agent, no way to call the host. Each preview starts from
  its clean snapshot, clones the commit it shows, runs, then stops. One
  preview runs at a time per project: a new one, of any ticket, stops the one
  before.
- **On your machine**: one listener per forwarded port, on `127.0.0.1` only,
  and a browser with a throwaway profile. Nothing of the project is installed
  or run.

## The launch list

The launch list says what to run. It is kept on the host (`launch.json`), so
it is written once and every machine of the team reads it. Write it with
`forge call launch.write`:

```bash
forge call launch.write --params-file launch.json
```

with a file such as:

```json
{
  "launch": {
    "setup": [
      { "name": "install", "run": "pnpm install --frozen-lockfile" }
    ],
    "services": [
      { "name": "Portail externe", "dir": "apps/front", "run": "pnpm dev", "url": "http://localhost:3000/" },
      { "name": "API", "dir": "apps/api", "run": "pnpm start", "ports": [4000] },
      { "name": "Mailpit", "run": "mailpit", "ports": [8025] }
    ]
  }
}
```

- **`setup`**: steps run one after the other, each to its end; one that fails
  stops the preview.
- **`services`**: run together, until the preview stops. A service with a page
  gives its `url`, with its port; `ports` adds other ports to forward (an API
  the page calls, a WebSocket, Mailpit's web page). A service with neither
  stays inside the container (a database, a queue, Mailpit's SMTP).
- **`dir`**: a folder of the repository (`.` for its root).
- **Limits**: at most four ports per service and eight in all, each from 1024
  to 65535, none twice. A port the list does not name is never forwarded.
- `forge call launch.read` prints it; `{"launch": null}` removes it, and
  **Voir** is then greyed.

The services read the environment file the executors read
(`project.executors.env`, see [the project](project.md)): put test values in
it, never a production key.

## Running it

- **The console**: **Voir** on a ticket waiting for your review. Its terminal
  opens over the console; the click is your yes.
- **By hand**: `forge preview T-24` asks first (`--yes` skips the question);
  `forge preview --main` shows the project's base branch.

The terminal first shows the commit it runs (`T-24 at 6c579b72a99f`), then
each step and each service, their lines prefixed by their name. Once every
page answers, it prints which port of your machine goes to which port of the
container, and the first page opens. Ctrl-C, or closing the terminal, stops
the services, the container, the forwarding and the browser.

## The ports

Your machine picks a free port for each forwarded port (never a fixed one, so
nothing of yours is in the way and two previews never collide), and the host
gives each step and service `FORGE_PREVIEW_URL_<port>`, the address the
browser sees for that container port: `FORGE_PREVIEW_URL_4000=http://localhost:52817`.
A page runs in your browser, so the address it calls must be that one, not
`localhost:4000`; a project reads it at build time (`VITE_API_URL=$FORGE_PREVIEW_URL_4000`
in its `dev` script, for example). Services reach each other inside the
container on their own ports.

Each browser connection goes to the container through its own SSH session,
on a connection apart from the console's. At most eight are open at once: one
more waits for one to close, 30 seconds at most, and the terminal says so
once. A connection silent for ten minutes is closed.

## The browser

The page opens in Chrome (or Chromium, Brave, Edge) with a new, empty profile
in a private temporary folder: no cookie, storage, cache, extension, sync,
keychain or permission of yours, and nothing of the console. A download stays
in that profile and asks first. When the preview stops, that browser closes
and its profile is deleted; one left by a preview that died is deleted by the
next. Without such a browser, the terminal gives the address to open in a
private window.

## Memory

The preview takes `preview.memory` (2 GiB by default) while it runs, on top
of the control container and the executors. When the host lacks it, the
terminal says how much the preview needs and how much the host has, and
proposes to pause an executor: the free ones first, then the one whose
session started last (`Pause agent-executor-3 for the preview (T-31.2 waits
for it)?`). A yes waits for that executor's rest, stops it without deleting
anything, and proposes the next one if the host is still short. When the
preview stops, the executors it paused resume one after the other, each with
its conversation. A no starts nothing. The control and the proxy are never
paused. `forge team pause` and `forge team resume` do the same by hand.

## What you saw is what you ship

The host notes on the ticket the commit it runs, before any step
(`[forge preview] T-24 at <commit>`). `forge ship` compares it with the stack
it is about to sign: when the top is another commit, when a sub-task below
moved since, or when nothing was previewed while the host has a launch list,
it says so and asks first. A preview of `--main` notes nothing.

## Known limits

- **A project of VM executors**: the preview stays a container. A project that
  needs root, a full Docker or Incus to run may not start there; the failing
  step says so.
- **Docker**: a project that starts its database or Mailpit with `docker
  compose` cannot, in a container of `agent-base`. The project's image carries
  the binaries instead (`mailpit`, `postgres`).
- **The network out**: the executors' rules, internet open except in strict
  mode ([executors](executors.md#strict-egress-mode)).
- **Your machine's other services**: the page's JavaScript runs on your
  machine and can call other services on its `localhost`, as any page you
  open can. A link to an app (`vscode://`) still asks before opening it.

## When something goes wrong

- **Voir is greyed**: the host has no launch list (`forge call launch.read`).
- **`the preview needs … and this host has …`**: answer yes to the pause, or
  free memory yourself, or lower `preview.memory`.
- **A page never answers**: the terminal shows the service's lines; a service
  that listens on another port than its `url` is the usual cause.
- **The page calls `localhost:<container port>`**: read `FORGE_PREVIEW_URL_<port>`
  (above).
- **An executor stays paused** after a preview that was killed:
  `forge team status` shows it `paused`; `forge team resume agent-executor-<n>`.
