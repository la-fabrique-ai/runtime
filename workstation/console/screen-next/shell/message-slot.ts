// The place of a message visible from every screen (T-167 puts « console ancienne », « Pilote à relancer » here). It is a band of fixed
// height at the bottom of the page column, there whether it holds a message or not, so a message arriving or leaving moves nothing.
// A message is set and removed by id on the store (`setMessage` / `clearMessage`); the band shows the first one set.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { COLORS } from "../theme.ts";

export const MESSAGE_BAND_PX = 32;
export type ShownMessage = { id: string; text: string; tone: "info" | "warning" } | null;

export function messageSlot(message: ShownMessage) {
  const band = h_flex().id("message-slot").flex_none().h(MESSAGE_BAND_PX).px(24).items_center().overflow_hidden().border_t_1().border_color(COLORS.lineSoft);
  if (message === null) return band;
  return band.bg(COLORS.menu).child(div().min_w_0().truncate().text_size(12).text_color(message.tone === "warning" ? COLORS.warning : COLORS.muted).child(message.text));
}
