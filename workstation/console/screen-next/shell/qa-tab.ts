// « QA », the QA's folder, laid out as the mock-up: the verdict across the page; below it two columns at 1440 px (the summary, what to try yourself, what to look at closely
// and the pull-request texts on the left; the QA's rounds, the delivery notes, the gap with the frame and the captures on the right) and one column under 1200 px, so nothing
// overlaps at 960 px. A block the QA wrote nothing for is not drawn. While the detail is read, shapes hold the places.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ShellWidths } from "../state/widths.ts";
import type { QaModel } from "../ticket/tab-qa.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { attentionBlock, frameGapBlock, lastRoundBlock, notesBlock, proposalsBlock, roundsBlock, summaryBlock, testsBlock, verdictHead, type QaHandlers } from "./qa-blocks.ts";
import { capturesBlock } from "./qa-captures.ts";
import { mockupRefOf } from "../ticket/qa-viewer.ts";
import { shape } from "./skeleton.ts";

export type { QaHandlers };

export function qaTab(m: QaModel, widths: ShellWidths, handlers: QaHandlers) {
  if (m.reading) return v_flex().id("qa-tab").flex_none().w_full().gap(12).child(shape(900, 64)).child(shape(640, 110)).child(shape(640, 150));
  const open = (id: string) => handlers.onCapture(m.ticket, id, mockupRefOf(m.captures, id));
  const left = [
    ...(m.summary === null ? [] : [summaryBlock(m.summary)]),
    ...(m.tests === null ? [] : [testsBlock(m, handlers.onTest)]),
    ...(m.attention.length === 0 ? [] : [attentionBlock(m.attention)]),
    ...(m.proposals.length === 0 ? [] : [proposalsBlock(m, handlers.onProposal)]),
  ];
  const right = [
    ...(m.lastRound === null ? [] : [lastRoundBlock(m.lastRound)]),
    ...(m.rounds.length === 0 ? [] : [roundsBlock(m.rounds)]),
    ...(m.notes.length === 0 ? [] : [notesBlock(m.notes)]),
    ...(m.frameGap === null ? [] : [frameGapBlock(m.frameGap)]),
    ...(m.captures === null || m.capturesAtHead ? [] : [capturesBlock(m.captures, false, open)]),
  ];
  // With nothing on the left (a held ticket whose QA wrote no dossier) the blocks of the right take the page's width.
  const columns = widths.sideBeside && left.length > 0
    ? h_flex().id("qa-columns").w_full().gap(14).items_start()
      .child(v_flex().id("qa-left").flex_1().min_w_0().gap(14).children(left)).child(v_flex().id("qa-right").w(380).flex_none().gap(14).children(right))
    : v_flex().id("qa-columns").w_full().gap(14).children(left).children(right);
  return v_flex().id("qa-tab").flex_none().w_full().gap(14).child(verdictHead(m.head, handlers.onTour))
    .children(m.captures !== null && m.capturesAtHead ? [capturesBlock(m.captures, true, open)] : []).child(columns);
}
