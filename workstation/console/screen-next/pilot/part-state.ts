// What the copies of the module share on the page « Pilote » in blocks (T-201.1). The copy that draws the page (`part` page) owns the stores and the engine: it writes a
// closed snapshot under one `next.*` key; the copies that draw a part (menu, head, column) read it and draw it. A click in a part is written back as an intent under another
// key, which the page's copy reads and applies through its own stores. Nothing here carries a text to act on: an intent is a closed word and, at most, a key of the host's or a
// ticket's. A value that is not of the form is ignored, and a part with no snapshot draws nothing, never an error. No Herdr in it.
import type { MenuModel } from "../model/menu-model.ts";
import type { RailModel } from "../model/rail-model.ts";
import { cut, type QueueLine, type QueueModel } from "./queue.ts";
import type { PilotPageModel, PilotState } from "./page-model.ts";
import type { SessionColumn } from "./session-column.ts";
import type { ShellWidths } from "../state/widths.ts";

/** What a part draws of the session's gestures: the question of the cut, the busy button, a refusal. */
export type PartActions = { confirming: boolean; busy: boolean; failed: string | null };

export type PartSnapshot = {
  host: string | null;
  widths: ShellWidths;
  rail: RailModel;
  menu: MenuModel;
  model: PilotPageModel;
  session: SessionColumn;
  actions: PartActions;
  columnOpen: boolean;
  /** The time the page wrote it: the column's ages are told from it. */
  at: number;
};

/** The gestures a part can ask the page's copy for. `menu`: an entry of the menu by its key; `host`: a host of the rail; `ticket`: a line of the queue by its key. */
export const INTENT_KINDS = ["menu", "host", "ticket", "toggle-column", "session", "restart", "cut-yes", "cut-no", "open-terminal"] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];
export type PartIntent = { seq: number; kind: IntentKind; arg: string | null };

const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const STATES: readonly unknown[] = ["reading", "none", "free", "working", "blocked", "unknown"] satisfies PilotState[];

const line = (v: unknown): QueueLine | null =>
  obj(v) && str(v.key) && str(v.title) && (v.on === null || str(v.on)) && str(v.since) && typeof v.rank === "number" ? { key: v.key, title: cut(v.title), on: v.on, since: v.since, rank: v.rank } : null;

function queue(v: unknown): QueueModel | null {
  if (!obj(v)) return null;
  if (v.kind === "reading" || v.kind === "unavailable") return { kind: v.kind };
  if (v.kind !== "ready" || !Array.isArray(v.lines)) return null;
  const lines = v.lines.map(line);
  if (lines.some((l) => l === null)) return null;
  const working = v.working === null ? null : line(v.working);
  return v.working !== null && working === null ? null : { kind: "ready", lines: lines as QueueLine[], working };
}

function model(v: unknown): PilotPageModel | null {
  if (!obj(v) || !STATES.includes(v.state) || typeof v.restart !== "boolean") return null;
  if (!(v.body === "skeleton" || v.body === "none" || v.body === "terminal" || v.body === "no-terminal")) return null;
  if (!(v.button === null || v.button === "start" || v.button === "new-session")) return null;
  const head = v.head === null ? null : line(v.head), q = queue(v.queue);
  if (q === null || (v.head !== null && head === null)) return null;
  return { state: v.state as PilotState, head, restart: v.restart, body: v.body, button: v.button, queue: q };
}

const session = (v: unknown): SessionColumn | null =>
  obj(v) && (v.since === null || str(v.since)) && (v.tool === null || str(v.tool)) && (v.instructions === null || v.instructions === "stale" || v.instructions === "current")
    ? { since: v.since, tool: v.tool as SessionColumn["tool"], instructions: v.instructions } : null;

const actions = (v: unknown): PartActions | null =>
  obj(v) && typeof v.confirming === "boolean" && typeof v.busy === "boolean" && (v.failed === null || str(v.failed)) ? { confirming: v.confirming, busy: v.busy, failed: v.failed } : null;

/** The menu's and the rail's models, which the page's copy built from its own stores: checked for the fields the drawing reads. */
function menuAndRail(v: Record<string, unknown>): { rail: RailModel; menu: MenuModel } | null {
  const { rail, menu } = v;
  if (!obj(menu) || !Array.isArray(menu.entries) || !(menu.project === null || str(menu.project))) return null;
  if (!menu.entries.every((e) => obj(e) && str(e.key) && str(e.icon) && obj(e.opens) && typeof e.selected === "boolean")) return null;
  if (!obj(rail) || !(rail.state === "loading" || rail.state === "none" || rail.state === "unreadable" || rail.state === "hosts")) return null;
  if (rail.state === "hosts" && !(Array.isArray(rail.items) && rail.items.every((i) => obj(i) && str(i.host) && str(i.name) && str(i.initials) && obj(i.count) && typeof i.chosen === "boolean"))) return null;
  return { rail: rail as RailModel, menu: menu as MenuModel };
}

const widthsOf = (v: unknown): ShellWidths | null =>
  obj(v) && typeof v.railPx === "number" && typeof v.menuPx === "number" && typeof v.menuIcons === "boolean" && typeof v.sideBeside === "boolean" && typeof v.gesturesBelow === "boolean" && typeof v.panelOver === "boolean" && typeof v.outline === "boolean" && typeof v.panelBeside === "boolean" ? v as ShellWidths : null;

/** The snapshot as a part reads it, or nothing: the part then draws nothing. */
export function readSnapshot(raw: unknown): PartSnapshot | null {
  if (!obj(raw) || !(raw.host === null || str(raw.host)) || typeof raw.columnOpen !== "boolean" || typeof raw.at !== "number") return null;
  const w = widthsOf(raw.widths), mr = menuAndRail(raw), m = model(raw.model), s = session(raw.session), a = actions(raw.actions);
  if (w === null || mr === null || m === null || s === null || a === null) return null;
  return { host: raw.host, widths: w, rail: mr.rail, menu: mr.menu, model: m, session: s, actions: a, columnOpen: raw.columnOpen, at: raw.at };
}

/** An intent as the page's copy reads it, or nothing. */
export function readIntent(raw: unknown): PartIntent | null {
  if (!obj(raw) || typeof raw.seq !== "number" || !Number.isFinite(raw.seq) || !(INTENT_KINDS as readonly unknown[]).includes(raw.kind)) return null;
  if (!(raw.arg === null || (str(raw.arg) && raw.arg.length <= 200))) return null;
  return { seq: raw.seq, kind: raw.kind as IntentKind, arg: raw.arg };
}

/** The next intent: a sequence number above the last one seen, so that a click is read once and an old value is never played again. */
export const nextIntent = (last: number, kind: IntentKind, arg: string | null = null, now: number = Date.now()): PartIntent => ({ seq: Math.max(now, last + 1), kind, arg });

/** The page's copy reads the intent key every beat; it applies an intent once, and the one left by an earlier run is not played (the first read only sets the mark). */
export class IntentReader {
  private mark: number | null = null;
  take(raw: unknown): PartIntent | null {
    const intent = readIntent(raw);
    if (this.mark === null) { this.mark = intent?.seq ?? 0; return null; }
    if (intent === null || intent.seq <= this.mark) return null;
    this.mark = intent.seq;
    return intent;
  }
}
