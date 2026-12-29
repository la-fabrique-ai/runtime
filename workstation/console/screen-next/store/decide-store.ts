// The gestures that end a review, kept apart from the tab: « Livrer… », « Relancer » and « Accepter malgré le refus » open a terminal on a `forge` command and do nothing else. The terminal
// is where the human reads, answers (the key signs there) and says no; this store only validates what it is asked to run (terminal-argv.ts), asks the human for a yes before opening the
// one that accepts a refusal, and never runs a second ship beside one that is alive. No Herdr here: the terminal is reached through `Launcher`.
import { REUSED, terminalArgv, terminalStart, type DeliveryKind } from "../ticket/terminal-argv.ts";

export type Launcher = {
  /** Starts the terminal with these `hc` arguments; its address, or null when it did not start. */
  start(args: string[]): Promise<string | null>;
  alive(address: string): boolean;
  show(address: string, title: string): void;
};
export type Opened = "opened" | "shown" | "refused" | "failed" | "busy" | "not-confirmed";

export class DecideStore {
  /** The ticket whose « accepter malgré le refus » waits for the human's yes. */
  confirming: string | null = null;
  /** What a terminal that did not start says. */
  failed: string | null = null;
  private terminals = new Map<string, string>();
  private starting = new Set<string>();
  private launcher: Launcher;
  private home: () => string;
  private changed: () => void;

  constructor(launcher: Launcher, home: () => string, changed: () => void) { this.launcher = launcher; this.home = home; this.changed = changed; }

  askAccept(id: string): void { this.confirming = id; this.changed(); }
  /** A no: nothing is run, nothing is asked of the host. */
  refuseAccept(): void { this.confirming = null; this.changed(); }
  leave(): void { if (this.confirming !== null || this.failed !== null) { this.confirming = null; this.failed = null; } }

  /** Opens the terminal of a gesture for the ticket `ticket` of `host`. `id` keys what is kept (`host/ticket`); `argv` is what the engine gave, checked again here. */
  async open(kind: DeliveryKind, id: string, ticket: string, host: string, argv: readonly string[] | undefined, title: string): Promise<Opened> {
    const checked = terminalArgv(kind, argv, ticket, host);
    if (checked === null) return "refused";
    if (kind === "accept") {
      if (this.confirming !== id) return "not-confirmed";
      this.confirming = null;
    }
    const slot = `${kind}|${id}`;
    const kept = this.terminals.get(slot);
    // A ship that is alive comes back; a second one never starts beside it (it may be signing); nor a second `forge project`, which writes the project, nor a second `forge update`, `install`,
    // `remove` or `attach` (T-210.3: they write the host and this machine). The others start afresh.
    if (REUSED.includes(kind) && kept !== undefined && this.launcher.alive(kept)) { this.launcher.show(kept, title); return "shown"; }
    if (this.starting.has(slot)) return "busy";
    this.starting.add(slot);
    this.failed = null;
    this.changed();
    let result: Opened = "failed";
    try {
      const address = await this.launcher.start(terminalStart(kind, checked, this.home()));
      if (address !== null) { this.terminals.set(slot, address); this.launcher.show(address, title); result = "opened"; }
    } catch { result = "failed"; }
    this.starting.delete(slot);
    if (result === "failed") this.failed = kind;
    this.changed();
    return result;
  }
}
