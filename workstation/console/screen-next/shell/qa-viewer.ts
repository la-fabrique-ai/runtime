// A capture of the QA in large (T-233.1): the image at its own size in a box that scrolls both ways when the window is smaller, its caption (an agent's text, shown as text),
// its width and its sub-task, and the buttons to go to the previous and the next one without closing. It is placed over the ticket's page, and moves nothing under it.
// Escape closes it, the arrows step; none of it changes a state of the ticket. The image is a file of the engine's cache: nothing is fetched from a distance.
import { div, image } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Viewer } from "../ticket/qa-viewer.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

const q = WORDS.qa;
export type ViewerHandlers = { onGo(id: string): void; onClose(): void; onKey(keystroke: string, v: Viewer): void };

export function captureViewer(v: Viewer, focus: FocusHandle | null, handlers: ViewerHandlers) {
  const t = v.item;
  const head = h_flex().flex_none().w_full().px(16).py(10).gap(12).items_center().bg(COLORS.menu).border_b_1().border_color(COLORS.line)
    .child(v_flex().flex_1().min_w_0().gap(2)
      .child(div().id("qa-viewer-caption").text_size(13).font_semibold().text_color(COLORS.text).child(t.caption === "" ? q.noCaption : t.caption))
      .child(div().id("qa-viewer-meta").text_size(11.5).text_color(COLORS.faint).child([t.subtask ?? q.transverse, q.viewerSize(t.width, t.height), q.viewerOf(v.index + 1, v.total)].join(" · "))))
    .child(button("qa-viewer-prev", q.viewerPrev, { disabled: v.prev === null }, () => { if (v.prev !== null) handlers.onGo(v.prev); }))
    .child(button("qa-viewer-next", q.viewerNext, { disabled: v.next === null }, () => { if (v.next !== null) handlers.onGo(v.next); }))
    .child(button("qa-viewer-close", q.viewerClose, { title: q.viewerEscape }, () => handlers.onClose()));
  // The picture at its own size (flex_none: the box never squeezes it); a box smaller than it scrolls, across and down.
  const box = (id: string, picture: { image: string | null; width: number; height: number }) =>
    div().id(id).flex_1().min_w_0().min_h_0().h_full().overflow_scroll().p(16).child(picture.image === null ? div() : image(picture.image).w(picture.width).h(picture.height).flex_none());
  // With the brief's mock-up of the same screen (read by the name the QA declared), the two sit side by side, each in a box of its own that scrolls; without it, the capture alone.
  const scroll = v.mockup === null
    ? box("qa-viewer-scroll", t).w_full()
    : h_flex().id("qa-viewer-pair").flex_1().min_h_0().w_full().items_start()
      .child(v_flex().id("qa-viewer-capture").flex_1().min_w_0().h_full().child(div().px(16).pt(8).text_size(11).font_semibold().text_color(COLORS.faint).child(q.viewerCapture)).child(box("qa-viewer-scroll", t)))
      .child(v_flex().id("qa-viewer-mockup").flex_1().min_w_0().h_full().border_l_1().border_color(COLORS.line).child(div().px(16).pt(8).text_size(11).font_semibold().text_color(COLORS.faint).child(q.viewerMockup)).child(box("qa-viewer-mockup-scroll", v.mockup)));
  const overlay = v_flex().id("qa-viewer").absolute().inset_0().bg(COLORS.page).on_key_down((event) => handlers.onKey(event.keystroke, v)).child(head).child(scroll);
  return focus === null ? overlay : overlay.track_focus(focus);
}
