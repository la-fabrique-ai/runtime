// The card of a deposited brief's text (T-197): the file's choice (a list, « brief.md ▾ », and « n sur N ») when the entry is a folder, then the whole text drawn as a document
// (a Markdown file by the document renderer; another text file as one block of code), an image bounded to 760 × 480 px, or the name and weight of a file of another kind. The
// text is the engine's, cleaned and whole; no link of it is active and no image of it is loaded. The card keeps its place while the file is read (grey shapes).
import { div, image } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { FileView, ReadyModel } from "../briefs/brief-page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { documentShape, documentView } from "./document-view.ts";
import { icon } from "./icon.ts";
import { listMenu } from "./list-menu.ts";

const W = WORDS.briefs.page.file;
export const IMAGE_MAX = { w: 760, h: 480 };

export type TextHandlers = { onFileMenu(): void; onFileChoose(path: string): void; onFileClose(): void; onFileKey(keystroke: string): void };

/** The size an image is drawn at: its own, bounded to the card's box and never enlarged (nothing is decoded nor resized). */
export function imageSize(width: number, height: number): { w: number; h: number } {
  const scale = Math.min(1, IMAGE_MAX.w / Math.max(1, width), IMAGE_MAX.h / Math.max(1, height));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

const note = (text: string, color: `#${string}` = COLORS.warning) => div().text_size(12.5).text_color(color).child(text);

function body(file: FileView) {
  switch (file.kind) {
    case "loading": return documentShape();
    case "failed": return note(`${W.failed} ${file.error}`);
    case "none": return note(W.none, COLORS.muted);
    case "blocks": return documentView(file.blocks);
    case "image": {
      if (file.path === null) return v_flex().gap(4).child(note(W.imageNone, COLORS.muted)).child(note(file.shown, COLORS.faint));
      const size = imageSize(file.width, file.height);
      return v_flex().gap(6).child(image(file.path).w(size.w).h(size.h).flex_none().rounded(6)).child(note(`${file.shown} · ${file.size}`, COLORS.faint));
    }
    case "other": return v_flex().gap(4).child(div().text_size(13.5).font_semibold().text_color(COLORS.text).child(file.shown)).child(note(`${file.bytes} · ${file.why}`, COLORS.muted)).child(note(W.other(file.bytes), COLORS.faint));
  }
}

/** `model` null: the page is not read yet; the card is there, with the place of its head and its text. */
export function textCard(model: ReadyModel | null, menuFocus: FocusHandle | null, index: number, open: boolean, handlers: TextHandlers) {
  const files = model?.files ?? null;
  const picker = files === null ? [] : [
    div().flex_none().text_size(12.5).text_color(COLORS.muted).child(W.label),
    h_flex().id("brief-file-select").flex_none().h(28).px(10).gap(6).items_center().rounded(6).border_1().border_color(COLORS.line).bg(COLORS.page).cursor_pointer()
      .hover((s) => s.bg(COLORS.card)).on_click(() => handlers.onFileMenu())
      .child(div().max_w(260).truncate().text_size(12.5).font_family("monospace").text_color(COLORS.text).child(files.label)).child(icon("chevron-down", 10, COLORS.muted)),
    div().flex_none().text_size(12.5).text_color(COLORS.muted).child(files.count),
  ];
  const head = h_flex().id("brief-file-head").flex_none().h(34).gap(10).items_center().pb(6).border_b_1().border_color(COLORS.lineSoft).children(picker);
  const menu = open && files !== null
    ? [listMenu("brief-file-menu", files.list.map((f, i) => ({ id: String(i), label: `${f.shown} · ${f.bytes}`, selected: i === files.index })), index, menuFocus, { top: 46, left: 70 },
        { onChoose: (id) => { const f = files.list[Number(id)]; if (f !== undefined) handlers.onFileChoose(f.path); }, onClose: handlers.onFileClose, onKey: handlers.onFileKey }, "")]
    : [];
  return v_flex().id("brief-text").flex_1().min_w_0().relative().overflow_hidden().p(20).gap(14).rounded(12).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(head).child(model === null ? documentShape() : body(model.file)).children(menu);
}
