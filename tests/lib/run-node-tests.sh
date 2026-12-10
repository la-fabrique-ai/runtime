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

exec node --test "$@"
