// What the page of a ticket draws, as data: the header, the thread of steps, the tabs, the menus and the panels. The frame (the labels of the steps,
// the tabs) is there from the first drawing: only what waits for the list or the detail is empty (a grey shape in its place), and a read that
// fails keeps what was shown. No Herdr in it.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import type { TicketStore, Panel } from "../store/ticket-store.ts";
import { followModel, type FollowModel } from "./follow-model.ts";
import { headerOf, type HeaderView } from "./header.ts";
import type { PlusEntry } from "./plus.ts";
import { stepsOf, STAGE_ORDER, type StepView } from "./stages.ts";
import { tabsOf, type Tab, type TabView } from "./tabs.ts";
import { WORDS } from "../words.ts";

export type TicketPageModel = {
  key: string;
  /** `reading`: the list of the host is not read yet; `missing`: it is, and the ticket is not in it. */
  frame: "reading" | "missing" | "ready";
  header: HeaderView | null;
  steps: StepView[];
  tabs: TabView[];
  tab: Tab;
  /** The detail: not read yet, read, read before and now old, or never read. */
  detail: "loading" | "ready" | "stale" | "failed";
  detailError: string | null;
  plus: { open: boolean; index: number; entries: PlusEntry[]; reading: boolean };
  priority: { open: boolean; index: number };
  panel: Panel | null;
  pilot: { open: boolean; ticket: string | null };
  /** « Suivi »: the head block, the sub-tasks, the journal. */
  follow: FollowModel;
  busy: string | null;
};

const frameSteps = (): StepView[] => STAGE_ORDER.map((id) => ({ id, label: WORDS.ticket.steps[id] ?? id, status: "todo" as const, note: null }));

export function ticketPageModel(store: TicketStore, now: number = Date.now()): TicketPageModel {
  const open = store.open!;
  const summary: IssueSummary | undefined = store.summary();
  const list = store.list();
  const loaded = store.detail();
  const detail: IssueDetail | undefined = loaded.phase === "ready" ? loaded.value : undefined;
  const listRead = list.length > 0 || summary !== undefined;
  const frame = summary !== undefined ? "ready" : listRead ? "missing" : "reading";
  return {
    key: open.key,
    frame,
    header: summary === undefined ? null : headerOf(summary, detail, list),
    steps: summary === undefined ? frameSteps() : stepsOf(summary, detail),
    tabs: tabsOf(detail),
    tab: store.tab,
    detail: loaded.phase === "ready" ? (loaded.stale ? "stale" : "ready") : loaded.phase === "failed" ? "failed" : "loading",
    detailError: loaded.phase === "failed" || (loaded.phase === "ready" && loaded.stale) ? loaded.error ?? null : null,
    plus: { open: store.plusOpen, index: store.plusIndex, entries: store.entries(), reading: loaded.phase !== "ready" },
    priority: { open: store.priorityOpen, index: store.priorityIndex },
    panel: store.panel,
    pilot: { open: store.pilot.open, ticket: store.pilot.ticket },
    follow: followModel(summary, detail, now, list),
    busy: store.busy,
  };
}
