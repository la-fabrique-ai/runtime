// What the Hosts page knows (T-210.3): whether it is the page shown, what the engine read of this machine's side of every host (`hosts.state`: the inventory, the file `forge update` left, the lag,
// the last reading, Lima's answer for a silent VM, this machine) and what the human opened (the menu « Ajouter un hôte », « Voir la sortie » of a host). It reads only, and one reading serves
// every card: no read of a host per card or per turn (the cards' Project line is the summary of the reading `projects.list` and the Project page already keep). It says the hosts that do not answer
// (not the ones whose connection is closed: nothing is asked of them), so a refused connection leads to no request. No Herdr in it.
import type { HostsState } from "../../engine/contract.ts";
import { hostsPageModel } from "../hosts/page-model.ts";
import { stateOf } from "../hosts/card-model.ts";
import type { HostsPageModel } from "../hosts/types.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import { HostsGestures } from "./hosts-gestures.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

const READ_EVERY_MS = 6_000;
const failure = (error: unknown): string => (error instanceof Error ? error.message : "Lecture impossible.");

export class HostsStore {
  /** The page shown (else another one of the menu). */
  active: boolean;
  /** « Ajouter un hôte »: its menu is open. */
  addOpen = false;
  state: Loadable<HostsState> | undefined;
  private outputOpen = new Set<string>();
  private shell: ShellStore;
  private read: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;
  private readAt = -Infinity;
  private reading = false;
  private again = false;
  /** The gestures that act on the page (T-211.2): « Rouvrir », « Détacher », « Choisir un dossier ». */
  readonly gestures: HostsGestures;

  constructor(shell: ShellStore, read: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}, write: Reader = read) {
    this.shell = shell; this.read = read; this.now = now; this.changed = changed; this.active = active; this.keep = keep;
    this.gestures = new HostsGestures(read, write, changed, {
      card: (host) => { const c = this.state?.phase === "ready" ? this.state.value.hosts.find((h) => h.host === host) : undefined; return c === undefined ? null : { attached: c.attached, kind: c.kind }; },
      arrived: (state) => { this.state = arrived(state); },
      reload: () => { this.reload(); },
      refreshProjects: () => this.shell.refresh(),
    });
  }

  /** A write changed what `hosts.state` says: it is read again now (after the reading in flight, if there is one). */
  private reload(): void {
    if (this.reading) { this.again = true; return; }
    this.readAt = -Infinity; this.refresh();
  }

  open(): void { this.active = true; this.keep(true); this.changed(); this.refresh(); }
  close(): void { if (!this.active) return; this.active = false; this.addOpen = false; this.keep(false); this.changed(); }

  /** The page is shown, or the console has no host (the page with no host needs the argv of its two gestures). */
  private wanted(): boolean { return this.active || (this.shell.projects.phase === "ready" && this.shell.projects.value.length === 0); }

  /** One turn of the timer: the reading is made again when it is due. */
  tick(): void { if (this.wanted()) this.refresh(); }

  private refresh(): void {
    if (this.reading || this.now() - this.readAt < READ_EVERY_MS) return;
    void this.readState();
  }

  private async readState(): Promise<void> {
    this.reading = true; this.readAt = this.now();
    // Only the hosts that do not answer: a Lima one among them is asked of Lima, once. A host whose connection is closed (a signature asked, not given) is not in the list.
    const unreachable = this.shell.shownProjects.filter((p) => stateOf(p) === "silent").map((p) => p.host).slice(0, 50);
    try {
      const reply = await this.read("hosts.state", unreachable.length === 0 ? {} : { unreachable });
      this.state = "data" in reply ? arrived(reply.data as HostsState) : missed(this.state, reply.error.message);
    } catch (error) { this.state = missed(this.state, failure(error)); }
    this.reading = false;
    this.changed();
    if (this.again) { this.again = false; this.reload(); }
  }

  /** What the page draws. */
  model(now: number = this.now()): HostsPageModel {
    const projects = this.shell.projects.phase === "ready" ? this.shell.shownProjects : null;
    return hostsPageModel({ projects, state: this.state, now, outputOpen: this.outputOpen, addOpen: this.addOpen, gestures: this.gestures.view() });
  }

  /** The line under the header's title; null until the hosts are known. */
  summary(): string | null { return this.model().summary; }

  toggleAdd(): void { this.addOpen = !this.addOpen; this.changed(); }
  closeAdd(): void { if (this.addOpen) { this.addOpen = false; this.changed(); } }

  /** « Voir la sortie » / « Masquer la sortie » of a host: the output is the file's, already read. */
  toggleOutput(host: string): void {
    if (!this.outputOpen.delete(host)) this.outputOpen.add(host);
    this.changed();
  }
}
