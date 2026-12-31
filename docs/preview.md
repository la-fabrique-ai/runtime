# Previewing a ticket

A preview shows what the agents built, running, before you ship it: a product
owner clicks **Voir** in the console, or you type `forge preview T-24`, and
the app opens in a browser. The agents' code never runs on your machine: the
host runs it in the project's preview container, and your machine only
forwards its pages ([the design](superpowers/specs/2026-12-14-host-preview-design.md)).

## What runs where

- **On the host**, in `agent-preview`: one container per project, built at the
  first preview from the executors' image. It gets the executors' network
  rule (the proxy and DHCP only), the
  repositories' mirrors read-only, and nothing else: no agent login, no git
  identity, no SSH agent, no way to call the host. Each preview starts from
  its clean snapshot, clones the commit it shows, runs, then stops. One
  preview runs at a time on the host: while one runs, another is refused
  (`a preview already runs on this host`), and a second `forge preview` of the
  same host from the same machine is refused too; stop the first one, then
  start the other.
- **On your machine**: one listener per forwarded port, on `127.0.0.1` only,
  and a browser with a throwaway profile. Nothing of the project is installed
  or run.

## The launch list

Each repository has a launch list, which says what to run for a ticket of that repository; a repository without one is not previewed. It is kept on the host (`launch.json`), so
it is written once and every machine of the team reads it. Write it in the
console, in the **Prévisualisation** tab of the project's **Paramètres** page ([the console](console.md#project-settings)),
or with `forge call launch.write`:

```bash
forge call launch.write --params-file launch.json
```

with a file such as:

```json
{
  "repository": "web",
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
- `forge call launch.read` (with `{"repository": "web"}`) prints it; `{"launch": null}` removes it, and
  **Voir** is then greyed.

The preview no longer reads `project.executors.env` (see [the project](project.md)):
the variables of a repository's preview are kept apart, with that repository
([below](#the-environment-of-a-repository)).

## The environment of a repository

An application reads its variables from `.env` files at precise places of its
repository. Each repository of the project has its own, in the
**Prévisualisation** tab of **Paramètres** ([the console](console.md#project-settings)),
or with `forge call preview-env.write`:

- **Files**: each has a location in the repository (`apps/api/.env`,
  `apps/front/.env.local`) and its variables, typed one by one (a name, a value;
  add, change, remove a line) or filled at once by pasting the content of a
  `.env`.
- **Variables without a file**: exported to every step and service of that
  repository.
- **Addresses**: a value may cite `${FORGE_PREVIEW_URL_<port>}`
  (`API_URL=${FORGE_PREVIEW_URL_4000}`), which the host replaces at each launch
  by the address the browser sees for that port. Nothing else is read: no
  `$(…)`, no other `$VAR`; a port the launch list does not forward stays as
  written.
- **Test values only.** The code the agents wrote runs in the preview and reads
  these files: never a production key or a real secret (forge cannot check it,
  and says so where the values are typed). The values are shown on screen, for
  you to read and correct.
- **What this does not protect.** By design, the previewed code (a commit of an
  agent's branch) can read every value of its repository, in the files and in
  its environment, and send them out whenever the preview container's network
  can reach the destination (the default list, every public name through the
  proxy, or a closed list that lets it through). Forge adds no filter and no refusal: the only protection is the
  *test values only* warning, shown where the values are typed (the console's
  Prévisualisation tab) and here. A value that would harm if it left is
  not a test value.
- **Where they live.** On the host, in `preview-env.json` (mode 600, in the
  configuration folder, which no container mounts). Only the human's protocol
  (`preview-env.read`, `preview-env.write`) and a launch read them: never an
  executor, the control container or the Pilot. At a launch they reach the
  preview container on standard input, never an argument, and forge never
  prints a value in the terminal or its log.
- **Where they are written.** Before the steps, in the preview's copy of the
  repository, by a script of the container run as the agent's user. The
  location must stay inside the clone: no `..`, no `.git`, no empty segment, no
  symbolic link on the way or at the file (even one the repository contains),
  or the launch stops before anything runs. The repository itself, its mirrors
  and the executors' clones are never touched. A file the repository already has
  at that location is replaced by the one from the settings, and the terminal
  says so.
- **Git must ignore the file.** After writing, the host runs `git check-ignore`
  on the previewed commit (it reads the `.gitignore` files of the tree and runs
  nothing of the repository). A location git does not ignore is a **warning at
  every launch, never a refusal**, in the terminal and on the settings screen,
  with the line to add to the `.gitignore` (a ticket does it, not forge).

- **A repository that left the project.** Its values stay in `preview-env.json`
  until you remove them: `forge preview forget <repository>` says how many files
  and variables go, asks for a yes, and removes only that repository's entry
  (a no removes nothing; a repository still in the project is refused).
- **A malformed list or entry.** A launch list (or a variables entry) that is
  not valid refuses its own repository only: the others are read, previewed and
  edited as before, and writing one never repairs or erases another.

## Running it

- **The console**: **Voir** on a ticket waiting for your review. Its terminal
  opens over the console; the click is your yes. **Lancer main** on the project's
  page runs the base branch of its first repository. With the `autoPreview`
  setting (settings.json), the preview of main starts when the console opens,
  and **Voir** starts when a ticket reaches Validation.
- **By hand**: `forge preview T-24` asks first (`--yes` skips the question).
  `forge preview --main` previews the project's first repository at its base
  branch (`origin/<base>`), noted on no ticket.
- **One at a time.** A host runs one preview (its lock), and this machine one
  per host. The console asks before replacing: **Voir** or **Lancer main** while
  another preview runs on the same host shows « Une preview tourne déjà (T-24).
  L'arrêter et lancer main ? » — a yes ends that preview's terminal and starts
  the new one once the old run has released the host's lock (a run on its way
  out is marked *stopping* and waited for, up to a minute, instead of being
  refused over); a no starts nothing. By hand, a second `forge preview` on the
  same host is still refused, with the line that says how to stop the first.
  While a preview lives, the project page's header shows a chip next to
  **Lancer main** (« Aperçu en cours : T-24 », or `main` for the base branch's);
  a click reopens its terminal, and **Arrêter** asks (« Arrêter l'aperçu de
  T-24 ? ») before ending it — a yes ends the terminal and waits for its
  process, a no ends nothing. The chip knows only the previews this console
  started.

The terminal first shows the repository, the ticket and the commit it runs (`web: T-24 at 6c579b72a99f`), then
each step and each service, their lines prefixed by their name. Once every
page answers, it prints which port of your machine goes to which port of the
container, and the first page opens. Ctrl-C, or closing the terminal, stops
the services, the container, the forwarding and the browser, at any step,
the preparation included. A step of the launch list has 30 minutes at most.
A preview with no browser connection for 30 minutes stops by itself.

## The ports

Your machine picks a free port for each forwarded port (never a fixed one, so
nothing of yours is in the way and two previews never collide), and the host
gives each step and service `FORGE_PREVIEW_URL_<port>`, the address the
browser sees for that container port: `FORGE_PREVIEW_URL_4000=http://127.0.0.1:52817`.
A page runs in your browser, so the address it calls must be that one, not
`localhost:4000`; a project reads it at build time (`VITE_API_URL=$FORGE_PREVIEW_URL_4000`
in its `dev` script, for example). Services reach each other inside the
container on their own ports.

Each browser connection goes to the container through its own SSH session,
on a connection apart from the console's, once the run's connection is
authenticated (one touch of your key for the whole preview). It ignores any
port forwarding written for the host's alias in your SSH config. At most eight are open at once: one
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

A preview left open keeps those executors stopped, and their missions wait.
After two hours, `forge team status` and `forge tickets` list a problem for each
such pause, with the mission that waits. The host never resumes it by force while
the preview runs: stop the preview, or `forge team resume agent-executor-<n>`.
If you run `forge team pause` on an executor the preview paused or is waiting to pause, the pause becomes yours: the
preview's end leaves it stopped, and the command says so. A pause mark that waits for an hour without the executor
stopping (a Ctrl-C left it) is listed in the host's alerts too, with its age.
Anything else that acts on executors (a restart, a removal) must leave an executor
that carries a pause mark, stopped or still waiting to stop, alone: only the resume
and the end of its owner may start it again.

## What you saw is what you ship

Once its pages answer, the host notes on the ticket the commit it runs, with
its repository (`[forge preview] T-24 at <commit> in web`), once per commit: a
preview whose steps fail, or whose page never answers, counts as not seen.
`forge ship`, in a clone of one repository, compares the note of that
repository with the stack it is about to sign: when the top is another commit,
when a sub-task below moved since, or when nothing was previewed while the
host has a launch list, it says so and asks first. A ticket that touches
several repositories previews the first one's stack, with the launch list of that
repository.

## Known limits

- **A project of VM executors**: the preview stays a container. A project that
  needs root, a full Docker or Incus to run may not start there; the failing
  step says so.
- **Docker**: a project that starts its database or Mailpit with `docker
  compose` cannot, in a container of `agent-base`. The project's image carries
  the binaries instead (`mailpit`, `postgres`).
- **The network out**: the executors' rule, only through the proxy, with the
  project's list ([executors](executors.md#strict-egress-mode)).
- **Your machine's other services**: the page's JavaScript runs on your
  machine and can call other services on its `localhost`, as any page you
  open can. A link to an app (`vscode://`) still asks before opening it.

## Checking the browser's isolation

[`docs/assets/preview-isolation-test.html`](assets/preview-isolation-test.html)
tries, from a page, what a page served by a preview must not reach: an
object of an app in `window`, a parent or opener window, storage left by an
earlier preview, a permission granted in advance, a file of your machine. To
run it, add the file to a test repository and a service that serves it
(`{ "name": "Isolation", "run": "python3 -m http.server 8090", "url":
"http://localhost:8090/preview-isolation-test.html" }`), preview that
repository twice in a row: every line must read PASS. `?ports=5173,3000`
also tries those ports of your machine, for information (an accepted risk,
above).

## When something goes wrong

- **A variable is missing in the app**: the terminal says how many files and
  variables the settings gave, never their values; check the location (relative
  to the repository's root) and whether it says a file of the repository was
  replaced.
- **Voir is greyed**: the ticket's repository has no launch list (`echo '{"repository":"web"}' | forge call launch.read --params-file -`); a preview of a repository without one is refused.
- **`the preview needs … and this host has …`**: answer yes to the pause, or
  free memory yourself, or lower `preview.memory`.
- **A page never answers**: the terminal shows the service's lines; a service
  that listens on another port than its `url` is the usual cause.
- **The page calls `localhost:<container port>`**: read `FORGE_PREVIEW_URL_<port>`
  (above).
- **`a preview already runs`**: stop the other one (Ctrl-C in its terminal,
  or close its Voir window); a lock left by a preview that died is taken over.
- **An executor stays paused** after a preview that was killed: the host
  resumes it on its own within a minute (or when the next preview starts, or
  when its service starts). `forge team status` shows each pause, its owner
  and its date; one that says `by the human` is yours, and waits for
  `forge team resume agent-executor-<n>`.
