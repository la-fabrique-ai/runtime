// « Pendant ce temps »: four blocks in lecture (the executors and their mission, the queue of missions, the Pilot, the notebook) and the block
// where a line is written to the Pilot. Each block opens its page (in the old console for now) and holds its place and its size while it reads.
import { div } from "gpui-kit";
import { Input, type InputState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { WhileModel } from "../model/while-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon, type IconName } from "./icon.ts";
import { shape } from "./skeleton.ts";

export type PilotBoxView = {
  field: InputState | null;
  sending: boolean;
  /** A text waiting for the human's consent (typed for an earlier conversation). */
  consent: boolean;
  onSend(): void;
  onConsent(): void;
  onKeep(): void;
  onFallback(): void;
};
export type WhileHandlers = { onOpen(page: "team" | "pilot" | "notebook"): void; pilotBox: PilotBoxView };

const EXECUTOR_LINES = 3;
const block = (id: string, title: string, glyph: IconName, onOpen: (() => void) | null) => {
  const head = h_flex().h(24).gap(8).items_center().child(icon(glyph, 15, COLORS.muted)).child(div().flex_1().min_w_0().truncate().text_size(12).font_semibold().text_color(COLORS.muted).child(title));
  const box = v_flex().id(id).flex_none().p(14).gap(8).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card).child(head);
  return onOpen === null ? box : box.cursor_pointer().on_click(() => onOpen());
};
const text = (value: string, color: `#${string}` = COLORS.text) => div().h(18).truncate().text_size(13).text_color(color).child(value);

function executors(model: WhileModel, open: () => void) {
  const body = (() => {
    switch (model.executors.state) {
      case "reading": return Array.from({ length: EXECUTOR_LINES }, () => shape(240, 12));
      case "unreadable": return [text(WORDS.while.teamUnreadable, COLORS.warning)];
      case "list": {
        const lines = model.executors.lines;
        if (lines.length === 0) return [text(WORDS.while.executorsNone, COLORS.muted)];
        return lines.map((line) => h_flex().h(18).gap(8).child(div().flex_none().text_size(13).text_color(COLORS.text).child(line.name))
          .child(div().flex_1().min_w_0().truncate().text_size(13).text_color(line.absent ? COLORS.warning : COLORS.muted).child(line.mission ?? (line.absent ? WORDS.while.executorAbsent : WORDS.while.executorFree))));
      }
    }
  })();
  return block("while-executors", WORDS.while.executors, "activity", open).min_h(110).children(body);
}

function queue(open: () => void) {
  return block("while-queue", WORDS.while.queue, "list", open).child(text(WORDS.while.queueNoCount, COLORS.muted));
}

function notebook(model: WhileModel, open: () => void) {
  const body = model.notebook.state === "reading" ? shape(160, 12) : text(model.notebook.state === "count" ? WORDS.while.notebookCount(model.notebook.n) : WORDS.while.notebookUnknown, COLORS.muted);
  return block("while-notebook", WORDS.while.notebook, "book", open).child(body);
}

function pilot(model: WhileModel, handlers: WhileHandlers) {
  const p = model.pilot;
  const box = handlers.pilotBox;
  const state = p.state === "reading" ? shape(90, 12) : p.state === "unreadable" ? text(WORDS.while.pilotUnreadable, COLORS.warning) : text(p.word, p.free ? COLORS.ok : COLORS.muted);
  const canWrite = p.state === "known" && p.canWrite && box.field !== null;
  const writer = canWrite
    ? h_flex().gap(8).items_center().child(div().flex_1().min_w_0().child(Input.new(box.field!)))
      .child(button("pilot-send", box.sending ? WORDS.pilotBox.sending : WORDS.pilotBox.send, { primary: true, disabled: box.sending }, box.onSend))
    : p.state === "reading" ? shape(280, 30) : button("pilot-fallback", WORDS.pilotBox.fallback, {}, box.onFallback);
  const consent = box.consent
    ? v_flex().gap(8).child(div().text_size(12.5).text_color(COLORS.warning).child(WORDS.pilotBox.consent))
      .child(h_flex().gap(8).child(button("pilot-consent", WORDS.pilotBox.consentSend, { primary: true }, box.onConsent)).child(button("pilot-keep", WORDS.pilotBox.consentKeep, {}, box.onKeep)))
    : null;
  return block("while-pilot", WORDS.while.pilot, "compass", () => handlers.onOpen("pilot")).child(state).child(writer).children(consent === null ? [] : [consent]);
}

export function whileColumn(model: WhileModel, handlers: WhileHandlers) {
  return v_flex().flex_none().gap(12)
    .child(div().h(18).text_size(11).font_semibold().text_color(COLORS.faint).child(WORDS.whileTitle))
    .child(executors(model, () => handlers.onOpen("team")))
    .child(queue(() => handlers.onOpen("team")))
    .child(pilot(model, handlers))
    .child(notebook(model, () => handlers.onOpen("notebook")));
}
