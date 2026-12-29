// The lines of the « ⋯ » menu of a sub-task (T-228.2): the ids are the gestures. « Annuler la sous-tâche » is there only when the host offers it for
// this sub-task; the title (an agent's text) decides nothing.
import { WORDS } from "../words.ts";
import type { SubtaskRow } from "./subtasks.ts";

export const subtaskMenuLines = (row: SubtaskRow): { id: string; label: string; danger: boolean }[] =>
  row.cancel === null ? [] : [{ id: "cancel", label: WORDS.follow.subtasks.cancel, danger: true }];
