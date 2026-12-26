// « QA »: the last verdict (from the pass's own field), what ran as the host gives it (quotes), the defects of the last round, the sensitivity, and what the
// tab does not have.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { QaModel } from "../ticket/tab-qa.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { quote } from "./follow-head.ts";
import { documentShape } from "./document-view.ts";

const card = (id: string) => v_flex().id(id).flex_none().p(16).gap(8).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card);
const label = (text: string) => div().text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());

export function qaTab(m: QaModel) {
  const q = WORDS.qa;
  if (m.reading) return documentShape();
  const tone = m.verdict === "ok" ? TONES.review : m.verdict === "ko" ? TONES.alert : TONES.neutral;
  const title = m.verdict === "ok" ? q.ok : m.verdict === "ko" ? q.ko : m.verdict === "report" ? q.report : m.running ? q.running : q.none;
  const head = card("qa-verdict").border_color(m.verdict === "none" ? COLORS.line : tone.fg)
    .child(h_flex().gap(8).items_center().child(div().text_size(15).font_semibold().text_color(m.verdict === "none" ? COLORS.text : tone.fg).child(title))
      .children(m.at === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(q.at(m.at))]))
    .children(m.verdict !== "none" && m.running ? [div().text_size(12.5).text_color(COLORS.muted).child(q.running)] : [])
    .children(m.commit === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(q.commit(m.commit))])
    .children(m.sensitivity === null ? [] : [div().text_size(12.5).text_color(COLORS.muted).child(q.sensitivity(m.sensitivity))]);
  const ran = m.report === null && m.note === null ? [] : [card("qa-ran").child(label(q.ran)).children(m.report === null ? [] : [quote(m.report)])
    .children(m.note === null ? [] : [label(q.note), quote(m.note)])];
  const defects = m.defects.length === 0 ? [] : [card("qa-defects").child(label(q.defects))
    .children(m.defects.map((d, i) => v_flex().id(`qa-defect-${i}`).gap(2)
      .child(h_flex().gap(6).children([...(d.subtask === null ? [] : [div().text_size(12).text_color(COLORS.faint).child(d.subtask)]), ...(d.security === true ? [div().text_size(12).text_color(TONES.alert.fg).child(q.security)] : [])]))
      .child(quote(d.text))))
    .children(m.omitted > 0 ? [div().text_size(12).text_color(COLORS.faint).child(q.defectsMore(m.omitted))] : [])];
  const dossier = m.summary === null ? [] : [card("qa-summary").child(label(q.summary)).child(quote(m.summary))];
  const earlier = m.earlier.length === 0 ? [] : [card("qa-earlier").child(label(q.earlier))
    .children(m.earlier.map((e, i) => div().id(`qa-earlier-${i}`).text_size(12.5).text_color(COLORS.muted).child(`${e.verdict === "ok" ? q.ok : e.verdict === "ko" ? q.ko : q.report} · ${q.at(e.at)}`)))];
  return v_flex().id("qa-tab").flex_none().gap(12).w_full().max_w(760).child(head).children(ran).children(dossier).children(defects).children(earlier)
    .child(div().text_size(12).text_color(COLORS.faint).child(q.missing));
}
