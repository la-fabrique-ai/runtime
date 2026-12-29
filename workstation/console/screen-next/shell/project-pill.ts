// A pill: a short word in a rounded outline, green for what is in place, orange for what is missing. Its size is that of its text and its line: a pill arriving moves nothing around it.
import { div } from "gpui-kit";
import { COLORS } from "../theme.ts";

export type PillTone = "ok" | "missing" | "quiet" | "alert";
const LOOK = {
  ok: { fg: COLORS.ok, bg: "#16322A", line: "#1F4A3A" },
  missing: { fg: COLORS.warning, bg: "#352A17", line: "#5A4521" },
  quiet: { fg: COLORS.muted, bg: COLORS.shape, line: COLORS.line },
  alert: { fg: "#FF8A80", bg: "#3A1B1E", line: "#6B2A30" },
} as const;

export const pill = (text: string, tone: PillTone) =>
  div().flex_none().h(22).px(10).rounded_full().flex().items_center().text_size(11.5).border_1().border_color(LOOK[tone].line).bg(LOOK[tone].bg).text_color(LOOK[tone].fg).child(text);
