// The CI row while it is edited (T-206.3): a field in the place of the value, « Annuler » and « Enregistrer » at its right, and a refusal in one sentence under it. The field is the one
// the console keeps (what is typed stays across a refresh); the row keeps its height class (min 56) and nothing above it moves.
import { div } from "gpui-kit";
import { h_flex, Input, v_flex, type InputState } from "gpui-base";
import type { Row } from "../project/types.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

const W = WORDS.projectPage.ciField;
export type CiHandlers = { field: InputState | null; onSave(): void; onCancel(): void };

export function ciEditor(editor: NonNullable<Row["editor"]>, handlers: CiHandlers) {
  const box = div().flex_1().min_w_0().child(handlers.field === null ? div().h(34) : Input.new(handlers.field));
  return v_flex().flex_1().min_w_0().gap(6)
    .child(h_flex().gap(10).items_center().child(box)
      .child(button("ci-cancel", W.cancel, { disabled: editor.saving }, handlers.onCancel))
      .child(button("ci-save", editor.saving ? W.saving : W.save, { primary: true, disabled: editor.saving || !editor.changed }, handlers.onSave)))
    .children(editor.error === null ? [] : [div().text_size(12).text_color(COLORS.warning).child(editor.error)]);
}
