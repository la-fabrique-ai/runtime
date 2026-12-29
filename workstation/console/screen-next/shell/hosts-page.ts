// The Hosts page (T-210.3): « Hôtes · n » (a card per host, in the rail's order), then « Ce poste ». At every width it is the same page (960 px has narrower values: the small lines wrap, nothing folds).
// A row arriving after the load takes the place its grey shape held; the notes close the page. The page with no host is another frame (hosts-empty.ts).
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { HostsPageModel } from "../hosts/types.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { hostCard, type HostCardHandlers } from "./hosts-card.ts";
import { hostsAddMenu } from "./hosts-add-menu.ts";
import { hostsEmpty } from "./hosts-empty.ts";
import { hostRow } from "./hosts-row.ts";
import { section } from "./project-section.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.hostsPage;
export type HostsHandlers = { onAddToggle(): void; onAdd(kind: "attach" | "install-new"): void } & HostCardHandlers;
export type HostsView = { model: HostsPageModel; widths: ShellWidths; terminalFailed: boolean; terminalUnknown: boolean; handlers: HostsHandlers };

const note = (id: string, text: string, color: `#${string}`) => div().id(id).flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(color).child(text);

export function hostsPage(view: HostsView) {
  const { model, handlers } = view;
  const ready = model.add.attach !== null && model.add.install !== null;
  if (model.none) return hostsEmpty(ready, view.terminalFailed, view.terminalUnknown, { onAdd: handlers.onAdd });
  const notes = [
    ...(model.unreadable !== null ? [note("hosts-unreadable", `${W.unreadable} ${model.unreadable}`, COLORS.warning)] : []),
    ...(model.stale !== null ? [note("hosts-stale", `${W.stale} ${model.stale}`, COLORS.warning)] : []),
    ...(view.terminalFailed ? [note("hosts-terminal-failed", W.terminalFailed, COLORS.warning)] : []),
    ...(view.terminalUnknown ? [note("hosts-terminal-unknown", W.terminalUnknown, COLORS.warning)] : []),
  ];
  const frame = () => v_flex().id("hosts-page").flex_1().min_h_0().overflow_y_scrollbar().px(24).pt(8).pb(32).gap(14);
  const rows = { onGesture: () => {} };
  const station = model.station;
  return frame()
    .children(model.add.open ? [hostsAddMenu(ready, { onAdd: handlers.onAdd })] : [])
    .child(section("hosts-hosts", W.sections.hosts(model.cards.length), [], model.phase === "reading"
      ? [v_flex().flex_none().gap(8).child(shape(480, 14)).child(shape(320, 14))]
      : model.cards.map((card) => hostCard(card, handlers))))
    .child(section("hosts-station", W.sections.station, [div().child(W.sections.stationSide)], [
      v_flex().id("hosts-station-card").flex_none().rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card).overflow_hidden()
        .children(station.rows.map((row, i) => hostRow("station", row, rows, i === station.rows.length - 1))),
    ]))
    .children(notes);
}
