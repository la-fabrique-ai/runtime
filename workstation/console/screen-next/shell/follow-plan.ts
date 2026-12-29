// « Suivi », the plan as cards (T-228.1): one card per sub-task in the order they stack, an arrow between two cards of a line, three to a line at most. A card
// has the number (and the one it stacks on), the state in a pill that keeps its own place on the right, the title (it wraps: it never goes under the pill),
// the repository, the executor and the duration, and its gestures on a line of their own at the foot. The title is an agent's text: shown as text, it decides
// nothing. « Compte rendu » opens « Développement » on that sub-task: the reports live there, never a second list in this tab.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { PER_LINE, type PlanCard, type PlanModel } from "../ticket/plan-cards.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";
import { subtaskMenu, type SubtaskMenu } from "./subtask-menu.ts";

export type PlanHandlers = { onReport(id: string): void; menu: SubtaskMenu };

const label = (text: string) => div().flex_none().text_size(11).font_semibold().text_color(COLORS.faint).child(text);

function card(c: PlanCard, handlers: PlanHandlers) {
  const { row } = c;
  const tone = TONES[row.tone];
  const meta = [row.repository, row.executor, row.duration, row.kind, row.resolves, row.pr].filter((x): x is string => x !== null && x !== "").join(" · ");
  const head = h_flex().gap(10).items_start()
    .child(div().flex_1().min_w_0().text_size(12).font_semibold().text_color(COLORS.faint).child(c.on === null ? row.id : `${row.id} · ${WORDS.follow.plan.on(c.on)}`))
    .child(h_flex().flex_none().h(22).px(8).rounded(6).items_center().text_size(12).font_semibold().text_color(tone.fg).bg(tone.bg).child(row.state));
  const gestures = [...(row.report === null ? [] : [button(`plan-report-${row.id}`, WORDS.follow.subtasks.report, {}, () => handlers.onReport(row.id))]), ...subtaskMenu(row, handlers.menu)];
  const feet = gestures.length === 0 ? [] : [h_flex().gap(8).justify_end().children(gestures)];
  return v_flex().id(`plan-card-${row.id}`).flex_1().min_w_0().p(16).gap(8).rounded(12).border_1().border_color(row.tone === "question" ? tone.fg : COLORS.line).bg(COLORS.card)
    .child(head)
    .child(div().w_full().min_w_0().text_size(14).font_semibold().text_color(COLORS.text).child(row.title))
    .child(div().w_full().min_w_0().text_size(12).text_color(COLORS.faint).child(meta))
    .children(feet);
}

const arrow = () => div().flex_none().w(28).flex().items_center().justify_center().text_size(16).text_color(COLORS.faint).child("→");
const spacer = () => div().flex_1().min_w_0();

function line(cards: PlanCard[], i: number, handlers: PlanHandlers) {
  const parts = cards.flatMap((c, j) => (j === 0 ? [card(c, handlers)] : [arrow(), card(c, handlers)]));
  // A short last line keeps the width of the cards above it.
  for (let j = cards.length; j < PER_LINE; j++) parts.push(div().flex_none().w(28), spacer());
  return h_flex().id(`plan-line-${i}`).flex_none().items_stretch().children(parts);
}

export function followPlan(plan: PlanModel | null, handlers: PlanHandlers) {
  const p = WORDS.follow.plan;
  if (plan === null) return v_flex().id("follow-plan").flex_none().gap(10).child(label(p.title.toUpperCase())).child(shape(400, 90));
  if (plan.cards.length === 0) return v_flex().id("follow-plan").flex_none().gap(10).child(label(p.title.toUpperCase())).child(div().text_size(13).text_color(COLORS.faint).child(WORDS.follow.subtasks.none));
  return v_flex().id("follow-plan").flex_none().gap(10).child(label(p.count(plan.cards.length).toUpperCase())).children(plan.lines.map((l, i) => line(l, i, handlers)));
}
