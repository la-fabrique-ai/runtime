import { svg } from "gpui-kit";

export type IconName = "inbox" | "list" | "activity" | "book" | "document" | "compass" | "sliders" | "flag" | "eye" | "branch" | "send" | "plus"
  | "shield" | "help" | "servers" | "external" | "back";

/** One of the module's own pictures (`icons/<name>.svg`, drawn for this console), tinted by the colour. */
export const icon = (name: IconName, size: number, color: `#${string}`) => svg(`mods/console-next/icons/${name}.svg`).w(size).h(size).flex_none().text_color(color);
