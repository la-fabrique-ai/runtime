#!/bin/bash
# Runs `node --test` with the options and files given, with git cut off from the
# machine: no global or system config (a signing key, a hook path, an identity
# that would only pass on the developer's own machine), and a fixed test
# identity so commits in throwaway repositories always have an author.
set -e

export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test
export GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test
export GIT_COMMITTER_EMAIL=test@example.com

# Every folder a test makes with mkdtemp(tmpdir()) lands in one folder of this
# run, removed on exit whatever the result (a failing test, a signal): nothing a
# suite creates stays in /tmp. A caller's own TMPDIR is only the parent.
RUN_TMP="$(mktemp -d)"
trap 'rm -r -f "$RUN_TMP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export TMPDIR="$RUN_TMP"

# Not exec: the trap has to run after node.
node --test "$@"
