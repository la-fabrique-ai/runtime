import { svg } from "gpui-kit";

import type { IconName } from "../icon-names.ts";

export type { IconName };

/** One of the module's own pictures (`icons/<name>.svg`, drawn for this console), tinted by the colour. */
export const icon = (name: IconName, size: number, color: `#${string}`) => svg(`mods/console-next/icons/${name}.svg`).w(size).h(size).flex_none().text_color(color);
