// The new console: a second screen next to the old one, on the same engine (docs/console.md, « The two consoles »). One module, one
// block in its layout, so the width of the window decides everything: the rail of the hosts, the project's menu, the page. The data are
// read by `ShellStore` and `YouStore` (no Herdr in them); this class only wires them to the engine's link, the timer and the drawing.
// Rules: workstation/console/CLAUDE.md.
import { InputState } from "gpui-base";
import { div, View, type Context } from "gpui-kit";
import { checking, pickFolder, props, setShared, shared } from "herdr";
import { call, openEngine } from "./engine/session.ts";
import { headerModel } from "./model/header-model.ts";
import { menuModel, type MenuEntry } from "./model/menu-model.ts";
import { pageModel } from "./model/page-model.ts";
import { railModel } from "./model/rail-model.ts";
import { whileModel } from "./model/while-model.ts";
import { shell } from "./shell/shell.ts";
import { viewportWidth } from "./shell/viewport.ts";
import { HOST, OPEN_OLD } from "./shared-keys.ts";
import { widthsFor, widthsKey } from "./state/widths.ts";
import { BriefDeposit } from "./store/brief-deposit.ts";
import { PilotWriter } from "./store/pilot-writer.ts";
import { ShellStore } from "./store/shell-store.ts";
import { YouStore } from "./store/you-store.ts";
import { parseOldTarget } from "./switch/old-target.ts";
import { switchToOld } from "./switch/to-old.ts";
import type { Gesture } from "./you/gestures.ts";
import type { YouRow } from "./you/rows.ts";
import { WORDS } from "./words.ts";

const CODE_CHECK_MS = 5_000;
const TICK_MS = 3_000;
const PILOT_READ_MS = 30_000;
const CODE_OLDER = "code-older";
const PILOT_NOTICE = "pilot-line";
const BRIEF_NOTICE = "brief";

type Stores = { shell: ShellStore; you: YouStore; pilot: PilotWriter; brief: BriefDeposit };

export default class NextConsole extends View {
  private stores: Stores | null = null;
  private cx: Pick<Context, "notify"> | null = null;
  /** The width the window reported; until it does, the first drawing asks the window (`viewportWidth`). */
  private width: number | null = null;
  private pilotField: InputState | null = null;
  private nameField: InputState | null = null;

  init(_props: unknown, cx: Pick<Context, "timer" | "notify">) {
    if (checking()) return; // `herdr-app check` runs init() for real: nothing starts then (and no field initialiser has an effect either)
    // Only the copy that draws the page asks the engine to start: the layout has one block of this module, with no `part`.
    const { part } = (props() ?? {}) as { part?: string };
    const link = openEngine(cx, part === undefined || part === "page");
    this.cx = cx;
    // A target left by an earlier switch that did not happen is not carried to a later one: the key is cleared when this console starts.
    setShared(OPEN_OLD, null);
    const notify = () => cx.notify();
    const read = (action: string, payload: unknown) => call(action, payload, false);
    const write = (action: string, payload: unknown) => call(action, payload, true);
    const chosen = shared(HOST);
    const shellStore = new ShellStore(read, () => Date.now(), notify, typeof chosen === "string" ? chosen : null, (host) => { setShared(HOST, host); });
    const you = new YouStore(shellStore, read, write, () => Date.now(), notify);
    const pilot = new PilotWriter(read, write, () => Date.now(), notify);
    const say = (id: string) => (text: string, tone: "info" | "warning") => you.notice(id, text, tone);
    const brief = new BriefDeposit(read, write, () => pickFolder({ prompt: WORDS.brief.button }), () => shellStore.host, say(BRIEF_NOTICE), notify);
    this.stores = { shell: shellStore, you, pilot, brief };
    this.pilotField = InputState.new({ placeholder: WORDS.pilotBox.placeholder });
    this.pilotField.on("change", () => { const host = shellStore.host; if (host !== null) pilot.draftChanged(host, this.pilotField?.value() ?? ""); cx.notify(); });
    this.nameField = InputState.new({ placeholder: WORDS.brief.nameField });
    const watch = () => {
      void link.codeStatus().then((verdict) => {
        if (verdict !== null && verdict !== "current") shellStore.setMessage(CODE_OLDER, WORDS.codeOlder, "warning");
        else shellStore.clearMessage(CODE_OLDER);
      });
    };
    cx.timer.every(CODE_CHECK_MS, watch);
    cx.timer.every(TICK_MS, () => { shellStore.tick(); you.tick(); });
    // The Pilot's conversation is named by its own reading, so a text typed for it is bound to the conversation it was typed under.
    cx.timer.every(PILOT_READ_MS, () => { const host = shellStore.host; if (host !== null) void pilot.refresh(host); });
    watch();
    shellStore.tick();
  }

  private onMenu = (entry: MenuEntry): void => {
    if (entry.opens.kind === "old") switchToOld({ page: entry.opens.page });
  };

  private onResize = (size: { width: number; height: number }): void => {
    if (widthsKey(size.width) === widthsKey(this.width ?? viewportWidth())) { this.width = size.width; return; }
    this.width = size.width;
    this.cx?.notify();
  };

  /** A gesture of a row: the two that are done here go through the store; the others open the ticket (or the Pilot) in the old console. */
  private onGesture = (row: YouRow, gesture: Gesture): void => {
    const s = this.stores;
    if (s === null) return;
    if (gesture.where === "here") { if (gesture.kind === "start" || gesture.kind === "resume") void s.you.gesture(row, gesture.kind); return; }
    if (gesture.where === "old-pilot") return switchToOld({ page: "pilot" });
    const target = { host: row.host, ticket: row.key };
    if (parseOldTarget(target) === null) return s.you.notice("gesture", WORDS.gesture.findInOld(row.key), "info");
    switchToOld(target);
  };

  private sendToPilot = (consent: boolean): void => {
    const s = this.stores;
    const host = s?.shell.host ?? null;
    if (s === null || host === null) return;
    const typed = consent ? s.pilot.consent?.text ?? "" : this.pilotField?.value() ?? "";
    void s.pilot.send(host, typed, consent).then((result) => {
      if (result.kind === "empty" || result.kind === "busy") return;
      if (result.kind === "sent" || (result.kind === "settled" && result.clear)) this.pilotField?.set_value("");
      s.you.notice(PILOT_NOTICE, result.text, result.kind === "sent" || result.kind === "settled" ? "info" : "warning");
    });
  };

  render() {
    const s = this.stores;
    if (s === null) return div(); // `herdr-app check` draws once with no init(): nothing to show yet
    const now = Date.now();
    const { shell: store, you, pilot, brief } = s;
    const host = store.host;
    return shell({
      widths: widthsFor(this.width ?? viewportWidth()),
      rail: railModel(store),
      menu: menuModel(store, "you"),
      header: headerModel(store, now),
      page: pageModel(store, you),
      you: {
        whileModel: whileModel(store, you),
        widths: widthsFor(this.width ?? viewportWidth()),
        rows: { onGesture: this.onGesture, busy: you.busy },
        column: {
          onOpen: (page) => switchToOld({ page }),
          pilotBox: {
            field: this.pilotField, sending: pilot.sending, consent: pilot.consent !== null && pilot.consent.host === host,
            onSend: () => this.sendToPilot(false), onConsent: () => this.sendToPilot(true), onKeep: () => { pilot.keep(); this.cx?.notify(); },
            onFallback: () => switchToOld({ page: "pilot" }),
          },
        },
        brief: { state: brief.state, field: this.nameField, onName: () => void brief.name(this.nameField?.value() ?? ""), onCancel: () => brief.cancelNaming() },
      },
      onBrief: () => void brief.start(host),
      briefBusy: brief.state.phase === "picking" || brief.state.phase === "sending",
      message: store.message,
      onChoose: (h) => store.choose(h),
      onHosts: () => switchToOld(),
      onMenu: this.onMenu,
      onResize: this.onResize,
    });
  }
}
