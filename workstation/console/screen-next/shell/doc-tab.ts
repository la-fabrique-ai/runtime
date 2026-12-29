// Besoin, Spec, Plan and Revue: the document, its version (and the choice of an older one, read only), how it was approved, the Pilot's note as a quote,
// and the gestures of the step (only the ones the host offers on the current version).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ApproveOffer } from "../ticket/main-gesture.ts";
import type { DocGesture, DocModel } from "../ticket/tab-documents.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { approveSplit, chainLine, type ChainBinding } from "./approve-split.ts";
import { button } from "./button.ts";
import { approvalBanner } from "./main-button.ts";
import { documentOutline, documentShape, documentView } from "./document-view.ts";
import { outlineBeside } from "../state/widths.ts";
import { viewportWidth } from "./viewport.ts";
import { quote } from "./follow-head.ts";

export type DocHandlers = { onVersion(n: number | null): void; onGesture(gesture: DocGesture): void; chain: ChainBinding; /** The banner's gestures: the same as the main button. */ onBanner(offer: ApproveOffer, id: "main" | "launch" | "change"): void };

const pill = (id: string, text: string, selected: boolean, onPress: () => void) =>
  h_flex().id(id).flex_none().px(10).py(4).rounded(8).border_1().border_color(selected ? COLORS.accent : COLORS.line).bg(selected ? COLORS.accentSoft : "#00000000")
    .cursor_pointer().on_click(() => onPress()).child(div().text_size(12.5).text_color(selected ? COLORS.accentText : COLORS.muted).child(text));

/** The text: in its reading width, with the outline on its right when the window is wider than 960 px. */
function reading(model: DocModel) {
  if (model.blocks === null) return documentShape();
  if (model.empty !== null && model.blocks.length === 0) return div().text_size(13).text_color(COLORS.faint).child(model.empty);
  const side = outlineBeside(viewportWidth()) ? documentOutline(model.blocks) : null;
  return side === null ? documentView(model.blocks) : h_flex().id("document-row").w_full().gap(32).items_start().child(documentView(model.blocks, true)).child(side);
}

export function docTab(model: DocModel, busy: string | null, handlers: DocHandlers) {
  const d = WORDS.docs;
  const versions = model.versions.length < 2 ? [] : [h_flex().id("doc-versions").flex_wrap().gap(6).items_center()
    .child(div().text_size(12).text_color(COLORS.faint).child(d.versions))
    .children(model.versions.map((n) => pill(`doc-version-${n}`, d.version(n) + (n === model.current ? ` · ${d.current}` : ""), n === model.shown, () => handlers.onVersion(n === model.current ? null : n))))];
  const status: string[] = [];
  if (model.shown !== null && model.versions.length < 2) status.push(d.version(model.shown));
  if (model.approval !== null) status.push(model.approval);
  if (model.at !== null) status.push(d.writtenAt(model.at));
  // With the band above the text, the approval and the change are its: the foot of the page keeps the others.
  const gestures = model.gestures.filter((g) => model.banner === null || (g.id !== "approve" && g.id !== "change")).map((g) => g.id === "approve" && g.chain === true && g.file !== undefined && g.revision !== undefined
    ? approveSplit(`doc-approve${g.file}`, g.file, g.revision, busy, handlers.chain)
    : button(`doc-${g.id}${g.file ?? ""}`, g.label, { primary: g.primary, disabled: busy !== null }, () => handlers.onGesture(g)));
  return v_flex().id(`doc-${model.tab}`).flex_none().gap(12).w_full()
    .children(model.banner === null ? [] : [approvalBanner(model.banner.title, model.banner.offer, busy !== null, () => handlers.onBanner(model.banner!.offer, "main"), (id) => handlers.onBanner(model.banner!.offer, id))])
    .children(versions)
    .children(status.length === 0 ? [] : [div().text_size(12.5).text_color(COLORS.muted).child(status.join(" · "))])
    .children(model.old ? [div().text_size(12.5).text_color(COLORS.warning).child(d.readOnly)] : [])
    .children(model.tab === "need" || model.old ? [] : chainLine(handlers.chain))
    .children(model.options.map((line) => div().text_size(12.5).text_color(COLORS.muted).child(line)))
    .children(model.note === null ? [] : [v_flex().gap(4).child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(d.note.toUpperCase())).child(quote(model.note))])
    .child(reading(model))
    .children(gestures.length === 0 ? [] : [h_flex().flex_wrap().gap(8).children(gestures)]);
}
