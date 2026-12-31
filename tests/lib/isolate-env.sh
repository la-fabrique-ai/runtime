# Sourced, never run, by tests/lib/run-node-tests.sh and tests/lib/run-bash-tests.sh: cuts the user's folders off
# for one run, so that no test reads or writes the real configuration of the
# machine. Needs RUN_TMP (the run's own folder, removed on exit).
#
# Why variables are REMOVED rather than redirected: the code reads
# XDG_CONFIG_HOME first and only then FORGE_HOME/.config (paths.ts of the
# workstation and of the host). A test that sets FORGE_HOME to its own folder
# found, in a CI that defines XDG_CONFIG_HOME, the real folder instead. With the
# variable gone the code falls back on FORGE_HOME/.config: the folder each test
# chose. A shared redirect folder would only move the defect (two tests of the
# run writing at the same place). A test that sets an XDG variable itself keeps
# its own: it is set after this file ran.
#
# The real places, kept before the cut for the check at the end of the run.
FORGE_REAL_DIRS=(
  "${XDG_CONFIG_HOME:-$HOME/.config}/agent-forge"
  "${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app"
  "${XDG_DATA_HOME:-$HOME/.local/share}/agent-forge"
  "${XDG_STATE_HOME:-$HOME/.local/state}/agent-forge"
  "${XDG_CACHE_HOME:-$HOME/.cache}/agent-forge"
)
# The same places for the guard module loaded before each Node test file
# (real-dirs-guard.mjs), which names the test that writes there.
FORGE_REAL_DIRS_GUARD="$(IFS=:; echo "${FORGE_REAL_DIRS[*]}")"
export FORGE_REAL_DIRS_GUARD
FORGE_REAL_MARK="$RUN_TMP/real-dirs.mark"
: > "$FORGE_REAL_MARK"

# HOME is a folder of the run (what os.homedir() gives a test that sets no FORGE_HOME).
mkdir -p "$RUN_TMP/home"
export HOME="$RUN_TMP/home"

# The XDG folders, and every variable that is a path to a folder of the machine.
# Unset, each falls back under FORGE_HOME or HOME, so under the run.
unset XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME XDG_RUNTIME_DIR
unset FORGE_HOME FORGE_MIRRORS FORGE_WORKSPACES FORGE_MEMORIES FORGE_SSH_DIR \
  FORGE_CONSOLE_HOME MISSION_CONTROL_HOME HERDR_APP_HOME HERDR_CONFIG_PATH \
  FORGE_INVOKED_AS FORGE_REPO_DIR FORGE_API_RUNTIME

# After the run: prints what a test wrote under a real folder, if anything.
# The runner cannot tell which test did it: the files name the writer.
isolate_env_leaks() {
  local d
  for d in "${FORGE_REAL_DIRS[@]}"; do
    [ -d "$d" ] && find "$d" -newer "$FORGE_REAL_MARK" 2>/dev/null
  done
  return 0
}
