#!/bin/sh
# Runs one engine command for the screen: each becomes `forge … --json` calls
# from this machine (docs/reading.md).
set -e
exec node "$(dirname "$0")/engine/cli.ts" "$@"
