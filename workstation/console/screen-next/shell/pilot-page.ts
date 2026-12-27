// The page « Pilote »: a header (a dot and a line for what the Pilot does now, the button), the banner of an outdated session, the body (the terminal's place, or
// « aucune session ») and the column (its queue and its session). Each has its place before it is filled: a grey shape holds it, and nothing moves when the
// reading arrives. The terminal itself comes with the window of the next piece; the buttons that act come with it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { PilotPageModel } from "../pilot/page-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.pilotPage;
const DOT: Record<PilotPageModel["state"], `#${string}`> = { reading: COLORS.faint, none: COLORS.faint, free: COLORS.ok, working: COLORS.accent, blocked: COLORS.warning, unknown: COLORS.faint };

export type PilotPageView = { model: PilotPageModel; sideBeside: boolean };

function stateLine(model: PilotPageModel): string | null {
  if (model.state === "reading") return null;
  if (model.head !== null) return W.workingOn(model.head.key, model.head.title, model.head.on === null ? null : W.on[model.head.on] ?? null);
  return W.state[model.state] ?? model.state;
}

/** The page's own header: its height is fixed, a line arriving moves nothing. */
export function pilotHeader(model: PilotPageModel) {
  const line = stateLine(model);
  const action = model.button === null ? shape(120, 30) : button("pilot-session", model.button === "start" ? W.start : W.newSession, { primary: model.button === "start", disabled: true }, () => {});
  return h_flex().flex_none().h(76).px(24).py(16).gap(16).items_start().justify_between().border_b_1().border_color(COLORS.lineSoft)
    .child(v_flex().flex_1().min_w_0().gap(6)
      .child(div().h(26).text_size(20).font_semibold().text_color(COLORS.text).child(WORDS.pageTitle.pilot))
      .child(h_flex().h(18).items_center().gap(8)
        .child(div().flex_none().size(8).rounded(4).bg(DOT[model.state]))
        .child(line === null ? shape(160, 12) : div().flex_1().min_w_0().truncate().text_size(13).text_color(COLORS.muted).child(line))))
    .child(div().flex_none().child(action));
}

function banner() {
  return h_flex().flex_none().px(24).py(12).gap(16).items_center().justify_between().bg(TONES.held.bg).border_b_1().border_color(COLORS.lineSoft)
    .child(div().flex_1().min_w_0().text_size(13).text_color(COLORS.text).child(`${W.stale} ${W.staleNote}`))
    .child(button("pilot-restart-now", W.restartNow, { primary: true, disabled: true }, () => {}));
}

function body(model: PilotPageModel) {
  const place = (title: string, note: string) => v_flex().flex_1().min_w_0().h_full().bg(COLORS.terminal).p(24).gap(8)
    .child(div().text_size(14).font_semibold().text_color(COLORS.text).child(title))
    .child(div().max_w(560).text_size(13).text_color(COLORS.muted).child(note));
  switch (model.body) {
    case "skeleton": return v_flex().flex_1().min_w_0().h_full().bg(COLORS.terminal).p(24).gap(12).child(shape(360, 14)).child(shape(240, 14));
    case "none": return place(W.noSession, W.noSessionNote);
    case "no-terminal": return place(W.terminalPlace, W.noTerminal);
    case "terminal": return place(W.terminalPlace, "");
  }
}

function column(model: PilotPageModel) {
  const section = (title: string, children: ReturnType<typeof div>[]) => v_flex().gap(8).child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(title.toUpperCase())).children(children);
  const queue = model.queue.kind === "unavailable" ? [div().text_size(13).text_color(COLORS.muted).child(W.queueUnavailable)] : [shape(180, 12), shape(140, 12)];
  return v_flex().flex_none().w(260).h_full().p(16).gap(24).border_l_1().border_color(COLORS.lineSoft)
    .child(section(W.queue, queue))
    .child(section(W.session, [shape(180, 12), shape(140, 12), shape(160, 12)]));
}

export function pilotPage(view: PilotPageView) {
  const { model } = view;
  return v_flex().id("pilot-page").flex_1().min_h_0().min_w_0()
    .child(pilotHeader(model))
    .children(model.restart ? [banner()] : [])
    .child(h_flex().flex_1().min_h_0().child(body(model)).children(view.sideBeside ? [column(model)] : []));
}
