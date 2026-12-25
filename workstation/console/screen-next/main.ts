// The new console: a second screen next to the old one, on the same engine (docs/console.md, « Les deux consoles »). One module, one
// block in its layout, so the width of the window decides everything. This first piece is the empty shell that says its name and
// switches back to the old console; the shell, then « À vous », come with the next pieces. Rules: workstation/console/CLAUDE.md.
import { View, type Context } from "gpui-kit";
import { checking } from "herdr";
import { openEngine } from "./engine/session.ts";
import { emptyShell } from "./shell/empty-shell.ts";
import { switchToOld } from "./switch/to-old.ts";

const CODE_CHECK_MS = 5_000;

export default class NextConsole extends View {
  /** Whether the module's code is older than the clone's: asked of the engine's heartbeat, not guessed. */
  codeOlder = false;

  init(_props: unknown, cx: Pick<Context, "timer" | "notify">) {
    if (checking()) return; // `herdr-app check` runs init() for real: nothing starts then (and no field initialiser has an effect either)
    const link = openEngine(cx, true);
    const watch = () => {
      void link.codeStatus().then((verdict) => {
        const older = verdict !== null && verdict !== "current";
        if (older !== this.codeOlder) { this.codeOlder = older; cx.notify(); }
      });
    };
    cx.timer.every(CODE_CHECK_MS, watch);
    watch();
  }

  render() {
    return emptyShell({ codeOlder: this.codeOlder, onOld: () => switchToOld() });
  }
}
