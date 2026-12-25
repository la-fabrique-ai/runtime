// The page under the header. Until « À vous » arrives it says so; it also says a host or the engine could not be read, or that no host is known.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { PageModel } from "../model/page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { shape } from "./skeleton.ts";

const line = (text: string, color: `#${string}`) => div().max_w(560).text_size(14).text_color(color).child(text);

export function pageArea(model: PageModel) {
  const body = (() => {
    switch (model.state) {
      case "reading": return [shape(480, 14), shape(320, 14)];
      case "no-host": return [line(WORDS.noHost, COLORS.muted)];
      case "engine-unreadable": return [line(WORDS.engineUnreadable, COLORS.warning), line(model.error, COLORS.faint)];
      case "host-unreadable": return [line(WORDS.hostUnreadable, COLORS.warning), line(model.error, COLORS.faint), line(WORDS.youPageNotYet, COLORS.muted)];
      case "not-yet": return [line(WORDS.youPageNotYet, COLORS.muted)];
    }
  })();
  return v_flex().id("page-area").flex_1().min_h_0().overflow_y_scrollbar().p(24).gap(12).children(body);
}
