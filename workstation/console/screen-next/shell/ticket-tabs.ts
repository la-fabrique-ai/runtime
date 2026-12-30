// The one line of tabs of the page (T-226): each step with its state (a green tick: done; a yellow dot: waits for the human; a blue dot: under way; an empty
// ring: to come), a note (a version, « 3/3 », the round of the QA) and, on « Questions », the yellow count of what is open. Herdr's `Tabs` has no style, so they
// are drawn here. The line never wraps: it scrolls sideways (the open tab is brought into view, `TabsScroll`) and the long labels shorten under 1200 px.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { ScrollHandle } from "gpui-base";
import type { LineTab, Tab, TabState } from "../ticket/tabs.ts";
import type { TabsScroll } from "../ticket/tabs-scroll.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { wheelBox } from "./wheel.ts";

const RING = 8;

function mark(state: TabState | null) {
  if (state === "done") return icon("check", 13, TONES.review.fg);
  if (state === null) return null;
  const color: `#${string}` = state === "waiting" ? TONES.held.fg : state === "running" ? TONES.question.fg : COLORS.faint;
  return div().flex_none().w(RING).h(RING).m(2).rounded(RING / 2).bg(state === "todo" ? "#00000000" : color).border_1().border_color(color);
}

export type TabsView = { line: LineTab[]; current: Tab; ticket: string; short: boolean; handle: ScrollHandle | null; scroll: TabsScroll };

export function ticketTabs(view: TabsView, onTab: (tab: Tab) => void) {
  view.scroll.reveal(view.ticket, view.line, view.current);
  const row = h_flex().id("ticket-tabs").flex_none().px(24).gap(22).border_b_1().border_color(COLORS.lineSoft).overflow_x_scroll();
  const tabs = view.line.map((t) => {
    const here = t.id === view.current;
    const color: `#${string}` = t.yellow ? TONES.held.fg : here ? COLORS.text : COLORS.muted;
    const dot = t.id === "questions" ? (t.yellow ? div().flex_none().w(RING).h(RING).m(2).rounded(RING / 2).bg(TONES.held.fg) : null) : mark(t.state);
    const label = view.short ? WORDS.ticket.tabShort[t.id] ?? t.label : t.label;
    return h_flex().id(`tab-${t.id}`).flex_none().h(40).gap(6).items_center().cursor_pointer().border_b_2().border_color(here ? (t.yellow ? TONES.held.fg : COLORS.accent) : "#00000000")
      .on_click(() => onTab(t.id))
      .children(dot === null ? [] : [dot])
      .child(div().flex_none().text_size(13).font_semibold().text_color(color).child(label))
      .children(t.note === null ? [] : [div().flex_none().text_size(12).text_color(t.yellow ? TONES.held.fg : COLORS.faint).child(t.note)]);
  });
  const line = row.children(tabs);
  return wheelBox(view.handle === null ? line : line.track_scroll(view.handle), { axis: "horizontal", boxPx: null });
}
