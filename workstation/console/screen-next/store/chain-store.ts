// The button of approval in two parts (T-216.1): « Approuver et donner le départ » at the plan, and at the spec the menu's « Approuver, plan et départ sans
// moi ». A chain of two sends under ONE busy state (the ticket store frees its own between two gestures): the buttons stay inactive from the first send to the
// last. No Herdr here. Each send is still the ticket store's gesture, for the ticket and the version shown: the ticket is read again first, a version that
// changed refuses, an unknown outcome is read back. The screen never ticks an option on its own: only the click on the explicit label does it (here).
import type { IssueDetail, TicketOption } from "../../engine/contract.ts";
import { listKey } from "../state/list-keys.ts";
import { chainEntries, type MenuEntry } from "../state/chain-entries.ts";
import { valueOf } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import type { FollowStore } from "./follow-store.ts";
import type { TicketStore } from "./ticket-store.ts";

const HELD = "chain";
/** The options a spec's « sans moi » ticks, in this order: the plan's approval, then the start. */
const OPTIONS: { option: TicketOption; done: string }[] = [
  { option: "approve-plan", done: "approuver le plan" },
  { option: "launch", done: "départ" },
];
/** What is left for the human after a chain stopped on its second gesture. */
type Left = { key: string; what: "start" | "approve" | "options" };
export type { MenuEntry };
/** The version the main button or the banner approves, as the host offered it when the page was drawn. */
export type ApproveRef = { file: "spec" | "split"; revision: number };

export class ChainStore {
  menuOpen = false;
  menuIndex = 0;
  /** Which button's menu is open: "" for the buttons of « Suivi » and of the document, "header" for the main button. */
  menuAt = "";
  private left: Left | null = null;
  private t: TicketStore;
  private follow: FollowStore;

  constructor(ticket: TicketStore, follow: FollowStore) { this.t = ticket; this.follow = follow; ticket.onCloseChainMenu = () => { this.menuOpen = false; }; }

  /** The entries of the menu for the file shown: the plan's « Approuver seulement », the spec's two « sans moi ». */
  entries(file: "spec" | "split"): MenuEntry[] { return chainEntries(file); }

  toggleMenu(at = ""): void { if (this.t.busy !== null) return; const open = !(this.menuOpen && this.menuAt === at); this.t.closeMenus(); this.menuOpen = open; this.menuAt = at; this.menuIndex = 0; this.t.changed(); }
  closeMenu(): void { if (!this.menuOpen) return; this.menuOpen = false; this.t.changed(); }

  /** A key of the open menu; returns the entry it chose, if any. */
  key(keystroke: string, entries: MenuEntry[]): MenuEntry | null {
    const k = listKey(keystroke, this.menuIndex, entries.length);
    this.menuIndex = k.index;
    if (k.action === "close") this.menuOpen = false;
    this.t.changed();
    return k.action === "choose" ? entries[k.index] ?? null : null;
  }

  /** What is done and what is left, while it still is: the host's offers say it (the start still offered; the spec still waiting). */
  line(): string | null {
    const l = this.left, o = this.t.open;
    if (l === null || o === null || l.key !== o.key) return null;
    const d = valueOf(this.t.detail());
    const g = d?.mission?.gestures;
    if (l.what === "start") return g?.launch === true ? WORDS.chain.startLeft : null;
    if (g?.approve?.spec === undefined) return null;
    return l.what === "approve" ? WORDS.chain.approveLeft : WORDS.chain.optionsLeft;
  }

  /**
   * The main button and the banner (T-226.3): `main` approves the version offered, alone and at once; `launch` goes on (the plan: approve then start;
   * the spec: the options, then the approval); `change` opens « Demander un changement ». Each send is the ticket store's gesture, with the version the
   * page drew, the ticket read again first: a second click while one is under way sends nothing.
   */
  run(ref: ApproveRef, what: "main" | "launch" | "change"): Promise<void> {
    this.menuOpen = false;
    if (what === "change") { this.t.choose("change", ref.file); return Promise.resolve(); }
    if (what === "main") return this.approveOnly(ref.file, ref.revision).then(() => undefined);
    return ref.file === "split" ? this.approveAndStart(ref.revision) : this.approveAuto(ref.revision);
  }

  /** « Approuver seulement »: the approval alone, one send. */
  approveOnly(file: "spec" | "split", shown: number): Promise<boolean> {
    this.menuOpen = false;
    this.left = null;
    return this.follow.approve(file, shown);
  }

  /** At the plan: approve the version shown, read the ticket again, then start only if the host now offers it. */
  async approveAndStart(shown: number): Promise<void> {
    const o = this.begin();
    if (o === null) return;
    try {
      if (!(await this.follow.approve("split", shown, HELD))) return;
      if (!this.stillOpen(o)) return;
      const after = await this.t.before(o.host, o.key).catch(() => null);
      if (after === null) { this.t.notice(WORDS.chain.unreadable, "warning"); this.left = { key: o.key, what: "start" }; return; }
      // The host offers the start or the plan's approval, never both: no start is sent unless it is offered now (an older host launches on approval).
      if (after.mission?.gestures?.launch !== true) {
        if (after.mission?.launchable === true) { this.left = { key: o.key, what: "start" }; this.t.notice(WORDS.chain.startLeft, "warning"); }
        return;
      }
      if (!this.stillOpen(o)) return;
      if (!(await this.follow.start(HELD))) this.left = { key: o.key, what: "start" };
    } finally { this.end(); }
  }

  /** At the spec: tick the plan's approval and the start for the next version, check they are ticked, then approve the spec shown. */
  approveAuto(shown: number): Promise<void> { return this.approveWith(OPTIONS, shown, WORDS.chain.autoDone); }

  /** « Approuver, plan sans moi »: the plan's approval alone (never the start), then the spec shown; the ticket stops at « Prêt » and waits for the start. */
  approvePlanAlone(shown: number): Promise<void> { return this.approveWith(OPTIONS.filter((x) => x.option === "approve-plan"), shown, WORDS.chain.autoPlanDone); }

  private async approveWith(wanted: { option: TicketOption; done: string }[], shown: number, doneNote: string): Promise<void> {
    const o = this.begin();
    if (o === null) return;
    try {
      const posed = new Set((valueOf(this.t.detail())?.mission?.options ?? []).map((x) => x.option));
      let sent = 0;
      for (const { option, done } of wanted) {
        if (posed.has(option)) continue;
        if (!this.stillOpen(o)) return;
        const ok = await this.t.runGesture("option", (fresh: IssueDetail, at) => fresh.mission?.gestures?.approve?.spec !== shown ? "changed" : {
          action: "plan.option", payload: { host: at.host, issueKey: at.key, option, on: true },
          happened: (d) => (d.mission?.options ?? []).some((x) => x.option === option), done: WORDS.chain.optionDone(done),
        }, WORDS.follow.approve.stale, HELD);
        if (!ok) { if (sent > 0) this.left = { key: o.key, what: "options" }; return; }
        sent++;
      }
      if (!this.stillOpen(o)) return;
      const fresh = await this.t.before(o.host, o.key).catch(() => null);
      if (fresh === null) { this.t.notice(WORDS.chain.unreadable, "warning"); return; }
      const have = new Set((fresh.mission?.options ?? []).map((x) => x.option));
      if (!wanted.every((x) => have.has(x.option))) { this.t.notice(WORDS.chain.optionsMissing, "warning"); return; }
      if (!this.stillOpen(o)) return;
      if (await this.follow.approve("spec", shown, HELD)) this.t.notice(doneNote, "info");
      else this.left = { key: o.key, what: "approve" };
    } finally { this.end(); }
  }

  /** The chain acts on the ticket clicked: once another one is open (or none), nothing more is sent. */
  private stillOpen(o: { host: string; key: string }): boolean {
    const now = this.t.open;
    if (now !== null && now.host === o.host && now.key === o.key) return true;
    this.t.notice(WORDS.chain.moved, "warning");
    return false;
  }

  private begin(): { host: string; key: string } | null {
    const o = this.t.open;
    if (o === null) return null;
    if (this.t.busy !== null) { this.t.notice(WORDS.gesture.busy, "warning"); return null; }
    this.menuOpen = false;
    this.left = null;
    this.t.busy = HELD;
    this.t.changed();
    return o;
  }

  private end(): void { this.t.busy = null; this.t.changed(); }
}
