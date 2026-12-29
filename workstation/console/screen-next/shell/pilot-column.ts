// The column of the page « Pilote »: « Sa file » (the tickets that wait for the Pilot, in the order the host gives, a line opens the ticket) and « Session »
// (since when, which tool, whether its instructions are up to date: a line the host does not give is not drawn). Beside the body, or over it at the right when
// the window is narrow. The titles are agent texts, cleaned by the engine and cut by the model; they are drawn as plain text.
import { titleText } from "./inline-text.ts";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { PilotPageModel } from "../pilot/page-model.ts";
import type { SessionColumn } from "../pilot/session-column.ts";
import { PILOT_COLUMN_PX } from "../pilot/terminal-window.ts";
import { ageMs, ageWords } from "../state/since.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.pilotPage;

const section = (title: string, children: ReturnType<typeof div>[]) =>
  v_flex().gap(8).child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(title.toUpperCase())).children(children);

const fact = (label: string, value: string, warn = false) =>
  h_flex().gap(8).items_baseline().child(div().w(76).flex_none().text_size(12).text_color(COLORS.faint).child(label))
    .child(div().flex_1().min_w_0().text_size(13).text_color(warn ? COLORS.warning : COLORS.text).child(value));

function queueLines(model: PilotPageModel, now: number, onOpen: (key: string) => void) {
  const q = model.queue;
  if (q.kind === "reading") return [shape(200, 36), shape(200, 36)];
  if (q.kind === "unavailable") return [div().text_size(13).text_color(COLORS.muted).child(W.queueUnavailable)];
  if (q.lines.length === 0) return [div().text_size(13).text_color(COLORS.muted).child(W.queueEmpty)];
  return q.lines.map((l, i) => {
    const age = ageMs(l.since, now);
    const what = [l.on === null ? null : W.on[l.on] ?? null, age === null ? null : W.queueSince(ageWords(age))].filter((x) => x !== null).join(" · ");
    return v_flex().id(`pilot-queue-${l.key}`).flex_none().gap(2).px(8).py(6).rounded(8).cursor_pointer().hover((s) => s.bg(COLORS.card)).on_click(() => onOpen(l.key))
      .child(h_flex().gap(8).items_baseline()
        .child(div().flex_none().text_size(12).text_color(COLORS.faint).child(`${i + 1}`))
        .child(div().flex_none().text_size(12).font_semibold().text_color(COLORS.accentText).child(l.key))
        .child(div().flex_1().min_w_0().truncate().text_size(13).text_color(COLORS.text).child(titleText(l.title))))
      .children(what === "" ? [] : [div().pl(20).text_size(12).text_color(COLORS.muted).child(what)]);
  });
}

function sessionFacts(s: SessionColumn) {
  const rows = [
    s.since === null ? null : fact(W.sinceFresh, W.sinceFreshValue(s.since)),
    s.tool === null ? null : fact(W.tool, W.tools[s.tool] ?? s.tool),
    s.instructions === null ? null : fact(W.instructions, s.instructions === "stale" ? W.instructionsStale : W.instructionsCurrent, s.instructions === "stale"),
  ].filter((r) => r !== null);
  return rows.length === 0 ? [shape(180, 12), shape(140, 12)] : rows;
}

export function pilotColumn(model: PilotPageModel, session: SessionColumn, now: number, onOpen: (key: string) => void) {
  return v_flex().id("pilot-column").flex_none().w(PILOT_COLUMN_PX).h_full().min_h_0().p(16).gap(24).border_l_1().border_color(COLORS.lineSoft).bg(COLORS.menu)
    .child(section(W.queue, queueLines(model, now, onOpen)))
    .child(section(W.session, sessionFacts(session)));
}
