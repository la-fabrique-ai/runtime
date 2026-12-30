// T-241.3: what the console's engine and a screen both say of a long command it runs for a host (`forge update`, later `forge install`): the closed lists (kinds, states, what
// stops a launch and the gesture that settles each) and the bounds. One source: the engine (workstation/console/engine/host-run-*.ts) writes and reads them, the page of the Hosts
// reads them. Nothing here reads a file or runs a program.
export const RUN_KINDS = ["update", "install"] as const;
export type RunKind = (typeof RUN_KINDS)[number];

/** `running`: the process is there. `done`, `failed`: it ended (`failed` names the step it was in when it can). `interrupted`: it is gone and no end was left: the machine stopped, or it was killed. */
export const RUN_STATES = ["running", "done", "failed", "interrupted"] as const;
export type RunState = (typeof RUN_STATES)[number];

/**
 * What stops a launch, each with the gesture that settles it (a closed word the screen writes a sentence for). The same list refuses the launch: the engine reads it again, whatever the screen saw.
 * - `dependencies_missing`: the clone this machine's forge runs from has no `node_modules` (`install-dependencies`: run `pnpm install` there, in a terminal).
 * - `other_clone`: the `forge` the console would run is not the one of the clone it works in (`same-clone`: give the console that clone's `forge`, or open the console of the other).
 * - `connection_closed`: the shared connection to the host is closed; the engine never opens it (`reopen`: the human's « Rouvrir »).
 * - `running_here`: an update or an installation of this host is under way from this machine (`wait`).
 * - `running_elsewhere`: the host's lock says one is under way from another machine (`wait`).
 * - `installed_elsewhere`: the host was installed from another machine and only attached here (`elsewhere`: do it from the machine that installed it).
 */
export const RUN_BLOCKS = {
  dependencies_missing: "install-dependencies",
  other_clone: "same-clone",
  connection_closed: "reopen",
  running_here: "wait",
  running_elsewhere: "wait",
  installed_elsewhere: "elsewhere",
} as const;
export type RunBlockCode = keyof typeof RUN_BLOCKS;
export type RunGesture = (typeof RUN_BLOCKS)[RunBlockCode];
export const isRunBlock = (v: unknown): v is RunBlockCode => typeof v === "string" && Object.hasOwn(RUN_BLOCKS, v);

/** The bounds of what is kept and shown of a run: the output (lines, characters of a line), what is read back of the files the command writes, and the delays of the process check. */
export const RUN_BOUNDS = {
  outputLines: 200,
  lineChars: 200,
  /** What is read of the command's output file at a time (its end). */
  tailBytes: 262_144,
  /** Past this size the output file is cut back to its end: a command that never stops cannot fill the disk. */
  fileBytes: 4 * 1024 * 1024,
  /** What is read of the steps file the command writes. */
  stepsBytes: 65_536,
  /** A `running` state older than this has no live process, whatever a process number says (numbers are reused). */
  maxAgeMs: 6 * 60 * 60 * 1000,
  /** The time between the state being written and the process number being known: a launch younger than this, by a live engine, still counts as running. */
  launchWindowMs: 30_000,
} as const;
