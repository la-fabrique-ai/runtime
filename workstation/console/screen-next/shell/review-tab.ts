// « Revue », the walkthrough: notes at the head, the two switches, the row of steps (a carousel on one line), the banner of the step in hand, then the code over the full width. While the branches are
// fetched or a step is read, shapes hold the places and the foot's buttons stay (off): nothing moves when the code arrives. The foot is drawn by the page, under the scrolling body (reviewFoot).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { AcceptDefect, DecideModel } from "../ticket/decide-model.ts";
import type { Note, ReviewModel } from "../ticket/review-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { codeBlock, type CodeHandlers } from "./review-code.ts";
import { reviewBanner } from "./review-banner.ts";
import { reviewSteps, type StepsHandlers } from "./review-steps.ts";
import { filesList, type FilesHandlers } from "./review-files.ts";
import { shape } from "./skeleton.ts";
import type { InputState } from "gpui-base";

const r = WORDS.review;
export type ReviewHandlers = StepsHandlers & CodeHandlers & FilesHandlers & { onKind(kind: "tour" | "files"): void; onAcceptYes(): void; onAcceptNo(): void; onBanner(): void; onMode(mode: "split" | "unified"): void; onReadHere(): void; onProject(): void };

const noteText = (n: Note): string => {
  switch (n.kind) {
    case "omitted-steps": return r.notes["omitted-steps"](n.n);
    case "fetch-failed": return r.notes["fetch-failed"](n.why);
    default: return r.notes[n.kind];
  }
};

function segment(id: string, label: string, selected: boolean, onPress: (() => void) | null, title?: string) {
  const base = h_flex().id(id).flex_none().h(28).px(12).items_center().text_size(12.5).font_semibold().bg(selected ? COLORS.accent : "#00000000").text_color(selected ? "#FFFFFF" : COLORS.text);
  const titled = title === undefined ? base : base.tooltip(title);
  return onPress === null ? titled.opacity(selected ? 1 : 0.45).child(div().child(label)) : titled.cursor_pointer().on_click(() => onPress()).child(div().child(label));
}
const segmented = (id: string, children: ReturnType<typeof segment>[]) => h_flex().id(id).flex_none().rounded(8).border_1().border_color(COLORS.line).overflow_hidden().children(children);

function blocked(m: ReviewModel, key: string, h: ReviewHandlers) {
  const b = m.blocked!;
  const say = (text: string, id: string) => div().id(id).text_size(13).text_color(COLORS.text).child(text);
  const card = (id: string) => v_flex().id(id).flex_none().w_full().p(18).gap(12).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card);
  switch (b.kind) {
    case "no-clone": return card("review-no-clone").child(say(b.why === "not-set" ? r.noClone(b.repository) : r.noCloneNot(b.repository), "review-no-clone-text"))
      .child(h_flex().child(button("review-project", r.openProject, {}, () => h.onProject())));
    case "no-remote": return card("review-no-remote").child(say(r.noRemote(b.repository, key.split("/").at(-1) ?? ""), "review-no-remote-text"));
    case "moved": return card("review-moved").child(say(r.movedBlock, "review-moved-text")).child(h_flex().child(button("review-read-here", r.readHere, { primary: true }, () => h.onReadHere())));
    case "unreadable": return card("review-unreadable").child(say(r.unreadable(b.error), "review-unreadable-text"));
  }
}

/** The grey shapes of a file card, holding the place of the code (with the words of what is under way). */
const codeShape = (text: string) => v_flex().id("review-code-shape").flex_none().w_full().min_h(330).p(16).gap(14).rounded(12).border_1().border_color(COLORS.lineSoft).bg("#0F1218")
  .child(shape(280, 12)).child(shape(640, 12)).child(shape(410, 12)).child(shape(560, 12)).child(shape(330, 12)).child(shape(480, 12))
  .child(div().pt(6).text_size(12.5).text_color(COLORS.muted).child(text));

/** The confirmation of « accepter malgré le refus »: it names the defects that would be accepted; a no does nothing. */
function acceptCard(a: NonNullable<DecideModel["accept"]>, h: ReviewHandlers) {
  const line = (d: AcceptDefect, i: number) =>
    div().id(`accept-defect-${i}`).text_size(12.5).text_color(COLORS.text).child(`${d.subtask === null ? r.acceptTransverse : d.subtask} : ${d.text}`);
  const security = a.defects.filter((d) => d.security), others = a.defects.filter((d) => !d.security);
  return v_flex().id("review-accept").flex_none().w_full().p(16).gap(8).rounded(12).border_1().border_color(COLORS.warning).bg("#2A2315")
    .child(div().text_size(14).font_semibold().text_color(COLORS.text).child(r.acceptTitleHead))
    .child(div().text_size(12.5).text_color(COLORS.muted).child(r.acceptLine))
    .children(security.length === 0 ? [] : [div().text_size(12.5).font_semibold().text_color(COLORS.text).child(r.acceptSecurity)])
    .children(security.map((d, i) => line(d, i)))
    .children(others.length === 0 ? [] : [div().text_size(12.5).font_semibold().text_color(COLORS.text).child(r.acceptDefects)])
    .children(others.map((d, i) => line(d, security.length + i)))
    .children(a.unread ? [div().text_size(12.5).text_color(COLORS.warning).child(r.acceptUnread)] : a.defects.length === 0 ? [div().text_size(12.5).text_color(COLORS.muted).child(r.acceptNoDefect)] : [])
    .children(a.omitted > 0 ? [div().text_size(12.5).text_color(COLORS.warning).child(r.acceptOmitted(a.omitted))] : [])
    .child(h_flex().gap(8).child(button("review-accept-yes", r.acceptYes, { primary: true }, () => h.onAcceptYes())).child(button("review-accept-no", r.acceptNo, {}, () => h.onAcceptNo())));
}

export type ReviewExtras = { filterField: InputState | null; confirming: boolean; failed: boolean };

export function reviewTab(m: ReviewModel, key: string, wide: boolean, h: ReviewHandlers, decide: DecideModel, extras: ReviewExtras) {
  if (m.reading) return v_flex().id("review-tab").flex_none().w_full().gap(12).child(shape(900, 30)).child(shape(900, 90)).child(codeShape(r.reading));
  const split = m.view === "split";
  const modes = segmented("review-view", [segment("review-split", r.split, split, () => h.onMode("split")), segment("review-unified", r.unified, !split, () => h.onMode("unified"))]);
  const kinds = segmented("review-kind", [segment("review-visit", r.visit, m.mode === "tour", m.canVisit ? () => h.onKind("tour") : null, m.canVisit ? undefined : r.visitOff), segment("review-files", r.files, m.mode === "files", m.canVisit ? () => h.onKind("files") : null)]);
  const notes = m.notes.map((n, i) => div().id(`review-note-${i}`).w_full().px(14).py(8).rounded(8).border_1().border_color(COLORS.warning).bg("#2A2315").text_size(12.5).text_color(COLORS.text).child(noteText(n)));
  const loadingText = m.fetching ? r.fetching(key.split("/").at(-1) ?? "") : r.readingCode;
  const code = m.blocked !== null ? [blocked(m, key, h)]
    : m.blocks.flatMap((b) => (b.state === "loading" ? [codeShape(loadingText)] : [codeBlock(b, h, split)]));
  return v_flex().id("review-tab").flex_none().w_full().gap(12)
    .children(extras.confirming && decide.accept !== null ? [acceptCard(decide.accept, h)] : [])
    .children(extras.failed ? [div().id("review-terminal-failed").text_size(12.5).text_color(COLORS.warning).child(r.terminalFailed)] : [])
    .children(notes)
    .children(m.mode === "tour" ? [reviewSteps(m, h)] : [])
    .child(h_flex().id("review-switches").w_full().gap(10).items_center().justify_end().flex_wrap().child(kinds).child(modes))
    .children(m.files === null ? [] : [filesList(m.files, extras.filterField, h)])
    .children(m.banner === null ? [] : [reviewBanner(m.banner, wide, h.onBanner)])
    .children(code);
}
