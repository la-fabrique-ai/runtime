// The stack block of « Suivi » at the pull-request stage and in the replacement: the stack from the base upward, then, for pull requests, what came from
// GitHub. Only what the engine gives; the CI, the approval and « main a avancé » are not drawn. The only links that open are the host's (https).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { StackModel, StackRow } from "../ticket/stack.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { quote } from "./follow-head.ts";
import { titleText } from "./inline-text.ts";

export type StackHandlers = { onOpenUrl(url: string): void };
const label = (text: string) => div().text_size(11).font_semibold().text_color(COLORS.faint).child(text.toUpperCase());
const pill = (text: string, fg: `#${string}`) => div().flex_none().px(8).py(2).rounded(6).border_1().border_color(fg).text_size(11.5).text_color(fg).child(text);

function pullRow(row: StackRow, i: number, h: StackHandlers) {
  const s = WORDS.stack;
  const fg = row.state === "merged" || row.state === "elsewhere" ? TONES.merge.fg : row.state === "open" ? TONES.review.fg : row.state === "closed" ? TONES.alert.fg : TONES.neutral.fg;
  const where = [row.number === null ? null : s.number(row.number), row.into === null ? null : s.into(row.into)].filter((x): x is string => x !== null).join(" · ");
  return h_flex().id(`stack-pr-${i}`).flex_none().gap(10).items_center().py(6)
    .child(v_flex().flex_1().min_w_0().gap(2)
      .child(div().text_size(13.5).font_semibold().text_color(COLORS.text).child(`${row.id}${row.title === "" ? "" : ` · ${titleText(row.title)}`}`))
      .children(where === "" ? [] : [div().text_size(12).text_color(COLORS.faint).child(where)]))
    .child(pill(s.state[row.state] ?? row.state, fg))
    .children(row.diffUrl === null ? [] : [button(`stack-diff-${i}`, s.diff, {}, () => h.onOpenUrl(row.diffUrl!))])
    .children(row.url === null ? [] : [button(`stack-gh-${i}`, s.github, {}, () => h.onOpenUrl(row.url!))]);
}

function replRow(row: StackRow, waits: boolean, i: number) {
  const s = WORDS.stack;
  const text = row.state === "done" ? [s.done, row.by === "program" ? s.byProgram : row.by === "agent" ? s.byAgent : null] : row.state === "current" ? [waits ? s.currentWaits : s.current, row.executor === null ? null : s.on(row.executor)] : [s.next, null];
  const fg = row.state === "done" ? TONES.review.fg : row.state === "current" ? TONES.validate.fg : TONES.neutral.fg;
  return v_flex().id(`stack-repl-${i}`).flex_none().gap(2).py(6)
    .child(h_flex().gap(10).items_center().child(div().flex_1().min_w_0().text_size(13.5).font_semibold().text_color(COLORS.text).child(`${row.id}${row.title === "" ? "" : ` · ${titleText(row.title)}`}`)).child(pill(text.filter((x) => x !== null).join(" · "), fg)))
    .children(row.line === null ? [] : [quote(row.line)]);
}

const card = (id: string) => v_flex().id(id).flex_none().p(16).gap(8).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card);

export function followStack(m: StackModel, h: StackHandlers) {
  const s = WORDS.stack;
  if (m.kind === "replacement") {
    return v_flex().id("follow-stack").flex_none().gap(14)
      .child(card("stack-block").child(label(s.replTitle))
        .children(m.rows.length === 0 ? [div().text_size(13).text_color(COLORS.faint).child(s.replNone)] : m.rows.map((r, i) => replRow(r, m.replacement?.waitsForExecutor === true, i)))
        .child(div().text_size(12).text_color(COLORS.faint).child(s.replMissing)));
  }
  const rows = m.rows.map((r, i) => pullRow(r, i, h));
  const github = m.github.length === 0 ? [] : [card("stack-github").child(label(s.githubTitle)).child(div().text_size(12).text_color(COLORS.faint).child(s.githubNote))
    .children(m.github.map((g, i) => v_flex().id(`stack-gh-note-${i}`).gap(2).child(div().text_size(11.5).text_color(COLORS.faint).child(g.at)).child(quote(g.text))))];
  return v_flex().id("follow-stack").flex_none().gap(14)
    .child(card("stack-block").child(label(s.pullTitle))
      .child(div().text_size(12.5).text_color(COLORS.muted).child(m.base === null ? s.baseUnknown : s.base(m.base)))
      .children(m.unread ? [div().text_size(13).text_color(COLORS.faint).child(s.unread)] : rows.length === 0 ? [div().text_size(13).text_color(COLORS.faint).child(s.none)] : rows)
      .children(m.github0 === null ? [] : [h_flex().pt(4).child(button("stack-open-github", s.openGithub, { primary: true }, () => h.onOpenUrl(m.github0!)))])
      .child(div().text_size(12).text_color(COLORS.faint).child(s.notGiven)))
    .children(github);
}
