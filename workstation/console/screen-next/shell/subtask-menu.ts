// The « ⋯ » menu of a sub-task (T-228.2), on its card in « Suivi » and on its line in « Développement ». Its only line today is « Annuler la sous-tâche »,
// and only when the host offers it (`row.cancel`): a sub-task the host does not offer it for has no « ⋯ ». Choosing the line does not send anything: it opens
// the panel that asks first (the sub-tasks stacked on it, its pull request, the reason), and « Non » there sends nothing. The menu hangs under the button,
// placed absolutely in a box of the button's size, so opening it moves nothing and no text goes under it.
import type { FocusHandle } from "gpui-kit";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { SubtaskRow } from "../ticket/subtasks.ts";
import { subtaskMenuLines } from "../ticket/subtask-menu-lines.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { listMenu } from "./list-menu.ts";

export type SubtaskMenu = {
  /** The sub-task whose menu is open; null: none. */
  openId: string | null; index: number; focus: FocusHandle | null;
  /** A gesture of the page is under way: the line is shown, but cannot be chosen. */
  busy: boolean;
  onToggle(id: string): void; onChoose(id: string): void; onClose(): void; onKey(keystroke: string): void;
};

/** The button « ⋯ » and, when open, its menu; nothing when the host offers no gesture for this sub-task. */
export function subtaskMenu(row: SubtaskRow, menu: SubtaskMenu) {
  const lines = subtaskMenuLines(row);
  if (lines.length === 0) return [];
  const open = menu.openId === row.id;
  const handlers = { onChoose: () => { if (!menu.busy) menu.onChoose(row.id); else menu.onClose(); }, onClose: menu.onClose, onKey: menu.onKey };
  return [div().id(`subtask-menu-${row.id}`).flex_none().relative().child(
    h_flex().child(button(`subtask-more-${row.id}`, WORDS.follow.subtasks.more, { primary: open, title: WORDS.follow.subtasks.moreTitle }, () => menu.onToggle(row.id))))
    .children(open ? [listMenu(`subtask-menu-list-${row.id}`, lines, menu.index, menu.focus, { top: 34, right: 0, width: 220 }, handlers, "")] : [])];
}
