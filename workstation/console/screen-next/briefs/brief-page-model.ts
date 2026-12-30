// The page of a deposited brief as data, with no Herdr (T-197): from what the store holds (the page the engine read, the file chosen and read, the card folded open, the gesture under way)
// the header, the line, the file list, what the text area shows, and the three cards (tickets, options, versions) each with its summary for the folded band of 960 px. Only numbers,
// dates and the engine's closed words decide a word, a count or a tone; a title, a file name and the text of a brief are data (tests/console-next-brief-page.test.ts).
import type { BriefPage, BriefPageFileInfo, BriefPageFileRead, BriefPageTicket } from "../../engine/contract.ts";
import { PAGE_OPTIONS, type OptionState, type PageOption } from "../../../../shared/src/console-engine/brief-page.ts";
import { stageOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { Loadable } from "../state/loadable.ts";
import type { Confirm, Said, CardId } from "../store/brief-page-store.ts";
import { requestCardView, type RequestCardView } from "./request-card.ts";
import { parseDocument, type Block } from "../ticket/document.ts";
import { categoryOf } from "../tickets/category.ts";
import { dateWords, statePill, type Pill } from "../tickets/row.ts";
import { WORDS } from "../words.ts";

const W = WORDS.briefs.page;

export type TicketLine = { key: string; title: string; stage: string | null; state: Pill | null };
export type NextButton =
  /** The button opens this ticket's preparation. */
  | { kind: "ready"; key: string }
  /** The button stays, off, and says why. */
  | { kind: "off"; key: string; why: string }
  /** No ticket to prepare: the button is not drawn, the card keeps its place. */
  | { kind: "none" };
export type OptionBox = { option: PageOption; name: string; note: string; check: OptionState; on: number; total: number };
export type OptionsCardView =
  | { kind: "unknown"; text: string }
  | { kind: "empty"; text: string }
  | { kind: "ready"; version: number | null; boxes: OptionBox[]; scope: string; apart: string | null }
  /** T-214: a brief without ticket on a host that takes the request: the boxes are ticked before the creation (`enabled`: false once the request has left or while a gesture is under way). */
  | { kind: "before"; boxes: { option: PageOption; name: string; note: string; checked: boolean }[]; hint: string; enabled: boolean };
export type VersionsView = { current: number | null; date: string | null; older: { text: string; changing: string | null }[]; modified: boolean };
export type FileView =
  | { kind: "loading" }
  | { kind: "failed"; error: string }
  | { kind: "none" }
  | { kind: "blocks"; blocks: Block[]; stale: boolean }
  | { kind: "image"; path: string | null; width: number; height: number; shown: string; size: string }
  | { kind: "other"; shown: string; bytes: string; why: string };

export type ReadyModel = {
  state: "ready";
  title: string;
  /** « ‹ Briefs · nom · n fichiers · version N · déposé le … »: the parts after the back link. */
  line: string[];
  removable: boolean;
  stale: string | null;
  /** The file list: the entry is a folder. */
  files: { list: { path: string; shown: string; bytes: string }[]; index: number; count: string; label: string } | null;
  file: FileView;
  tickets: { title: string; rows: TicketLine[]; next: NextButton; unread: number; summary: string; said: string[]; request: RequestCardView };
  /** `lost`: the options ticked that a ticket did not get, one line each (T-251.2); empty when every ticked option was put on its ticket. */
  options: { view: OptionsCardView; summary: string; said: { text: string; ok: boolean }[]; lost: string[] };
  versions: { view: VersionsView; summary: string };
  /** The one card folded open (960 px), else null. */
  card: CardId | null;
  busy: "prepare" | "option" | "remove" | "request" | "withdraw" | null;
  confirm: { kind: "remove" | "option"; title: string; lines: string[]; yes: string; phase: "asking" | "sending" } | null;
  refusal: string | null;
  /** The briefs that cite this one (a reference): empty for any other brief. */
  citedBy: { set: string; name: string; shown: string; title: string }[];
};
export type BriefPageModel = { state: "loading" } | { state: "failed"; error: string } | ReadyModel;

export type Input = {
  page: Loadable<BriefPage>;
  shown: string | null;
  read: Loadable<BriefPageFileRead> | undefined;
  card: CardId | null;
  busy: "prepare" | "option" | "remove" | "request" | "withdraw" | null;
  confirm: Confirm | null;
  said: Said;
  refusal: string | null;
  now: number;
  /** T-214: what the human typed and ticked for the request, and what this screen already did: the word, the boxes, a request sent from here, options written, and whether the folded tickets card opens by itself (960 px). */
  draft?: Draft;
  /** The briefs of the host that cite this one by file name (a reference), from the list the engine read; empty for any other brief. */
  citedBy?: readonly { set: string; name: string; kind: "file" | "folder"; title: string }[];
};
export type Draft = { note: string; ticked: readonly PageOption[]; sent: boolean; posed: boolean; auto: boolean };
const NO_DRAFT: Draft = { note: "", ticked: [], sent: false, posed: false, auto: false };

export const sizeWords = (bytes: number): string => (bytes < 1024 ? `${bytes} o` : bytes < 1024 * 1024 ? `${Math.round(bytes / 102.4) / 10} Kio`.replace(".", ",") : `${Math.round(bytes / 104857.6) / 10} Mio`.replace(".", ","));
/** A path of a folder's file without the folder's name (the entry is already named in the line above). */
const within = (shown: string, entry: string): string => (shown.startsWith(`${entry}/`) ? shown.slice(entry.length + 1) : shown);
const isMarkdown = (path: string): boolean => /\.(md|markdown)$/i.test(path);

function fileView(info: BriefPageFileInfo | undefined, read: Loadable<BriefPageFileRead> | undefined): FileView {
  if (info === undefined) return { kind: "none" };
  if (read === undefined || read.phase === "loading") return { kind: "loading" };
  if (read.phase === "failed") return { kind: "failed", error: read.error };
  const v = read.value;
  switch (v.kind) {
    case "text": return { kind: "blocks", blocks: isMarkdown(v.path) ? parseDocument(v.text) : [{ kind: "code", text: v.text }], stale: read.stale };
    case "image": return { kind: "image", path: v.image, width: v.width, height: v.height, shown: v.shown, size: W.file.imageSize(v.width, v.height) };
    case "other": return { kind: "other", shown: v.shown, bytes: sizeWords(v.bytes), why: W.file.why[v.why] ?? "" };
  }
}

function ticketLine(t: BriefPageTicket): TicketLine {
  const stage = stageOf(t);
  return { key: t.key, title: t.title, stage: stage === null ? null : WORDS.stage[stage] ?? stage, state: statePill(t, categoryOf(t)) };
}

function optionsView(page: BriefPage): OptionsCardView {
  const card = page.options;
  if (card.state === "unknown") return { kind: "unknown", text: W.options.unknownOptions };
  if (card.state === "empty") return { kind: "empty", text: card.why === "none" ? W.options.noTicket : W.options.launched };
  const boxes = PAGE_OPTIONS.map((option): OptionBox => {
    const b = card.options[option];
    return { option, name: W.options.names[option]!, note: W.options.notes[option]!, check: b.state, on: b.on.length, total: b.on.length + b.off.length };
  });
  // The version the card speaks of is the one its tickets were created from, not the brief's current one.
  const versions = [...new Set(card.tickets.flatMap((k) => { const v = page.tickets.find((t) => t.key === k)?.version; return v === null || v === undefined ? [] : [v]; }))].sort((a, b) => a - b);
  return { kind: "ready", version: versions.length === 1 ? versions[0]! : null, boxes, scope: W.options.scope(card.tickets, versions), apart: card.apart.length === 0 ? null : W.options.apart(card.apart) };
}

/** The options ticked for a ticket that it did not get, one line per ticket and reason: the ticket's key, the options' names and the reason's words, all from closed lists. */
function lostLines(page: BriefPage): string[] {
  return page.tickets.flatMap((t) => (t.notApplied ?? []).map((n) => W.options.lost(t.key, n.options.map((o) => W.options.names[o] ?? o), W.options.lostWhy[n.reason] ?? n.reason)));
}

/** The options card of a brief without ticket whose host takes the request: boxes ticked now, written with the request. */
function beforeView(draft: Draft, enabled: boolean): OptionsCardView {
  const boxes = PAGE_OPTIONS.map((option) => ({ option, name: W.options.names[option]!, note: W.options.notes[option]!, checked: draft.ticked.includes(option) }));
  return { kind: "before", boxes, hint: enabled ? WORDS.briefs.page.optionsBefore.hint : WORDS.briefs.page.optionsBefore.locked, enabled };
}

function confirmOf(c: Confirm | null, page: BriefPage): ReadyModel["confirm"] {
  if (c === null) return null;
  if (c.kind === "remove") return { kind: "remove", title: W.confirmRemove.title, lines: W.confirmRemove.lines(page.entry), yes: W.confirmRemove.yes, phase: c.phase };
  const name = W.options.names[c.option]!;
  return { kind: "option", title: c.on ? W.options.confirmOn(name) : W.options.confirmOff(name), lines: [W.options.forTickets(c.tickets), W.options.does[c.option]!, W.options.oneByOne], yes: c.on ? W.options.yesOn : W.options.yesOff, phase: c.phase };
}

export function briefPageModel(input: Input): BriefPageModel {
  const read = input.page;
  if (read.phase === "loading") return { state: "loading" };
  if (read.phase === "failed") return { state: "failed", error: read.error };
  const page = read.value;
  const date = page.modified === undefined ? null : dateWords(new Date(page.modified).toISOString(), input.now);
  const line = [page.kind === "folder" ? `${page.entry}/` : page.entry, ...(page.kind === "folder" ? [W.line.files(page.files.length)] : []), ...(page.version === null ? [] : [W.line.version(page.version)]), ...(date === null ? [] : [W.line.on(date)])];
  const index = Math.max(0, page.files.findIndex((f) => f.path === input.shown));
  const info = page.files[index];
  const toPrepare = page.tickets.filter((t) => stageOf(t) === "request").length;
  const next: NextButton = page.next.state === "ready" ? { kind: "ready", key: page.next.key } : page.next.state === "waiting" ? { kind: "off", key: page.next.key, why: W.tickets.waits(page.next.key) } : { kind: "none" };
  const onBoxes = page.options.state === "ready" ? PAGE_OPTIONS.filter((o) => (page.options as Extract<BriefPage["options"], { state: "ready" }>).options[o].state === "all").length : 0;
  const v = page.versions;
  const modified = page.local === "modified";
  const said = input.said;
  const draft = input.draft ?? NO_DRAFT;
  const request = requestCardView(page, draft, input.busy, input.now);
  // A brief without ticket whose host takes the request: its options are ticked here, before the creation.
  const before = request.kind === "idle" || request.kind === "queued" || request.kind === "running";
  const lost = before ? [] : lostLines(page);
  const optionsCardView = before ? beforeView(draft, request.kind === "idle" && input.busy === null) : optionsView(page);
  // The folded tickets card opens by itself while the brief has none and the human has not chosen a card.
  const card = input.card ?? (draft.auto && page.tickets.length === 0 && request.kind !== "none" ? "tickets" : null);
  return {
    state: "ready", title: page.title, line, removable: page.removable === true, stale: read.stale ? read.error ?? "" : null,
    files: page.kind === "folder" && page.files.length > 0
      ? { list: page.files.map((f) => ({ path: f.path, shown: within(f.shown, page.entry), bytes: sizeWords(f.bytes) })), index, count: W.file.count(index + 1, page.files.length), label: within(page.files[index]?.shown ?? "", page.entry) } : null,
    file: fileView(info, input.read),
    tickets: { title: page.tickets.length === 0 ? W.request.titleNone : W.tickets.title(page.tickets.length), rows: page.tickets.map(ticketLine), next, unread: page.unreadTickets, summary: request.summary ?? W.tickets.summary(page.tickets.length, toPrepare), said: said?.card === "tickets" ? said.lines.map((l) => l.text) : [], request: request.view },
    options: { view: optionsCardView, summary: before ? WORDS.briefs.page.optionsBefore.summary(draft.ticked.length) : `${W.options.summary(onBoxes)}${lost.length > 0 ? ` · ${W.options.lostSummary(lost.length)}` : ""}`, said: said?.card === "options" ? said.lines : [], lost },
    versions: {
      view: {
        current: v.current, date, modified,
        older: v.older.map((o) => ({ text: W.versions.from(o.tickets.map((t) => t.key), o.version, v.current), changing: o.tickets.some((t) => t.changingBrief) ? W.versions.changing : null })),
      },
      summary: W.versions.summary(v.current, modified),
    },
    card, busy: input.busy, confirm: confirmOf(input.confirm, page), refusal: input.refusal,
    // Only a brief with no ticket is a reference; the list says which briefs cite it.
    citedBy: page.tickets.length > 0 ? [] : (input.citedBy ?? []).map((c) => ({ set: c.set, name: c.name, shown: c.kind === "folder" ? `${c.name}/` : c.name, title: c.title })),
  };
}
