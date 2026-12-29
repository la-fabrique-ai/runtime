// The card of the tickets of a brief while the request « Créer les tickets » is in play (T-214.4): the word for the Pilot and the button (idle), where the request stands (queued,
// running, made, ended with no ticket) in the same place. The body keeps a reserved height from one state to the next and a busy button keeps its place (dimmed, never removed), so
// nothing jumps. The screen calls nothing here: each button is a handler of the store. A word the human typed is data, drawn as text.
import { div } from "gpui-kit";
import { h_flex, Input, v_flex, type InputState } from "gpui-base";
import type { RequestCardView } from "../briefs/request-card.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

export type RequestHandlers = { onCreate(): void; onWithdraw(): void; onOpenPilot(): void };
/** The body of the card keeps at least this height in every state of the request, so the cards below it stay where they are. */
export const REQUEST_BODY_PX = 200;
// One word for one button: « Ouvrir le Pilote » of the ended request is the one of the running state.
const OPEN_PILOT = WORDS.briefs.page.request.openPilot;

const line = (text: string, color: `#${string}` = COLORS.muted) => div().text_size(12.5).text_color(color).child(text);
const heading = (text: string, color: `#${string}`) => h_flex().gap(8).items_center()
  .child(div().flex_none().w(8).h(8).rounded(4).bg(color)).child(div().flex_1().min_w_0().text_size(13.5).font_semibold().text_color(COLORS.text).child(text));

type Kind<K extends RequestCardView["kind"]> = Extract<RequestCardView, { kind: K }>;

function idle(v: Kind<"idle">, field: InputState | null, h: RequestHandlers) {
  const word = v_flex().flex_none().gap(4)
    .child(h_flex().items_baseline().justify_between().child(div().text_size(12).text_color(COLORS.muted).child(v.note.label)).child(div().text_size(11.5).text_color(COLORS.faint).child(v.note.count)))
    .child(div().flex_none().h(34).child(field === null ? div().h(34) : Input.new(field)))
    .child(div().text_size(11.5).text_color(COLORS.faint).child(v.note.placeholder));
  const earlier = v.earlier === null ? [] : [v_flex().flex_none().gap(4).child(heading(v.earlier.title, COLORS.warning)).child(line(v.earlier.text))
    .children(v.earlier.pilot ? [button("brief-request-earlier-pilot", OPEN_PILOT, { wide: true }, h.onOpenPilot)] : [])];
  return v_flex().gap(10).children(earlier).children(v.earlier === null ? [line(v.text)] : []).child(word)
    .child(button("brief-create", v.create.label, { primary: true, wide: true, disabled: !v.create.enabled, title: v.create.title }, h.onCreate));
}

/** What the card says in each state of the request but « none », « idle » and « made »'s list: the state, its lines and its button. */
export function requestBody(v: RequestCardView, field: InputState | null, h: RequestHandlers) {
  switch (v.kind) {
    case "none": return null;
    case "outdated": return v_flex().gap(8).child(line(v.text, COLORS.warning));
    case "unread": return v_flex().gap(8).child(line(v.text, COLORS.warning));
    case "idle": return idle(v, field, h);
    case "queued": return v_flex().gap(8).child(heading(v.title, COLORS.warning)).children(v.lines.map((l) => line(l)))
      .children(v.sentNote === null ? [] : [div().text_size(12.5).text_color(COLORS.text).child(v.sentNote)])
      .child(button("brief-withdraw", v.withdraw.label, { wide: true, disabled: v.withdraw.busy, title: v.withdraw.title }, h.onWithdraw));
    case "running": return v_flex().gap(8).child(heading(v.title, COLORS.accent)).children(v.lines.map((l) => line(l)))
      .child(button("brief-open-pilot", v.pilot.label, { wide: true, title: v.pilot.title }, h.onOpenPilot));
    case "made": return v_flex().gap(4).child(heading(v.title, COLORS.ok)).children(v.lines.map((l) => line(l)));
  }
}
