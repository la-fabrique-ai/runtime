// The header every page shares: the title, one line under it (the project and what the page counts), and, on the right, the gestes of the
// page (the page hands them in; « À vous » brings « Déposer un brief » with the next piece). Its height is fixed: a line arriving moves nothing.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { HeaderModel } from "../model/header-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { shape } from "./skeleton.ts";

type Gesture = ReturnType<typeof div>;

/** The one line under the title, as words; null while the page reads (a grey shape holds its place then). */
export function summaryLine(model: HeaderModel): string | null {
  const s = model.summary;
  if (s.kind === "reading") return null;
  if (s.kind === "none") return WORDS.noHostSummary;
  if (s.kind === "text") return s.text;
  const project = s.project === null ? [] : [s.project];
  if (s.kind === "unreadable") return [...project, WORDS.unreadableSummary].join(" · ");
  if (s.kind === "briefs") return [...project, WORDS.briefs.summary(s.toSend, s.deposited)].filter((x) => x !== "").join(" · ");
  if (s.kind === "executors") return [...project, WORDS.team.summary(s.count)].join(" · ");
  if (s.kind === "tickets") return [...project, WORDS.tickets.summary(s.open, s.done, s.cancelled)].join(" · ");
  const parts = [...project, ...(s.count === 0 && s.unknown > 0 ? [] : [WORDS.summary.waiting(s.count)])];
  if (s.count > 0 && s.held > 0) parts.push(WORDS.summary.split(s.count - s.held, s.held));
  if (s.unknown > 0) parts.push(WORDS.summary.unknown(s.unknown));
  if (s.oldestAge !== null) parts.push(WORDS.summary.oldest(s.oldestAge));
  return parts.join(" · ");
}

export function pageHeader(model: HeaderModel, gestures: Gesture[], stacked: boolean) {
  const line = summaryLine(model);
  const reading = model.summary.kind === "reading" ? model.summary.project : null;
  return h_flex().flex_none().min_h(stacked ? 84 : 76).px(24).py(16).gap(16).items_start().justify_between().border_b_1().border_color(COLORS.lineSoft)
    .child(v_flex().flex_1().min_w_0().gap(6)
      .child(div().h(26).text_size(20).font_semibold().text_color(COLORS.text).child(WORDS.pageTitle[model.title]))
      .child(line === null
        ? h_flex().h(18).items_center().gap(8).child(reading === null ? shape(220, 12) : div().text_size(13).text_color(COLORS.muted).child(model.title !== "you" ? reading : `${reading} · ${WORDS.reading}`))
        : div().h(18).truncate().text_size(13).text_color(COLORS.muted).child(line)))
    .child(h_flex().flex_none().gap(8).children(gestures));
}
