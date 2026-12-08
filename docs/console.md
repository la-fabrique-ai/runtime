# The console

The console is a Herdr App screen for following a forge ticket from the
original request to its pull requests. The ticket lives on the host. The
console reads it through the forge CLI on your machine.

## Install and open the console

Start with Node.js 24 or newer, an installed forge host and Herdr App on
your Mac. `forge init` sets the console up at its end, after a yes, and opens
it: a separate Herdr App installation, `~/.mc1` by default, with a copy of
your `Herdr.app`, an `env.sh` that sets `HERDR_APP_HOME` to its `home`
folder, and a regular file named `.mission-control` in that home, which
identifies the separate installation (the installer writes nowhere else). Your
own Herdr App is never touched. To come back to it later, after closing
everything, run `forge start`: it starts the VM, the team and the Pilot when
they are not running, syncs Le Studio when the project has a bridge, then opens
the console. To open only the console, from
the root of this checkout:

```sh
./herdr/console/launch.sh
```

For another location, export `CONSOLE_INSTALL` before running `forge init`
or the launcher.

While the console it starts is open, the launcher runs `forge sync --watch 1`
in the background for each host that `forge hosts` lists, a pass a minute. A
pull request merged on GitHub then moves its ticket within a minute, without a
manual `forge sync`. Each
sync uses the launcher's SSH agent, writes to `sync-<host>.log` in the
installation, and stops when the app closes. A console that was already open
starts no sync.

At each start, the launcher runs the installer (`herdr/console/install.ts`)
first, so the screens follow this checkout. The installer strips the
TypeScript from the screen and its terminal bar. It writes `main.js` and
`mod.json` into each of `mods/console/` and `mods/console-bar/` under the app
home. It also writes `layouts/console.json`, whose theme is set (dark,
whatever the system's appearance), and points to `herdr/console/engine.sh` in
this checkout: keep the checkout in place. It then makes `console` the layout
Herdr opens on (`layout` in the home's `shared.json`, the other keys kept) and
asks the console to open on the Pilot's page (`console.start`, cleared once the
Pilot's terminal is known): until then the page says it is opening the Pilot,
and gives the Issues back after 30 seconds without its terminal. When the
console is already open, the launcher tells it through its socket instead
(`layout.switch`, then the command `console.pilot`), since the running app
writes its own state over the installer's. The standard `forge install` command installs the
forge status bar.

## Settings and hosts

The engine reads `~/.config/agent-forge/console/settings.json` on your
machine. All settings are optional. Set `FORGE_CONSOLE_HOME` to use another
directory for both settings and observations. For a host named
`forge-local`, this example uses the display name `Workshop`.

```json
{
  "runtimeHost": "forge-local",
  "hosts": [{ "host": "forge-local", "name": "Workshop" }],
  "forge": "/opt/agent-forge/cli/forge"
}
```

- `forge` selects the executable. It defaults to `cli/forge` in this checkout.
- `hosts` gives each project a display name in the sidebar. The alias is the
  default name. Select a project to see its issues and missions. A ticket
  belongs to its host, even when another host uses the same ticket ID.
- The screen passes the selected host to each ticket action. Forge checks
  that alias directly. Only project discovery and actions that omit the
  host run `forge team summary --json`. Discovery has a 60-second deadline.
  If forge reports a team error for one project, the console can still read
  its tickets. The engine includes forge's reason in `Project.error`.
- Each successful discovery saves the installed aliases in `hosts.json`
  alongside the settings. If discovery later fails or times out,
  `projects.list` returns a nonempty saved list with `stale: true`. The screen can read
  each known host by alias. A missing or empty cache returns the discovery
  error. Only a successful live inventory can return `data: []`.
- `runtimeHost` is a safeguard for older callers that omit the host. The
  engine then requires a fresh inventory with a single host matching this setting.
  With several installed hosts the caller must select one explicitly.

Under `runtime/<host>/<ticket>.json` in the same directory, the engine
records which tickets this machine handed to the Pilot and when it first
observed a sub-task in development or done. A first visit to a finished
sub-task can give it the same observed start and end time. Older installs
may have observations in `runtime/default/` with no recorded host. The
engine leaves them there. A ticket handed to the Pilot can temporarily
drop out of the mission list until forge reports it in preparation.

## Follow a ticket

The open ticket is the selected entry of the side menu, under its project.
The tab strip starts with **PILOT**, always first, then the console's own
page: its tab shows the open ticket's ID (or **ISSUES**, **DEVELOPMENT**).
The browsers come after it. Click a tab to switch between the ticket, the Pilot and each browser.

| Step | What you can do |
|---|---|
| Request | Open an existing ticket in **Issues**. Read its description and validate the request to hand it to the Pilot. Give the Pilot any extra details in its terminal. |
| Questions | Open the Pilot's terminal when it appears and answer its preparation questions there. **Revenir à la console** closes the terminal window and leaves the session running. |
| Spec | Read the Pilot's spec in the console. Ask for changes or give your approval in the Pilot's terminal. |
| Plan | Agree on the split with the Pilot. The plan shows the sub-tasks forge has published, their descriptions and their dependencies. |
| Development | Select a sub-task to see its branch and current executor when known. Open an executor's request to accept its recommendation or type an answer. If the orchestrator reports a problem, read the reason and retry the ticket. |
| Test | Read each QA report and verdict as it arrives. QA tests the ticket's stack. You can reopen **Tester** after a failed pass sends work back to development. |
| Validation | See whether the ticket awaits your review, is held after QA, or has pull requests awaiting merge. Review the changes locally and merge the pull requests on GitHub. A fix uses the branch of the implementation it corrects. |

The board counts finished sub-tasks from their runtime status. Validation
lists pull requests for implementations. Each fix names the implementation
it corrects.

The plan shows each published sub-task title with its full description. A
historical sub-task with a null title uses its ID. On an older host that
omits the title field, the console keeps using the first line as the title.
Forge can also publish executor runs. The console’s step dates still record
when this machine first observed the work or its completion.

When Forge identifies the report for a QA verdict, the console displays
them together. A null report ID leaves the verdict on its own. If the
association is missing or malformed, the console uses the last report since
the preceding verdict. A report awaiting a verdict is visible on its own.

**Close a ticket.** **Close**, at the right of an open ticket's header,
asks first; **Oui, clore** then runs `forge cancel <ticket> --yes --host
<host>`. The ticket becomes `cancelled` (« Annulé »), its branches stay in
the team mirror, and a ticket linked to Le Studio has its task closed at
the next publication. The button is not shown for a ticket already done or
cancelled. If forge does not confirm, the console says so and reads the
ticket again.

**Review before shipping.** In Validation, choose **Relire** to open a
visible terminal running `forge fetch <ticket> --host <host>`. Read the
diff in the ticket's working clone with the `git log -p` command printed
by fetch. Return to the console and choose **Livrer** when you are ready
to sign, push and open the pull requests. This opens a terminal running
`forge ship <ticket> --host <host>`. Both actions use the engine's forge
executable and check that the host and ID match the ticket on screen.

**See the result.** Before them, **Voir** opens a visible terminal running
`forge preview <ticket> --host <host>`. It fetches like **Relire**, then puts
the top of the ticket's stack in a worktree of its own, under
`~/.local/share/agent-forge/previews/`, so your clone's working tree does not
move. The terminal opens in a window over the console, and the window goes by
itself once the server's page is in the browser. The click is your yes: the code
comes from the agents and runs on your Mac with your rights (run by hand,
`forge preview` asks first; `--yes` skips the question). It installs the
dependencies (pnpm, yarn, bun or npm, from the lockfile) and runs the
project's `dev` script (or `start`). The first local address the server prints
opens in a tab of the console's browser, which the console then shows. The server runs as long as its
terminal does. A ticket has one preview at a time: clicking **Voir** again
ends the previous terminal and its server, then starts afresh on the ticket's
latest code. There is one preview at a time on your machine: a new one,
whatever its ticket, first stops the server of the one before (a project often
fixes its port). Run by hand, `forge preview` does the same (it keeps each
server's process group beside its worktree).

**Voir** is greyed when your clone of the ticket's repository is not a web
project. A web project has a `dev` or `start` script in its `package.json`
together with an `index.html` at its root or a web framework, bundler or HTTP
server among its dependencies (Next, Vite, Nuxt, Astro, SvelteKit, Express and
the like). An `index.html` without a script counts too: `forge preview` then
serves the folder as static files on `127.0.0.1`, with no question, since none
of the project's code runs. The console reads your clone's working tree;
`forge preview` checks again on the ticket's code.

## Show the app or a mockup in the browser

The console can show a browser in its page area, to look at the app you are
building or at an HTML mockup on your machine without leaving the console.
The browser comes when you ask for it and goes when you close it.

- **Open one.** Click **+** in the tab strip, after **PILOT**. A
  **NAVIGATEUR** tab appears with a browser under it. Type an address in the
  browser's own address bar. **+** stays there: each click opens another
  browser with its own tab, for example one for the app and one for a mockup.
- **Open a page.** From a shell, or from an agent on your machine, at the
  root of this checkout:

  ```sh
  ./herdr/console/browse.sh 3000
  ./herdr/console/browse.sh ~/mockups/checkout/index.html
  ```

  With no browser open, one starts on that page. Otherwise the page opens in
  a new tab of the browser you looked at last. The console then shows that
  browser, unless you moved to another page meanwhile. Several requests in a
  row each get their tab.
- **Leave it open.** Click its tab again, or another entry, to see another
  page of the console. Each browser keeps its pages.
- **Close one.** Click the cross on its tab. The browser stops, then the tab
  goes. If the browser does not stop, the tab stays and the strip says so.
  Quitting a browser from inside removes its tab within a few seconds.

The browser is [terminal-browser](https://terminal-browser.com/), a real
Chromium drawn in a terminal of your machine. `forge init` checks for it and
offers `brew install terminal-browser` when it is missing. Without it, the strip says
« terminal-browser introuvable ». terminal-browser collects usage data by default. Turn that off
with `terminal-browser config set telemetry.usage off`.

An agent can drive the page with `terminal-browser action`. From a terminal
outside the console, source the installation's `env.sh` first, find the
browser's key with `terminal-browser ls --all`, and name it:
`terminal-browser action --browser <key> -- snapshot`. Without the key, the
command targets the browser of the terminal tab it runs in.

## Work on the console

The screen calls the local engine through `engine.sh`. Their shared action
and reply types live in [the engine contract](../herdr/console/engine/contract.ts).
Read host data only through the local forge CLI with `--json`. The engine
reads `forge tickets`, `forge ticket`, `forge team summary` and
`forge team status --quick` this way. Keep SSH, host files and parsing of
human-readable CLI output out of the screen and engine. Operator actions
use the corresponding forge commands, including `pilot`, `retry` and
`answer`. The engine sends the answer text on stdin. The ticket JSON is
described in [Reading the tickets from your machine](reading.md).

Global diagnostics from `issues.list` and `missions.list` carry the host
alias at the start of each line. If forge acknowledges an answer but the
mission cannot be read back, the engine returns the previous snapshot
with the answer filled in and `stale: true` until the next successful read.
An explicit refusal from `forge answer`, such as “request already answered”,
returns `failed`. After an ambiguous exit 1, a transport interruption or
a local timeout, the engine reads the targeted request once more. It
returns the refreshed mission only if the stored answer matches the text
submitted, with trailing CR and LF removed as on the host. A different
stored answer returns `failed`. If the request has no answer yet, exit 1
returns `failed` and an interruption or timeout returns `outcome_unknown`.
A failed read or a missing request also returns `outcome_unknown`.

**Write failures pending a contract decision.** For `tickets.retry` and
`briefs.push`, exit codes other than 0, 1 and 127 now return
`outcome_unknown`. Previously these exits returned `failed` with
“L’hôte du runtime ne répond pas.” The host may have cleared the ticket's
waits or stored the briefs before its reply was lost or became unreadable.
Check the ticket or the named brief set before offering another attempt.
A lost or unreadable retry receipt also returns `outcome_unknown`, as does
an unconfirmed Pilot opening or send.

For a JSON read, the engine checks the version 1 error on the last line
of standard error. An unsupported diagnostic envelope asks the operator
to update Forge. On writes its contents cannot establish a refusal or
confirm delivery. An answer can still be checked by reading the request.
For Pilot actions the engine also recognizes the older plain-text
diagnostics. If an older Forge rejects a required capability option, the
screen receives the corresponding compatibility error. The engine keeps
the operator’s original conditions on every call.

From the repository root, install the development dependencies with
`pnpm install --frozen-lockfile`. Run the type checks and the two console test files.

```sh
pnpm run check
node --test tests/console-engine.test.ts tests/console-screen.test.ts
```

The engine tests use a local stand-in for forge. The screen tests cover its
conversation, navigation and terminal helpers.

## Pilot conversation

`pilot.messages { host? }` reads the current conversation independently of a
ticket. Its reply has `data.host`, `session`, `accepts`, `truncated`, `messages`
and an optional `conversation` UUID. Keep the selected host and the UUID from
the reading under which the operator wrote the draft. After a fresh
`accepts: true`, pass both to `pilot.send { host, text, conversation }`. A new
UUID identifies a new conversation even if the terminal address is the same.
An older v1 reading or an unverifiable conversation may omit the UUID.
Omitting the condition on send selects the current Pilot for legacy callers.

The engine runs `forge pilot send --conversation <uuid>` with the text on stdin.
The host checks the launcher PID and Claude session, then rechecks the terminal
address, program, PID and status before invoking `hc send`. A startup retry
checks the same UUID again. While a conditional send holds the host lock, a
Forge command that would restart the Pilot (including `--fresh`) is refused
before replacing the terminal. In the other direction, a conditional send
during a restart or another conditional send exits 1 with `pilot_busy`. No
text reaches hc. Keep the draft and retry in a moment. A refused
`forge pilot <ticket> --fresh` also exits 1 with `pilot_busy`.

hc 0.1.21 can guard the status at delivery for `idle` and `working`. For
`done`, it still protects dialogs. An external session replacement can occur
between Forge’s last identity check and the actual paste. This includes the
default draft wait of up to 60 seconds after the last keystroke. Further typing
extends it and `draft_wait` configures it. hc has no atomic PID or UUID
condition. For conditional sends, explicit `--fresh` restarts and Pilot actions
with a console deadline, Forge allows 120 seconds on the host for identity
checks, startup retries and draft waiting together. Plain manual sends and
notices can wait for a draft for longer. An implicit startup outside the
console waits for its initial terminal lookup and launch. Both the host Incus client and the hc
client in the control receive the remaining time. For a send or a ticket opening, the engine reserves five seconds to receive
the result. The workstation reads the host’s boot ID and uptime over SSH,
then expresses the remaining time in that host’s clock. A delayed SSH launch
consumes the budget and a reboot invalidates it. The host clock also counts
suspend time. On wake Forge checks the deadline before the next operation and
checks a blocked client every half second. The workstation and host can
use different wall clocks. The internal `--bounded-pilot` option requires
support on both machines. An older Forge refuses before changing the terminal.
If the clock probe fails (SSH exits 255, the host cannot read `/proc/uptime`,
or SSH is still silent at the deadline), Forge exits 2 with `pilot_host_unreachable`. Both
`pilot.send` and `missions.create` return `failed` with “L’hôte du runtime
ne répond pas.” The action has not reached the terminal.

Before submission, expiration releases the lock and returns `pilot_send_timeout`.
Once hc has received the request, its `--timeout` option applies only to
`--wait` after submission. hc exposes no cancellation receipt for a pending
paste. Expiration or a lost acknowledgment then releases the lock with exit 2
and `outcome_unknown`. A pending paste may still arrive. Once the lock is
released, another conditional send or `--fresh` can proceed while that paste
is waiting. Read the conversation and check the terminal draft before
resending or restarting.

The only successful `pilot.send` reply is exactly `{ data: null }`. Forge
acknowledges submission with exit 0 and empty stdout. Unexpected stdout on
exit 0 makes the outcome unknown. Keep the draft and refresh before retrying.
A refused condition returns exit 1 from Forge with empty stdout. The engine
supplies a French `error.message` and one of these `error.code` values.

| Code | Meaning |
|---|---|
| `pilot_conversation_changed` | A different conversation was verified. Read it again before composing a reply. |
| `pilot_conversation_unavailable` | Forge on the workstation or host lacks conditional sending. |
| `pilot_conversation_invalid` | The supplied condition is not a session UUID. |
| `pilot_deadline_unavailable` | Update Forge on the workstation and host to support bounded Pilot actions. |
| `pilot_busy` | The Pilot lock is held. Retry in a moment. If it persists, check the PID in the host’s `agent-forge/api/pilot.lock/owner` under `XDG_DATA_HOME` (default `~/.local/share`). |
| `pilot_lock_error` | Forge could not acquire the host lock. Inspect `$XDG_DATA_HOME/agent-forge/api/pilot.lock` (default `~/.local/share/agent-forge/api/pilot.lock`). |
| `pilot_send_timeout` | The deadline expired before any submission could take effect. Retry in a moment. |

The content codes are `pilot_message_empty`, `pilot_message_too_long`,
`pilot_message_control`, `pilot_message_command`, `pilot_message_reserved` and
`pilot_message_markup`. The markup message explains how to write comparisons
with spaces, for example `if x < y and z > w then stop`. Session refusals use
`pilot_session_absent`, `pilot_session_blocked` or `pilot_session_unavailable`.
An older forge can return a refusal without a reason code (`failed`).
On `outcome_unknown`, refresh the conversation before resending.

A lost shell or a blocked dialog has `accepts: false`. A blocked Pilot whose
history cannot be verified returns `session: "blocked"` and an empty message
list. Answer the permission prompt or question in its terminal. An unverifiable
active session returns `error.code = "pilot_session_unverified"`.
Use `truncated` to indicate earlier history
outside the read window. Display messages
in the supplied order, using `who` to distinguish human, Pilot and forge
text. Each message also has `at` and `text`. An earlier forge returns
`error.code = "pilot_messages_unavailable"` so the screen can open the
Pilot terminal. An unreachable host returns a read error. With a selected host
the engine allows 30 seconds for reading and 300 seconds for sending, including
hc’s default 60-second draft wait, startup retries and identity checks.
Allow another 60 seconds for host discovery when the alias is omitted.
[Forge reading contract](reading.md)

## Pilot menu actions

| Engine action | Payload | Successful reply in `data` | Forge time with the selected host |
|---|---|---|---:|
| `briefs.push` | `{ host, folder, name? }` | `{ host, set, pilotNotified?: false }` | 180 s including verification |
| `briefs.list` | `{ host, set }` | `{ host, set, files: [{ path, bytes, text }] }` | 30 s |
| `missions.create` | `{ host, issueKey, fresh? }` | Mission with `host`, `issueKey`, `title`, and `stage` | 240 s |

Pass the selected folder's absolute path on the operator's machine. Forge
uses the folder's lower-case name by default. Supply `name` for a folder such
as `Design notes`. On `error.code = "invalid_brief_set_name"`, offer a name field
and pass the correction in `name`. A push replaces that set's files and may put tickets that
reference changed briefs on hold. Forge identifies a local refusal before transfer
with `brief_push_refused`. After an ambiguous exit 1 the engine reads the selected
set once. A readable set and forge’s `brief_receipt_failed` diagnostic confirm
the host accepted the push before the local receipt failed. A previously
existing set alone leaves the result unknown. If the deposit returns `outcome_unknown`,
inspect the named set before sending the folder again. [Working with briefs](briefs.md)

A successful deposit with `data.pilotNotified: false` needs an operator notice.
Show that the set was deposited and ask them to tell the Pilot about the change.

For `briefs.list`, `path` is relative to the set, `bytes` is the file size,
and `text` is a boolean. An empty set returns `files: []`. Omitting `set`
requests the host's inventory and returns `error.code = "brief_inventory_unavailable"`
with no brief command. The operator can find a set name with `forge briefs --host <host>`.

Opening a ticket normally keeps the Pilot's current conversation.
`fresh: true` stops that session and opens the ticket in a new one with
no previous conversation context. The 240-second budget covers `forge pilot`
and the two subsequent reads. Omitting `host` adds up to 60 seconds for
host discovery to each action. Allow additional time for process startup.

If SSH disconnects during `missions.create`, the engine returns `outcome_unknown`.
Inspect the Pilot terminal before starting another fresh conversation.

## What the console still needs from forge

- A JSON inventory of brief sets on the chosen host. `forge briefs` lists
  their names for a human. `forge briefs show <set> --json` already exposes
  the files once the name is known.
- Forge attaches every request to a sub-task today. Pilot questions stay
  in its terminal. The engine reserves requests with `subtask: null` for
  the day forge publishes Pilot questions. Ticket creation from the
  operator's machine and explicit spec and split approvals are also needed.
- Timestamps and authors for requests.
- Pull request and CI states for reporting merge progress.
- A local command that lists installed aliases and project names without
  probing the hosts. Today `forge team summary` probes each host in turn
  and publishes the inventory only at the end. On a first launch, several
  silent hosts can hide a healthy one when discovery reaches its deadline.
