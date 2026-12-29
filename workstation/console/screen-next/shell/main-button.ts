// The main gesture of a ticket's page, drawn twice (T-226.3): as the button at the top right of the header (« Approuver la spec » as a button in two parts, its menu
// « Approuver et lancer » / « Demander un changement »; « Répondre » and « Relire » as one button that opens a tab), and as the yellow banner above the document,
// with the same gestures. The button is as wide as the longest label it can carry and stays so while a gesture is under way, inactive.
import type { FocusHandle } from "gpui-kit";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { MainGesture, ApproveOffer } from "../ticket/main-gesture.ts";
import { MAIN_LABELS } from "../ticket/main-gesture.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { mainWidth, splitButton, ARROW_WIDTH } from "./split-button.ts";

/** What the page knows of the menu (drawn) and what a click or a key does; the page makes one. */
export type MainBinding = {
  menuOpen: boolean; index: number; focus: FocusHandle | null;
  onMain(gesture: MainGesture): void;
  onArrow(): void;
  onChoose(offer: ApproveOffer, id: "launch" | "change"): void;
  onClose(): void;
  onKey(offer: ApproveOffer, keystroke: string): void;
};

const LABEL_WIDTH = mainWidth(MAIN_LABELS);

/** The button of the header; the same width for every gesture, an approval's arrow included. */
export function mainButton(gesture: MainGesture, busy: boolean, binding: MainBinding) {
  if (gesture.id !== "approve") {
    // « Répondre » and « Relire » open a tab: they take the place of the two parts of the approval.
    return h_flex().id("ticket-main-gesture").flex_none().w(LABEL_WIDTH + ARROW_WIDTH).child(button("ticket-main", gesture.label, { primary: true, disabled: busy, wide: true }, () => binding.onMain(gesture)));
  }
  const offer = gesture;
  return splitButton("ticket-main", {
    label: offer.label, labels: MAIN_LABELS, more: WORDS.main.more, entries: offer.entries,
    open: binding.menuOpen && offer.entries.length > 0, index: binding.index, busy, focus: binding.focus,
  }, { onMain: () => binding.onMain(gesture), onArrow: () => { if (offer.entries.length > 0) binding.onArrow(); }, onChoose: (id) => binding.onChoose(offer, id as "launch" | "change"), onClose: () => binding.onClose(), onKey: (k) => binding.onKey(offer, k) });
}

/** The yellow band above the text of a spec or a plan the host offers to approve: the same gestures, the same version check at the send. */
export function approvalBanner(title: string, offer: ApproveOffer, busy: boolean, onMain: () => void, onEntry: (id: "launch" | "change") => void) {
  const tone = TONES.held;
  const quiet = (entry: ApproveOffer["entries"][number]) => button(`doc-banner-${entry.id}`, entry.label, { disabled: busy }, () => onEntry(entry.id));
  // The order of the mock-up: the other ways first, the approval last and as the main one.
  return h_flex().id("doc-banner").flex_none().w_full().px(16).py(12).gap(12).items_center().justify_between().rounded(10).border_1().border_color(COLORS.warning).bg(tone.bg)
    .child(h_flex().flex_1().min_w_0().gap(10).items_center().child(div().flex_none().w(8).h(8).rounded_full().bg(COLORS.warning)).child(div().min_w_0().text_size(13).font_semibold().text_color(COLORS.text).child(title)))
    .child(h_flex().flex_none().gap(8).children([...offer.entries.slice().reverse().map(quiet), button("doc-banner-approve", WORDS.main.approve, { primary: true, disabled: busy }, onMain)]));
}
