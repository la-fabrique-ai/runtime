# Contributor mode: the App, its key, the relay container

Contributor mode lets a repository's team publish its own pull requests, with a
GitHub App that belongs to your organisation. The design is
[`2026-12-16-contributor-mode-app-design.md`](superpowers/specs/2026-12-16-contributor-mode-app-design.md).

**What this page covers today: the App, its key on the host, and the relay
container that holds it.** Nothing is published on GitHub yet: no branch, no
commit, no pull request. Setting a repository to contributor mode, checking that
it is ready, and removing the key come with the next parts; the commands below
are the steps they chain.

The word *relay* here is the **relay container**, a container of the host. It
is not `forge-relay`, the second VM of the former contributor model, which goes
away with that model.

## What it is, and where the key lives

- One **GitHub App per host**, private, created in your organisation, installed
  only on the repositories you set to contributor mode. Its name carries the
  host's name, so a pull request tells which forge published it.
- Its private key lives in one place: the **relay container** (`forge-relay`),
  a Incus container that `forge setup` and `forge update` create and keep. It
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

An installed host gets its relay container at its next `forge setup` (which
`forge update` runs). A new recipe replaces the container and carries the key
across, in memory, without a file.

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

## What comes next

Checking that a repository is ready (the App installed, its permissions, the
ruleset), setting the mode per repository, removing the key and turning the mode
off, and then publishing, follow in the next parts of the design.
