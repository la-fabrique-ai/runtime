// The page of a ticket: the header, the one line of tabs (the steps and their state), then the page of the tab (each tab keeps its place and says so), the Pilot's panel on the right when it is open. The frame (header, tabs) is drawn at once; only the blocks that wait are grey.
import { div } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import type { TextareaState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { ShellWidths } from "../state/widths.ts";
import type { TicketPageModel } from "../ticket/page-model.ts";
import type { Tab } from "../ticket/tabs.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { docTab, type DocHandlers } from "./doc-tab.ts";
import { followPage, type FollowView } from "./follow-page.ts";
import { gesturePanel, type PanelHandlers } from "./gesture-panel.ts";
import { listMenu } from "./list-menu.ts";
import { pageWithPanel } from "./page-with-panel.ts";
import { pilotPanel, type PilotPanelHandlers } from "./pilot-panel.ts";
import { qaTab, type QaHandlers } from "./qa-tab.ts";
import { captureViewer } from "./qa-viewer.ts";
import { mockupRefOf, viewerKey } from "../ticket/qa-viewer.ts";
import { questionsTab, type QuestionsView } from "./questions-tab.ts";
import { reviewFoot, type FootHandlers } from "./review-foot.ts";
import { reviewTab, type ReviewExtras, type ReviewHandlers } from "./review-tab.ts";
import { shape } from "./skeleton.ts";
import { ticketHeader, type TicketHeaderHandlers } from "./ticket-header.ts";
import { ticketTabs, type TabsView } from "./ticket-tabs.ts";
import { developmentTab } from "./development-tab.ts";

export type TicketView = {
  page: TicketPageModel;
  widths: ShellWidths;
  /** The word of « Retour »: the page the ticket was opened from. */
  back: string;
  header: TicketHeaderHandlers;
  panel: PanelHandlers;
  panelField: TextareaState | null;
  /** « Suivi »: what its page needs besides the model (the fields, the handlers). */
  follow: Omit<FollowView, "model" | "widths" | "busy">;
  /** The other tabs and the Pilot's panel. */
  doc: DocHandlers;
  pilotPanel: PilotPanelHandlers;
  /** « QA »: the boxes, the folds, the button to the walkthrough. */
  qa: QaHandlers;
  /** « Revue »: the steps, the code, the foot. `fixes`: the host offers « Demander des correctifs » (the header's gesture, the same one). */
  review: ReviewHandlers & FootHandlers & { fixes: boolean };
  /** « Revue »: the filter's field and what the decision gestures say (the confirmation open, a terminal that did not start). */
  reviewExtras: ReviewExtras;
  /** « Questions »: one draft per question, the proposals, « Envoyer ». */
  questions: QuestionsView;
  pilotField: TextareaState | null;
  menuFocus: FocusHandle | null;
  /** The line of tabs: the scroll handle (made in `init()`) and the one request to bring the open tab into view. */
  tabsScroll: Pick<TabsView, "handle" | "scroll">;
  onTab(tab: Tab): void;
  onPlusChoose(id: string): void;
  onPlusClose(): void;
  onPlusKey(keystroke: string): void;
  onPriorityChoose(id: string): void;
  onPriorityClose(): void;
  onPriorityKey(keystroke: string): void;
};

const PRIORITIES = [0, 1, 2, 3, 4];

function tabBody(view: TicketView) {
  const { page } = view;
  if (page.tab === "follow") return followPage({ ...view.follow, model: page.follow, widths: view.widths, busy: page.busy });
  if (page.frame === "reading") return v_flex().flex_none().gap(12).child(shape(640, 90)).child(shape(640, 56));
  if (page.empty !== null) return div().text_size(13).text_color(COLORS.faint).child(page.empty);
  if (page.development !== null) return developmentTab(page.development, view.widths, page.busy, view.follow.subtasks);
  if (page.doc !== null) return docTab(page.doc, page.busy, view.doc, view.widths.outline);
  if (page.qa !== null) return qaTab(page.qa, view.widths, view.qa);
  if (page.review !== null) return reviewTab(page.review, page.key, view.widths.sideBeside, view.review, page.decide, view.reviewExtras);
  if (page.questions !== null) return questionsTab(page.questions, page.busy, view.questions);
  return v_flex().flex_none().gap(12).child(shape(640, 90));
}

function body(view: TicketView) {
  const { page } = view;
  const notes: ReturnType<typeof div>[] = [];
  if (page.frame === "missing") notes.push(div().text_size(13).text_color(COLORS.warning).child(WORDS.ticket.notFound));
  if (page.detail === "failed" && page.frame !== "missing") notes.push(div().text_size(12.5).text_color(COLORS.warning).child(`${WORDS.ticket.unreadable} ${page.detailError ?? ""}`));
  if (page.detail === "stale") notes.push(div().text_size(12.5).text_color(COLORS.warning).child(`${WORDS.ticket.staleDetail}`));
  return v_flex().id("ticket-body").flex_1().min_h_0().overflow_y_scrollbar().p(24).gap(12)
    .children(notes)
    .children(page.frame === "missing" ? [] : [tabBody(view)]);
}

export function ticketPage(view: TicketView) {
  const { page } = view;
  const priorityLines = PRIORITIES.map((p) => ({ id: String(p), label: WORDS.ticket.priority[p]!, selected: page.header?.priority === p }));
  const header = ticketHeader(page.header, page.key, { pilotOpen: page.pilot.open, plusOpen: page.plus.open, priorityOpen: page.priority.open, busy: page.busy, plusReading: page.plus.reading, back: view.back }, view.widths, view.header);
  // The menus hang under their buttons, placed absolutely in a box of the header's own size: opening one moves nothing.
  const menus = [
    ...(page.plus.open ? [listMenu("plus-menu", page.plus.entries.map((e) => ({ id: e.kind, label: e.label, group: e.group, danger: e.kind === "cancel" })), page.plus.index, view.menuFocus, { top: 74, right: 24 },
      { onChoose: view.onPlusChoose, onClose: view.onPlusClose, onKey: view.onPlusKey }, page.plus.reading ? WORDS.reading : WORDS.ticket.noEntries)] : []),
    ...(page.priority.open ? [listMenu("priority-menu", priorityLines, page.priority.index, view.menuFocus, { top: 50, left: 100 },
      { onChoose: view.onPriorityChoose, onClose: view.onPriorityClose, onKey: view.onPriorityKey }, "")] : []),
  ];
  // A capture open in large lies over the whole page (header, tabs, body) and moves nothing under it; Escape and the buttons only close it or step.
  const qa = page.qa;
  const viewer = qa === null || qa.viewer === null ? [] : [captureViewer(qa.viewer, view.menuFocus, {
    onGo: (id) => view.qa.onCapture(qa.ticket, id, mockupRefOf(qa.captures, id)), onClose: () => view.qa.onCaptureClose(),
    onKey: (keystroke, v) => { const r = viewerKey(keystroke, v); if (r === null) return; if ("close" in r) view.qa.onCaptureClose(); else view.qa.onCapture(qa.ticket, r.go, mockupRefOf(qa.captures, r.go)); },
  })];
  const main = v_flex().id("ticket-main").flex_1().min_w_0().h_full().relative()
    .child(header)
    .child(ticketTabs({ line: page.tabs, current: page.tab, ticket: page.key, short: !view.widths.sideBeside, ...view.tabsScroll }, view.onTab))
    .children(page.panel === null ? [] : [gesturePanel(page.panel, view.panelField, view.panel)])
    .child(body(view))
    .children(page.review !== null && page.frame === "ready" ? [reviewFoot(page.review, view.review.fixes, page.decide, view.widths.sideBeside, view.review)] : [])
    .children(menus)
    .children(viewer);
  return pageWithPanel("ticket-page", main, page.pilot.open ? pilotPanel(page.pilot.panel, view.pilotField, view.pilotPanel) : null, view.widths.panelOver);
}
