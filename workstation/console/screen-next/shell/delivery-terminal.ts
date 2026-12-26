// The Herdr side of the decision gestures: a terminal of this machine's core, started from the home folder without a parent, shown in a window over the console (the bar mod above it brings the
// human back). It runs what decide-store.ts gave it and nothing else. The window is the same one the old console opens for « Livrer » (its layout has no place for a terminal).
import { hc, openOverlay, terminals } from "herdr";
import type { Launcher } from "../store/decide-store.ts";

export const launcher: Launcher = {
  async start(args) {
    const started = await hc(args);
    if (started.code !== 0) return null;
    const address = (JSON.parse(started.stdout) as { address?: unknown }).address;
    return typeof address === "string" ? address : null;
  },
  alive: (address) => terminals().some((t) => t.address === address && t.state === "live"),
  show(address, title) {
    openOverlay({
      kind: "window", key: "console-terminal", width: 0.8, height: 0.8,
      layout: { id: "mc-terminal", type: "column", children: [
        { id: "mc-terminal-bar", type: "block", size: { px: 44 }, content: { mod: "console-bar", props: { title } } },
        { id: "mc-terminal-body", type: "block", content: { terminal: address } },
      ] },
    });
  },
};
