# Several tickets at once on one repository: conflicts and sync — design

Follows the ticket-driven forge (`2026-11-25-ticket-driven-forge-design.md`)
and the briefs (`2026-11-29-briefs-and-local-reading-design.md`). Decisions
are numbered after theirs.

## 1. Intent

Several tickets are under way on one repository, and other developers push to
its base branch. Each ticket is a stack of its own, shipped as pull requests of
its own. Their pull requests can conflict: that is the normal case, not an
error. The forge resolves a conflict with what it already has (the rebase
mission, the QA, `forge ship` rewriting under a lease) and learns that the
base moved without the human touching a hardware key every few minutes.

Out of scope: a ticket over several repositories, and a ticket built on
another ticket's stack. Neither is a common case; the single-repository
experience comes first (maintainer, 2026-11-30).

## 2. Where the forge is today

- Before each QA, the host compares the bottom branch of the stack with the
  tip of its base in the origin mirror. Any move of the base sends the branch
  to a rebase mission, conflict or not.
- After the QA, nothing looks at the stack: a ticket in `human-review` or
  `pr-review` whose pull request conflicts stays as it is.
- The origin mirror is refreshed only by a command the human runs from their
  machine, which forwards their SSH agent. With a hardware key, every refresh
  is a touch.
- `forge ship` already skips a sub-task whose pull request is merged, and
  rewrites a rebased branch under a lease.

## 3. Decisions made by the maintainer (2026-11-30)

48. **A ticket is rebased on its base only when it conflicts with it**, never
    because the base moved: with other developers at work, the base moves all
    the time. Inside a stack nothing changes: a branch whose lower branch
    changed is always rebased.
49. **A QA follows every rebase**, as today: the rebase settles the text, not
    what the other change did to what this ticket relies on.
50. **A sub-task whose pull request is merged leaves the stack**, as a
    cancelled one does: the one above becomes the bottom, on the repository's
    base.
51. **The base and the pull requests are refreshed in one of three ways, chosen
    by the human**:
    - a **deploy key**, optional, per repository: a read-only key on the host,
      with which the host refreshes by itself;
    - an **interval**, from the human's machine while it is connected;
    - the **human's trigger**, one command, as today.
52. **Multi-repository tickets wait.**

## 4. Calls made while writing (to check)

- **The conflict is computed by git on the host**, by a trial merge of the top
  of the stack with the tip of the base, in the host's mirrors. It works before
  a pull request exists, and the orchestrator asks nothing outside. GitHub is
  read only for the state of the pull requests.
- **Sending a ticket back to the rebase is automatic**, for a ticket in `qa`,
  in `human-review` and in `pr-review`. A pass that runs at an interval cannot
  ask. The human sees it in the ticket's status and ships again after the QA.
- **The orchestrator asks the host to refresh**, at each turn, and the host
  does it at most every five minutes, only for a repository that has a deploy
  key. No timer is installed on the host.
- **The merged pull requests of a ticket are kept in the ticket**, in a
  comment of the orchestrator, as the QA verdicts are. The connector does not
  change.

## 5. Design

### 5.1 The trial merge

For a branch whose base is `origin/<b>`, the host answers two things: whether
the base moved since the branch was built on it (`behind`), and whether the
branch needs a rebase (`current` false). It needs one only when it is behind
**and** the trial merge of the stack's top with the base's tip conflicts. The
trial merge writes nothing a container reads: no ref moves, no work tree
exists. A trial merge that fails for another reason (an object missing, the
base branch gone) is neither a conflict nor a clean merge: it is a problem
line, and the ticket is left as it is.

The last clean pair (base tip, top tip) is kept in the branch's record, so the
host does not merge again at every turn while nothing moved.

### 5.2 After the QA

At each turn the orchestrator asks for the stack of every ticket in `qa`,
`human-review` and `pr-review`. A branch that needs a rebase sends the ticket
back exactly as before a QA today: the lowest such sub-task `ready` with the
reason `rebase`, the ticket in `dev`. The cascade then rebases what is above,
the ticket goes through QA again and comes back to `human-review`. The human
runs `forge ship` again, which rewrites the branches under their lease and
keeps the pull requests.

There is no bound on this loop: each round needs a real conflict with a new
tip of the base.

### 5.3 A stack partly merged

The reserved channel gains `pr-states`: for a ticket, the sub-tasks whose pull
request is merged. The orchestrator keeps them in a comment
(`[forge pr] merged: <sub-task>…`). A merged sub-task is out of the stack: the
first one not merged is the bottom, its base is the repository's base, and its
record still says what it was built on (the tip of the merged branch), which
is what its rebase replays from. When every pull request of the ticket is
merged, the ticket is `done`, as `merged` does today.

### 5.4 Refreshing

- **Deploy key.** `project.repositories.<name>.deployKey`: a private key file
  on the host, owned by the forge user, mode 600. `forge team converge`
  refuses a missing file or another mode. With it, every refresh of that
  repository's origin mirror uses that key and nothing else (no agent). The
  key gives read access to one repository, which the host already holds
  whole; it never enters a container, and no command prints it. The API gains
  `refresh`, reserved to the control container: the host refreshes each
  repository that has a key and was not refreshed in the last five minutes.
- **`forge sync`**, on the human's machine: one pass. It refreshes the origin
  mirror of each repository without a deploy key (through the human's agent,
  as `forge team sync` does), reads with `gh` the state of the pull requests
  of every ticket in `pr-review`, and hands them to the host (`pr-states`).
  `--watch [<minutes>]` repeats it (five by default); `--json` prints one
  versioned line per pass, for the console.
- **The human's trigger** is `forge sync` without `--watch`. The commands that
  refresh today (`forge pilot`, `forge team sync`) keep doing so.

### 5.5 What the human sees

`forge team status` and `forge tickets` say, per ticket under way: nothing when
it is on the tip of its base, `behind <base>` when the base moved and the
ticket merges cleanly, `rebasing on <base>` while a rebase is under way.

## 6. Security

- A deploy key is a GitHub credential on the host: a change to "no GitHub
  credential outside the human's machine", accepted by the maintainer as an
  option, read-only, one repository per key, on the host only. Containers
  still hold none, and the host still cannot push.
- `refresh` lets the control container make the host fetch: only declared
  repositories, only from their declared address, at most every five minutes.
- `pr-states` goes through the reserved channel, like every gesture that
  changes a status.

## 7. Delivery

One pull request, after the reading commands (plan d of the briefs) are
merged: `forge tickets` gains the base's state. Plan:
`docs/superpowers/plans/2026-11-30-conflicts-and-sync.md`.
