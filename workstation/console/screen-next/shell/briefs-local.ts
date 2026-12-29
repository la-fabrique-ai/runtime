// The block « Sur ce poste »: this machine's briefs folder against the host. One line per file or folder at its root, with a box when it can be sent (new, or modified), a line
// that says what a push would hold back, « Voir ce qui change » for a modified one; « 8 autres déjà à jour » is only counted. The foot has the one button of the page that sends,
// « Déposer la sélection »: it keeps its line and is dimmed, never removed, when nothing is ticked or a deposit is under way. Every state keeps the block's place.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { holdsTickets, localLine, localPill } from "../briefs/lines.ts";
import type { BriefsModel, LocalBlock, LocalRow } from "../briefs/page-model.ts";
import type { Change } from "../store/briefs-store.ts";
import type { Loadable } from "../state/loadable.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { checkbox } from "./checkbox.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.briefs;
export type LocalHandlers = { onToggle(name: string): void; onToggleAllNew(): void; onChange(name: string): void; onReread(): void; onSend(): void; onSendOne(name: string): void };
export type LocalView = { block: LocalBlock; sent: BriefsModel["sent"]; sending: boolean; rereading: boolean; change: { name: string; read: Loadable<Change> } | null; narrow: boolean; handlers: LocalHandlers };

const PILL_PX = 120;
const pill = (text: string, tone: keyof typeof TONES) => h_flex().flex_none().w(PILL_PX).h(22).px(6).rounded(5).items_center().justify_center().border_1().border_color(`${TONES[tone].fg}66`).bg(TONES[tone].bg)
  .text_size(11.5).font_semibold().text_color(TONES[tone].fg).child(div().min_w_0().truncate().child(text));
const note = (text: string, color: `#${string}` = COLORS.warning) => div().flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(color).child(text);

function head(view: LocalView, count: number | null, where: string) {
  return h_flex().flex_none().gap(12).items_center().justify_between().px(2)
    .child(div().flex_none().text_size(11.5).font_semibold().text_color(COLORS.faint).child(W.local.title(count)))
    .child(h_flex().min_w_0().gap(10).items_center()
      .child(div().min_w_0().truncate().text_size(12).text_color(COLORS.faint).child(where))
      .child(button("briefs-reread", view.rereading ? W.local.rereading : W.local.reread, { disabled: view.rereading, title: W.local.rereadTitle }, view.handlers.onReread)));
}

/** « Tout cocher », at the head of the lines: ticks the new entries only (a bar when some are ticked), clears them when all are. */
function tickAll(view: LocalView, rows: readonly LocalRow[]) {
  const news = rows.filter((r) => r.selectable && r.state === "new");
  if (news.length === 0) return [];
  const on = news.filter((r) => r.checked).length;
  return [h_flex().id("briefs-tick-all").flex_none().px(14).gap(12).items_center()
    .child(checkbox("briefs-box-all", on === news.length, !view.sending, W.local.tickAll, () => view.handlers.onToggleAllNew(), on > 0 && on < news.length))
    .child(div().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(W.local.tickAll))];
}

function row(view: LocalView, r: LocalRow) {
  const warm = holdsTickets(r);
  const line = localLine(r);
  const p = localPill(r);
  const title = div().min_w_0().truncate().text_size(13.5).font_semibold().text_color(r.state === "behind" || r.problem !== null ? COLORS.muted : COLORS.text).child(r.kind === "folder" ? `${r.name}/` : r.name);
  // Wide: the state pill at the right. Narrow (960 px): the pill under the title, in front of the line, so nothing but the one button is at the right.
  const text = view.narrow
    ? v_flex().flex_1().min_w_0().gap(4).child(title).child(h_flex().gap(8).items_center().child(pill(p.text, p.tone)).child(div().flex_1().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(line)))
    : v_flex().flex_1().min_w_0().gap(2).child(title).child(div().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(line));
  const see = r.state === "modified" ? [button(`briefs-change-${r.name}`, view.narrow ? W.local.seeChangeShort : view.change?.name === r.name ? W.local.hideChange : W.local.seeChange, { title: W.local.seeChangeTitle }, () => view.handlers.onChange(r.name))] : [];
  const send = r.selectable ? [button(`briefs-send-${r.name}`, W.local.sendOne, { primary: true, disabled: view.sending, title: W.local.sendOneTitle }, () => view.handlers.onSendOne(r.name))] : [];
  const box = r.selectable ? checkbox(`briefs-box-${r.name}`, r.checked, !view.sending, r.name, () => view.handlers.onToggle(r.name)) : div().flex_none().w(18);
  return h_flex().id(`briefs-local-${r.name}`).flex_none().min_h(view.narrow ? 66 : 62).px(14).py(8).gap(12).items_center().rounded(8).border_1().border_color(warm ? `${COLORS.warning}66` : COLORS.lineSoft).bg(warm ? "#2A2517" : COLORS.card)
    .child(box).child(text).children(view.narrow ? [] : [pill(p.text, p.tone)]).children(see).children(send);
}

/** The differences of a modified brief, under its line: the files whose text differs, with a few lines of each (the engine bounded and cleaned them). */
export function changes(view: Pick<LocalView, "change">) {
  const open = view.change;
  if (open === null) return [];
  const read = open.read;
  const lines: ReturnType<typeof div>[] = [];
  if (read.phase === "loading") lines.push(div().text_size(12.5).text_color(COLORS.muted).child(W.change.reading));
  else if (read.phase === "failed") lines.push(div().text_size(12.5).text_color(COLORS.warning).child(`${W.change.failed} ${read.error}`));
  else {
    if (read.value.files.length === 0) lines.push(div().text_size(12.5).text_color(COLORS.muted).child(W.change.none));
    let budget = 40;
    for (const f of read.value.files) {
      const kind = W.change.kind[f.kind] ?? "";
      const side = W.change.side[f.side] ?? "";
      lines.push(div().pt(4).text_size(12.5).font_semibold().text_color(COLORS.text).child([W.change.file(f.path, f.added, f.removed), side, kind].filter((x) => x !== "").join(" · ")));
      for (const hunk of f.hunks ?? []) {
        for (const l of hunk.lines) {
          if (budget <= 0) break;
          budget--;
          lines.push(div().truncate().text_size(12).text_color(l.op === "+" ? COLORS.ok : l.op === "-" ? COLORS.alert : COLORS.faint).child(`${l.op} ${l.text}`));
        }
      }
    }
    if (budget <= 0) lines.push(div().text_size(12).text_color(COLORS.faint).child(W.change.cut));
    if (read.value.more > 0) lines.push(div().text_size(12).text_color(COLORS.faint).child(W.change.more(read.value.more)));
  }
  return [v_flex().id("briefs-change").flex_none().px(14).py(10).gap(2).rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.menu).children(lines)];
}

function sent(view: LocalView) {
  if (view.sent.length === 0) return [];
  return [v_flex().id("briefs-sent").flex_none().px(2).gap(3).child(div().text_size(11.5).font_semibold().text_color(COLORS.faint).child(W.sentTitle))
    .children(view.sent.map((r) => h_flex().gap(8).items_center().text_size(12.5)
      .child(div().flex_none().w(46).font_semibold().text_color(r.ok ? COLORS.ok : COLORS.alert).child(r.ok ? W.okWord : W.failedWord))
      .child(div().flex_none().max_w(260).truncate().text_color(COLORS.text).child(r.name))
      .child(div().flex_1().min_w_0().truncate().text_color(COLORS.muted).child(r.text))))];
}

/** The foot: how many are ticked, and the one button. It is there in every state of the block (dimmed without a selection), so it never moves under the cursor. */
function foot(view: LocalView, selected: number) {
  const off = selected === 0 || view.sending;
  return h_flex().flex_none().gap(12).items_center().justify_between().px(2)
    .child(div().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(W.local.selected(selected)))
    .child(button("briefs-send", view.sending ? W.local.sending : selected > 0 ? W.local.sendCount(selected) : W.local.send, { primary: true, disabled: off, title: W.local.sendTitle }, view.handlers.onSend));
}

export function localBlock(view: LocalView) {
  const b = view.block;
  const wrap = (count: number | null, where: string, body: ReturnType<typeof div>[], selected: number) =>
    v_flex().id("briefs-block-local").flex_none().gap(8).child(head(view, count, where)).children(body).children(sent(view)).child(foot(view, selected));
  switch (b.kind) {
    case "reading": return wrap(null, "", [0, 1].map((i) => h_flex().id(`briefs-local-skeleton-${i}`).flex_none().h(view.narrow ? 66 : 62).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
      .child(shape(18, 18)).child(v_flex().flex_1().min_w_0().gap(8).child(shape(240 + i * 60, 10)).child(shape(340, 10))).child(shape(PILL_PX, 22))), 0);
    case "no-folder": return wrap(null, "", [note(W.local.noFolder, COLORS.muted), note(W.local.noFolderHow, COLORS.faint)], 0);
    case "folder-missing": return wrap(null, "", [note(W.local.folderMissing[b.why]!), note(W.local.folderFix, COLORS.faint)], 0);
    case "host-outdated": return wrap(null, "", [note(W.local.hostOutdated)], 0);
    case "too-big": return wrap(null, "", [note(W.local.tooBig(b.bound))], 0);
    case "failed": return wrap(null, "", [note(`${W.local.failed} ${b.error}`)], 0);
    case "ready": {
      const body = [
        ...(b.stale !== null ? [note(`${W.local.stale} ${b.stale}`)] : []),
        ...tickAll(view, b.rows),
        ...b.rows.flatMap((r) => [row(view, r), ...(view.change?.name === r.name ? changes(view) : [])]),
        ...(b.rows.length === 0 ? [div().flex_none().px(2).py(6).text_size(13).text_color(COLORS.muted).child(W.local.nothing(b.current))] : []),
      ];
      return wrap(b.rows.filter((r) => r.selectable).length, W.local.where(b.folder, b.current), body, b.selected);
    }
  }
}
