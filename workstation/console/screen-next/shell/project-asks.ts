// The two questions of the Project page (T-206.3), each a block that opens under what it is about and pushes the lower part of the page: « Envoyer une version » (what would go, then Envoyer or
// Annuler) and « Retirer » (Oui opens the terminal, Non does nothing).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { SendModel } from "../project/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

const S = WORDS.projectPage.send;
const R = WORDS.projectPage.removeAsk;
const frame = (id: string) => v_flex().id(id).flex_none().p(14).gap(10).rounded(12).border_1().border_color(COLORS.warning).bg(COLORS.card);
const line = (text: string, color: `#${string}` = COLORS.muted) => div().flex_none().text_size(12.5).text_color(color).child(text);

export type SendHandlers = { onConfirm(): void; onCancel(): void };
export function sendAsk(model: SendModel, handlers: SendHandlers) {
  const busy = model.phase === "reading" || model.phase === "sending";
  const facts = model.phase === "asking" || model.phase === "sending"
    ? [...(model.folder === null ? [] : [div().flex_none().text_size(12.5).font_family(MONO).text_color(COLORS.text).child(S.folder(model.folder))]),
      ...(model.version === null || model.files === null ? [] : [line(S.version(model.version, model.files), COLORS.text)]), line(S.effect)] : [];
  const said = model.phase === "reading" ? [line(S.reading)] : model.phase === "done" || model.phase === "failed" ? [line(model.message ?? (model.phase === "done" ? S.done(null) : S.failed), model.phase === "failed" ? COLORS.warning : COLORS.ok)] : [];
  const closing = model.phase === "done" || model.phase === "failed";
  const actions = closing ? [button("send-close", S.close, {}, handlers.onCancel)]
    : [button("send-cancel", S.cancel, { disabled: model.phase === "sending" }, handlers.onCancel), button("send-confirm", model.phase === "sending" ? S.sending : S.confirm, { primary: true, disabled: busy }, handlers.onConfirm)];
  return frame("project-send").child(div().flex_none().text_size(13.5).font_semibold().text_color(COLORS.text).child(S.title(model.repository)))
    .children(facts).children(said).child(h_flex().flex_none().gap(8).justify_end().children(actions));
}

export type RemoveHandlers = { onYes(): void; onNo(): void };
export function removeAsk(name: string, handlers: RemoveHandlers) {
  return frame(`project-remove-${name}`).mx(16).my(12)
    .child(div().flex_none().text_size(13.5).font_semibold().text_color(COLORS.text).child(R.question(name))).child(line(R.detail))
    .child(h_flex().flex_none().gap(8).justify_end().child(button("remove-no", R.no, {}, handlers.onNo)).child(button("remove-yes", R.yes, { primary: true }, handlers.onYes)));
}
