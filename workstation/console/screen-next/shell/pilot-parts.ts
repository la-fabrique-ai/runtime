// The parts of the page « Pilote » in blocks (T-201.1): the menu with the rail, the head (header and banner), the column. Each draws what the page's copy wrote in the shared
// snapshot (`pilot/part-state.ts`) and nothing else; a click becomes an intent for that copy. No snapshot (or one that is not of the form): nothing is drawn.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Part } from "../pilot/page-layout.ts";
import type { IntentKind, PartSnapshot } from "../pilot/part-state.ts";
import { COLORS } from "../theme.ts";
import { menu } from "./menu.ts";
import { pilotColumn } from "./pilot-column.ts";
import { pilotBanner, pilotHeader, pilotHint } from "./pilot-page.ts";
import { rail } from "./rail.ts";

export type SendIntent = (kind: IntentKind, arg?: string | null) => void;

const empty = () => div().size_full().bg(COLORS.page);

export function pilotPart(part: Exclude<Part, "page">, snap: PartSnapshot | null, send: SendIntent, now: number) {
  if (snap === null) return empty();
  switch (part) {
    case "menu":
      return h_flex().size_full().overflow_hidden().bg(COLORS.page)
        .child(rail(snap.rail, snap.widths.railPx, { onChoose: (host) => send("host", host), onHosts: () => send("host", null) }))
        .child(menu(snap.menu, snap.widths.menuPx, snap.widths.menuIcons, { onOpen: (entry) => send("menu", entry.key) }));
    case "head": {
      const actions = {
        confirming: snap.actions.confirming, busy: snap.actions.busy, failed: snap.actions.failed,
        onSession: () => send("session"), onRestartNow: () => send("restart"), onCut: (yes: boolean) => send(yes ? "cut-yes" : "cut-no"), onOpenTerminal: () => send("open-terminal"),
      };
      return v_flex().size_full().overflow_hidden().bg(COLORS.page)
        .child(pilotHeader(snap.model, actions, snap.widths.sideBeside ? null : { open: snap.columnOpen, toggle: () => send("toggle-column") }))
        .child(pilotHint())
        .children(snap.model.restart ? [pilotBanner(actions)] : []);
    }
    case "column":
      return pilotColumn(snap.model, snap.session, now, (key) => send("ticket", key));
  }
}
