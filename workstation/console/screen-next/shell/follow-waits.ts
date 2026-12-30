// What the ticket waits for from other tickets: one line per awaited ticket (which one, its step and the count of its sub-tasks, how far it is awaited),
// the cross where the host accepts to stop waiting, the state of the « enchaîner » option under the line that lends its branch, and « Attendre un autre
// ticket » where the host accepts it. A title is a datum. When nothing waits for the human the block is the head of the page.
import { titleText } from "./inline-text.ts";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { WaitRow, WaitsModel } from "../ticket/waits.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

export type WaitsHandlers = { onStop(key: string): void; onAdd(): void; onChain(on: boolean): void };

const badge = (text: string, tone: keyof typeof TONES) => h_flex().flex_none().h(20).px(7).rounded(6).items_center().text_size(11.5).font_semibold().text_color(TONES[tone].fg).bg(TONES[tone].bg).child(text);

function line(row: WaitRow, busy: string | null, handlers: WaitsHandlers) {
  const w = WORDS.follow.waits;
  const until = row.satisfied ? w.merged : row.cancelled ? w.cancelled : row.until === "qa" ? w.untilQa : w.untilMerge;
  const badges = [...(row.rank === "furthest" ? [badge(w.furthestBadge, "merge")] : []), ...(row.rank === "far" ? [badge(w.far, "neutral")] : []), ...(row.asksYou ? [badge(w.asksYou, "held")] : [])];
  const top = h_flex().gap(10).items_center()
    .child(v_flex().flex_1().min_w_0().gap(3)
      .child(h_flex().gap(8).items_start().child(div().flex_none().text_size(12).font_semibold().text_color(COLORS.faint).child(row.key)).child(div().flex_1().min_w_0().text_size(14).text_color(COLORS.text).child(titleText(row.title ?? ""))))
      .child(div().text_size(12).text_color(COLORS.faint).child(row.where)))
    .children(badges).child(div().flex_none().text_size(12.5).text_color(row.cancelled ? TONES.held.fg : COLORS.muted).child(until))
    .children(row.canStop ? [button(`wait-stop-${row.key}`, "✕", { disabled: busy !== null }, () => handlers.onStop(row.key))] : []);
  return v_flex().id(`wait-${row.key}`).flex_none().p(12).gap(6).rounded(10).border_1().border_color(COLORS.line).bg(COLORS.page).child(top)
    .children(row.implication === null ? [] : [div().text_size(12.5).text_color(COLORS.muted).child(row.implication)]);
}

export function followWaits(model: WaitsModel, asHead: boolean, busy: string | null, handlers: WaitsHandlers) {
  const w = WORDS.follow.waits;
  const chain = model.chain;
  const chainOffer = chain?.offer ?? null;
  const lends = model.rows.some((r) => r.lends);
  const chainBlock = chain === null || chain.state === "unknown" && !lends ? [] : [v_flex().gap(6)
    .child(div().text_size(12.5).text_color(COLORS.muted).child(`${chain.line}${chain.by === null ? "" : ` (${chain.by})`}`))
    .children(chainOffer === null ? [div().text_size(12).text_color(COLORS.faint).child(chain.command)]
      : [h_flex().child(button("wait-chain", chainOffer.on ? w.chainSet : w.chainUnset, { disabled: busy !== null }, () => handlers.onChain(chainOffer.on)))])];
  return v_flex().id("follow-waits").flex_none().p(16).gap(10).rounded(12).border_1().border_color(asHead ? TONES.neutral.fg : COLORS.line).bg(COLORS.card)
    .child(h_flex().gap(8).items_center()
      .children(model.pill === null ? [div().text_size(15).font_semibold().text_color(COLORS.text).child(w.title)] : [badge(model.pill, "held")])
      .children(model.since === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(model.since)]))
    .child(div().text_size(13.5).text_color(COLORS.text).child(model.furthest === null ? model.does : `${model.does} ${model.furthest}`))
    .children(model.rows.map((r) => line(r, busy, handlers)))
    .children(chainBlock)
    .children(model.canAdd ? [h_flex().child(button("wait-add", w.add, { disabled: busy !== null }, handlers.onAdd))] : []);
}
