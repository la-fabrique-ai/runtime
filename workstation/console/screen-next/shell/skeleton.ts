import { div } from "gpui-kit";
import { COLORS } from "../theme.ts";

/** A grey shape that holds the place and the size of what is coming: nothing around it moves when the text arrives. */
export const shape = (width: number, height: number) => div().flex_none().w(width).h(height).rounded(Math.min(6, height / 2)).bg(COLORS.shape);
