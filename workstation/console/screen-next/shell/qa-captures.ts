// The « CAPTURES » block of the « QA » tab: the images the QA took (a thumbnail each, from the cache of this machine), or why there are none. The caption is an agent's text
// (cleaned by the engine), shown as text; the image is a file the engine's cache wrote under an identifier the host drew, never a path an agent gave.
import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { CapturesView } from "../../engine/contract.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { card } from "./qa-blocks.ts";

const q = WORDS.qa;
const THUMB_W = 188;
const THUMB_H = 120;

function fit(width: number, height: number) {
  const ratio = width > 0 && height > 0 ? height / width : 0.6;
  const w = ratio * THUMB_W > THUMB_H ? Math.round(THUMB_H / ratio) : THUMB_W;
  return { w, h: Math.round(w * ratio) };
}

export function capturesBlock(c: CapturesView) {
  const head = div().text_size(11).font_semibold().text_color(COLORS.faint).child(q.captures);
  const note = (text: string, id: string) => div().id(id).text_size(12.5).text_color(COLORS.muted).child(text);
  if (c.state === "unread") return card("qa-captures").child(head).child(note(c.why === "old-host" ? q.capturesOldHost : q.capturesUnreadable, "qa-captures-text"));
  const refused = c.refused.map((r, i) => note(q.refused(r.label, r.reason), `qa-captures-refused-${i}`));
  if (c.state === "none") {
    return card("qa-captures").child(head).child(note(q.noCapture[c.reason] ?? q.noCapture["not-given"]!, "qa-captures-text"))
      .children(c.note === "" ? [] : [note(q.noCaptureNote(c.note), "qa-captures-note")]).children(refused);
  }
  return card("qa-captures").child(head)
    .child(h_flex().flex_wrap().gap(10).children(c.items.map((t) => {
      const size = fit(t.width, t.height);
      const picture = t.image === null
        ? v_flex().w(size.w).h(size.h).flex_none().items_center().justify_center().rounded(6).border_1().border_dashed().border_color(COLORS.line).text_size(11.5).text_color(COLORS.faint).child(q.capturePending)
        : image(t.image).w(size.w).h(size.h).flex_none().rounded(6);
      return v_flex().id(`qa-capture-${t.id}`).w(THUMB_W).gap(4).child(picture).child(div().text_size(12).text_color(COLORS.text).child(t.caption === "" ? q.noCaption : t.caption))
        .child(div().text_size(11.5).text_color(COLORS.faint).child(`${t.subtask ?? q.transverse} · ${t.width}×${t.height}`));
    })))
    .children(c.missing > 0 ? [note(q.capturesMore(c.missing), "qa-captures-missing")] : []).children(refused);
}
