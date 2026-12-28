// The page « Pilote »: a header (a dot and a line for what the Pilot does now, the button), the banner of an outdated session, the body (the terminal's place, or
// « aucune session ») and the column (its queue and its session). Each has its place before it is filled: a grey shape holds it, and nothing moves when the
// reading arrives. The terminal is a window over the body (pilot-window.ts), which the body offers to open again; the buttons act through the page's session store.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { PilotPageModel } from "../pilot/page-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";
import { pageWithPanel } from "./page-with-panel.ts";
import { PILOT_BANNER_PX, PILOT_HEADER_PX, PILOT_HINT_PX } from "../pilot/terminal-window.ts";
import { pilotColumn } from "./pilot-column.ts";
import type { SessionColumn } from "../pilot/session-column.ts";

const W = WORDS.pilotPage;
const DOT: Record<PilotPageModel["state"], `#${string}`> = { reading: COLORS.faint, none: COLORS.faint, free: COLORS.ok, working: COLORS.accent, blocked: COLORS.warning, unknown: COLORS.faint };

export type PilotPageView = {
  model: PilotPageModel; sideBeside: boolean; session: SessionColumn; now: number;
  /** Narrow window: the column is over the page, at its right, while open. */
  columnOpen: boolean;
  /** Herdr refused the layout of the page in blocks: the terminal is in its window, and the body says why. */
  layoutRefused?: boolean;
  onOpenTicket(key: string): void; onToggleColumn(): void;
  /** The gestures of the session: « Nouvelle session » / « Démarrer le Pilote » (`onSession`), « Relancer maintenant », the yes and the no to the cut, the window of the terminal. */
  actions: { confirming: boolean; busy: boolean; failed: string | null; onSession(): void; onRestartNow(): void; onCut(yes: boolean): void; onOpenTerminal(): void };
};

type Actions = PilotPageView["actions"];

function stateLine(model: PilotPageModel, actions: Actions): string | null {
  // The question of the cut and a refusal take the line of the state while they last: the header keeps its height.
  if (actions.confirming) return W.cutQuestion;
  if (actions.failed !== null) return actions.failed === "" ? W.unknownOutcome : W.refused(actions.failed);
  if (model.state === "reading") return null;
  if (model.head !== null) return W.workingOn(model.head.key, model.head.title, model.head.on === null ? null : W.on[model.head.on] ?? null);
  return W.state[model.state] ?? model.state;
}

/** The page's own header: its height is fixed, a line arriving moves nothing. */
export function pilotHeader(model: PilotPageModel, actions: Actions, narrow: { open: boolean; toggle(): void } | null = null) {
  const line = stateLine(model, actions);
  const action = model.button === null ? shape(120, 30)
    : actions.confirming ? h_flex().gap(8).child(button("pilot-cut-yes", W.cutYes, { primary: true }, () => actions.onCut(true))).child(button("pilot-cut-no", W.cutNo, {}, () => actions.onCut(false)))
    : button("pilot-session", actions.busy ? W.working : model.button === "start" ? W.start : W.newSession, { primary: model.button === "start", disabled: actions.busy }, actions.onSession);
  return h_flex().flex_none().h(PILOT_HEADER_PX).px(24).py(16).gap(16).items_start().justify_between().border_b_1().border_color(COLORS.lineSoft)
    .child(v_flex().flex_1().min_w_0().gap(6)
      .child(div().h(26).text_size(20).font_semibold().text_color(COLORS.text).child(WORDS.pageTitle.pilot))
      .child(h_flex().h(18).items_center().gap(8)
        .child(div().flex_none().size(8).rounded(4).bg(DOT[model.state]))
        .child(line === null ? shape(160, 12) : div().flex_1().min_w_0().truncate().text_size(13).text_color(actions.confirming || actions.failed !== null ? COLORS.warning : COLORS.muted).child(line))))
    .child(h_flex().flex_none().gap(8).children(narrow === null ? [] : [button("pilot-column-toggle", narrow.open ? W.hideColumn : W.showColumn, {}, narrow.toggle)]).child(action));
}

/** The line under the head on the page in blocks: how the keyboard comes back. Its height is fixed (the layout leaves it room). */
export const pilotHint = () => h_flex().flex_none().h(PILOT_HINT_PX).px(24).items_center().border_b_1().border_color(COLORS.lineSoft)
  .child(div().flex_1().min_w_0().truncate().text_size(12).text_color(COLORS.faint).child(W.keyboardBlock));

export function pilotBanner(actions: Actions) {
  return h_flex().flex_none().h(PILOT_BANNER_PX).px(24).gap(16).items_center().justify_between().bg(TONES.held.bg).border_b_1().border_color(COLORS.lineSoft)
    .child(div().flex_1().min_w_0().text_size(13).text_color(COLORS.text).child(`${W.stale} ${W.staleNote}`))
    .child(button("pilot-restart-now", W.restartNow, { primary: true, disabled: actions.busy || actions.confirming }, actions.onRestartNow));
}

function body(model: PilotPageModel, actions: Actions, layoutRefused: boolean) {
  const place = (title: string, note: string, extra: ReturnType<typeof div>[] = []) => v_flex().flex_1().min_w_0().h_full().bg(COLORS.terminal).p(24).gap(8)
    .child(div().text_size(14).font_semibold().text_color(COLORS.text).child(title))
    .child(div().max_w(560).text_size(13).text_color(COLORS.muted).child(note))
    .children(extra);
  switch (model.body) {
    case "skeleton": return v_flex().flex_1().min_w_0().h_full().bg(COLORS.terminal).p(24).gap(12).child(shape(360, 14)).child(shape(240, 14));
    case "none": return place(W.noSession, W.noSessionNote);
    case "no-terminal": return place(W.terminalPlace, W.noTerminal);
    case "terminal": return place(W.terminalPlace, W.terminalOpen, [button("pilot-open-terminal", W.openTerminal, { primary: true }, actions.onOpenTerminal), div().max_w(560).text_size(12).text_color(COLORS.faint).child(W.keyboard)].concat(layoutRefused ? [div().max_w(560).text_size(12).text_color(COLORS.warning).child(W.layoutRefused)] : []));
  }
}

export function pilotPage(view: PilotPageView) {
  const { model } = view;
  const col = pilotColumn(model, view.session, view.now, view.onOpenTicket);
  return v_flex().id("pilot-page").flex_1().min_h_0().min_w_0()
    .child(pilotHeader(model, view.actions, view.sideBeside ? null : { open: view.columnOpen, toggle: view.onToggleColumn }))
    .children(model.restart ? [pilotBanner(view.actions)] : [])
    .child(pageWithPanel("pilot-body", h_flex().flex_1().h_full().min_h_0().min_w_0().child(body(model, view.actions, view.layoutRefused === true)).children(view.sideBeside ? [col] : []), view.sideBeside || !view.columnOpen ? null : col, true));
}
