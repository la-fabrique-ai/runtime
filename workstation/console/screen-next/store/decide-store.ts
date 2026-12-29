// The gestures that end a review, kept apart from the tab: « Livrer… », « Relancer » and « Accepter malgré le refus » open a terminal on a `forge` command and do nothing else. The terminal
// is where the human reads, answers (the key signs there) and says no; this store only validates what it is asked to run (terminal-argv.ts), asks the human for a yes before opening the
// one that accepts a refusal, and never runs a second ship beside one whose command still runs. No Herdr and no file here: the terminal is reached through `Launcher`, the marker the terminal's script writes through `Marker` (the engine reads it).
import { REUSED, terminalArgv, terminalStart, type DeliveryKind } from "../ticket/terminal-argv.ts";

export type Launcher = {
  /** Starts the terminal with these `hc` arguments; its address, or null when it did not start. */
  start(args: string[]): Promise<string | null>;
  alive(address: string): boolean;
  show(address: string, title: string): void;
};
/** What the marker of a terminal says (T-246.1; the engine reads the file): `none` was never launched, `running` has begun without an end, `finished` has its exit code, `unknown` cannot be told. */
export type MarkerReading = { state: "none" | "running" | "finished" | "unknown"; address?: string };
export type Marker = {
  /** A new launch of `slot`: the path the script writes its marker to, or null when the engine did not give one. */
  begin(slot: string): Promise<string | null>;
  /** What the marker says, or null when it cannot be read. */
  read(slot: string): Promise<MarkerReading | null>;
  /** The terminal's address, kept by the engine so a restarted console can find the terminal again. */
  address(slot: string, address: string): Promise<void>;
};
export type Opened = "opened" | "shown" | "refused" | "failed" | "busy" | "not-confirmed" | "unknown";

export class DecideStore {
  /** The ticket whose « accepter malgré le refus » waits for the human's yes. */
  confirming: string | null = null;
  /** What a terminal that did not start says. */
  failed: string | null = null;
  /** The kind whose command cannot be told to be over (T-246.1): nothing was started; the human closes the terminal, then clicks again. */
  unknown: string | null = null;
  private terminals = new Map<string, string>();
  private starting = new Set<string>();
  private launcher: Launcher;
  private marker: Marker;
  private home: () => string;
  private changed: () => void;

  constructor(launcher: Launcher, marker: Marker, home: () => string, changed: () => void) { this.launcher = launcher; this.marker = marker; this.home = home; this.changed = changed; }

  askAccept(id: string): void { this.confirming = id; this.changed(); }
  /** A no: nothing is run, nothing is asked of the host. */
  refuseAccept(): void { this.confirming = null; this.changed(); }
  leave(): void { if (this.confirming !== null || this.failed !== null || this.unknown !== null) { this.confirming = null; this.failed = null; this.unknown = null; } }

  /** Opens the terminal of a gesture for the ticket `ticket` of `host`. `id` keys what is kept (`host/ticket`); `argv` is what the engine gave, checked again here. */
  async open(kind: DeliveryKind, id: string, ticket: string, host: string, argv: readonly string[] | undefined, title: string): Promise<Opened> {
    const checked = terminalArgv(kind, argv, ticket, host);
    if (checked === null) return "refused";
    if (kind === "accept") {
      if (this.confirming !== id) return "not-confirmed";
      this.confirming = null;
    }
    const slot = `${kind}|${id}`;
    // A double click starts once: the second one finds the first still starting.
    if (this.starting.has(slot)) return "busy";
    this.starting.add(slot);
    try {
      let marker: string | null = null;
      if (REUSED.includes(kind)) {
        const verdict = await this.judge(slot, title);
        if (verdict !== "start") return verdict;
        marker = await this.marker.begin(slot);
        // The new launch has replaced the marker: the terminal of the previous one is no longer the followed one, so a start that fails leaves nothing to show in place of the command.
        this.terminals.delete(slot);
        if (marker === null) { this.failed = kind; return "failed"; }
      }
      this.failed = null;
      this.unknown = null;
      this.changed();
      let result: Opened = "failed";
      try {
        const address = await this.launcher.start(terminalStart(kind, checked, this.home(), marker ?? undefined));
        if (address !== null) {
          this.terminals.set(slot, address);
          if (marker !== null) void this.marker.address(slot, address).catch(() => {});
          this.launcher.show(address, title);
          result = "opened";
        }
      } catch { result = "failed"; }
      if (result === "failed") this.failed = kind;
      return result;
    } finally {
      this.starting.delete(slot);
      this.changed();
    }
  }

  /**
   * What a click on a kept gesture does, from the marker (a fact of this machine, never the terminal's text): a command that runs comes back and nothing starts; a command that is over starts
   * again in a new terminal (the old one is neither closed nor typed in); a state that cannot be told starts nothing while a terminal of the launch is alive (shown, and said), and nothing at all when no terminal is known; once Herdr no longer lists the terminal as live, the command cannot be going on and the next click starts it.
   */
  private async judge(slot: string, title: string): Promise<"start" | "shown" | "unknown"> {
    let reading: MarkerReading | null = null;
    try { reading = await this.marker.read(slot); } catch { reading = null; }
    const kept = this.terminals.get(slot) ?? reading?.address;
    const live = kept !== undefined && this.launcher.alive(kept);
    if (reading !== null && reading.state === "finished") return "start";
    if (reading !== null && reading.state === "none" && kept === undefined) return "start";
    if (live) {
      if (reading !== null && (reading.state === "running" || reading.state === "none")) { this.launcher.show(kept, title); return "shown"; }
      // A terminal that is there and a marker that cannot be told: shown, never started beside it, on every click.
      this.launcher.show(kept, title);
      return this.say(slot);
    }
    // Not alive. The terminal of this launch (its address, from this console or from the index the engine kept) is gone, so its command cannot be going on: that is the fact that lifts the doubt.
    if (kept !== undefined) return "start";
    // No terminal known and no end written: nothing says the command is over.
    return this.say(slot);
  }

  private say(slot: string): "unknown" {
    this.unknown = slot.split("|")[0]!;
    this.changed();
    return "unknown";
  }
}
