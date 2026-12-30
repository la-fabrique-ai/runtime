#!/bin/sh
# Measures the console's reads against your host (budget: 300 ms hot for a ticket's page; docs/reading.md, « The reading budget »).
#   workstation/console/measure.sh --writes [--json]   (reads the durations of the write gestures kept on this machine; no host)
#   workstation/console/measure.sh <host-alias> [--ticket <id>] [--rounds <n>] [--rest <seconds>] [--json]
# Reads only: nothing is written on the host (the same read verbs the console sends, and /proc/stat); the temporary
# files are on this machine and removed at the end.
set -e
exec node "$(dirname "$0")/engine/cli.ts" measure "$@"
