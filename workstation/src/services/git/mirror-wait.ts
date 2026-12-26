// A repository that does not answer holds a command for up to 30 minutes (PUSH_TIMEOUT_MS). While one level 2
// repository is slow, the human sees what is waited for and since when, and one Ctrl-C passes to the next
// repository instead of ending the command.
//
// What may be interrupted without leaving the repository doubtful: any command of `pushRepository`.
//   - the host's `receive init` / `end` / `default`: idempotent, a few bytes of state, redone by the next pass;
//   - the read (`git fetch`): writes only under refs/forge/mirror/ of the clone, and each reference by a
//     transaction; a cut leaves a temporary pack that git removes;
//   - the push: the host's receive-pack takes the objects into a quarantine and moves the references only once the
//     whole pack is in; a cut before that changes nothing. The reference updates are not atomic: a cut in the
//     middle of them can leave some moved and some not, until the next pass, which is forced (`--force --prune`)
//     and complete, so it brings the mirror to GitHub's state. `pushedAt` moves only when the host saw an `ok`.
// So the skipped repository is said late, with its last refresh, and the next pass redoes it from the start.
import type { Context, ExecOptions, ExecResult } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";

// A command silent for this long is told to the human, with what it waits for and since when.
export const NOTICE_AFTER_MS = 30_000;
// Code of an interrupted command (the shell's: 128 + SIGINT).
export const SKIPPED_CODE = 130;

// Where the skip comes from: `on` calls `fn` at each Ctrl-C and returns what removes it.
export type Interrupts = { on(fn: () => void): () => void };
export const processInterrupts: Interrupts = {
  on(fn) {
    process.on("SIGINT", fn);
    return () => { process.off("SIGINT", fn); };
  },
};

// A short name for a command: the git verb, or the forge-host command run over ssh. Never an address or a path.
export function describe(argv: string[]): string {
  if (argv[0] === "ssh") {
    const at = argv.indexOf("--");
    return at === -1 ? "ssh" : (argv[at + 1] ?? "").split(" ").slice(0, 4).join(" ");
  }
  if (argv[0] === "git") {
    let i = 1;
    while (argv[i] === "-c") i += 2;
    return `git ${argv[i] ?? ""}`.trim();
  }
  return argv[0] ?? "";
}

export type Attended = { ctx: Context; skipped(): boolean; waited(): string | null; stop(): void };

// The same context, whose commands tell a wait of `afterMs` and end at the human's Ctrl-C. The first Ctrl-C
// during a told wait skips the repository: the command ends (code 130) and no further command of it starts.
// A Ctrl-C when nothing is told yet keeps its usual effect.
export function attended(
  ctx: Context, repo: string, interrupts: Interrupts = processInterrupts, afterMs = NOTICE_AFTER_MS, now: () => Date = () => new Date(),
): Attended {
  let skipped = false;
  let waited: string | null = null;
  // The told wait now running, or null.
  let current: { label: string; since: Date } | null = null;
  const off = interrupts.on(() => {
    if (current === null) {
      // Nothing told: the default of Ctrl-C, end the command.
      off();
      process.kill(process.pid, "SIGINT");
      return;
    }
    skipped = true;
    waited = `${current.label} since ${current.since.toISOString()}`;
  });
  const bounded = Object.create(ctx) as Context;
  bounded.exec = async (argv: string[], opts: ExecOptions = {}): Promise<ExecResult> => {
    if (skipped) return { code: SKIPPED_CODE, stdout: "", stderr: "skipped by you\n" };
    const since = now();
    const label = describe(argv);
    const timer = setTimeout(() => {
      current = { label, since };
      ctx.err(printableText(`${repo}: still waiting for ${label} since ${since.toISOString()}; Ctrl-C skips ${repo} and goes on to the next repository`));
    }, afterMs);
    // `expired` is polled while the command runs and cuts it, as for a timeout.
    const expired = () => skipped || (opts.expired?.() ?? false);
    try {
      const r = await ctx.exec(argv, opts.timeoutMs === undefined ? opts : { ...opts, expired });
      return skipped ? { code: SKIPPED_CODE, stdout: "", stderr: "skipped by you\n" } : r;
    } finally {
      clearTimeout(timer);
      current = null;
    }
  };
  return { ctx: bounded, skipped: () => skipped, waited: () => waited, stop: off };
}
