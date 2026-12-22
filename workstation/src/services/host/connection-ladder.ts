// The ladder of T-6 (backoff.ts), shared between processes: after a failed open of the shared
// connection, the next try of ANY forge process of this machine (a command, the console's engine, a
// Herdr App machine) waits for the same rung. A file next to the sockets (~/.ssh/forge-cm/<host>.ladder,
// 0600 in a 0700 directory, like the lock), not memory: the processes that reconnect together after
// a fall are separate ones, and each new connection counts against this machine's address on a
// public host (the firewall's rate).
//
// Only the process that holds the open's lock writes it (connection.ts); anyone reads it. A file that
// is unreadable or says something odd means no wait: it can never block the host for longer than the
// ladder's last rung, whatever it holds.
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sshDir } from "../install/paths.ts";
import { RETRY_LADDER_MS, retryDelayMs } from "./backoff.ts";
import type { LaptopHost } from "./state.ts";

export const ladderPath = (host: Pick<LaptopHost, "name">): string => join(sshDir(), "forge-cm", `${host.name}.ladder`);

const MAX_WAIT_MS = RETRY_LADDER_MS.at(-1)!;

export class ConnectionLadder {
  private path: string;
  private now: () => number;
  constructor(host: Pick<LaptopHost, "name">, now: () => number = Date.now) {
    this.path = ladderPath(host);
    this.now = now;
  }

  private read(): { failures: number; retryAt: number } | null {
    try {
      const v = JSON.parse(readFileSync(this.path, "utf8")) as { failures?: unknown; retryAt?: unknown };
      if (typeof v.failures !== "number" || !Number.isInteger(v.failures) || v.failures < 1) return null;
      if (typeof v.retryAt !== "number" || !Number.isFinite(v.retryAt)) return null;
      return { failures: v.failures, retryAt: v.retryAt };
    } catch { return null; }
  }

  /** Milliseconds left before another open may be tried; 0 when it may. */
  blockedFor(): number {
    const s = this.read();
    return s === null ? 0 : Math.min(MAX_WAIT_MS, Math.max(0, s.retryAt - this.now()));
  }

  /** The last open failed for want of an answer from the host: the next one asks whether it answers before it signs. */
  failing(): boolean {
    return this.read() !== null;
  }

  /** An open failed: the next one waits for the next rung. Called under the open's lock. */
  failed(): void {
    const n = (this.read()?.failures ?? 0) + 1;
    const tmp = `${this.path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify({ failures: n, retryAt: this.now() + retryDelayMs(n) }), { mode: 0o600 });
    renameSync(tmp, this.path);
  }

  /** The connection is there: the ladder starts over. */
  succeeded(): void {
    rmSync(this.path, { force: true });
  }
}
