// The card of one host (T-210.3): the pastille (answers, does not answer, connection closed), the rows (what is installed, the version and its lag, what the last update left and what is to redo,
// the connection, the project, the briefs folder) and the gestures. A host that does not answer keeps its card: the rows show what the console had read, marked as such, and the lag is not
// said (it is said when the host answers). A pure function, no Herdr; every text from a host reached the engine's cleaning before it came here.
import type { HostCard, Project, StationState } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";
import { WORDS } from "../words.ts";
import { oneLine } from "../project/clean.ts";
import { NO_GESTURES, type GestureStates } from "./gesture-types.ts";
import { pickerModel } from "./picker-model.ts";
import { mark, readingRow, row, terminal } from "./row.ts";
import type { HostAsk, HostCardModel, HostCardState, HostGesture, HostRow } from "./types.ts";

const W = WORDS.hostsPage;
const SHOWN_LEFT = 3;

export type CardInput = {
  project: Project;
  /** This machine's side of the host; undefined while `hosts.state` is not read (or failed). */
  card: HostCard | undefined;
  station: StationState | undefined;
  /** `hosts.state` is being read for the first time: the rows it fills are grey shapes. */
  reading: boolean;
  now: number;
  outputOpen: boolean;
  /** What the human has open on the cards (T-211.2); none when absent. */
  gestures?: GestureStates;
};

export const stateOf = (p: Project): HostCardState => (p.connection === "awaiting-human" ? "closed" : p.reachable === false || p.connection === "unreachable" ? "silent" : "answering");

/** « 28 déc. à 22 h 10 », in this machine's time; null for a date that is not one. */
export function dateWords(iso: string | undefined | null): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const at = new Date(iso);
  return W.date(at.getDate(), W.months[at.getMonth()] ?? "", at.getHours(), at.getMinutes());
}

/** The commit as the card says it: the first seven characters of the one `hello` gave, else the first word of its short text. */
const commitOf = (p: Project): string | null => {
  if (p.forge?.hostCommit !== undefined) return p.forge.hostCommit.slice(0, 7);
  const word = (p.forge?.host ?? "").split(/\s+/)[0] ?? "";
  return /^[0-9a-f]{7,64}$/.test(word) ? word.slice(0, 7) : null;
};
const firstWord = (text: string): string => text.split(/\s+/)[0] ?? text;

function installedRow(card: HostCard): HostRow {
  return row("installed", W.rows.installed, card.attached ? W.installed.attached : W.installed.here, { detail: card.attached ? W.installed.attachedDetail : W.installed.hereDetail });
}

function versionRow(input: CardInput, state: HostCardState): HostRow {
  const { card, project, station } = input;
  const read = card?.lastRead ?? null;
  const gestures = card === undefined || state !== "answering" ? [] : terminal("update", W.update, card.commands.update);
  if (state === "answering") {
    const commit = commitOf(project);
    if (commit === null) return row("version", W.rows.version, W.version.notSaid, { tone: "quiet", detail: W.version.notSaidDetail, gestures });
    // The lag was counted for the commit last read: it is the host's own only while that is the commit it says now.
    const lag = card?.lag ?? null;
    const counted = lag !== null && (project.forge?.hostCommit === undefined || read?.commit === project.forge.hostCommit);
    const lagMark = !counted ? null : lag.state === "behind" ? mark(W.version.lag(lag.count), lag.count > 0 ? "warning" : "ok") : lag.state === "different" ? mark(W.version.different, "warning") : mark(W.version.unknown, "warning");
    const updated = dateWords(card?.update.state === "read" ? card.update.at : card?.playbookAt);
    const detail = [...(station === undefined ? [] : [W.version.station(firstWord(station.version))]), updated === null ? W.version.updatedUnknown : W.version.updated(updated)].join(" · ");
    return row("version", W.rows.version, commit, { mono: true, mark: lagMark, detail, gestures });
  }
  // A host that does not answer: what the console had read, said as read, with the lag left to when it answers.
  const readCommit = read?.commit?.slice(0, 7) ?? (read?.version ? firstWord(read.version) : null);
  const when = dateWords(read?.at);
  if (read === null || readCommit === null) {
    return row("version", W.rows.version, W.version.neverRead, { tone: "quiet", old: true, detail: card?.deployed === undefined ? W.version.neverReadDetail : `${W.version.deployed(card.deployed)} · ${W.version.neverReadDetail}` });
  }
  return row("version", W.rows.version, when === null ? W.version.readNoDate(readCommit) : W.version.read(readCommit, when), { tone: "quiet", old: true, detail: W.version.lagLater });
}

/** « Laissé par la mise à jour » and « À refaire »: from the file `forge update` left on this machine; `unknown` is never « nothing ». */
function updateRows(input: CardInput, state: HostCardState): HostRow[] {
  const { card } = input;
  if (card === undefined) return [];
  const old = state !== "answering";
  if (card.update.state === "unknown") {
    return [
      row("left", W.rows.left, W.left.unknown, { tone: "quiet", old, detail: card.attached ? W.left.unknownAttached : W.left.unknownNever }),
      row("redo", W.rows.redo, W.redo.unknown, { tone: "quiet", old, detail: card.attached ? W.redo.unknownAttached : W.redo.unknownNever }),
    ];
  }
  const update = card.update;
  const rows: HostRow[] = [];
  // « Voir la sortie » sits on the first row of the two, and when the update left and asks nothing, on a row that says so: the output is there whenever the file was read.
  const outputGesture: HostGesture[] = update.output.length === 0 ? [] : [{ kind: "here", id: "output", label: input.outputOpen ? W.hideOutput : W.showOutput }];
  let outputPlaced = false;
  const outputOn = (): HostGesture[] => { if (outputPlaced) return []; outputPlaced = true; return outputGesture; };
  if (update.left.length > 0) {
    const names = update.left.slice(0, SHOWN_LEFT).map((l) => `${oneLine(l.name, 80)} : ${oneLine(l.reason, 160)}`);
    const more = update.left.length - names.length;
    rows.push(row("left", W.rows.left, W.left.value(update.left.length), { tone: "warning", old, detail: `${names.join(" · ")}${more > 0 ? ` ${W.left.more(more)}` : ""}`, gestures: outputOn() }));
  }
  if (update.redo.length > 0) {
    const why = [...new Set(update.redo.flatMap((r) => r.why.map((w) => oneLine(w, 160))))].filter((w) => w !== "").slice(0, 6);
    const canWait = update.redo.every((r) => r.canWait === true);
    rows.push(row("redo", W.rows.redo, update.redo.map((r) => oneLine(r.todo, 120)).filter((t) => t !== "").join(" · ") || W.redo.value,
      { old, detail: [...why, canWait ? W.redo.canWait : W.redo.cannotWait].join(" · "), gestures: [...outputOn(), ...(state === "answering" ? terminal("install", W.install, card.commands.install) : [])] }));
  }
  if (rows.length === 0 && outputGesture.length > 0) rows.push(row("left", W.rows.left, W.left.none, { tone: "quiet", old, gestures: outputOn() }));
  return rows;
}

function connectionRow(input: CardInput, state: HostCardState): { row: HostRow | null; note: HostCardModel["note"] } {
  const reopen = (input.gestures ?? NO_GESTURES).reopen.get(input.project.host);
  const busy = reopen?.phase === "asking";
  // « Rouvrir » keeps its place whatever it is doing: a button when the connection is closed, a plain link when it is open; its request in flight greys it and says so.
  const gesture = (primary: boolean): HostGesture[] => [{ kind: "here", id: "reopen", label: busy ? W.reopening : W.reopen, ...(primary ? { look: "primary" as const } : {}), ...(busy ? { busy: true as const } : {}) }];
  if (state === "answering") return { row: row("connection", W.rows.connection, W.connection.open, { dot: "ok", detail: W.connection.openDetail, gestures: gesture(false) }), note: null };
  if (state === "closed") {
    const refused = reopen?.phase === "refused" ? reopen.message : null;
    return { row: row("connection", W.rows.connection, W.connection.closed, { dot: "alert", tone: "alert", detail: W.connection.closedDetail, gestures: gesture(true) }), note: { title: W.connection.closedFix, text: W.connection.closedNote, refused } };
  }
  return { row: null, note: null };
}

function projectRow(input: CardInput, state: HostCardState): HostRow | null {
  const { card } = input;
  const seen = card?.lastRead?.project;
  const old = state !== "answering";
  const gestures: HostGesture[] = state === "answering" ? [{ kind: "page", id: "project", label: W.openProject }] : [];
  if (seen !== undefined) {
    return row("project", W.rows.project, W.project.value(seen.repositories.length, seen.executors, seen.mode), { old, detail: seen.repositories.join(", ") || null, gestures });
  }
  const names = card?.repositories ?? [];
  if (names.length === 0) return null;
  return row("project", W.rows.project, W.project.value(names.length, null, null), { old: true, detail: `${names.join(", ")} · ${W.project.inventory}`, gestures });
}

function briefsRow(input: CardInput, state: HostCardState): HostRow | null {
  const { card } = input;
  if (card === undefined) return null;
  const old = state !== "answering";
  // The folder is on this machine's inventory: it can be chosen whether or not the host answers. The gesture is « Fermer » while the picker is open.
  const open = (input.gestures ?? NO_GESTURES).picker.has(input.project.host);
  const gestures: HostGesture[] = [{ kind: "here", id: "briefs-pick", label: open ? W.picker.close : W.picker.pick }];
  if (card.briefs === undefined) return row("briefs", W.rows.briefs, W.briefs.none, { tone: "quiet", old, detail: W.briefs.noneDetail, gestures });
  if (card.briefs.folder === null) return row("briefs", W.rows.briefs, W.briefs.outside, { tone: "quiet", old, detail: W.briefs.outsideDetail, gestures });
  return row("briefs", W.rows.briefs, card.briefs.folder, { mono: true, old, detail: W.briefs.detail(card.briefs.set), gestures });
}

/** « Détacher » is carried by an attached host that is not a Lima VM; « Supprimer » by a host installed from this machine; never both. */
function headGestures(card: HostCard | undefined): HostGesture[] {
  if (card === undefined) return [];
  if (card.attached) return card.kind === "lima" ? [] : [{ kind: "here", id: "detach", label: W.detach.label }];
  return terminal("remove", W.remove, card.commands.remove);
}

function detachAsk(input: CardInput, name: string): HostAsk | null {
  const detach = (input.gestures ?? NO_GESTURES).detach.get(input.project.host);
  const card = input.card;
  if (detach === undefined || card === undefined || !card.attached || card.kind === "lima") return null;
  return { title: W.detach.title(name), text: W.detach.text, busy: detach.phase === "detaching", error: detach.error };
}

function stateRow(input: CardInput): HostRow {
  const { card } = input;
  const read = card?.lastRead ?? null;
  const age = ageMs(read?.at, input.now);
  const seen = age === null ? W.state.neverSeen : W.state.seen(ageWords(age));
  const stopped = card?.vm === "stopped";
  return row("state", W.rows.state, stopped ? W.state.stopped : W.state.unreachable, {
    dot: "warning", tone: "warning", detail: read === null ? seen : `${seen} · ${W.state.old}`,
    command: stopped && card?.vmName !== undefined ? W.state.start(card.vmName) : null,
  });
}

/** The card of one host, for each of its states. */
export function hostCardModel(input: CardInput): HostCardModel {
  const { project, card } = input;
  const state = stateOf(project);
  const lima = card?.kind === "lima";
  // T-225.3: one row per alert of the host, first on the card; the text is the engine's cleaned line, drawn as text. None for a host with no alert.
  const rows: HostRow[] = (project.alerts ?? []).map((text, i) => row(`alert-${i}`, W.rows.alert, text, { tone: "warning" }));
  const connection = connectionRow(input, state);
  if (card === undefined && input.reading) {
    rows.push(readingRow("installed", W.rows.installed), readingRow("version", W.rows.version), readingRow("project", W.rows.project), readingRow("briefs", W.rows.briefs));
  } else {
    if (state === "silent") rows.push(stateRow(input));
    if (card !== undefined) rows.push(installedRow(card));
    rows.push(versionRow(input, state), ...updateRows(input, state));
    if (connection.row !== null) rows.push(connection.row);
    const projectLine = projectRow(input, state);
    if (projectLine !== null) rows.push(projectLine);
    const briefs = briefsRow(input, state);
    if (briefs !== null) rows.push(briefs);
  }
  const output = input.outputOpen && card?.update.state === "read"
    ? { head: W.output.head(dateWords(card.update.at) ?? ""), lines: card.update.output } : null;
  const name = oneLine(project.name, 60) || project.host;
  const picker = (input.gestures ?? NO_GESTURES).picker.get(project.host);
  return {
    host: project.host, name,
    kindText: lima ? W.kinds.lima : card === undefined ? "" : W.kinds.remote, alias: card === undefined || lima ? null : project.host,
    state, pill: W.pills[state] ?? "",
    frame: state === "silent" ? "warning" : "normal",
    gestures: headGestures(card),
    rows, output, note: connection.note, ask: detachAsk(input, name), picker: picker === undefined || card === undefined ? null : pickerModel(picker),
  };
}
