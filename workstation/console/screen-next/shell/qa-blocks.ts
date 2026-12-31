// The blocks of the « QA » tab, one function each: they take what the model says and draw it, in the muted look of an agent's text (a quote: no link, no image,
// no colour of its own). The verdict's colour comes from the pass's field and the sensitivity from the host's word, never from a text of the folder.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { MockupRef } from "../../engine/contract.ts";
import type { QaDefect, QaHead, QaModel, QaRound } from "../ticket/tab-qa.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { quote } from "./follow-head.ts";

export type QaHandlers = {
  onTest(ticket: string, dossier: string, index: number): void;
  onProposal(id: string): void;
  onTour(): void;
  /** Open the capture of this ticket in large (T-233.1), or close it (Escape, the button, a press outside); the neighbours are opened the same way. */
  onCapture(ticket: string, id: string, mockup?: MockupRef): void;
  onCaptureClose(): void;
};

const q = WORDS.qa;
export const card = (id: string) => v_flex().id(id).flex_none().w_full().p(16).gap(10).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card);
const cardHead = (title: string, note: string | null) => h_flex().w_full().items_center().justify_between().gap(12)
  .child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(title))
  .children(note === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(note)]);
const pill = (text: string, fg: `#${string}`, bg: `#${string}`) => div().flex_none().px(8).py(2).rounded(6).border_1().border_color(fg).bg(bg).text_size(11.5).font_semibold().text_color(fg).child(text);

const sensitivityTone = (word: string) => (word === "high" ? TONES.alert : word === "normal" ? TONES.held : TONES.neutral);

/** The verdict, at the head: the pass's own verdict gives the colour; the counts, the commit and the sensitivity are the host's. */
export function verdictHead(head: QaHead, onTour: () => void) {
  const tone = head.verdict === "ok" ? TONES.review : head.verdict === "ko" ? TONES.alert : TONES.neutral;
  const title = head.verdict === "ok" ? (head.round === null ? q.ok : q.okAt(head.round)) : head.verdict === "ko" ? (head.round === null ? q.ko : q.koAt(head.round))
    : head.verdict === "report" ? q.report : head.running ? q.running : q.none;
  const counts = head.verdict === "none" ? "" : [q.counts(head.subtasks, head.files, head.repositories), head.commit === null ? "" : q.commit(head.commit)].filter((x) => x !== "").join(" · ");
  const word = head.sensitivity;
  // On the verdict's tinted ground the plain button would not show its edge: this one has a ground of its own.
  const base = h_flex().id("qa-tour").flex_none().h(30).px(12).rounded(8).items_center().justify_center().text_size(13).font_semibold().border_1().border_color(COLORS.line).bg(COLORS.page).text_color(COLORS.text);
  const go = head.review
    ? base.tooltip(q.tourOpen).cursor_pointer().hover((style) => style.bg(COLORS.card)).on_click(() => onTour()).child(div().child(q.tourButton))
    : base.tooltip(q.tourOff).opacity(0.5).child(div().child(q.tourButton));
  return h_flex().id("qa-verdict").flex_none().w_full().px(16).py(14).gap(12).items_center().rounded(12).border_1().border_color(head.verdict === "none" ? COLORS.line : tone.fg).bg(head.verdict === "none" ? COLORS.card : tone.bg)
    .children(head.verdict === "ok" ? [icon("check", 18, tone.fg)] : [])
    .child(v_flex().flex_1().min_w_0().gap(3)
      .child(div().text_size(15).font_semibold().text_color(head.verdict === "none" ? COLORS.text : COLORS.text).child(title))
      .children(counts === "" ? [] : [div().text_size(12.5).text_color(COLORS.muted).child(counts)])
      .children(head.running && head.verdict !== "none" ? [div().text_size(12.5).text_color(COLORS.muted).child(q.running)] : []))
    .children(head.screenUnseen ? [pill(q.screenUnseen, TONES.alert.fg, TONES.alert.bg).id("qa-screen-unseen").tooltip(q.screenUnseenTitle)] : [])
    .children(word === null ? [] : [pill(q.sensitivity[word] ?? q.sensitivityOther(word), sensitivityTone(word).fg, sensitivityTone(word).bg)])
    .child(go);
}

export const summaryBlock = (text: string) => card("qa-summary").child(cardHead(q.summary, q.writtenByQa)).child(div().text_size(13.5).text_color(COLORS.text).child(text));

/** « À essayer par vous »: each test with what to do and what to expect, and a box the human ticks. The boxes are theirs alone (kept on this machine). */
export function testsBlock(m: QaModel, onTest: QaHandlers["onTest"]) {
  const tests = m.tests!;
  const boxes = m.boxes;
  return card("qa-tests").child(cardHead(q.tests, q.testsCount(m.checkedCount, tests.length)))
    .children(tests.map((t, i) => h_flex().id(`qa-test-${i}`).w_full().gap(12).items_start().p(12).rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.page)
      .child(h_flex().id(`qa-box-${i}`).flex_none().w(16).h(16).mt(2).rounded(4).border_1().border_color(t.checked ? COLORS.accent : COLORS.faint).bg(t.checked ? COLORS.accent : "#00000000")
        .items_center().justify_center().cursor_pointer().on_click(() => { if (boxes !== null) onTest(boxes.ticket, boxes.dossier, i); })
        .children(t.checked ? [icon("check", 12, "#FFFFFF")] : []))
      .child(v_flex().flex_1().min_w_0().gap(3)
        .child(h_flex().gap(6).child(div().flex_none().text_size(13).text_color(COLORS.faint).child(`${t.n}.`)).child(div().flex_1().min_w_0().text_size(13.5).font_semibold().text_color(COLORS.text).child(t.run)))
        .child(div().pl(18).text_size(12.5).text_color(COLORS.muted).child(q.expected(t.expect))))))
    .child(div().text_size(11.5).text_color(COLORS.faint).child(q.testsHint));
}

export const attentionBlock = (points: string[]) => card("qa-attention").child(cardHead(q.attention, q.points(points.length)))
  .children(points.map((p, i) => h_flex().id(`qa-point-${i}`).gap(8).items_start().child(div().flex_none().w(10).text_size(13.5).text_color(COLORS.faint).child("•")).child(div().flex_1().min_w_0().text_size(13.5).text_color(COLORS.text).child(p))));

const defectLine = (id: string, d: QaDefect) => v_flex().id(id).gap(2)
  .child(h_flex().gap(6)
    .children([...(d.subtask === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(d.subtask)]), ...(d.security ? [div().text_size(12).text_color(TONES.alert.fg).child(q.security)] : []),
      ...(d.fixed ? [div().text_size(12).text_color(TONES.review.fg).child(q.fixed)] : [])]))
  .child(quote(d.text));

function roundRow(r: QaRound) {
  const tone = r.verdict === "ok" ? TONES.review : TONES.alert;
  const line = r.verdict === "ok" ? (r.defects.length === 0 ? q.roundOk : q.roundOkWith(r.defects.length + r.omitted)) : r.defects.length + r.omitted === 0 ? q.roundKoNone : q.roundKo(r.defects.length, r.omitted);
  return v_flex().id(`qa-round-${r.n ?? "x"}`).gap(4)
    .child(h_flex().gap(8).items_center().child(pill(q.round(r.n), tone.fg, tone.bg)).child(div().text_size(13).text_color(COLORS.text).child(line)))
    .children(r.defects.map((d, i) => div().pl(8).child(defectLine(`qa-round-${r.n ?? "x"}-d${i}`, d))))
    .children(r.omitted > 0 ? [div().pl(8).text_size(12).text_color(COLORS.faint).child(q.defectsMore(r.omitted))] : [])
    .children(r.fixes.length === 0 ? [] : [div().pl(8).text_size(12).text_color(COLORS.faint).child(q.fixes(r.fixes))]);
}

export const roundsBlock = (rounds: QaRound[]) => card("qa-rounds").child(cardHead(q.rounds, q.roundsNote)).children(rounds.map(roundRow));

/** A held ticket keeps the block of the last round, as the old console shows it. */
export function lastRoundBlock(last: NonNullable<QaModel["lastRound"]>) {
  if (last === "unread") return card("qa-last").child(cardHead(q.last, null)).child(div().text_size(12.5).text_color(COLORS.muted).child(q.lastUnread));
  const rows = (id: string, commit: string | null, defects: QaDefect[], omitted: number) => v_flex().id(id).gap(6)
    .children(commit === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(q.lastCommit(commit))])
    .children(defects.map((d, i) => defectLine(`${id}-${i}`, d)))
    .children(omitted > 0 ? [div().text_size(12).text_color(COLORS.faint).child(q.defectsMore(omitted))] : []);
  return card("qa-last").child(cardHead(q.last, null)).child(rows("qa-last-now", last.commit, last.defects, last.omitted))
    .children(last.earlier.flatMap((e, i) => [div().text_size(11).font_semibold().text_color(COLORS.faint).child(q.lastEarlier.toUpperCase()), rows(`qa-last-${i}`, e.commit, e.defects, e.omitted)]));
}

export const notesBlock = (notes: QaModel["notes"]) => card("qa-notes").child(cardHead(q.notes, q.notesCount(notes.length)))
  .children(notes.map((n, i) => v_flex().id(`qa-note-${i}`).gap(2).child(div().text_size(11.5).text_color(COLORS.faint).child(q.noteKinds[n.kind] ?? n.kind)).child(div().text_size(13.5).text_color(COLORS.text).child(n.text))));

export const frameGapBlock = (text: string) => card("qa-frame").child(cardHead(q.frameGap, null)).child(quote(text));

/** The proposed pull-request texts, folded: the branch and the title on one line, the body when it is unfolded. They are the QA's proposals: nothing here sends them. */
export function proposalsBlock(m: QaModel, onProposal: QaHandlers["onProposal"]) {
  return card("qa-prs").child(cardHead(q.prs, q.prsNote))
    .children(m.proposals.map((p, i) => v_flex().id(`qa-pr-${i}`).w_full().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.page)
      .child(h_flex().id(`qa-pr-head-${i}`).w_full().px(12).py(9).gap(10).items_center().cursor_pointer().on_click(() => onProposal(p.id))
        .child(div().flex_none().text_size(12).font_family("monospace").text_color(COLORS.faint).child(`agent/${p.subtask}`))
        .child(div().flex_1().min_w_0().text_size(13).text_color(COLORS.text).child(p.title))
        .child(icon("chevron-down", 14, COLORS.faint)))
      .children(p.open ? [div().px(12).pb(10).child(quote(p.body === "" ? "—" : p.body))] : [])));
}
