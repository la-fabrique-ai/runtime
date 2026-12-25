// The new console: a second screen next to the old one, on the same engine (docs/console.md, « The two consoles »). One module, one
// block in its layout, so the width of the window decides everything: the rail of the hosts, the project's menu, the page. The data are
// read by `ShellStore` (no Herdr in it); this class only wires it to the engine's link, the timer and the drawing. Rules: workstation/console/CLAUDE.md.
import { div, View, type Context } from "gpui-kit";
import { checking, props, setShared, shared } from "herdr";
import { call, openEngine } from "./engine/session.ts";
import { headerModel } from "./model/header-model.ts";
import { menuModel, type MenuEntry } from "./model/menu-model.ts";
import { pageModel } from "./model/page-model.ts";
import { railModel } from "./model/rail-model.ts";
import { shell } from "./shell/shell.ts";
import { viewportWidth } from "./shell/viewport.ts";
import { HOST } from "./shared-keys.ts";
import { widthsFor, widthsKey } from "./state/widths.ts";
import { ShellStore } from "./store/shell-store.ts";
import { switchToOld } from "./switch/to-old.ts";
import { WORDS } from "./words.ts";

const CODE_CHECK_MS = 5_000;
const TICK_MS = 3_000;
const CODE_OLDER = "code-older";

export default class NextConsole extends View {
  private store: ShellStore | null = null;
  private cx: Pick<Context, "notify"> | null = null;
  /** The width the window reported; until it does, the first drawing asks the window (`viewportWidth`). */
  private width: number | null = null;

  init(_props: unknown, cx: Pick<Context, "timer" | "notify">) {
    if (checking()) return; // `herdr-app check` runs init() for real: nothing starts then (and no field initialiser has an effect either)
    // Only the copy that draws the page asks the engine to start: the layout has one block of this module, with no `part`.
    const { part } = (props() ?? {}) as { part?: string };
    const link = openEngine(cx, part === undefined || part === "page");
    this.cx = cx;
    const chosen = shared(HOST);
    const store = new ShellStore((action, payload) => call(action, payload, false), () => Date.now(), () => cx.notify(), typeof chosen === "string" ? chosen : null, (host) => { setShared(HOST, host); });
    this.store = store;
    const watch = () => {
      void link.codeStatus().then((verdict) => {
        if (verdict !== null && verdict !== "current") store.setMessage(CODE_OLDER, WORDS.codeOlder, "warning");
        else store.clearMessage(CODE_OLDER);
      });
    };
    cx.timer.every(CODE_CHECK_MS, watch);
    cx.timer.every(TICK_MS, () => store.tick());
    watch();
    store.tick();
  }

  private onMenu = (entry: MenuEntry): void => {
    if (entry.opens.kind === "old") switchToOld({ page: entry.opens.page });
  };

  private onResize = (size: { width: number; height: number }): void => {
    if (widthsKey(size.width) === widthsKey(this.width ?? viewportWidth())) { this.width = size.width; return; }
    this.width = size.width;
    this.cx?.notify();
  };

  render() {
    const store = this.store;
    if (store === null) return div(); // `herdr-app check` draws once with no init(): nothing to show yet
    const now = Date.now();
    return shell({
      widths: widthsFor(this.width ?? viewportWidth()),
      rail: railModel(store, now),
      menu: menuModel(store, "you"),
      header: headerModel(store, now),
      page: pageModel(store),
      message: store.message,
      onChoose: (host) => store.choose(host),
      onHosts: () => switchToOld(),
      onMenu: this.onMenu,
      onResize: this.onResize,
    });
  }
}
