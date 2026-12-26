# Contributor mode: the App, its key, the relay container

Contributor mode lets a repository's team publish its own pull requests, with a
GitHub App that belongs to your organisation. The design is
[`2026-12-16-contributor-mode-app-design.md`](superpowers/specs/2026-12-16-contributor-mode-app-design.md).

**What this page covers today: the App, its key on the host, the relay
container that holds it, the per-repository setting, and removing the mode.**
Nothing is published on GitHub yet: no branch, no commit, no pull request
(publishing comes in the next parts of the design).

The word *relay* here is the **relay container**, a container of the host. It
is not the second VM of the former contributor model, which no longer exists.

## What it is, and where the key lives

- One **GitHub App per host**, private, created in your organisation, installed
  only on the repositories you set to contributor mode. Its name carries the
  host's name, so a pull request tells which forge published it.
- Its private key lives in one place: the **relay container** (`forge-relay`),
  an Incus container that `forge setup` makes only where it serves (a host with
  a repository in contributor mode, or the first step of the guided path) and
  that `forge setup` and `forge update` then keep. It
  has no agent, no Claude token, no agent tool, no connector adapter, no clone
  to write in. It is not the control container, and the orchestrator does not
  use it.
- The key is a mode 600 file in that container. It is never an argument, never a
  file of the host, never in a log, never in the image, never in a container
  where an agent runs or in the orchestrator's.
- The relay container reaches **GitHub only**, in every mode, through
  `forge-proxy`: its network card allows the proxy's relay port and nothing
  else. On that port a fixed rule, written in the code, lets through
  `github.com` (git over HTTPS) and `api.github.com` (the App's API) and refuses
  every other name. Your egress allowlist neither widens nor breaks it, and
  strict or open executors do not change it. The proxy's access log records,
  for the relay, the host names reached and the answers, never a path of a
  tunnelled request.

### What this protects, and what it does not

The forge user of the host can read inside any container (Incus), so the relay
container is **not a boundary against that user**. What it does is keep the key
out of reach of a forge program fooled by a text that came from a container: the
container API, the orchestrator, anything that reads what an agent wrote.

The mode does not protect **your repository's CI secrets**: a branch pushed into
the repository itself starts its workflows, with what they expose. Do not use
contributor mode for a repository whose CI exposes secrets to a branch.

### A host that cannot run it

The relay container needs `forge-proxy`, which needs Incus 7.0.2 or later (or
7.5.0 or later). On an older Incus there is **no open-egress fallback**: forge
creates no relay container, and refuses to give a repository contributor mode,
saying to update Incus (re-run the host playbook, then `forge setup`).

A host with no repository in contributor mode has no relay container: it is made
when `forge project` starts the guided path (`forge-host setup --relay`) and kept
converged afterwards; leaving contributor mode does not remove it. A new recipe
starts the new container and prepares it before the old one goes, and carries the
key and the App's id across, in memory, without a file; a creation that fails
leaves the old container and its key as they were.

## Step by step

1. **Get the link.** On your machine:

   ```
   forge project app-link <organisation> [--host <name>]
   ```

   forge prints the link of GitHub's page that creates an App in
   `<organisation>`, already filled in. It creates nothing on GitHub.
2. **Read the form, validate it.** It arrives with:

   | Field | Value |
   |---|---|
   | Name | `forge-<host name>` (change it if you like: names are unique on all of GitHub) |
   | Homepage URL | `https://github.com/<organisation>` |
   | Visibility | private (not public) |
   | Webhook | disabled |
   | Repository permissions | Contents: read and write; Pull requests: read and write; Checks, Commit statuses, Actions: read-only (Metadata is read-only by default) |

   Nothing else: no administration, no workflows. A permission more or less
   than this list is refused when forge checks the repository.
3. **Generate a private key** on the App's page: a `.pem` file is downloaded.
4. **Install the App** on the repositories you will set to contributor mode,
   and only those.
5. **Protect the branch where the work ends** with a *ruleset* (not a classic
   branch protection, which an App cannot read): a pull request with at least
   one approval, which the App cannot bypass.
6. **Give the key to the host:**

   ```
   forge project app-key <the .pem file> [--host <name>]
   ```

   The file travels on SSH's input to `forge-host team relay-key`, which writes
   it in the relay container. It is checked to be an RSA private key (nothing of
   it is repeated in a message), never shown, never an argument. **Delete the
   downloaded file** afterwards, as forge says.

   `forge team relay-key check` on the host says whether the relay container
   holds a key (yes or no, never the key). An older host answers that it lacks
   the capability `contributor.relay-key`: `forge update`.

7. **Check that the repository is ready**, whenever you like:

   ```
   forge project app-check <owner>/<name> [--branch <name>] [--app-id <number>]
   ```

   The first time, give the App's id (the number on the App's page): the relay
   container keeps it beside the key (it is not a secret). `--branch` names the
   branch where the work ends; without it, the repository's default branch. The
   command exits 0 when ready, 1 when not, and says each refusal with its cause
   and its remedy (`--json` prints the host's line). It reads GitHub and writes
   nothing. A host without the capability `contributor.relay-ready` says
   `forge update`.

   | Refusal | What it means |
   |---|---|
   | no key, key cannot sign, no App id, App rejected | the key is not in the relay container, is not usable, or does not go with that App id |
   | App not installed | install it on this repository |
   | permissions beyond or short of the closed list | the installation has a permission or a level more (administration, workflows, a write where read is listed), or less; fix it on the App and accept the change on the installation |
   | no ruleset | no *ruleset* requires a pull request on that branch |
   | classic protection | the branch is protected the classic way, which the App cannot read: create a ruleset |
   | fewer than one approval | the ruleset requires a pull request without an approval |
   | the App can bypass | the App is in the ruleset's bypass list (`current_user_can_bypass`): remove it |
   | bypass unknown | GitHub does not say (an organisation's ruleset is not readable by the App): use a ruleset of the repository |
   | GitHub unreachable, rules unreadable | run the check again |

   Where the check runs: **inside the relay container**. The host pushes there
   its own Node and three small files of `shared/src/contributor/` (the
   container installs nothing: its network reaches GitHub only), and runs them
   with the request on standard input. The service makes the App's token (`node:crypto`,
   no dependency), reads GitHub, and answers one line made of codes: the token
   never leaves the container. The host checks that line against a closed form
   and writes the cause and the remedy itself, so nothing a container wrote is
   shown as a message.

8. **Set the repository to contributor mode:**

   ```
   forge project contributor <repository> on [--app-id <number>]
   ```

   `<repository>` is the repository's name in the project (`web`), not
   `owner/name`. forge runs the check of step 7 on the repository and on its
   declared base (the project's `base`, else the default branch) and sets the
   mode only when nothing is refused; a refusal says its cause and remedy, and
   the repository stays as it was (delivery by you). It is also refused while a
   ticket of that repository is in `pr-review`, delivered by you: that ticket
   ends the way it was delivered; merge or close its pull requests, then run the
   command again. A host that cannot read the tickets (the team is down) refuses
   too: `forge team up`. The setting is the repository's `contributor` key in
   the project (`forge project --json` and `forge team status` say which
   repositories have it; the console's **Dépôt** line says *mode contributeur*).
   Only this command sets it: the project guide (`forge project`) keeps it for
   the same GitHub repository and base, drops it when either changes (the check read
   that repository's branch), and never sets it. The guard on `pr-review` tickets is
   advisory: it is read from the control container, and the check itself is what
   forge relies on. Nothing is published yet.

   `forge project contributor <repository> off` puts the repository back to
   delivery by you. It leaves the key, which other repositories may use.

## Removing the mode

```
forge project app-remove [--yes]
```

forge **asks first**; without an answer (no terminal) or on a no, nothing
changes. On a yes the host puts every repository back to delivery by you, then
erases the App's key and id from the relay container. When the relay container
is stopped, the repositories go back first, then forge starts it and erases the
key; if that fails the key stays and the removal is run again. **Revoking is still yours,
on GitHub:** uninstall the App from the repositories (and delete its key on the
App's page); forge says so, and cannot do it. A host without the capability
`contributor.setting` says `forge update`.

## How to prove it on a real repository

The tests use a fake GitHub. On a real one, after steps 1 to 7: run
`forge project app-check <owner>/<name> --app-id <number>` (expect exit 0), then
`forge project contributor <repository> on` and `forge team status` (it names the
repository). Break one condition at a time and run the check again, to see each
refusal: uninstall the App, add a permission on it, remove the ruleset, add the
App to its bypass list. `forge project app-remove` ends with the key gone:
`forge team relay-key check` says `installed: false`.

## The guided path

`forge project`, under "contributor mode (the GitHub App)", walks steps 1 to 8 and
the removal in one place, resuming at the first step not done; each step is a
protocol verb (`contributor.state`, `.link`, `.key`, `.check`, `.set`, `.remove`,
see [reading](reading.md)) so the console can walk the same path. The commands
above are the non-interactive form.

## What is published

Nothing yet (see the top of this page): the relay container holds the key and
publishes no pull request. When it does, the text of a pull request is the
agent team's, published under the App's name before you read it, so the rule
is fixed now. The four checks of the pull request text (T-140: links in clear,
mentions and closing words made inert, only the repository's own images kept, a
secret refuses the text; [executors](executors.md)) are one function of the
shared folder, `checkPrText` (`shared/src/safe-text/pr-check.ts`), and the
publisher must run it on the text that leaves, not trust the text kept on the
ticket (it passed once, at `done` of the QA; a text changed since must not leave
unchecked). A refusal publishes nothing and says why, without the value of a
secret. `forge ship` does the same in supervised mode ([commands](commands.md)).
The body is bound by GitHub's 65 536 characters, less the author line. The
images that `gh --attach` uploads are out of this rule: the program that
publishes adds them after the checks.

T-156 adds one block after the checks: the summary of the ticket's walkthrough, the only place of a pull request text where a
link stays clickable. This ticket adds nothing to the relay, which still publishes nothing. The day the publisher publishes, it
runs the same checks and composes the block only with the same function of the program (`tourBlock`,
`shared/src/safe-text/pr-tour-block.ts`), from the walkthrough kept on the ticket and the published commit, never from a
string it received. A step title enters it as a literal text, in a code span (`shared/src/safe-text/inert-title.ts`).

## What comes next

Publishing, bringing GitHub's state back, and the switch of `forge ship`,
follow in the next parts of the design.
