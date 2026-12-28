// What the human has open on the Project page and the writes it leads to (T-206.3): the field of a CI (Enregistrer sends the value read when it opened, the host refuses if it changed), the
// folder picker of a clone (the engine lists, and checks again at the choice), « Envoyer une version » (the engine says what would go, then the human confirms, and a no does nothing) and
// « Retirer » (a question before the terminal). What is open and what is typed is kept here, apart from what the engine read: a refresh never touches it. No Herdr in it.
import type { Results } from "../../engine/contract.ts";
import { NO_EDITS, type CiEdit, type CiValue, type Edits, type FoldersRead, type PickerState, type SendState } from "../project/edit-types.ts";
import { LOADING, arrived } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import type { Reader } from "./shell-store.ts";

const W = WORDS.projectPage;
const said = (message: unknown, fallback: string): string => (typeof message === "string" && message.trim() !== "" ? [...message].slice(0, 300).join("") : fallback);
const failure = (error: unknown, fallback: string): string => (error instanceof Error ? said(error.message, fallback) : fallback);

export type EditsHooks = {
  /** The CI the page read for a repository of the host (null: none); undefined when the repository or the reading is not there. */
  ciOf(host: string, repository: string): CiValue | null | undefined;
  /** Read the project again now: after a write, what the page shows is what the host says. */
  reload(): void;
};

export class ProjectEdits {
  private byHost = new Map<string, Edits>();
  private shell: { host: string | null };
  private read: Reader;
  private write: Reader;
  private changed: () => void;
  private hooks: EditsHooks;

  constructor(shell: { host: string | null }, read: Reader, write: Reader, changed: () => void, hooks: EditsHooks) {
    this.shell = shell; this.read = read; this.write = write; this.changed = changed; this.hooks = hooks;
  }

  private of(host: string): Edits {
    let one = this.byHost.get(host);
    if (one === undefined) { one = { ...NO_EDITS }; this.byHost.set(host, one); }
    return one;
  }
  /** What is open on the host shown. */
  edits(): Edits { return this.shell.host === null ? NO_EDITS : this.of(this.shell.host); }

  // ---- the CI field
  openCi(repository: string): void {
    const host = this.shell.host;
    if (host === null) return;
    const from = this.hooks.ciOf(host, repository);
    if (from === undefined) return;
    const one = this.of(host);
    if (one.ci?.repository === repository) return; // already open: what is typed stays
    one.ci = { repository, from, text: from?.command ?? "", saving: false, error: null };
    this.changed();
  }
  /** What the human types: kept, a refresh never replaces it. */
  typeCi(text: string): void {
    const host = this.shell.host, ci = host === null ? null : this.of(host).ci;
    if (ci === null || ci.saving) return;
    ci.text = text;
  }
  cancelCi(): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.ci === null || one.ci.saving) return;
    one.ci = null; this.changed();
  }
  async saveCi(): Promise<void> {
    const host = this.shell.host;
    if (host === null) return;
    const edit: CiEdit | null = this.of(host).ci;
    if (edit === null || edit.saving) return;
    const command = edit.text.trim();
    if (command === (edit.from?.command ?? "")) return; // nothing changed: nothing is sent
    const ci = command === "" ? null : { command, ...(edit.from?.timeoutSeconds === undefined ? {} : { timeoutSeconds: edit.from.timeoutSeconds }) };
    edit.saving = true; edit.error = null; this.changed();
    let reply;
    try { reply = await this.write("ci.write", { host, repository: edit.repository, ci, from: edit.from }); } catch (error) { reply = { error: { code: "outcome_unknown", message: failure(error, "") } }; }
    edit.saving = false;
    if ("error" in reply) {
      // A refusal keeps what is typed; an unknown outcome is read back by the reload and said.
      edit.error = reply.error.code === "outcome_unknown" ? W.ciField.unknown : reply.error.code === "stale" ? W.ciField.stale : said(reply.error.message, W.ciField.failed);
      if (reply.error.code === "outcome_unknown") this.hooks.reload();
      return this.changed();
    }
    if (this.of(host).ci === edit) this.of(host).ci = null;
    this.changed(); this.hooks.reload();
  }

  // ---- the clone's folder picker
  async openPicker(repository: string): Promise<void> {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.picker?.repository === repository) { one.picker = null; return this.changed(); } // the gesture is « Fermer » while it is open
    one.picker = { repository, read: LOADING, selected: null, choosing: false, error: null };
    this.changed();
    await this.list(host, one.picker, undefined);
  }
  private async list(host: string, picker: PickerState, path: string | undefined): Promise<void> {
    picker.selected = null; picker.error = null; picker.read = LOADING; this.changed();
    try {
      const reply = await this.read("folders.list", { host, repository: picker.repository, ...(path === undefined ? {} : { path }) });
      picker.read = "data" in reply ? arrived(reply.data as FoldersRead) : { phase: "failed", error: said(reply.error.message, W.clone.readFailed) };
    } catch (error) { picker.read = { phase: "failed", error: failure(error, W.clone.readFailed) }; }
    this.changed();
  }
  private current(): { host: string; picker: PickerState } | null {
    const host = this.shell.host, picker = host === null ? null : this.of(host).picker;
    return host === null || picker === null || picker === undefined ? null : { host, picker };
  }
  /** A folder of the list opens (its own folders are listed): the path is the listed one and the name, never a typed path. */
  openFolder(name: string): void {
    const c = this.current();
    if (c === null || c.picker.read.phase !== "ready" || c.picker.choosing) return;
    const here = c.picker.read.value;
    if (!here.entries.some((e) => e.name === name)) return;
    void this.list(c.host, c.picker, `${here.path.replace(/\/+$/, "")}/${name}`);
  }
  parentFolder(): void {
    const c = this.current();
    if (c === null || c.picker.read.phase !== "ready" || c.picker.choosing || c.picker.read.value.parent === null) return;
    void this.list(c.host, c.picker, c.picker.read.value.parent);
  }
  select(name: string): void {
    const c = this.current();
    if (c === null || c.picker.read.phase !== "ready" || c.picker.choosing) return;
    if (!c.picker.read.value.entries.some((e) => e.name === name)) return;
    c.picker.selected = name; c.picker.error = null; this.changed();
  }
  /** « Choisir ce dossier »: only a clone of the right repository that the list showed; the engine checks it again and writes `hosts.json`. */
  async choose(): Promise<void> {
    const c = this.current();
    if (c === null || c.picker.read.phase !== "ready" || c.picker.choosing || c.picker.selected === null) return;
    const here = c.picker.read.value, entry = here.entries.find((e) => e.name === c.picker.selected);
    if (entry === undefined || !entry.choosable || entry.state !== "clone") return;
    c.picker.choosing = true; c.picker.error = null; this.changed();
    let reply;
    try { reply = await this.write("clone.choose", { host: c.host, repository: c.picker.repository, path: `${here.path.replace(/\/+$/, "")}/${entry.name}` }); } catch (error) { reply = { error: { code: "failed", message: failure(error, W.clone.chooseFailed) } }; }
    c.picker.choosing = false;
    if ("error" in reply) { c.picker.error = said(reply.error.message, W.clone.chooseFailed); return this.changed(); }
    if (this.of(c.host).picker === c.picker) this.of(c.host).picker = null;
    this.changed(); this.hooks.reload();
  }

  // ---- « Envoyer une version »
  async askSend(repository: string): Promise<void> {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.send !== null && (one.send.phase === "reading" || one.send.phase === "sending")) return;
    const send: SendState = { repository, phase: "reading", plan: null, message: null };
    one.send = send; this.changed();
    let reply;
    try { reply = await this.read("prepare.send", { host, repository }); } catch (error) { reply = { error: { code: "failed", message: failure(error, W.send.failed) } }; }
    if (one.send !== send) return;
    if ("error" in reply) { send.phase = "failed"; send.message = said(reply.error.message, W.send.failed); return this.changed(); }
    const d = reply.data as Results["prepare.send"];
    send.plan = { folder: d.folder, fingerprint: d.fingerprint, files: d.files }; send.phase = "asking";
    this.changed();
  }
  /** A no: nothing is sent, nothing is asked of the host. */
  cancelSend(): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.send === null || one.send.phase === "sending") return;
    one.send = null; this.changed();
  }
  /** A yes: sends the version that was shown; the engine reads the folder again and refuses if it is no longer that one. */
  async confirmSend(): Promise<void> {
    const host = this.shell.host;
    if (host === null) return;
    const send = this.of(host).send;
    if (send === null || send.phase !== "asking" || send.plan === null) return;
    send.phase = "sending"; this.changed();
    let reply;
    try { reply = await this.write("prepare.send", { host, repository: send.repository, confirm: true, fingerprint: send.plan.fingerprint }); } catch (error) { reply = { error: { code: "outcome_unknown", message: failure(error, "") } }; }
    if ("error" in reply) {
      send.phase = "failed"; send.message = reply.error.code === "outcome_unknown" ? W.send.unknown : said(reply.error.message, W.send.failed);
      this.hooks.reload();
      return this.changed();
    }
    const d = reply.data as Results["prepare.send"];
    send.phase = "done"; send.message = W.send.done(d.executors === undefined ? null : d.executors.length);
    this.changed(); this.hooks.reload();
  }

  // ---- « Retirer »
  askRemove(repository: string): void {
    const host = this.shell.host;
    if (host === null) return;
    this.of(host).remove = repository; this.changed();
  }
  /** A no: nothing happens. */
  cancelRemove(): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.remove === null) return;
    one.remove = null; this.changed();
  }
  /** A yes closes the question; the terminal is opened by the caller. */
  confirmRemove(): boolean {
    const host = this.shell.host;
    if (host === null) return false;
    const one = this.of(host);
    if (one.remove === null) return false;
    one.remove = null; this.changed();
    return true;
  }
}
