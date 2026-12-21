// `--watch` of `forge team status` and `forge tickets` (T-33): the same reading, drawn again in place
// when something changes, until Ctrl-C. It adds no verb to the protocol: each turn is the reading the
// command already makes, over the host's shared connection (services/host/connection.ts).
//
// That connection is opened once, by the command's start (forge.ts), and never here: before each
// turn the loop only asks ssh whether the master is still there (`ssh -O check`). A master that is
// gone ends the loop, which says so; reopening it would sign again and, with a hardware key, ask
// for a touch that nobody is there to give.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { retryDelayMs } from "./backoff.ts";
import { connectionOpen } from "./connection.ts";
import type { LaptopHost } from "./state.ts";

// Between two readings: often enough to follow a team, rarely enough that the host is not loaded.
export const WATCH_INTERVAL_MS = 5_000;
// A line that just changed stays marked for this long.
export const MARK_MS = 15_000;
const BELL = "\x07";
const HOME_AND_CLEAR = "\x1b[H\x1b[2J";

export type Frame = {
  lines: string[];
  // The tickets that wait for the human in this reading: one that was not there in the last reading rings the bell.
  waiting?: string[];
};

export type WatchOptions = {
  // Ends the loop after the turn it is in (a test; the command otherwise runs until killed).
  stop?: AbortSignal;
  // Whether the output is a terminal; absent: standard output's own.
  tty?: boolean;
  // The reading, which fails with `unreachable` for a host that does not answer.
  read: () => Promise<Frame>;
  unreachable: (e: unknown) => boolean;
};

// The line's identity from one reading to the next: its first word, and how many lines had it before.
function keys(lines: string[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const word = l.trim().split(/\s+/)[0] ?? "";
    const n = seen.get(word) ?? 0;
    seen.set(word, n + 1);
    return `${word}#${n}`;
  });
}

const clock = (d: Date) => d.toTimeString().slice(0, 8);

export function requireTerminal(opts: { tty?: boolean }): void {
  if ((opts.tty ?? process.stdout.isTTY) !== true) {
    throw new ForgeError("--watch needs a terminal: without one, run the command without --watch (a program reads the plain form, or --json)");
  }
}

// 0 when stopped by `opts.stop`, 1 when the shared connection is closed.
export async function watch(ctx: Context, host: LaptopHost, opts: WatchOptions): Promise<number> {
  requireTerminal(opts);
  const pause = (ms: number) => new Promise<void>((resolve) => {
    if (opts.stop?.aborted) return resolve();
    const timer = ctx.sleep === undefined ? setTimeout(resolve, ms) : undefined;
    if (timer === undefined) void ctx.sleep!(ms).then(resolve);
    opts.stop?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  let frame: Frame | null = null;
  let lastRead: Date | null = null;
  let marked = new Map<string, { line: string; until: number }>();
  let previous = new Map<string, string>();
  let waiting: Set<string> | null = null;
  let failures = 0;
  for (;;) {
    if (!(await connectionOpen(ctx, host))) {
      ctx.err(`the shared connection to ${host.name} is closed: the watch stops (it never opens another one by itself; run forge connection open, then the command again)`);
      return 1;
    }
    let silent: string | null = null;
    try {
      const f = await opts.read();
      const now = Date.now();
      const k = keys(f.lines);
      const next = new Map<string, string>();
      f.lines.forEach((l, i) => next.set(k[i]!, l));
      // The first reading marks nothing: everything would be new.
      if (frame !== null) {
        for (const [key, l] of next) if (previous.get(key) !== l) marked.set(key, { line: l, until: now + MARK_MS });
      }
      const wait = new Set(f.waiting ?? []);
      const ring = waiting !== null && [...wait].some((id) => !waiting!.has(id));
      waiting = wait;
      previous = next;
      frame = f;
      lastRead = new Date(now);
      failures = 0;
      draw(ctx, f, k, marked, null, ring);
    } catch (e) {
      if (!opts.unreachable(e)) throw e;
      failures += 1;
      silent = oneLine((e as Error).message);
      const key = frame === null ? [] : keys(frame.lines);
      if (frame === null) {
        ctx.out(`${HOME_AND_CLEAR}${host.name} does not answer, and nothing was read yet: ${silent}`);
      } else {
        draw(ctx, frame, key, marked, `${host.name} does not answer since the last reading at ${clock(lastRead!)}: ${silent}`, false);
      }
    }
    if (opts.stop?.aborted) return 0;
    // An expired mark is dropped for the next drawing.
    marked = new Map([...marked].filter(([, m]) => m.until > Date.now()));
    await pause(Math.max(WATCH_INTERVAL_MS, retryDelayMs(failures)));
    if (opts.stop?.aborted) return 0;
  }
}

// The failure as the one line the screen shows: the message's lines joined, so that the sentence
// banHint adds after the first line (the firewall may block this address; stop retrying) is not lost.
export function oneLine(message: string): string {
  return printableText(message).split("\n").map((l) => l.trim()).filter((l) => l !== "").join(" ");
}

function draw(ctx: Context, f: Frame, k: string[], marked: Map<string, { line: string; until: number }>, note: string | null, ring: boolean): void {
  const now = Date.now();
  const body = f.lines.map((l, i) => ((marked.get(k[i]!)?.until ?? 0) > now ? `* ${l}` : `  ${l}`));
  const head = note === null ? [] : [note, ""];
  ctx.out(`${HOME_AND_CLEAR}${head.concat(body).join("\n")}${ring ? BELL : ""}`);
}
