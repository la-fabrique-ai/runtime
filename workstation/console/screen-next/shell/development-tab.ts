// « Développement »: the sub-tasks and their reports (moved here from « Suivi »: one list per tab), or the fate of each when the plan changed.
import { v_flex } from "gpui-base";
import type { DevelopmentModel } from "../ticket/development-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { followFates } from "./follow-fates.ts";
import { followSubtasks, type SubtaskHandlers } from "./follow-subtasks.ts";

export function developmentTab(model: DevelopmentModel, widths: ShellWidths, busy: string | null, handlers: SubtaskHandlers) {
  return v_flex().id("development").flex_none().gap(18)
    .child(model.fates !== null ? followFates(model.fates, handlers) : followSubtasks(model.subtasks, widths, busy, handlers));
}
