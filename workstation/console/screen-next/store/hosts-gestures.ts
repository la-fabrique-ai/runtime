// The gestures of the Hosts page that act here (T-211.2), each through one action of the engine and nothing else: « Rouvrir » (`host.reconnect`: one request per click, a refusal stays said, nothing
// asks again by itself), « Détacher » (a question first; `hosts.detach` only after a yes, a no does nothing), « Choisir un dossier » (`briefs-folder.list` one folder at a time, `briefs-folder.choose` writes
// the briefs folder of the host, checked again by the engine). What is open is kept here, apart from what the engine read. No Herdr, no program, no file.
import type { HostsState } from "../../engine/contract.ts";
import { NO_GESTURES, type BriefsFolderRead, type BriefsPickerState, type DetachState, type GestureStates, type ReopenState } from "../hosts/gesture-types.ts";
import { LOADING, arrived } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import type { Reader } from "./shell-store.ts";

const W = WORDS.hostsPage;
const said = (message: unknown, fallback: string): string => (typeof message === "string" && message.trim() !== "" ? [...message].slice(0, 300).join("") : fallback);
const failure = (error: unknown, fallback: string): string => (error instanceof Error ? said(error.message, fallback) : fallback);

export type GestureHooks = {
  /** What this machine knows of a host, as last read (null: not read). */
  card(host: string): { attached: boolean; kind: "remote" | "lima" } | null;
  /** The engine's new list of hosts, after a detach. */
  arrived(state: HostsState): void;
  /** Read `hosts.state` again at once (a write changed what it says). */
  reload(): void;
  /** Read the rail's list again (a connection opened, a host gone). */
  refreshProjects(): Promise<void>;
};

export class HostsGestures {
  private reopens = new Map<string, ReopenState>();
  private detaches = new Map<string, DetachState>();
  private pickers = new Map<string, BriefsPickerState>();
  private read: Reader;
  private write: Reader;
  private changed: () => void;
  private hooks: GestureHooks;

  constructor(read: Reader, write: Reader, changed: () => void, hooks: GestureHooks) {
    this.read = read; this.write = write; this.changed = changed; this.hooks = hooks;
  }

  view(): GestureStates { return this.reopens.size + this.detaches.size + this.pickers.size === 0 ? NO_GESTURES : { reopen: this.reopens, detach: this.detaches, picker: this.pickers }; }

  // ---- « Rouvrir »: one click, one request
  async reopen(host: string): Promise<void> {
    if (this.reopens.get(host)?.phase === "asking") return; // the request of the click is still out: a second click adds none
    const state: ReopenState = { phase: "asking", message: null };
    this.reopens.set(host, state); this.changed();
    let reply;
    try { reply = await this.write("host.reconnect", { host }); } catch (error) { reply = { error: { code: "failed", message: failure(error, "") } }; }
    if ("error" in reply) { state.phase = "refused"; state.message = said(reply.error.message, W.reopenFailed); }
    else if ((reply.data as { connection?: string } | undefined)?.connection === "connected") this.reopens.delete(host);
    else { state.phase = "refused"; state.message = W.reopenRefused; }
    this.changed();
    await this.hooks.refreshProjects(); // the rail's list says what the connection is now; it makes no request to the host
    this.hooks.reload();
  }

  // ---- « Détacher »
  /** Opens the question: only for an attached host that is not a Lima VM (the engine refuses the others by itself too). */
  askDetach(host: string): void {
    const card = this.hooks.card(host);
    if (card === null || !card.attached || card.kind === "lima" || this.detaches.has(host)) return;
    this.detaches.set(host, { phase: "asking", error: null }); this.changed();
  }
  /** A no: nothing is removed and nothing runs. */
  cancelDetach(host: string): void {
    if (this.detaches.get(host)?.phase !== "asking") return;
    this.detaches.delete(host); this.changed();
  }
  /** A yes. */
  async confirmDetach(host: string): Promise<void> {
    const state = this.detaches.get(host);
    if (state === undefined || state.phase !== "asking") return;
    state.phase = "detaching"; state.error = null; this.changed();
    let reply;
    try { reply = await this.write("hosts.detach", { host }); } catch (error) { reply = { error: { code: "failed", message: failure(error, "") } }; }
    if ("error" in reply) { state.phase = "asking"; state.error = said(reply.error.message, W.detach.failed); return this.changed(); }
    this.detaches.delete(host);
    const data = reply.data as { hosts?: HostsState } | undefined;
    if (data?.hosts !== undefined) this.hooks.arrived(data.hosts);
    this.changed();
    await this.hooks.refreshProjects();
  }

  // ---- « Choisir un dossier »
  /** The gesture is « Fermer » while the picker is open: closing changes nothing. */
  async togglePicker(host: string): Promise<void> {
    if (this.pickers.has(host)) { this.pickers.delete(host); return this.changed(); }
    if (this.hooks.card(host) === null) return;
    const picker: BriefsPickerState = { read: LOADING, selected: null, choosing: false, error: null };
    this.pickers.set(host, picker); this.changed();
    await this.list(host, picker, undefined);
  }
  private async list(host: string, picker: BriefsPickerState, path: string | undefined): Promise<void> {
    picker.selected = null; picker.error = null; picker.read = LOADING; this.changed();
    try {
      const reply = await this.read("briefs-folder.list", { host, ...(path === undefined ? {} : { path }) });
      picker.read = "data" in reply ? arrived(reply.data as BriefsFolderRead) : { phase: "failed", error: said(reply.error.message, W.picker.readFailed) };
    } catch (error) { picker.read = { phase: "failed", error: failure(error, W.picker.readFailed) }; }
    this.changed();
  }
  private open(host: string): { picker: BriefsPickerState; here: BriefsFolderRead } | null {
    const picker = this.pickers.get(host);
    if (picker === undefined || picker.choosing || picker.read.phase !== "ready") return null;
    return { picker, here: picker.read.value };
  }
  /** A folder of the list opens: the path is the listed one and the name, never a typed path. */
  openFolder(host: string, name: string): void {
    const o = this.open(host);
    if (o === null || !o.here.entries.some((e) => e.name === name)) return;
    void this.list(host, o.picker, `${o.here.path.replace(/\/+$/, "")}/${name}`);
  }
  parentFolder(host: string): void {
    const o = this.open(host);
    if (o === null || o.here.parent === null) return;
    void this.list(host, o.picker, o.here.parent);
  }
  select(host: string, name: string): void {
    const o = this.open(host);
    if (o === null || !o.here.entries.some((e) => e.name === name)) return;
    o.picker.selected = name; o.picker.error = null; this.changed();
  }
  /** « Choisir ce dossier »: only a folder of the list; the engine checks the path again and writes the briefs folder of this host, nothing else. */
  async choose(host: string): Promise<void> {
    const o = this.open(host);
    if (o === null || o.picker.selected === null) return;
    const entry = o.here.entries.find((e) => e.name === o.picker.selected);
    if (entry === undefined) return;
    o.picker.choosing = true; o.picker.error = null; this.changed();
    let reply;
    try { reply = await this.write("briefs-folder.choose", { host, path: `${o.here.path.replace(/\/+$/, "")}/${entry.name}` }); } catch (error) { reply = { error: { code: "failed", message: failure(error, "") } }; }
    o.picker.choosing = false;
    if ("error" in reply) { o.picker.error = said(reply.error.message, W.picker.chooseFailed); return this.changed(); }
    if (this.pickers.get(host) === o.picker) this.pickers.delete(host);
    this.changed(); this.hooks.reload();
  }
}
