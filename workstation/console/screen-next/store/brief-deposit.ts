// « Déposer un brief », written again for the new console: the system's folder picker, then `briefs.push` with the folder as given (no shell);
// a folder name the host refuses gives a step of naming; the push goes through the ledger of writes (one at a time, an unknown outcome is
// read back before the next one); a deposit whose notice to the Pilot did not go is told. No Herdr in it: the picker is handed in.
// Not taken from the old console's menu: the list of the set's files after a deposit, the name typed kept per folder across copies of the
// menu, the « Brief » count of unsettled deposits per set shown in the Pilot's menu.
import { Writes } from "../engine/writes.ts";
import { WORDS } from "../words.ts";
import type { Reader } from "./shell-store.ts";

export type BriefState =
  | { phase: "idle" }
  | { phase: "picking" }
  | { phase: "sending"; folder: string }
  | { phase: "naming"; folder: string; host: string; proposed: string; reason: string };

/** A set name, as forge documents it: lower-case words and dashes. */
export const isSetName = (name: string): boolean => /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name);

/** A valid set name derived from a folder's name (« Design notes » gives « design-notes »). */
export function setNameFrom(folder: string): string {
  const name = folder.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return isSetName(name) ? name : `brief-${name}`.replace(/-+$/, "") || "brief";
}

const baseOf = (folder: string): string => folder.replace(/\/+$/, "").split("/").at(-1) ?? "";

export class BriefDeposit {
  state: BriefState = { phase: "idle" };
  private writes = new Writes();
  /** The set the unsettled attempt was for: what a read-back tells is about it, not about the folder picked since. */
  private unsettledSet: string | null = null;

  private read: Reader;
  private write: Reader;
  private pick: () => Promise<string | null>;
  /** The host shown now: a deposit chosen for one project never goes to another. */
  private shownHost: () => string | null;
  private say: (text: string, tone: "info" | "warning") => void;
  private changed: () => void;

  constructor(read: Reader, write: Reader, pick: () => Promise<string | null>, shownHost: () => string | null, say: (text: string, tone: "info" | "warning") => void, changed: () => void) {
    this.read = read;
    this.write = write;
    this.pick = pick;
    this.shownHost = shownHost;
    this.say = say;
    this.changed = changed;
  }

  get pending(): boolean { return this.writes.pending; }

  private set(state: BriefState): void { this.state = state; this.changed(); }

  async start(host: string | null): Promise<void> {
    if (host === null) return this.say(WORDS.brief.noHost, "warning");
    if (this.state.phase !== "idle" && this.state.phase !== "naming") return;
    this.set({ phase: "picking" });
    const folder = await this.pick().catch(() => null);
    if (folder === null || folder === "") return this.set({ phase: "idle" });
    // The project shown changed while the folder was being picked: nothing goes, to either host.
    if (this.shownHost() !== host) { this.set({ phase: "idle" }); return this.say(WORDS.brief.moved, "warning"); }
    await this.deposit(folder, host);
  }

  async deposit(folder: string, host: string, name?: string): Promise<void> {
    this.set({ phase: "sending", folder });
    const set = name ?? baseOf(folder).toLowerCase();
    const again = this.writes.pending;
    const outcome = await this.writes.send({
      send: () => this.write("briefs.push", { host, folder, ...(name ? { name } : {}) }),
      settle: async () => {
        const sets = await this.read("briefs.sets", { host }).catch(() => null);
        if (sets === null || "error" in sets) return null;
        return (sets.data as { sets: { set: string }[] }).sets.some((one) => one.set === set);
      },
    });
    switch (outcome.kind) {
      case "done": {
        const data = (outcome.reply as { data: { set: string; host: string; pilotNotified?: false } }).data;
        this.set({ phase: "idle" });
        // « Pilote non prévenu »: the deposit is made, the Pilot was not told.
        return data.pilotNotified === false ? this.say(`${WORDS.brief.done(data.set, data.host)} ${WORDS.brief.notNotified}`, "warning") : this.say(WORDS.brief.done(data.set, data.host), "info");
      }
      case "refused": {
        // The folder's name is not a set name: nothing was deposited, and a valid one is proposed (or the name given is told refused).
        if (outcome.code === "invalid_brief_set_name") {
          return this.set({ phase: "naming", folder, host, proposed: name ?? setNameFrom(baseOf(folder)), reason: name ? outcome.message : WORDS.brief.naming });
        }
        this.set({ phase: "idle" });
        return this.say(WORDS.brief.refused(outcome.message), "warning");
      }
      case "unknown": if (!again) this.unsettledSet = set; this.set({ phase: "idle" }); return this.say(again ? WORDS.brief.stillUnknown : WORDS.brief.unknown, "warning");
      case "settled": {
        const readBack = this.unsettledSet ?? set;
        this.unsettledSet = null;
        this.set({ phase: "idle" });
        return this.say(outcome.happened ? WORDS.brief.present(readBack) : WORDS.brief.absent, outcome.happened ? "info" : "warning");
      }
      case "busy": return this.set(this.state);
    }
  }

  /** The human gave a name for the folder the host refused. */
  async name(name: string): Promise<void> {
    if (this.state.phase !== "naming") return;
    await this.deposit(this.state.folder, this.state.host, name.trim());
  }

  cancelNaming(): void {
    if (this.state.phase === "naming") this.set({ phase: "idle" });
  }
}
