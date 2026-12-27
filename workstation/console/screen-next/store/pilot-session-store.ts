// The gestures of the Pilot's session on the page « Pilote »: « Nouvelle session », « Relancer maintenant » of the banner, « Démarrer le Pilote ». All three are the engine's
// `agents.restartPilot {host, cut?}`: with no session it simply starts one, with one it starts it anew (the turn in progress and the conversation are cut, the lines waiting for the Pilot are kept).
// An irreversible gesture, so while the Pilot works the human is asked first and a no sends nothing; the host itself answers `working: true` without cutting when the Pilot works and no
// `cut` was sent, which asks the screen again. One gesture at a time. No Herdr here.
import type { Reader } from "./shell-store.ts";

export class PilotSessionStore {
  /** The question « couper le tour en cours et la conversation ? » waits for the human. */
  confirming = false;
  /** The host the question was asked for: a yes never goes to another one. */
  private askedFor: string | null = null;
  /** A gesture is on its way to the host (a start can take minutes). */
  busy = false;
  /** What the host refused, as it said it; cleared by the next gesture. */
  failed: string | null = null;
  private write: Reader;
  private changed: () => void;
  private after: () => void;

  constructor(write: Reader, changed: () => void, after: () => void) { this.write = write; this.changed = changed; this.after = after; }

  /** Whether the question is up for this host (a question asked on another host is not shown, nor answered, here). */
  confirmingFor(host: string | null): boolean { return this.confirming && host !== null && host === this.askedFor; }

  /** « Nouvelle session » or « Relancer maintenant »: `working` is whether the Pilot has a turn in progress (working or blocked). */
  ask(host: string, working: boolean): void {
    if (this.busy) return;
    if (working) { this.failed = null; this.confirming = true; this.askedFor = host; this.changed(); return; }
    void this.run(host, false);
  }

  /** « Démarrer le Pilote »: no session runs, so nothing is cut and nothing is asked (unless the host finds one working after all). */
  start(host: string): Promise<void> { return this.busy ? Promise.resolve() : this.run(host, false); }

  /** The human said yes to the cut. */
  yes(host: string): Promise<void> {
    if (!this.confirming || this.busy) return Promise.resolve();
    const asked = this.askedFor;
    this.confirming = false;
    if (asked !== host) { this.changed(); return Promise.resolve(); }
    return this.run(host, true);
  }

  /** A no: nothing is sent. */
  no(): void { if (this.confirming) { this.confirming = false; this.changed(); } }

  /** The page is left or the host changed: a question that was open is dropped, never answered by itself. */
  leave(): void { this.confirming = false; this.failed = null; }

  private async run(host: string, cut: boolean): Promise<void> {
    this.busy = true;
    this.failed = null;
    this.changed();
    try {
      const reply = await this.write("agents.restartPilot", { host, ...(cut ? { cut: true } : {}) });
      if ("error" in reply) this.failed = reply.error.message;
      else if (!cut && (reply.data as { working?: unknown } | null)?.working === true) { this.confirming = true; this.askedFor = host; }
    } catch { this.failed = ""; } finally {
      this.busy = false;
    }
    this.changed();
    this.after();
  }
}
