// How the laptop retries a host that does not answer (T-6, fail2ban counts each SSH connection
// cut before authentication as a failure): a delay that grows with the failures and is bounded,
// and the sessions of one host never opened in the same second.

// 2 s, 5 s, 15 s, 60 s, then 60 s.
export const RETRY_LADDER_MS = [2000, 5000, 15000, 60000] as const;

/** The wait after the `failures`-th failure in a row; 0 for none. */
export function retryDelayMs(failures: number): number {
  if (failures <= 0) return 0;
  return RETRY_LADDER_MS[Math.min(failures, RETRY_LADDER_MS.length) - 1]!;
}

// Two sessions of the same host start at least this far apart.
export const SPACING_MS = 1000;

// What a long-lived process (the console's engine) knows of each host it reads.
export class HostGate {
  private failures = new Map<string, number>();
  private retryAt = new Map<string, number>();
  private lastStart = new Map<string, number>();
  private now: () => number;
  // `spacingMs` is for the tests of the engine (console/engine/rpc.ts, `useGateForTests`): production always takes SPACING_MS.
  private spacingMs: number;
  constructor(now: () => number = Date.now, spacingMs: number = SPACING_MS) { this.now = now; this.spacingMs = spacingMs; }

  /** Milliseconds left before the host may be tried again; 0 when it may. */
  blockedFor(host: string): number {
    return Math.max(0, (this.retryAt.get(host) ?? 0) - this.now());
  }

  /** Reserves the start of a session: the milliseconds to wait so that it starts a second after the previous one. */
  reserve(host: string): number {
    const at = Math.max(this.now(), (this.lastStart.get(host) ?? -Infinity) + this.spacingMs);
    this.lastStart.set(host, at);
    return at - this.now();
  }

  // One failure per blocked window: reads that were already on their way when the first one failed count with it.
  failed(host: string): void {
    if (this.blockedFor(host) > 0) return;
    const n = (this.failures.get(host) ?? 0) + 1;
    this.failures.set(host, n);
    this.retryAt.set(host, this.now() + retryDelayMs(n));
  }

  succeeded(host: string): void {
    this.failures.delete(host);
    this.retryAt.delete(host);
  }
}
