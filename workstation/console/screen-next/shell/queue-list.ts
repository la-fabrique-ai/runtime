// The list « Par priorité » of the page « Équipe »: the banner (only when a gesture holds a ticket), the section « En cours », the section « En attente, par
// priorité », and a note. Every row has the same height for its width (`queue-layout.ts`); a held row is dashed, one that waits for the human is yellow. Under 1200 px the
// state pill goes under the title, so nothing scrolls sideways. A title is drawn as text, cut by « … » at the height of one line. The whole row opens its ticket.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ShellWidths } from "../state/widths.ts";
import type { QueueBanner, QueueListModel, QueueRow } from "../team/queue-list.ts";
import { BANNER_SLOT, ROW_GAP, HEADER_HEIGHT, rowHeight } from "../team/queue-layout.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";
import { titleText } from "./inline-text.ts";

const q = WORDS.team.queue;
const YELLOW = TONES.held;
// Where the title starts: after the rank (18), the key (52), the priority pill (72) and three gaps (10); compact, the line under it starts after the rank.
const INDENT = 18 + 52 + 72 + 30;
const INDENT_COMPACT = 28;

// A pill has the size of its word; the box around it has the width of its column (and is there, empty, when the row has no pill), so the columns line up.
const pill = (text: string, fg: `#${string}`, bg: `#${string}`) =>
  h_flex().flex_none().h(22).px(8).rounded(5).items_center().border_1().border_color(`${fg}66`).bg(bg).text_size(11.5).font_semibold().text_color(fg).child(div().child(text));
const slot = (width: number, content: ReturnType<typeof pill> | null) => (content === null ? div().flex_none().w(width).h(22) : div().flex_none().w(width).h(22).child(content));
const statePill = (row: QueueRow) => slot(92, row.pill === null ? null : pill(row.pill.text, TONES[row.pill.tone].fg, TONES[row.pill.tone].bg));
const priorityPill = (row: QueueRow) => slot(72, row.priority === null ? null : pill(row.priority.word, TONES[row.priority.tone].fg, "#00000000"));

function queueRow(row: QueueRow, place: number, compact: boolean, onOpen: (key: string) => void) {
  const color = row.yellow ? YELLOW.fg : COLORS.muted;
  const head = h_flex().h(20).gap(10).items_center()
    .child(div().flex_none().w(18).text_size(12.5).text_color(COLORS.faint).child(row.group === "running" ? "" : String(place)))
    .child(div().flex_none().w(52).text_size(12.5).text_color(COLORS.muted).child(row.key))
    .child(priorityPill(row))
    .child(div().flex_1().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(titleText(row.title)));
  const line = div().flex_1().min_w_0().h(18).truncate().text_size(12.5).text_color(color).child(row.line);
  const base = v_flex().id(`queue-row-${row.key}`).flex_none().h(rowHeight(compact)).px(14).py(8).gap(4).justify_center().rounded(8).border_1()
    .border_color(row.yellow ? `${YELLOW.fg}99` : COLORS.lineSoft).bg(row.yellow ? YELLOW.bg : COLORS.card)
    .cursor_pointer().hover((style) => style.bg(row.yellow ? "#3F3219" : "#20242E")).tooltip(q.openTitle(row.key)).on_click(() => onOpen(row.key));
  const shaped = row.dashed ? base.border_dashed() : base;
  // Wide: the state is on the right of the head, the line under the title. Compact: the head alone, the state at the start of the line under the title.
  if (compact) return shaped.child(head).child(h_flex().h(22).gap(8).items_center().pl(INDENT_COMPACT).child(statePill(row)).child(line));
  return shaped.child(h_flex().gap(10).items_center().child(v_flex().flex_1().min_w_0().gap(4).child(head).child(h_flex().pl(INDENT).child(line))).child(statePill(row)));
}

/** The banner, or nothing: no place is held for one that is not there. */
export function bannerSlot(banner: QueueBanner | null, onOpen: (key: string) => void) {
  if (banner === null) return [];
  return [div().id("queue-banner-slot").flex_none().h(BANNER_SLOT).child(h_flex().id("queue-banner").h(BANNER_SLOT - 8).px(14).gap(12).items_center().rounded(8).border_1().border_color(`${YELLOW.fg}99`).bg(YELLOW.bg)
    .child(div().flex_1().min_w_0().truncate().text_size(13).font_semibold().text_color(YELLOW.fg).child(banner.text))
    .child(button("queue-banner-open", q.open, { primary: true }, () => onOpen(banner.key))))];
}

const header = (id: string, text: string) => div().id(id).flex_none().h(HEADER_HEIGHT).pt(8).text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());

export type QueueView = { model: QueueListModel; widths: ShellWidths; onOpen(key: string): void; /** The two-position switch of the views, drawn on the right of the title. */ switcher?: ReturnType<typeof div> };

/** The queue's section of the page, with « La file » as its title and the count on its right. The line of an old reading is drawn only when the reading is old. */
export function queueSection(view: QueueView) {
  const { model } = view;
  const compact = !view.widths.sideBeside;
  const count = model.phase === "ready" ? (model.empty ? q.emptyCount : q.count(model.rows.length)) : "";
  const stale = model.phase === "ready" && model.stale !== null ? q.old : "";
  const title = h_flex().flex_none().h(28).items_center().justify_between()
    .child(div().text_size(15).font_semibold().text_color(COLORS.text).child(q.title))
    .child(h_flex().gap(14).items_center().child(div().text_size(12.5).text_color(COLORS.muted).child(count)).children(view.switcher === undefined ? [] : [view.switcher]));
  const old = stale === "" ? [] : [div().flex_none().h(18).truncate().text_size(12.5).text_color(COLORS.warning).child(stale)];
  const body = (() => {
    switch (model.phase) {
      case "reading": return [...[0, 1, 2].map((i) => v_flex().id(`queue-skeleton-${i}`).flex_none().h(rowHeight(compact)).px(14).gap(8).justify_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card).child(shape(220 + i * 40, 10)).child(shape(320, 10)))];
      case "failed": return [div().text_size(14).text_color(COLORS.warning).child(q.failed), div().text_size(13).text_color(COLORS.faint).child(model.error)];
      case "ready": {
        if (model.empty) return [div().id("queue-empty").flex_none().p(16).rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card).text_size(13.5).text_color(COLORS.muted).child(q.empty)];
        const run = model.rows.filter((r) => r.group === "running");
        const wait = model.rows.filter((r) => r.group === "waiting");
        const rows = (list: QueueRow[]) => list.map((r, i) => queueRow(r, i + 1, compact, view.onOpen));
        return [...bannerSlot(model.banner, view.onOpen),
          ...(run.length > 0 ? [header("queue-head-running", q.running(run.length)), ...rows(run)] : []),
          ...(wait.length > 0 ? [header("queue-head-waiting", q.waiting(wait.length)), ...rows(wait)] : []),
          div().flex_none().pt(8).text_size(12.5).text_color(COLORS.muted).child(q.note)];
      }
    }
  })();
  return v_flex().id("queue-section").flex_none().gap(ROW_GAP).child(title).children(old).children(body);
}
