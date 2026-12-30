// The three cards of a deposited brief's page (T-197): « Tickets de ce brief », « Options · pour la version N » and « Versions ». One component, `foldCard`, draws a card at the
// right of the text from 1200 px, and as a chip of a band above the text under it, whose body opens in the page's flow under the band (one at a time): no button ever passes
// under another. Every card keeps its place while it is read (grey shapes), and a button that cannot be pressed is dimmed, never removed (except « Ouvrir la préparation du
// suivant » when no ticket is left to prepare, where the card keeps its place).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { OptionBox, ReadyModel } from "../briefs/brief-page-model.ts";
import type { PageOption } from "../../../../shared/src/console-engine/brief-page.ts";
import type { CardId } from "../store/brief-page-store.ts";
import type { Change } from "../store/briefs-store.ts";
import type { Loadable } from "../state/loadable.ts";
import { COLORS, TONES } from "../theme.ts";
import type { InputState } from "gpui-base";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { optionsBefore } from "./brief-options-before.ts";
import { requestBody, REQUEST_BODY_PX, type RequestHandlers } from "./brief-request-card.ts";
import { changes } from "./briefs-local.ts";
import { checkbox } from "./checkbox.ts";
import { icon } from "./icon.ts";
import { shape } from "./skeleton.ts";
import { titleText } from "./inline-text.ts";

const W = WORDS.briefs.page;
export const CARD_PX = 320;
const TICKET_ROW_PX = 58;
export type CardHandlers = { onOpenTicket(key: string): void; onPrepare(): void; onOption(option: PageOption, on: boolean): void; onChange(): void; onToggleCard(id: CardId): void } & RequestHandlers & { onTick(option: PageOption): void };
/** What the cards draw besides the model: the field of the word for the Pilot (one line). */
export type CardField = InputState | null;

const pill = (text: string, fg: `#${string}`, bg: `#${string}`) => h_flex().flex_none().h(20).px(7).rounded(10).items_center().border_1().border_color(`${fg}55`).bg(bg).text_size(11.5).font_semibold().text_color(fg).child(div().truncate().child(text));
const line = (text: string, color: `#${string}` = COLORS.muted) => div().text_size(12.5).text_color(color).child(text);

export type Spec = { id: string; title: string; summary: string; body: () => ReturnType<typeof v_flex> };

/** The one repliable card: the whole card (wide), the chip of the band (narrow) and the body that opens under the band. */
export function foldCard(spec: Spec, open: boolean, onToggle: () => void) {
  const full = v_flex().id(`brief-card-${spec.id}`).flex_none().w_full().p(16).gap(10).rounded(12).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(div().text_size(11.5).font_semibold().text_color(COLORS.faint).child(spec.title)).child(spec.body());
  const chip = h_flex().id(`brief-chip-${spec.id}`).flex_none().h(30).px(10).gap(6).items_center().rounded(8).border_1().border_color(open ? COLORS.accent : COLORS.line).bg(open ? COLORS.accentSoft : COLORS.card)
    .cursor_pointer().hover((s) => s.bg(COLORS.accentSoft)).on_click(() => onToggle()).text_size(12).text_color(COLORS.muted)
    .child(div().truncate().child(spec.summary)).child(icon(open ? "chevron-up" : "chevron-down", 10, COLORS.faint));
  const panel = v_flex().id(`brief-panel-${spec.id}`).flex_none().w_full().p(14).gap(10).rounded(10).border_1().border_color(COLORS.line).bg(COLORS.card)
    .child(div().text_size(11.5).font_semibold().text_color(COLORS.faint).child(spec.title)).child(spec.body());
  return { full, chip, panel };
}

function ticketsBody(m: ReadyModel, busy: boolean, h: CardHandlers, field: CardField) {
  const t = m.tickets;
  // A brief without ticket whose host takes the request: the card is the request, whatever its state, in a body of reserved height.
  const asked = requestBody(t.request, field, h);
  if (asked !== null && t.rows.length === 0) return v_flex().min_h(REQUEST_BODY_PX).gap(8).child(asked).children(t.said.map((x) => line(x)));
  const rows = t.rows.length === 0 ? [line(W.tickets.none)] : t.rows.map((r) => v_flex().id(`brief-ticket-${r.key}`).flex_none().h(TICKET_ROW_PX).py(4).gap(4).justify_center().border_b_1().border_color(COLORS.lineSoft)
    .child(h_flex().gap(8).items_center().child(div().flex_none().text_size(12).font_family("monospace").text_color(COLORS.faint).child(r.key))
      .child(div().flex_1().min_w_0().truncate().text_size(13).font_semibold().text_color(COLORS.text).child(titleText(r.title))))
    .child(h_flex().gap(6).items_center()
      .children(r.stage === null ? [] : [pill(r.stage, COLORS.muted, "#00000000")])
      .children(r.state === null ? [] : [pill(r.state.text, TONES[r.state.tone].fg, TONES[r.state.tone].bg)])
      .child(div().flex_1())
      .child(h_flex().id(`brief-ticket-open-${r.key}`).flex_none().gap(3).items_center().cursor_pointer().text_size(12).text_color(COLORS.accentText).tooltip(W.tickets.openTitle)
        .hover((s) => s.text_color(COLORS.text)).on_click(() => h.onOpenTicket(r.key)).child(div().child(W.tickets.open)).child(icon("chevron-right", 10, COLORS.accentText)))));
  const next = t.next;
  const nextButton = next.kind === "none" ? [] : [button("brief-next", busy ? W.tickets.nextBusy : W.tickets.next, { disabled: next.kind === "off" || busy, title: next.kind === "ready" ? W.tickets.nextTitle(next.key) : next.why }, h.onPrepare)];
  return v_flex().gap(8)
    .children(asked === null ? [] : [asked])
    .children(rows)
    .children(t.unread > 0 ? [line(W.tickets.unread(t.unread), COLORS.warning)] : [])
    .children(next.kind === "off" ? [line(next.why)] : [])
    .children(nextButton)
    .children(t.said.map((x) => line(x)));
}

function box(b: OptionBox, enabled: boolean, h: CardHandlers) {
  const on = b.check === "all";
  const label = b.check === "some" ? `${b.name} · ${W.options.some} (${W.options.someTitle(b.on, b.total)})` : b.name;
  return h_flex().id(`brief-option-${b.option}`).flex_none().gap(10).items_start()
    .child(checkbox(`brief-option-box-${b.option}`, on, enabled, label, () => h.onOption(b.option, !on), b.check === "some"))
    .child(v_flex().flex_1().min_w_0().child(div().text_size(13.5).font_semibold().text_color(COLORS.text).child(b.check === "some" ? `${b.name} · ${W.options.some}` : b.name))
      .child(div().text_size(12).text_color(COLORS.muted).child(b.check === "some" ? W.options.someTitle(b.on, b.total) : b.note)));
}

function optionsBody(m: ReadyModel, busy: boolean, h: CardHandlers) {
  const v = m.options.view;
  const said = m.options.said.map((x) => line(x.text, x.ok ? COLORS.ok : COLORS.warning));
  const lost = m.options.lost.map((text) => line(text, COLORS.warning));
  if (v.kind === "before") return optionsBefore(v, m.options.said, h.onTick);
  if (v.kind !== "ready") return v_flex().gap(8).child(line(v.text)).children(lost).children(said);
  return v_flex().gap(10).children(v.boxes.map((b) => box(b, !busy, h))).child(line(v.scope, COLORS.faint)).children(v.apart === null ? [] : [line(v.apart, COLORS.faint)]).children(lost).children(said);
}

function versionsBody(m: ReadyModel, change: { name: string; read: Loadable<Change> } | null, h: CardHandlers) {
  const v = m.versions.view;
  const head = h_flex().gap(10).items_baseline().justify_between()
    .children(v.current === null ? [] : [div().text_size(14).font_semibold().text_color(COLORS.text).child(W.versions.current(v.current))])
    .children(v.date === null ? [] : [div().text_size(12).text_color(COLORS.muted).child(W.versions.date(v.date))]);
  const alert = v.modified
    ? [h_flex().gap(10).items_center().justify_between().child(div().flex_1().min_w_0().text_size(12.5).text_color(COLORS.warning).child(W.versions.modified))
        .child(button("brief-see-change", change === null ? W.versions.seeChange : W.versions.hideChange, { title: WORDS.briefs.local.seeChangeTitle }, h.onChange))]
    : [];
  return v_flex().gap(8).child(head)
    .children(v.older.length === 0 ? [line(W.versions.same)] : [])
    .children(v.older.flatMap((o) => [line(o.text, COLORS.text), ...(o.changing === null ? [] : [line(o.changing, COLORS.warning)])]))
    .children(alert)
    .children(change === null ? [] : changes({ change }));
}

/** The three cards in their order, from the model. */
export function cardSpecs(m: ReadyModel, change: { name: string; read: Loadable<Change> } | null, h: CardHandlers, field: CardField = null): (Spec & { id: "tickets" | "options" | "versions" })[] {
  const busy = m.busy !== null;
  return [
    { id: "tickets", title: m.tickets.title, summary: m.tickets.summary, body: () => ticketsBody(m, busy, h, field) },
    { id: "options", title: m.options.view.kind === "before" ? WORDS.briefs.page.optionsBefore.title : W.options.title(m.options.view.kind === "ready" ? m.options.view.version : null), summary: m.options.summary, body: () => optionsBody(m, busy, h) },
    { id: "versions", title: W.versions.title, summary: m.versions.summary, body: () => versionsBody(m, change, h) },
  ];
}

/** What holds the place of the cards while the page is read: three grey cards of the size they will have. */
export function cardShapes() {
  const waiting = (id: string, rows: number) => v_flex().id(`brief-card-${id}-shape`).flex_none().w_full().p(16).gap(10).rounded(12).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(shape(150, 10)).children(Array.from({ length: rows }, (_, i) => shape(200 + (i % 3) * 30, 12)));
  return [waiting("tickets", 4), waiting("options", 3), waiting("versions", 2)];
}

/** The cards placed: the three full cards (beside the text), or the chips of the band and the body of the one open (under 1200 px). While the page is read: grey shapes of the same sizes. */
export function placeCards(m: ReadyModel | null, change: { name: string; read: Loadable<Change> } | null, h: CardHandlers, field: CardField = null) {
  if (m === null) return { full: cardShapes(), chips: [shape(150, 30), shape(150, 30), shape(170, 30)], panel: null };
  const made = cardSpecs(m, change, h, field).map((spec) => ({ id: spec.id, ...foldCard(spec, m.card === spec.id, () => h.onToggleCard(spec.id)) }));
  return { full: made.map((c) => c.full), chips: made.map((c) => c.chip), panel: made.find((c) => c.id === m.card)?.panel ?? null };
}
