// What the page of a ticket draws, as data: the header, the thread of steps, the tabs, the menus and the panels. The frame (the labels of the steps,
// the tabs) is there from the first drawing: only what waits for the list or the detail is empty (a grey shape in its place), and a read that
// fails keeps what was shown. No Herdr in it.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import type { TicketStore, Panel } from "../store/ticket-store.ts";
import type { Conversation } from "../store/pilot-writer.ts";
import { followModel, type FollowModel } from "./follow-model.ts";
import { headerOf, type HeaderView } from "./header.ts";
import type { PlusEntry } from "./plus.ts";
import { pilotPanelModel, type PilotPanelModel } from "./pilot-model.ts";
import { docModel, type DocModel, type DocReads } from "./tab-documents.ts";
import { decideModel, type DecideModel } from "./decide-model.ts";
import { NO_REVIEW_READS, reviewModel, type ReviewModel, type ReviewReads } from "./review-model.ts";
import { qaModel, type QaModel } from "./tab-qa.ts";
import { NO_QA_READS, type QaReads } from "./qa-checks.ts";
import { questionsModel, type QuestionsModel } from "./tab-questions.ts";
import { tabLine, type LineTab, type Tab } from "./tabs.ts";
import { developmentModel, type DevelopmentModel } from "./development-model.ts";
import { widthsFor } from "../state/widths.ts";
import { WORDS } from "../words.ts";

export type TicketPageModel = {
  key: string;
  /** `reading`: neither the list nor the detail has given the ticket; `ready`: one has; `missing`: the host said it does not know it. */
  frame: "reading" | "missing" | "ready";
  header: HeaderView | null;
  /** The one line of tabs (the nine, in order, each with its state): there from the first drawing. */
  tabs: LineTab[];
  tab: Tab;
  /** The detail: not read yet, read, read before and now old, or never read. */
  detail: "loading" | "ready" | "stale" | "failed";
  detailError: string | null;
  plus: { open: boolean; index: number; entries: PlusEntry[]; reading: boolean };
  priority: { open: boolean; index: number };
  panel: Panel | null;
  pilot: { open: boolean; ticket: string | null; panel: PilotPanelModel };
  /** The body of the tab that is not « Suivi »: only the one shown is built. */
  doc: DocModel | null;
  qa: QaModel | null;
  /** « Revue »: the walkthrough and the code. */
  review: ReviewModel | null;
  /** What « Revue » offers to decide with (T-180.4): only what the host offers now. */
  decide: DecideModel;
  questions: QuestionsModel | null;
  /** « Revue » and « Pull request » with nothing to show yet: the one line that says what the tab will show (never an empty page). */
  empty: string | null;
  /** « Développement »: the sub-tasks and their reports (or the fate of each when the plan changed). Only when the tab is open. */
  development: DevelopmentModel | null;
  /** « Suivi »: the head block, the journal and « Commenter ». */
  follow: FollowModel;
  /** T-248.2: the last gesture is written, and the Pilot could not be told: one warning line and the way to relaunch him (never a failure of the gesture). */
  pilotUntold: boolean;
  busy: string | null;
};

/** What the page reads besides the ticket store: the older versions, and the Pilot's conversation with its writing state. */
export type PageAux = { reads: DocReads; conversation: Conversation | null; chatFailed: boolean; consent: boolean; sending: boolean; qa?: QaReads; review?: ReviewReads; width?: number };
const NO_AUX: PageAux = { reads: { selected: () => null, revision: () => undefined }, conversation: null, chatFailed: false, consent: false, sending: false };

export function ticketPageModel(store: TicketStore, now: number = Date.now(), aux: PageAux = NO_AUX): TicketPageModel {
  const open = store.open!;
  const summary: IssueSummary | undefined = store.summary();
  const list = store.list();
  const loaded = store.detail();
  const detail: IssueDetail | undefined = loaded.phase === "ready" ? loaded.value : undefined;
  const tabs = tabLine(summary, detail);
  const tab: Tab = tabs.some((t) => t.id === store.tab) ? store.tab : "follow";
  const current = tabs.find((t) => t.id === tab);
  const empty = current?.willShow ?? (tab === "pull-request" ? WORDS.ticket.tabPrInFollow : null);
  const frame = summary !== undefined ? "ready" : store.missing() ? "missing" : "reading";
  return {
    key: open.key,
    frame,
    header: summary === undefined ? null : headerOf(summary, detail, list),
    tabs,
    tab,
    detail: loaded.phase === "ready" ? (loaded.stale ? "stale" : "ready") : loaded.phase === "failed" ? "failed" : "loading",
    detailError: loaded.phase === "failed" || (loaded.phase === "ready" && loaded.stale) ? loaded.error ?? null : null,
    plus: { open: store.plusOpen, index: store.plusIndex, entries: store.entries(), reading: loaded.phase !== "ready" },
    priority: { open: store.priorityOpen, index: store.priorityIndex },
    panel: store.panel,
    pilot: { open: store.pilot.open, ticket: store.pilot.ticket, panel: pilotPanelModel(store.pilot.ticket, aux.conversation, aux.chatFailed, aux.consent, aux.sending, list.map((i) => i.key)) },
    doc: tab === "need" || tab === "spec" || tab === "plan" ? docModel(tab, detail, aux.reads) : null,
    review: tab === "review" && empty === null ? reviewModel(detail, `${open.host}/${open.key}`, aux.review ?? NO_REVIEW_READS, aux.width ?? 1440, widthsFor(aux.width ?? 1440), store.pilot.open) : null,
    decide: decideModel(detail, loaded.phase === "ready" ? (loaded.stale ? "stale" : "ready") : loaded.phase === "failed" ? "failed" : "loading", open.key, open.host),
    qa: tab === "qa" ? qaModel(summary, detail, aux.qa ?? NO_QA_READS, `${open.host}/${open.key}`) : null,
    empty,
    questions: tab === "questions" ? questionsModel(detail) : null,
    development: tab === "development" ? developmentModel(summary, detail, now) : null,
    follow: followModel(summary, detail, now, list),
    pilotUntold: store.pilotUntold(),
    busy: store.busy,
  };
}
