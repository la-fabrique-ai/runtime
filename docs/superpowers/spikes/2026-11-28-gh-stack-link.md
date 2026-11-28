# `gh stack link`: what the documentation says (2026-11-28)

Plan 3d, task 5, step 1 asks to try `gh stack link` on a scratch repository.
**That try did not happen**: the dev VM that built this pull request has no
GitHub access (only the relay publishes). This note holds what GitHub's
documentation says, and how `forge ship <ticket>` uses it. The try stays in
what is left to check (below).

Sources, read on 2026-11-28:
- https://docs.github.com/en/pull-requests/reference/stacked-prs-cli-commands
- https://github.com/github/gh-stack (the official extension; `boneskull/gh-stack`
  is a different one, whose `link` attaches a pull request number to the
  current branch).

## What the documentation says

- **The extension.** `gh extension install github/gh-stack`, in public
  preview. It needs GitHub CLI 2.0 or later and Git 2.36 or later, and a
  `gh auth login`.
- **Synopsis.** `gh stack link [flags] <stack-number | branch-or-pr> <branch-or-pr> [...]`.
  It "creates or updates a stack on GitHub from branch names or pull request
  numbers and URLs", the arguments "in stack order, from bottom to top". It
  "does not create or modify any local tracking state".
- **Branches are pushed.** "Branch arguments are pushed to the remote
  automatically and atomically before pull requests are created or looked
  up." A branch without a pull request gets a new one, as a draft unless
  `--open`.
- **Pull requests.** An existing pull request is used as it is. One whose base
  does not match the chain has its base corrected. If none of them is in a
  stack, a new stack is made; if some already are, that stack is updated.
  "Existing pull requests are never removed from a stack": the update is
  additive only.
- **Flags.** `--base <branch>` is the base of the bottom of the stack (the
  repository's default branch by default; ignored when adding to an existing
  stack). `--open` marks new and existing pull requests as ready for review.
  `--remote <name>` is the remote to push to. `--no-atomic` allows partial
  branch updates. `--repo` is not documented on that page.
- **Exit codes** (the extension's table): 0 success, 1 generic error,
  2 stack not found, 4 GitHub API failure, 5 invalid arguments, 9 stacked
  pull requests not enabled for the repository.
- **What it prints** is not documented.

## What forge does with it

- **Pull request URLs, never branch names.** A branch argument would make the
  extension push the branch itself, from the clone: forge pushes only what it
  re-signed, under its own lease. The URLs are the ones `forge ship` just
  opened or found.
- **Called from the clone**, with `--base <the stack's base>`, and only with
  at least two open pull requests, bottom first. Neither `--open` nor
  `--remote` is passed.
- **Optional.** Without the extension (`gh stack --help` fails), or when the
  link fails (an exit code other than 0, exit 9 included), `forge ship` prints
  `the pull requests are not linked as a stack: <why>` and goes on. The bases
  of the pull requests are right either way: `forge ship` opens each one
  against the branch below.
- **Run again**, the link is additive: the same list again changes nothing on
  GitHub's side, according to the documentation.

## Checked by the maintainer (recette of PR 206)

- `gh stack link` with the pull requests' URLs links the stack.
- When the bottom pull request is merged, GitHub rebases the rest and signs
  the rewritten commits itself (GitHub as committer, its key); the maintainer
  accepts it (§6.11).

## Left to check, on a real repository

- The exit codes above, with the installed extension's version
  (`gh extension list`).
- What it does to a stack already linked when a pull request above is added.
- Whether a repository without stacked pull requests answers exit 9.

## Repository roles, for `forge comments` (added after the recette of PR 206)

`forge comments` imports the comments of the human (the account `gh` is
logged in with, `gh api user --jq .login`) and of the accounts with write
access or more on the repository. Reading that role is not tried here either
(no GitHub access from the dev VM). What the documentation says, read on
2026-11-28 (https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user):

- **Endpoint.** `GET /repos/{owner}/{repo}/collaborators/{username}/permission`.
- **`permission`** gives "the legacy base roles of admin, write, read, and
  none"; "the maintain role is mapped to write and the triage role is mapped
  to read". **`role_name`** gives the assigned role's name, custom roles
  included.
- **Sources.** The permission is computed from "all sources of grants,
  including: repo, teams, organization, and enterprise"; the response cannot
  tell an organization grant from a repository one.
- **Not said:** what a non-collaborator gets (the page lists only a 404, "Resource
  not found"), the access the caller needs (the neighbouring "check if a user is a
  collaborator" needs push access), and bots or GitHub Apps.

What forge does with it: `gh api repos/<owner>/<repo>/collaborators/<login>/permission --jq .permission`,
once per login and per run; `admin` or `write` is imported; `read`, `none` or a
404 (an account GitHub does not know as a collaborator) is left out. Any other
failure (the network, a rate limit, a right the human lacks) stops the command,
naming the account and the reason, and nothing is imported. `author_association` is no longer read: it
holds for the whole organization, not for the repository. A bot (`type: Bot`, or
a login ending in `[bot]`) is left out without asking its role.

Left to check, on a real repository:

- The permission of an outside collaborator with write access, of an
  organization member with read access only, and of an account with no access
  (404, or `none`?).
- Whether a human with read access only can read the others' permissions (if not,
  every comment but theirs is left out, and the command says so, login by login).
