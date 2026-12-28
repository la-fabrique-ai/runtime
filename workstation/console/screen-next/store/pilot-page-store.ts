// What the page « Pilote » knows besides the host's list of tickets and the conversation's reading: whether it is the page shown, and the control's line of the
// team (`team.list`: the session's outdated instructions, the restart owed). Read while the page is shown, never emptied by a failed read. No Herdr in it.
import type { TeamMember } from "../../engine/contract.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

const READ_EVERY_MS = 6_000;

export class PilotPageStore {
  /** The page shown. */
  active: boolean;
  /** The control's line of each host's team, as the last read gave it. */
  private control = new Map<string, Pick<TeamMember, "pilotStale" | "pilotRestart">>();
  private reading = new Set<string>();
  private readAt = new Map<string, number>();
  private shell: ShellStore;
  private read: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;

  constructor(shell: ShellStore, read: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}) {
    this.shell = shell; this.read = read; this.now = now; this.changed = changed; this.active = active; this.keep = keep;
  }

  open(): void {
    if (this.active) return;
    this.active = true;
    this.keep(true);
    this.changed();
    this.refresh();
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.keep(false);
    this.changed();
  }

  tick(): void { if (this.active) this.refresh(); }

  controlOf(host: string | null): Pick<TeamMember, "pilotStale" | "pilotRestart"> | null {
    return host === null ? null : this.control.get(host) ?? null;
  }

  private refresh(): void {
    const host = this.shell.host;
    if (host === null || this.reading.has(host) || this.now() - (this.readAt.get(host) ?? -Infinity) < READ_EVERY_MS) return;
    void this.readTeam(host);
  }

  private async readTeam(host: string): Promise<void> {
    this.reading.add(host);
    this.readAt.set(host, this.now());
    try {
      const reply = await this.read("team.list", { host });
      if ("data" in reply && Array.isArray(reply.data)) {
        const line = (reply.data as TeamMember[]).find((m) => m.kind === "control");
        this.control.set(host, line === undefined ? {} : { ...(line.pilotStale ? { pilotStale: true as const } : {}), ...(line.pilotRestart ? { pilotRestart: line.pilotRestart } : {}) });
      }
    } catch { /* the line stays as it was: a failed read says nothing new */ } finally {
      this.reading.delete(host);
    }
    this.changed();
  }
}
