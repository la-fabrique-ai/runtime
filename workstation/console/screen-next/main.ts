// The new console: a second screen next to the old one, on the same engine (docs/console.md, « The two consoles »). One module, one
// block in its layout, so the width of the window decides everything: the rail of the hosts, the project's menu, the page. The data are
// read by `ShellStore` and `YouStore` (no Herdr in them); this class only wires them to the engine's link, the timer and the drawing.
// Rules: workstation/console/CLAUDE.md.
import { InputState, ScrollHandle, TextareaState } from "gpui-base";
import { div, View, type Context } from "gpui-kit";
import { checking, home, pickFolder, props, setShared, shared } from "herdr";
import type { FocusHandle } from "gpui-kit";
import { call, openEngine } from "./engine/session.ts";
import { headerModel } from "./model/header-model.ts";
import { menuModel, type MenuEntry } from "./model/menu-model.ts";
import { pageModel } from "./model/page-model.ts";
import { railModel } from "./model/rail-model.ts";
import { whileModel } from "./model/while-model.ts";
import { AnswerDrafts } from "./shell/answer-drafts.ts";
import { shell, type ShellView } from "./shell/shell.ts";
import { viewportSize, viewportWidth } from "./shell/viewport.ts";
import { HOST, OPEN_OLD, PAGE, PILOT_INTENT, PILOT_PANEL, PILOT_PART, OPEN_AT, QA_CHECKS, TABS, TEAM_VIEW, TICKET, TOUR_SEEN } from "./shared-keys.ts";
import { widthsFor, widthsKey, type ShellWidths } from "./state/widths.ts";
import { BriefDeposit } from "./store/brief-deposit.ts";
import { NewTicketStore } from "./store/new-ticket-store.ts";
import { PilotPageStore } from "./store/pilot-page-store.ts";
import { PilotSessionStore } from "./store/pilot-session-store.ts";
import { PilotWindow } from "./shell/pilot-window.ts";
import { terminalPlace } from "./pilot/terminal-window.ts";
import { pilotPageModel } from "./pilot/page-model.ts";
import { sessionColumn } from "./pilot/session-column.ts";
import { liveStateOf, pilotAddressOf } from "./shell/pilot-live.ts";
import { PilotWriter } from "./store/pilot-writer.ts";
import { ShellStore } from "./store/shell-store.ts";
import { DocStore } from "./store/doc-store.ts";
import { FollowStore } from "./store/follow-store.ts";
import { PilotChat } from "./store/pilot-chat.ts";
import { QaStore } from "./store/qa-store.ts";
import { DecideStore } from "./store/decide-store.ts";
import { engineMarker } from "./store/terminal-marker.ts";
import { ReviewStore } from "./store/review-store.ts";
import { launcher } from "./shell/delivery-terminal.ts";
import { TicketStore } from "./store/ticket-store.ts";
import { TeamPageStore } from "./store/team-page-store.ts";
import { NotebookStore } from "./store/notebook-store.ts";
import { depsViewModel } from "./team/deps-view.ts";
import { queueListModel } from "./team/queue-list.ts";
import { TicketsStore } from "./store/tickets-store.ts";
import { BriefsStore } from "./store/briefs-store.ts";
import { BriefPageStore, parsePageKey } from "./store/brief-page-store.ts";
import { briefPageModel } from "./briefs/brief-page-model.ts";
import type { BriefPageView } from "./shell/brief-page.ts";
import type { BriefsView } from "./shell/briefs-page.ts";
import { SORTS, type MenuKind } from "./tickets/list-model.ts";
import { SORTS as BRIEF_SORTS } from "./briefs/page-model.ts";
import { ProjectStore } from "./store/project-store.ts";
import { HostsStore } from "./store/hosts-store.ts";
import type { HostsView } from "./shell/hosts-page.ts";
import { hostsHandlers } from "./store/hosts-handlers.ts";
import { HOST_KINDS, type DeliveryKind } from "./ticket/terminal-argv.ts";
import type { ProjectView } from "./shell/project-page.ts";
import type { Gesture as ProjectGesture } from "./project/types.ts";
import { projectHandlers } from "./store/project-handlers.ts";
import type { TicketsView } from "./shell/tickets-page.ts";
import { listKey } from "./state/list-keys.ts";
import type { SubtaskMenu } from "./shell/subtask-menu.ts";
import { ticketPageModel } from "./ticket/page-model.ts";
import { TabsScroll } from "./ticket/tabs-scroll.ts";
import { isTab } from "./ticket/tabs.ts";
import { questionsModel } from "./ticket/tab-questions.ts";
import { panelHost, pilotPanelModel } from "./ticket/pilot-model.ts";
import { ChainStore } from "./store/chain-store.ts";
import type { ChainBinding } from "./shell/approve-split.ts";
import type { MainBinding } from "./shell/main-button.ts";
import type { TicketView } from "./shell/ticket-page.ts";
import type { HeadGesture } from "./ticket/head-block.ts";
import { YouStore } from "./store/you-store.ts";
import { parseOldTarget, type OldPage } from "./switch/old-target.ts";
import { switchToOld } from "./switch/to-old.ts";
import type { Gesture } from "./you/gestures.ts";
import type { YouRow } from "./you/rows.ts";
import { WORDS } from "./words.ts";
import { partOf, pilotPageLayout, type Part } from "./pilot/page-layout.ts";
import { columnPlace } from "./pilot/terminal-window.ts";
import { PilotLayoutDriver } from "./shell/pilot-layout.ts";
import { IntentReader, nextIntent, readIntent, readSnapshot, type IntentKind, type PartIntent } from "./pilot/part-state.ts";
import { pilotPart } from "./shell/pilot-parts.ts";

const CODE_CHECK_MS = 5_000;
const TICK_MS = 3_000;
const PARTS_MS = 1_000;
/** The snapshot's time is rounded, so that the key is rewritten when something changes, not at every beat. */
const AT_BUCKET_MS = 5_000;
const PILOT_READ_MS = 30_000;
const CODE_OLDER = "code-older";
const PILOT_NOTICE = "pilot-line";
const BRIEF_NOTICE = "brief";

type Stores = { shell: ShellStore; you: YouStore; pilot: PilotWriter; brief: BriefDeposit; ticket: TicketStore; tickets: TicketsStore; team: TeamPageStore; notebook: NotebookStore; briefs: BriefsStore; briefPage: BriefPageStore; pilotPage: PilotPageStore; pilotSession: PilotSessionStore; project: ProjectStore; hosts: HostsStore; newTicket: NewTicketStore; follow: FollowStore; chain: ChainStore; docs: DocStore; chat: PilotChat; qa: QaStore; review: ReviewStore; decide: DecideStore };
const PANEL_SLOT = "panel";
const TICKET_NOTICE_ID = "ticket-gesture";

export default class NextConsole extends View {
  private stores: Stores | null = null;
  private cx: Pick<Context, "notify" | "open_url"> | null = null;
  /** The width the window reported; until it does, the first drawing asks the window (`viewportWidth`). */
  private width: number | null = null;
  private height: number | null = null;
  private readonly pilotWindow = new PilotWindow();
  /** Which part of the module this copy draws (`page`: everything, the default); the parts of the page « Pilote » in blocks only read the snapshot the page's copy shares. */
  private part: Part = "page";
  private lastIntent = 0;
  private readonly intents = new IntentReader();
  private sharedPart = "";
  /** The ticket page asked for at the start (`OPEN_AT`), opened once when the host is known. */
  private openAt: { ticket: string; tab: string | undefined } | null | undefined;
  /** The page « Pilote » in blocks: the layout is set and selected from here (never from a drawing). `windowOk`: the window of T-200 may open (no block, or the layout was refused). */
  private readonly layoutDriver = new PilotLayoutDriver();
  private windowOk = false;
  private pilotField: InputState | null = null;
  private nameField: InputState | null = null;
  private panelField: TextareaState | null = null;
  private reasonField: TextareaState | null = null;
  /** The answer being typed, one draft per question: « Suivi »'s head and the « Questions » tab use the same ones. */
  private answers: AnswerDrafts<TextareaState> | null = null;
  private commentField: TextareaState | null = null;
  private filterField: InputState | null = null;
  /** The ticket the typed zones belong to: a text typed for one ticket is emptied when another opens (or none), never sent to it. */
  private zonesOf: string | null = null;
  private pilotPanelField: TextareaState | null = null;
  private menuFocus: FocusHandle | null = null;
  /** The line of a ticket's tabs: its scroll position (made in `init()`, never while drawing) and the request to bring the open tab into view. */
  private tabsScroll: ScrollHandle | null = null;
  private readonly tabsReveal = new TabsScroll(null);
  private searchField: InputState | null = null;
  private newTitleField: InputState | null = null;
  private newNeedField: TextareaState | null = null;
  private briefsSearchField: InputState | null = null;
  private notebookField: InputState | null = null;
  /** The field of the CI being edited on the Project page, and the repository it was last filled for. */
  private ciField: InputState | null = null;
  /** The word for the Pilote of « Créer les tickets »: one line, kept by the brief page's store. */
  private briefNoteField: InputState | null = null;
  private ciFieldFor: string | null = null;

  init(_props: unknown, cx: Pick<Context, "timer" | "notify" | "focus_handle" | "open_url">) {
    if (checking()) return; // `herdr-app check` runs init() for real: nothing starts then (and no field initialiser has an effect either)
    // Only the copy that draws the page asks the engine to start; a part has no store, no engine and clears no key: it draws the shared snapshot, again at each beat.
    this.part = partOf(((props() ?? {}) as { part?: unknown }).part);
    this.cx = cx;
    if (this.part !== "page") { cx.timer.every(PARTS_MS, () => cx.notify()); return; }
    const link = openEngine(cx, true);
    // A target left by an earlier switch that did not happen is not carried to a later one: the key is cleared when this console starts.
    setShared(OPEN_OLD, null);
    // A reading arriving calls `notify`: the fields of the open questions are made here, in a handler, never while drawing.
    const notify = () => { this.prepareAnswers(); cx.notify(); };
    const read = (action: string, payload: unknown) => call(action, payload, false);
    const write = (action: string, payload: unknown) => call(action, payload, true);
    const chosen = shared(HOST);
    const shellStore = new ShellStore(read, () => Date.now(), notify, typeof chosen === "string" ? chosen : null, (host) => { setShared(HOST, host); });
    const you = new YouStore(shellStore, read, write, () => Date.now(), notify);
    const pilot = new PilotWriter(read, write, () => Date.now(), notify);
    const say = (id: string) => (text: string, tone: "info" | "warning") => you.notice(id, text, tone);
    const brief = new BriefDeposit(read, write, () => pickFolder({ prompt: WORDS.brief.button }), () => shellStore.host, say(BRIEF_NOTICE), notify);
    const ticket = new TicketStore(shellStore, read, write, () => Date.now(), notify, { ticket: shared(TICKET), tabs: shared(TABS), pilot: shared(PILOT_PANEL) },
      (kept) => { setShared(TICKET, kept.ticket); setShared(TABS, kept.tabs); setShared(PILOT_PANEL, kept.pilot); }, (text, tone) => you.notice(TICKET_NOTICE_ID, text, tone));
    const tickets = new TicketsStore(shellStore, read, () => Date.now(), notify, shared(PAGE) === "tickets", (active) => { setShared(PAGE, active ? "tickets" : "you"); },
      (ms, fn) => { const task = cx.timer.after(ms, fn); return () => task.cancel(); });
    // The page « Briefs »: shown again when it was the page the console closed on; it shares the key `next.page` with « Tickets » (one page at a time).
    const briefs = new BriefsStore(shellStore, read, write, () => Date.now(), notify, shared(PAGE) === "briefs" || parsePageKey(shared(PAGE)) !== null, (active) => { setShared(PAGE, active ? "briefs" : "you"); },
      (ms, fn) => { const task = cx.timer.after(ms, fn); return () => task.cancel(); });
    const pilotPage = new PilotPageStore(shellStore, read, () => Date.now(), notify, shared(PAGE) === "pilot", (active) => { if (active) setShared(PAGE, "pilot"); else if (shared(PAGE) === "pilot") setShared(PAGE, "you"); });
    // The page of a deposited brief (T-197): a line of « Déposés » opens it, over the list; it keeps the shared key `next.page` as `brief:<set>/<entry>`, and « Retour » puts « briefs » back.
    const briefPage = new BriefPageStore(shellStore, read, write, () => Date.now(), notify, (key) => { setShared(PAGE, key ?? "briefs"); }, () => briefs.readHostNow());
    const project = new ProjectStore(shellStore, read, write, () => Date.now(), notify, shared(PAGE) === "project", (active) => { setShared(PAGE, active ? "project" : "you"); });
    // The page « Hôtes » (T-210.3): shown again when it was the page the console closed on; it shares the key `next.page`.
    const hosts = new HostsStore(shellStore, read, () => Date.now(), notify, shared(PAGE) === "hosts", (active) => { setShared(PAGE, active ? "hosts" : "you"); }, write);
    const teamPage = new TeamPageStore((active) => { setShared(PAGE, active ? "team" : "you"); }, notify, shared(TEAM_VIEW), (view) => { setShared(TEAM_VIEW, view); });
    if (shared(PAGE) === "team") teamPage.open();
    // The page « Carnet » (T-212): shown again when it was the page the console closed on; it shares the key `next.page` (one page at a time).
    const notebook = new NotebookStore(shellStore, read, write, () => Date.now(), notify, shared(PAGE) === "notebook", (active) => { if (active) setShared(PAGE, "notebook"); else if (shared(PAGE) === "notebook") setShared(PAGE, "you"); },
      (ms, fn) => { const task = cx.timer.after(ms, fn); return () => task.cancel(); });
    // « Nouveau ticket »: created through the engine's `tickets.new` only; the page of the created ticket opens, and the list is read again.
    const newTicket = new NewTicketStore(write, () => shellStore.host, () => Date.now(), (host, key) => { ticket.openTicket(host, key); }, notify);
    this.newTitleField = InputState.new({ placeholder: WORDS.newTicket.titlePlaceholder });
    this.newNeedField = TextareaState.new({ placeholder: WORDS.newTicket.needPlaceholder, rows: 2 });
    this.panelField = TextareaState.new({ placeholder: WORDS.ticket.panel.changePlaceholder, rows: 3 });
    this.reasonField = TextareaState.new({ placeholder: WORDS.follow.subtasks.cancelReason, rows: 3 });
    this.commentField = TextareaState.new({ placeholder: WORDS.follow.comment.placeholder, rows: 3 });
    this.menuFocus = cx.focus_handle();
    this.tabsScroll = typeof ScrollHandle.new === "function" ? ScrollHandle.new() : null;
    this.tabsReveal.use(this.tabsScroll);
    this.pilotPanelField = TextareaState.new({ placeholder: WORDS.ticket.pilotPanel.placeholder, rows: 3 });
    this.pilotPanelField.on("change", () => { const host = panelHost(ticket.open, shellStore.host); if (host !== null) pilot.draftChanged(host, this.pilotPanelField?.value() ?? "", PANEL_SLOT); cx.notify(); });
    const follow = new FollowStore(ticket, () => Date.now());
    this.answers = new AnswerDrafts(() => TextareaState.new({ placeholder: WORDS.follow.answerPlaceholder, rows: 3 }), (q, text) => follow.answer(q, text));
    const pilotSession = new PilotSessionStore(write, notify, () => { if (this.stores !== null) this.readChat(this.stores.chat); this.pilotWindowTick(); });
    this.stores = { shell: shellStore, you, pilot, brief, ticket, tickets, team: teamPage, notebook, briefs, briefPage, pilotPage, pilotSession, project, hosts, newTicket, follow, chain: new ChainStore(ticket, follow), docs: new DocStore(ticket), chat: new PilotChat(pilot, () => Date.now(), notify), qa: new QaStore(shared(QA_CHECKS), (kept) => { setShared(QA_CHECKS, kept); }, notify, read),
      review: new ReviewStore(read, shared(TOUR_SEEN), (kept) => { setShared(TOUR_SEEN, kept); }, notify), decide: new DecideStore(launcher, engineMarker(read, write), () => home(), notify) };
    this.filterField = InputState.new({ placeholder: WORDS.review.filterPlaceholder });
    this.filterField.on("change", () => { const o = ticket.open; if (o !== null) this.stores?.review.setFilter(`${o.host}/${o.key}`, this.filterField?.value() ?? ""); });
    this.pilotField = InputState.new({ placeholder: WORDS.pilotBox.placeholder });
    this.pilotField.on("change", () => { const host = shellStore.host; if (host !== null) pilot.draftChanged(host, this.pilotField?.value() ?? ""); cx.notify(); });
    this.nameField = InputState.new({ placeholder: WORDS.brief.nameField });
    // The text of the search is the human's data: it goes to the store, which bounds it and sends it to the engine after a short silence, and to nothing else.
    this.searchField = InputState.new({ placeholder: WORDS.tickets.search });
    this.searchField.on("change", () => { tickets.typeSearch(this.searchField?.value() ?? ""); cx.notify(); });
    // The text of the briefs' search goes to its store alone, which bounds it and sends it to the engine after a short silence.
    // The text of the notebook's search goes to its store alone, which bounds it and sends it to the engine after a short silence.
    this.notebookField = InputState.new({ placeholder: WORDS.notebookPage.search.placeholder });
    this.notebookField.on("change", () => { notebook.typeSearch(this.notebookField?.value() ?? ""); cx.notify(); });
    this.ciField = InputState.new({ placeholder: WORDS.projectPage.ciField.placeholder });
    this.ciField.on("change", () => { project.edits.typeCi(this.ciField?.value() ?? ""); });
    this.briefNoteField = InputState.new({ placeholder: WORDS.briefs.page.request.fieldPlaceholder });
    this.briefNoteField.on("change", () => { briefPage.setNote(this.briefNoteField?.value() ?? ""); cx.notify(); });
    this.briefsSearchField = InputState.new({ placeholder: WORDS.briefs.search });
    this.briefsSearchField.on("change", () => { briefs.typeSearch(this.briefsSearchField?.value() ?? ""); cx.notify(); });
    const watch = () => {
      void link.codeStatus().then((verdict) => {
        if (verdict !== null && verdict !== "current") shellStore.setMessage(CODE_OLDER, WORDS.codeOlder, "warning");
        else shellStore.clearMessage(CODE_OLDER);
      });
    };
    // The parts' beat: what they share, what they asked, the layout and the window follow within a second (a click in a part is not left waiting for the slow beat).
    cx.timer.every(PARTS_MS, () => { this.partsTick(); this.pilotWindowTick(); });
    cx.timer.every(CODE_CHECK_MS, watch);
    cx.timer.every(TICK_MS, () => { this.openAtStart(); this.prepareAnswers(); shellStore.tick(); you.tick(); ticket.tick(); tickets.tick(); briefs.tick(); briefPage.tick(); pilotPage.tick(); project.tick(); notebook.tick(); hosts.tick(); this.stores?.chat.tick(panelHost(ticket.open, shellStore.host), (ticket.pilot.open && (ticket.open !== null || tickets.active || briefs.active)) || pilotPage.active); });
    // The Pilot's conversation is named by its own reading, so a text typed for it is bound to the conversation it was typed under.
    cx.timer.every(PILOT_READ_MS, () => { const host = shellStore.host; if (host !== null) void pilot.refresh(host); });
    // What the console closed on, read before « Briefs » opens (opening writes the shared key).
    const restored = parsePageKey(shared(PAGE));
    watch();
    shellStore.tick();
    // The console closed on « Briefs »: the page is read as if it were opened (the host may not be known yet: the timer reads then).
    if (briefs.active) briefs.open();
    if (restored !== null) this.stores?.briefPage.restore(restored.set, restored.entry);
  }

  /** The ticket page named by `OPEN_AT`, once, when a host is known: the page the capture tool shows without a click. Never a path or a command: a key and a tab of the page. */
  private openAtStart(): void {
    const s = this.stores;
    if (s === null || this.openAt === null) return;
    if (this.openAt === undefined) {
      const raw = shared(OPEN_AT) as { ticket?: unknown; tab?: unknown } | null;
      this.openAt = typeof raw?.ticket === "string" && /^T-\d{1,6}$/.test(raw.ticket) ? { ticket: raw.ticket, tab: typeof raw.tab === "string" ? raw.tab : undefined } : null;
      if (this.openAt === null) return;
    }
    const host = s.shell.host;
    if (host === null) return;
    const { ticket, tab } = this.openAt;
    this.openAt = null;
    s.ticket.openTicket(host, ticket, isTab(tab) ? tab : undefined);
  }

  /** One field per question the open ticket asks (« Suivi »'s head and « Questions » share it): made when the questions arrive, so the drawing only reads. */
  private prepareAnswers(): void {
    const t = this.stores?.ticket;
    if (this.answers === null || t === undefined) return;
    // The ticket's change empties the drafts here, before the fields are made: a drawing clearing them would leave the new ticket's fields missing.
    const key = t.open === null ? null : `${t.open.host}\u0000${t.open.key}`;
    const d = t.open === null ? null : t.detail();
    this.answers.prepare(key, d !== null && d.phase === "ready" ? questionsModel(d.value).open : []);
  }

  private onMenu = (entry: MenuEntry): void => {
    const s = this.stores;
    if (entry.opens.kind === "old") return this.toOldPage(entry.opens.page);
    if (s === null) return;
    // Any page of the menu leaves the page « Hôtes ».
    s.hosts.close();
    // « À vous » and « Tickets » are the pages without a ticket; the line under « Tickets » opens the ticket last opened on this host.
    // Each page's store keeps the shared key `next.page` when it opens or closes, so the one that closes goes first.
    // Leaving the page « Pilote » first: it clears its key, so the page opened next is the one the key keeps.
    if (entry.opens.page !== "pilot") { s.pilotPage.close(); s.pilotSession.leave(); this.pilotWindow.leave(); }
    if (entry.opens.page === "pilot") { s.team.close(); s.notebook.close(); return this.openPilotPage(s); }
    if (entry.opens.page === "you") { s.briefPage.close(); s.tickets.close(); s.briefs.close(); s.project.close(); s.team.close(); s.notebook.close(); return s.ticket.close(); }
    if (entry.opens.page === "project") { s.briefPage.close(); s.briefs.close(); s.team.close(); s.notebook.close(); return this.openProjectPage(); }
    if (entry.opens.page === "team") { s.briefPage.close(); s.ticket.close(); s.tickets.close(); s.briefs.close(); s.project.close(); s.notebook.close(); s.team.open(); return; }
    if (entry.opens.page === "notebook") { s.briefPage.close(); s.ticket.close(); s.tickets.close(); s.briefs.close(); s.project.close(); s.team.close(); this.notebookField?.set_value(""); s.notebook.open(); return; }
    if (entry.opens.page === "tickets") { s.briefPage.close(); s.briefs.close(); s.project.close(); s.team.close(); s.notebook.close(); s.ticket.close(); s.tickets.open(); if (s.ticket.pilot.open) this.readChat(s.chat); return; }
    if (entry.opens.page === "briefs") { s.briefPage.close(); s.tickets.close(); s.project.close(); s.team.close(); s.notebook.close(); s.ticket.close(); s.briefs.open(); if (s.ticket.pilot.open) this.readChat(s.chat); return; }
    const host = s.shell.host, last = s.ticket.lastOf(host);
    if (host !== null && last !== null) { s.briefPage.close(); s.ticket.openTicket(host, last); }
  };

  /** The page « Pilote » of this console (the menu's entry, and the Pilot panel's « Terminal »). */
  private openPilotPage(s: Stores): void { s.briefPage.close(); s.ticket.close(); s.tickets.close(); s.briefs.close(); s.project.close(); s.hosts.close(); s.notebook.close(); s.pilotPage.open(); this.readChat(s.chat); }

  /** The keys of the tickets in the list this console holds for the host: the only ones a Pilot message may link. */
  private knownTickets(s: Stores, host: string | null): string[] { const l = host === null ? undefined : s.shell.issues.get(host); return l?.phase === "ready" ? l.value.map((i) => i.key) : []; }

  private pilotModelOf(s: Stores, host: string | null): ReturnType<typeof pilotPageModel> {
    return pilotPageModel({ session: s.chat.of(host)?.session ?? null, live: liveStateOf(host), control: s.pilotPage.controlOf(host), issues: host === null ? null : (() => { const l = s.shell.issues.get(host); return l?.phase === "ready" ? l.value : null; })() });
  }

  /** The page's copy shares what the parts of the page « Pilote » in blocks draw, and applies what they ask: the timer's beat, never a drawing. Nothing is shared while the page is not the Pilot's. */
  private partsTick(): void {
    const s = this.stores;
    if (s === null) return;
    const shown = s.pilotPage.active && s.ticket.open === null && !s.tickets.active;
    const host = s.shell.host, now = Date.now();
    let json = "";
    if (shown) {
      const model = this.pilotModelOf(s, host), exists = model.state !== "none" && model.state !== "reading";
      const { confirming, busy, failed } = this.pilotActions(s, model);
      json = JSON.stringify({ host, widths: widthsFor(this.width ?? viewportWidth()), rail: railModel(s.shell), menu: menuModel(s.shell, "pilot", s.ticket.lastOf(host)), model,
        session: sessionColumn(s.pilotPage.controlOf(host), s.pilotPage.runningOf(host), exists, now), actions: { confirming, busy, failed }, columnOpen: s.pilotPage.columnOpen, at: Math.floor(now / AT_BUCKET_MS) * AT_BUCKET_MS });
    }
    if (json !== this.sharedPart) { this.sharedPart = json; setShared(PILOT_PART, shown ? JSON.parse(json) : null); }
    const intent = this.intents.take(shared(PILOT_INTENT));
    if (intent !== null && shown) this.applyIntent(s, intent);
    this.layoutTick(s, shown && s.pilotPage.active && s.ticket.open === null && !s.tickets.active, host);
  }

  /** The page « Pilote » is brought to the blocks (or put back, or left in its window): the tree of the terminal's address, the layout's refusal, the column over the terminal when narrow. */
  private layoutTick(s: Stores, shown: boolean, host: string | null): void {
    const address = shown && host !== null ? pilotAddressOf(host) : null;
    const engine = ((props() ?? {}) as { engine?: unknown }).engine;
    const width = this.width ?? viewportWidth();
    const banner = shown && this.pilotModelOf(s, host).restart;
    const tree = address === null || typeof engine !== "string" ? null : pilotPageLayout({ engine, address, width, banner });
    this.layoutDriver.step(shown, typeof engine === "string" ? engine : "", tree, () => this.pilotWindow.leave());
    this.windowOk = this.layoutDriver.windowOk;
    const size = viewportSize();
    this.layoutDriver.column(shown && tree?.column === "window" && s.pilotPage.columnOpen, typeof engine === "string" ? engine : "", columnPlace({ width: this.width ?? size.width, height: this.height ?? size.height }, banner));
  }

  /** What a part asked: only the closed kinds, each through the stores and the handlers the page itself uses. A key that names nothing the page offers does nothing. */
  private applyIntent(s: Stores, intent: PartIntent): void {
    const host = s.shell.host, model = this.pilotModelOf(s, host), actions = this.pilotActions(s, model);
    switch (intent.kind) {
      case "menu": { const entry = menuModel(s.shell, "pilot", s.ticket.lastOf(host)).entries.find((e) => e.key === intent.arg); if (entry !== undefined) this.onMenu(entry); return; }
      case "host": if (intent.arg === null) return this.openHostsPage(); if (s.shell.shownProjects.some((p) => p.host === intent.arg)) s.shell.choose(intent.arg); return;
      case "ticket": if (host !== null && intent.arg !== null && model.queue.kind === "ready" && model.queue.lines.some((l) => l.key === intent.arg)) { this.pilotWindow.leave(); s.ticket.openTicket(host, intent.arg); } return;
      case "toggle-column": return s.pilotPage.toggleColumn();
      case "session": return actions.onSession();
      case "restart": return actions.onRestartNow();
      case "cut-yes": return actions.onCut(true);
      case "cut-no": return actions.onCut(false);
      case "open-terminal": return actions.onOpenTerminal();
    }
  }

  private sendIntent = (kind: IntentKind, arg: string | null = null): void => {
    const last = readIntent(shared(PILOT_INTENT))?.seq ?? 0;
    const intent = nextIntent(Math.max(last, this.lastIntent), kind, arg);
    this.lastIntent = intent.seq;
    setShared(PILOT_INTENT, intent);
    // The way out does not wait for the page's copy: a click that leaves the Pilot's page puts the page's block back at once (the copy then applies the click itself).
    if ((kind === "menu" && arg !== "pilot") || kind === "ticket") this.layoutDriver.back();
  };

  /** The window of the Pilot's terminal follows the page: opened once for a live terminal while the page « Pilote » is the one shown, closed when it is not. The timer's beat; never from a drawing. */
  private pilotWindowTick(): void {
    const s = this.stores;
    if (s === null) return;
    const host = s.shell.host;
    const shown = s.pilotPage.active && s.ticket.open === null && !s.tickets.active;
    const address = shown && host !== null && this.windowOk ? pilotAddressOf(host) : null;
    this.pilotWindow.follow(address, host === null ? "" : WORDS.pilotPage.windowTitle(host), () => this.terminalPlaceNow());
  }

  private terminalPlaceNow() {
    const s = this.stores, host = s?.shell.host ?? null;
    const size = viewportSize();
    const model = s === null ? null : pilotPageModel({ session: s.chat.of(host)?.session ?? null, live: liveStateOf(host), control: s.pilotPage.controlOf(host), issues: null });
    return terminalPlace({ width: this.width ?? size.width, height: this.height ?? size.height }, widthsFor(this.width ?? viewportWidth()), model?.restart === true);
  }

  /** The gestures of the page « Pilote »: the session's, and the window of the terminal. */
  private pilotActions(s: Stores, model: ReturnType<typeof pilotPageModel>): NonNullable<ShellView["pilot"]>["actions"] {
    const host = s.shell.host, session = s.pilotSession;
    const ask = (): void => { if (host !== null) session.ask(host, model.state === "working" || model.state === "blocked"); };
    return {
      confirming: session.confirmingFor(host), busy: session.busy, failed: session.failed,
      onSession: () => { if (host === null) return; if (model.button === "start") void session.start(host); else ask(); },
      onRestartNow: ask,
      onCut: (yes) => { if (yes && host !== null) void session.yes(host); else session.no(); },
      onOpenTerminal: () => { const address = pilotAddressOf(host); if (host !== null && address !== null) this.pilotWindow.show(address, WORDS.pilotPage.windowTitle(host), this.terminalPlaceNow()); },
    };
  }

  /** The Project page (the menu's « Projet », and « Revue »'s link to the project's settings, which this page now takes). */
  private openProjectPage = (): void => {
    const s = this.stores;
    if (s === null) return;
    s.hosts.close(); s.tickets.close(); s.briefs.close(); s.pilotPage.close(); s.ticket.close(); s.project.open();
  };

  /** The page « Hôtes » (the rail's button, also from the page « Pilote »): the other pages close, the host shown stays the one on the rail. */
  private openHostsPage = (): void => {
    const s = this.stores;
    if (s === null) return;
    s.pilotPage.close(); s.pilotSession.leave(); this.pilotWindow.leave();
    s.briefPage.close(); s.tickets.close(); s.briefs.close(); s.team.close(); s.project.close(); s.ticket.close(); s.notebook.close(); s.hosts.open();
  };

  private hostsView(model: Extract<ReturnType<typeof pageModel>, { state: "hosts" }>["model"], s: Stores): HostsView {
    return { model, widths: widthsFor(this.width ?? viewportWidth()), terminalFailed: s.decide.failed !== null && HOST_KINDS.includes(s.decide.failed as DeliveryKind),
      terminalUnknown: s.decide.unknown !== null && HOST_KINDS.includes(s.decide.unknown as DeliveryKind),
      handlers: hostsHandlers(s, this.openProjectPage) };
  }

  /** A gesture of the Project page: those that open the terminal run `forge project` (the engine's argv, checked again by the store); « Voir la sortie » reads here. */
  private onProjectGesture = (gesture: ProjectGesture): void => {
    const s = this.stores;
    if (s === null) return;
    projectHandlers(s.project, this.openProjectTerminal).onGesture(gesture);
  };

  private openProjectTerminal = (): void => {
    const s = this.stores, host = s?.shell.host ?? null;
    const command = s?.project.model().command;
    if (s === undefined || s === null || host === null || command === null || command === undefined) return;
    void s.decide.open("project", host, "", host, command, WORDS.projectPage.terminalTitle(host));
  };

  private projectView(model: Extract<ReturnType<typeof pageModel>, { state: "project" }>["model"], s: Stores): ProjectView {
    return { model, widths: widthsFor(this.width ?? viewportWidth()), terminalFailed: s.decide.failed === "project", terminalUnknown: s.decide.unknown === "project",
      ciField: this.ciField, handlers: projectHandlers(s.project, this.openProjectTerminal) };
  }

  /** A page of the old console, on the host shown here; with no host to show, the old console opens as it was (never a guessed host). */
  private toOldPage = (page: OldPage): void => {
    const host = this.stores?.shell.host ?? null;
    this.pilotWindow.leave();
    if (host === null) return switchToOld();
    switchToOld({ host, page });
  };

  /** A gesture of a ticket's page: the old console takes what this page does not take over (the target is a closed value: host alias and ticket key). */
  private inOld = (): void => {
    const o = this.stores?.ticket.open;
    if (o !== undefined && o !== null) switchToOld({ host: o.host, ticket: o.key });
  };

  private onPlusKey = (keystroke: string): void => {
    const t = this.stores?.ticket;
    if (t === undefined) return;
    const result = listKey(keystroke, t.plusIndex, t.entries().length);
    t.plusIndex = result.index;
    if (result.action === "close") t.closeMenus();
    if (result.action === "choose") { const entry = t.entries()[t.plusIndex]; t.closeMenus(); if (entry !== undefined) t.choose(entry.kind); }
    this.cx?.notify();
  };

  /** The « ⋯ » menu of a sub-task, the same on its card and on its line: « Annuler la sous-tâche » opens the panel that asks first and sends nothing. */
  private subtaskMenu(t: TicketStore): SubtaskMenu {
    return {
      openId: t.subtaskMenu?.id ?? null, index: t.subtaskMenu?.index ?? 0, focus: this.menuFocus, busy: t.busy !== null,
      onToggle: (id) => { t.toggleSubtaskMenu(id); this.menuFocus?.focus(); }, onClose: () => { t.closeMenus(); this.cx?.notify(); },
      onChoose: (id) => t.askCancelSubtask(id),
      onKey: (keystroke) => {
        const open = t.subtaskMenu;
        if (open === null) return;
        const result = listKey(keystroke, open.index, 1);
        open.index = result.index;
        if (result.action === "close") t.closeMenus();
        if (result.action === "choose") t.askCancelSubtask(open.id);
        this.cx?.notify();
      },
    };
  }

  private onPriorityKey = (keystroke: string): void => {
    const t = this.stores?.ticket;
    if (t === undefined) return;
    const result = listKey(keystroke, t.priorityIndex, 5);
    t.priorityIndex = result.index;
    if (result.action === "close") t.closeMenus();
    if (result.action === "choose") void t.setPriority(t.priorityIndex);
    this.cx?.notify();
  };

  /** The Pilot's panel is open on a page that has one (`ticket.pilot.open`): the page then has the window's width less the panel's, when the panel is beside it. */
  private panelOpen(): boolean { return this.stores?.ticket.pilot.open === true; }

  /** The widths of a page that can carry the panel: its choices are made on the width it has left. */
  private pageWidths(s: Stores): ShellWidths { return widthsFor(this.width ?? viewportWidth(), s.ticket.pilot.open); }

  private onResize = (size: { width: number; height: number }): void => {
    this.height = size.height;
    if (widthsKey(size.width, this.panelOpen()) === widthsKey(this.width ?? viewportWidth(), this.panelOpen())) { this.width = size.width; return; }
    this.width = size.width;
    this.cx?.notify();
  };

  /** A gesture of a row: start and resume go through the store; the others open the page of the ticket on the tab where they are done; only « Voir tourner » and the Pilot go to the old console. */
  private onGesture = (row: YouRow, gesture: Gesture): void => {
    const s = this.stores;
    if (s === null) return;
    if (gesture.where === "here") { if (gesture.kind === "start" || gesture.kind === "resume") void s.you.gesture(row, gesture.kind); return; }
    if (gesture.where === "old-pilot") return this.toOldPage("pilot");
    // The page of the ticket, on the tab the table of `you/gestures.ts` names; the old console only for what the page cannot do (« Voir tourner »).
    if (gesture.where === "ticket") return s.ticket.openTicket(row.host, row.key, gesture.tab);
    const target = { host: row.host, ticket: row.key };
    if (parseOldTarget(target) === null) return s.you.notice("gesture", WORDS.gesture.findInOld(row.key), "info");
    switchToOld(target);
  };

  /** `slot`: the field the text was typed in: the one of « À vous », or the Pilot's panel of a ticket's page. The guards are the same writer's. */
  private sendToPilot = (consent: boolean, slot: string = "you"): void => {
    const s = this.stores;
    // The panel of a ticket's page talks to the open ticket's host, whatever host the rail shows; the field of « À vous » to the rail's.
    const host = slot === PANEL_SLOT ? panelHost(s?.ticket.open ?? null, s?.shell.host ?? null) : (s?.shell.host ?? null);
    if (s === null || host === null) return;
    const field = slot === PANEL_SLOT ? this.pilotPanelField : this.pilotField;
    const typed = consent ? s.pilot.consent?.text ?? "" : field?.value() ?? "";
    void s.pilot.send(host, typed, consent, slot).then((result) => {
      if (result.kind === "empty" || result.kind === "busy") return;
      if (slot === PANEL_SLOT) void s.chat.read(host);
      if (result.kind === "sent" || (result.kind === "settled" && result.clear)) field?.set_value("");
      s.you.notice(PILOT_NOTICE, result.text, result.kind === "sent" || result.kind === "settled" ? "info" : "warning");
    });
  };

  /** A gesture of the block at the head of « Suivi »: what is done here goes through the stores; reading and talking only move the page. */
  private onHeadGesture = (gesture: HeadGesture, page: ReturnType<typeof ticketPageModel>): void => {
    const s = this.stores;
    if (s === null) return;
    const { ticket: t, follow: f } = s;
    switch (gesture.id) {
      case "answer": { const q = page.follow.head?.question; if (q) void this.answers?.send(q); return; }
      case "talk": return this.openPilotOn(t, s.chat);
      case "read": if (gesture.tab !== undefined) t.setTab(gesture.tab); return;
      case "approve": if (gesture.file !== undefined && gesture.revision !== undefined) void f.approve(gesture.file, gesture.revision); return;
      case "change": return t.choose("change", gesture.file);
      case "start": void f.start(); return;
      case "resume": return t.choose("resume");
      case "retry": void f.retry(); return;
      case "withdraw": return t.choose("withdraw");
      case "brief": return t.choose("brief");
    }
  };

  /** The button of approval in two parts, the same on « Suivi », « Spec » and « Plan »: the plan's « Approuver et donner le départ », the spec's menu « sans moi ». */
  private chainBinding(t: TicketStore, f: FollowStore): ChainBinding {
    const c = this.stores!.chain;
    const run = (file: "spec" | "split", revision: number, id: string): void => { if (id === "auto") void c.approveAuto(revision); else if (id === "only") void c.approveOnly(file, revision); };
    return {
      open: c.menuOpen && c.menuAt === "" && t.busy === null, index: c.menuIndex, focus: this.menuFocus, line: c.line(),
      onMain: (file, revision) => { if (file === "split") void c.approveAndStart(revision); else void c.approveOnly(file, revision); },
      onArrow: () => { c.toggleMenu(); this.menuFocus?.focus(); }, onClose: () => c.closeMenu(),
      onChoose: (file, revision, id) => { c.closeMenu(); run(file, revision, id); },
      onKey: (file, revision, keystroke) => { const entry = c.key(keystroke, c.entries(file)); if (entry !== null) run(file, revision, entry.id); },
    };
  }

  /** The main button of the header (T-226.3): « Répondre » and « Relire » open their tab, the approvals go through the chain store with the version drawn. */
  private mainBinding(t: TicketStore): MainBinding {
    const c = this.stores!.chain;
    return {
      menuOpen: c.menuOpen && c.menuAt === "header" && t.busy === null, index: c.menuIndex, focus: this.menuFocus,
      onMain: (g) => { c.closeMenu(); if (g.id === "approve") void c.run(g, "main"); else t.setTab(g.tab); },
      onArrow: () => { c.toggleMenu("header"); this.menuFocus?.focus(); }, onClose: () => c.closeMenu(),
      onChoose: (offer, id) => { c.closeMenu(); void c.run(offer, id); },
      onKey: (offer, keystroke) => { const entry = c.key(keystroke, offer.entries); if (entry !== null) void c.run(offer, entry.id as "launch" | "change"); },
    };
  }

  /** « En parler au Pilote »: the panel opens on this ticket and the conversation is read. */
  private openPilotOn(t: TicketStore, chat: PilotChat): void {
    t.setPilot(true, t.open?.key ?? null);
    this.readChat(chat);
  }

  /** The Pilot's conversation of the open ticket's host (the rail's host when no ticket is open). */
  private readChat(chat: PilotChat): void { const host = panelHost(this.stores?.ticket.open ?? null, this.stores?.shell.host ?? null); if (host !== null) void chat.read(host); }

  /** The page of the open ticket: the model's data and the handlers that send a click or a key to the ticket's store. */
  private ticketView(page: ReturnType<typeof ticketPageModel>, t: TicketStore, f: FollowStore, docs: DocStore, chat: PilotChat, qa: QaStore, review: ReviewStore, decide: DecideStore): TicketView {
    const field = page.panel?.kind === "cancel-subtask" ? this.reasonField : this.panelField;
    const doc = page.doc;
    const file = page.tab === "spec" ? "spec" : "split";
    const headQuestion = page.follow.head?.question ?? null;
    if (doc?.wants != null) void docs.ensure(file, doc.wants);
    const chain = this.chainBinding(t, f);
    return {
      pilotField: this.pilotPanelField,
      pilotPanel: {
        onClose: () => t.setPilot(false, null), onSend: () => this.sendToPilot(false, PANEL_SLOT), onConsent: () => this.sendToPilot(true, PANEL_SLOT),
        onKeep: () => { this.stores?.pilot.keep(); this.cx?.notify(); }, onTicket: (key) => { const o = t.open; if (o !== null) t.openTicket(o.host, key); }, onTerminal: () => { if (this.stores !== null) this.openPilotPage(this.stores); },
      },
      qa: { onTest: (ticket, dossier, index) => qa.toggle(ticket, dossier, index), onProposal: (id) => qa.togglePr(id), onTour: () => t.setTab("review"),
        onCapture: (ticket, id, mockup) => { qa.openCapture(ticket, id, mockup); this.menuFocus?.focus(); }, onCaptureClose: () => qa.closeCapture() },
      review: this.reviewHandlers(page, t, chat, review, decide),
      reviewExtras: { filterField: this.filterField, confirming: decide.confirming === `${t.open?.host}/${t.open?.key}`, failed: decide.failed !== null, unknown: decide.unknown !== null },
      doc: {
        onVersion: (n) => void docs.select(file, n), chain, onBanner: (offer, id) => { this.stores?.chain.closeMenu(); void this.stores?.chain.run(offer, id); },
        onGesture: (g) => {
          if (g.id === "approve" && g.file !== undefined && g.revision !== undefined) void f.approve(g.file, g.revision);
          else if (g.id === "start") void f.start();
          else if (g.id === "change") t.choose("change", g.file);
          else if (g.id === "talk") this.openPilotOn(t, chat);
        },
      },
      questions: {
        field: (q) => this.answers?.field(q), order: (qs) => this.answers!.order(qs),
        picked: (q) => this.answers?.picked(q) ?? "other", onPick: (q, which) => { this.answers?.pick(q, which); this.cx?.notify(); },
        onSend: (q) => void this.answers?.sendPicked(q), answeredOpen: () => this.answers?.answeredOpen() ?? false, onToggleAnswered: () => { this.answers?.toggleAnswered(); this.cx?.notify(); },
      },
      page, widths: widthsFor(this.width ?? viewportWidth(), page.pilot.open), panelField: field, menuFocus: this.menuFocus,
      // « Retour » says the page the ticket was opened from (the page of a brief, « Tickets », « Briefs », else « À vous »).
      back: this.stores?.briefPage.open != null ? WORDS.briefs.page.back : this.stores?.tickets.active ? WORDS.menu.tickets : this.stores?.briefs.active ? WORDS.briefs.page.back : WORDS.ticket.back,
      follow: {
        now: Date.now(), answerField: headQuestion === null ? null : this.answers?.field(headQuestion) ?? null, commentField: this.commentField,
        head: { chain, onGesture: (g) => this.onHeadGesture(g, page), onChoice: (text) => { if (headQuestion !== null) this.answers?.choose(headQuestion, text); } }, stack: { onOpenUrl: (url) => this.cx?.open_url(url) },
        subtasks: { onReport: (id) => f.toggleReport(id), menu: this.subtaskMenu(t), reportOpen: (id) => f.reportOpen(id) },
        plan: { onReport: (id) => { f.openReport(id); t.setTab("development"); }, menu: this.subtaskMenu(t) },
        waits: { onStop: (key) => t.askUnwait(key), onAdd: () => t.choose("wait"), onChain: (on) => t.askChain(on) },
        onComment: () => void f.comment(this.commentField?.value() ?? "").then((done) => { if (done) this.commentField?.set_value(""); }),
      },
      header: {
        main: this.mainBinding(t),
        onPriority: () => { this.stores?.chain.closeMenu(); t.togglePriority(page.header?.priority ?? null); this.menuFocus?.focus(); },
        onPilot: () => { t.togglePilot(); if (t.pilot.open) this.readChat(chat); }, onPlus: () => { t.togglePlus(); this.menuFocus?.focus(); },
        onWatch: this.inOld, onFixes: () => { t.askFixes(); this.readChat(chat); }, onOldConsole: this.inOld, onBack: () => { this.stores?.chain.closeMenu(); t.close(); },
      },
      panel: {
        onYes: () => void t.yes(field?.value() ?? "").then(() => { field?.set_value(""); }), onNo: () => { t.no(); field?.set_value(""); },
        onPick: (id) => t.pick(id),
      },
      tabsScroll: { handle: this.tabsScroll, scroll: this.tabsReveal },
      onTab: (tab) => { this.stores?.chain.closeMenu(); qa.closeCapture(); t.setTab(tab); },
      onPlusChoose: (id) => { const entry = t.entries().find((e) => e.kind === id); t.closeMenus(); if (entry !== undefined) t.choose(entry.kind); },
      onPlusClose: () => { t.closeMenus(); this.cx?.notify(); }, onPlusKey: this.onPlusKey,
      onPriorityChoose: (id) => void t.setPriority(Number(id)), onPriorityClose: () => { t.closeMenus(); this.cx?.notify(); }, onPriorityKey: this.onPriorityKey,
    };
  }

  /** A key in an open list of the page « Tickets » (sort, brief): the cursor moves, Enter chooses, Escape closes. */
  private onTicketsKey = (keystroke: string): void => {
    const t = this.stores?.tickets;
    if (t === undefined || t.menu === null) return;
    const model = t.model(Date.now());
    const result = listKey(keystroke, t.menuIndex, t.menu === "sort" ? SORTS.length : model.briefs.length + 1);
    t.menuIndex = result.index;
    if (result.action === "close") t.closeMenu();
    if (result.action === "choose") {
      if (t.menu === "sort") t.setSort(SORTS[t.menuIndex]!);
      else t.setBrief(t.menuIndex === 0 ? null : model.briefs[t.menuIndex - 1] ?? null);
    }
    this.cx?.notify();
  };

  /** The keys of the sort menu of the page « Briefs »: the cursor, Enter chooses, Escape closes. */
  private onBriefsKey = (keystroke: string): void => {
    const b = this.stores?.briefs;
    if (b === undefined || !b.menu) return;
    const result = listKey(keystroke, b.menuIndex, BRIEF_SORTS.length);
    b.menuIndex = result.index;
    if (result.action === "close") b.closeMenu();
    if (result.action === "choose") b.setSort(BRIEF_SORTS[b.menuIndex]!);
    this.cx?.notify();
  };

  /** « Créer le ticket »: the typed title and need go to the store, which bounds them and sends them; the fields are emptied once the ticket is created. */
  private createTicket(): void {
    const n = this.stores?.newTicket;
    if (n === undefined) return;
    void n.submit(this.newTitleField?.value() ?? "", this.newNeedField?.value() ?? "").then((created) => {
      if (created) { this.newTitleField?.set_value(""); this.newNeedField?.set_value(""); }
    });
  }

  private cancelNewTicket(): void {
    if (this.stores?.newTicket.close()) { this.newTitleField?.set_value(""); this.newNeedField?.set_value(""); }
  }

  /** The page « Tickets »: the model's data and the handlers that send a click to its store (a row opens the ticket's page, from which « Retour » comes back here). */
  private ticketsView(model: Extract<ReturnType<typeof pageModel>, { state: "tickets" }>["model"], s: Stores): TicketsView {
    const t = s.tickets, host = s.shell.host;
    const open = (kind: MenuKind): void => {
      const lines = kind === "sort" ? SORTS.length : model.briefs.length + 1;
      const current = kind === "sort" ? SORTS.indexOf(model.view.sort) : model.view.brief === null ? 0 : model.briefs.indexOf(model.view.brief) + 1;
      t.toggleMenu(kind, lines, current);
      this.menuFocus?.focus();
    };
    const pilotOpen = s.ticket.pilot.open;
    return {
      model, widths: this.pageWidths(s), menu: { open: t.menu, index: t.menuIndex, focus: this.menuFocus },
      handlers: {
        onOpen: (row) => s.ticket.openTicket(row.host, row.key), onFilter: (id) => t.setFilter(id), onSort: (id) => t.setSort(id), onBrief: (name) => t.setBrief(name),
        onMore: () => t.showMore(), onClearFilter: () => t.clearFilter(), onClearSearch: () => { this.searchField?.set_value(""); t.clearSearch(); }, onNew: () => s.newTicket.open(),
        onPilot: () => { s.ticket.togglePilot(); if (s.ticket.pilot.open) this.readChat(s.chat); },
        onMenu: open, onMenuClose: () => t.closeMenu(), onMenuKey: this.onTicketsKey,
      },
      search: { field: this.searchField, error: t.searchError },
      form: { state: s.newTicket.state, titleField: this.newTitleField, needField: this.newNeedField, onCreate: () => this.createTicket(), onCancel: () => this.cancelNewTicket() },
      pilot: !pilotOpen ? null : {
        model: pilotPanelModel(null, s.chat.of(panelHost(null, host)), s.chat.failed, s.pilot.consent !== null && s.pilot.consent.host === host && s.pilot.consent.slot === PANEL_SLOT, s.pilot.sending, this.knownTickets(s, host)),
        field: this.pilotPanelField,
        handlers: { onClose: () => s.ticket.setPilot(false, null), onSend: () => this.sendToPilot(false, PANEL_SLOT), onConsent: () => this.sendToPilot(true, PANEL_SLOT), onKeep: () => { s.pilot.keep(); this.cx?.notify(); }, onTicket: (key) => { if (host !== null) s.ticket.openTicket(host, key); }, onTerminal: () => this.openPilotPage(s) },
      },
    };
  }

  /** The page « Briefs »: the model's data and the handlers that send a click to its store. « Déposer la sélection » and the « Envoyer » of a line send a brief (`BriefsStore.sendSelection`). */
  private briefsView(model: Extract<ReturnType<typeof pageModel>, { state: "briefs" }>["model"], s: Stores): BriefsView {
    const b = s.briefs, host = s.shell.host;
    const pilotOpen = s.ticket.pilot.open;
    return {
      model, widths: this.pageWidths(s), rereading: b.rereading, change: b.change,
      handlers: {
        onToggle: (name) => b.toggle(name), onToggleAllNew: () => b.toggleAllNew(), onChange: (name) => void b.showChange(name), onReread: () => b.reread(), onSend: () => void b.sendSelection(), onSendOne: (name) => void b.sendSelection(name),
        onTab: (id) => b.setTab(id), onSort: (next) => b.setSort(next), onClearSearch: () => { this.briefsSearchField?.set_value(""); b.clearSearch(); },
        onSortMenu: () => { b.toggleMenu(); this.menuFocus?.focus(); }, onSortClose: () => b.closeMenu(), onSortKey: this.onBriefsKey,
        onOpenTicket: (key) => { if (host !== null) s.ticket.openTicket(host, key); },
        onPilot: () => { s.ticket.togglePilot(); if (s.ticket.pilot.open) this.readChat(s.chat); },
        onOpenBrief: (row) => { if (host !== null) s.briefPage.openBrief(host, row.set, row.name); },
      },
      search: { field: this.briefsSearchField, error: b.searchError }, menu: { open: b.menu, index: b.menuIndex, focus: this.menuFocus },
      pilot: !pilotOpen ? null : {
        model: pilotPanelModel(null, s.chat.of(panelHost(null, host)), s.chat.failed, s.pilot.consent !== null && s.pilot.consent.host === host && s.pilot.consent.slot === PANEL_SLOT, s.pilot.sending, this.knownTickets(s, host)),
        field: this.pilotPanelField,
        handlers: { onClose: () => s.ticket.setPilot(false, null), onSend: () => this.sendToPilot(false, PANEL_SLOT), onConsent: () => this.sendToPilot(true, PANEL_SLOT), onKeep: () => { s.pilot.keep(); this.cx?.notify(); }, onTicket: (key) => { if (host !== null) s.ticket.openTicket(host, key); }, onTerminal: () => this.toOldPage("pilot") },
      },
    };
  }

  /** The page of a deposited brief: the model's data and the handlers that send a click to its stores. */
  private briefPageView(model: BriefPageView["model"], s: Stores): BriefPageView {
    const b = s.briefPage, host = s.shell.host;
    const pilotOpen = s.ticket.pilot.open;
    const files = model.state === "ready" ? model.files : null;
    const key = (keystroke: string): void => {
      const lines = b.fileMenu ? files?.list.length ?? 0 : model.state === "ready" && model.removable ? 1 : 0;
      const result = listKey(keystroke, b.menuIndex, lines);
      b.menuIndex = result.index;
      if (result.action === "close") b.closeMenus();
      if (result.action === "choose") {
        if (b.fileMenu) { const f = files?.list[b.menuIndex]; if (f !== undefined) b.chooseFile(f.path); } else { b.closeMenus(); b.askRemove(); }
      }
      this.cx?.notify();
    };
    return {
      model, widths: this.pageWidths(s), change: s.briefs.change !== null && b.open !== null && s.briefs.change.name === b.open.entry ? s.briefs.change : null, pilotOpen,
      menu: { file: b.fileMenu, plus: b.plusMenu, index: b.menuIndex, focus: this.menuFocus }, noteField: this.briefNoteField,
      handlers: {
        onOpenTicket: (ticketKey) => { if (b.open !== null) s.ticket.openTicket(b.open.host, ticketKey); }, onPrepare: () => void b.prepareNext(), onOption: (option, on) => b.askOption(option, on),
        onChange: () => { if (b.open !== null) void s.briefs.showChange(b.open.entry); }, onToggleCard: (id) => b.toggleCard(id),
        onCreate: () => void b.requestTickets(), onWithdraw: () => void b.withdraw(), onTick: (option) => b.tickOption(option),
        onOpenPilot: () => { s.ticket.setPilot(true, null); this.readChat(s.chat); },
        onFileMenu: () => { b.toggleFileMenu(files?.index ?? 0); this.menuFocus?.focus(); }, onFileChoose: (path) => b.chooseFile(path), onFileClose: () => { b.closeMenus(); this.cx?.notify(); }, onFileKey: key,
        onYes: () => void b.accept(), onNo: () => b.decline(), onPick: () => {},
        onOpenCiting: (set, name) => { if (host !== null) b.openBrief(host, set, name); },
        onBack: () => b.close(), onPilot: () => { s.ticket.togglePilot(); if (s.ticket.pilot.open) this.readChat(s.chat); },
        onPlus: () => { b.togglePlus(); this.menuFocus?.focus(); }, onPlusChoose: (id) => { b.closeMenus(); if (id === "remove") b.askRemove(); },
        onPlusClose: () => { b.closeMenus(); this.cx?.notify(); }, onPlusKey: key,
      },
      pilot: !pilotOpen ? null : {
        model: pilotPanelModel(null, s.chat.of(panelHost(null, host)), s.chat.failed, s.pilot.consent !== null && s.pilot.consent.host === host && s.pilot.consent.slot === PANEL_SLOT, s.pilot.sending, this.knownTickets(s, host)),
        field: this.pilotPanelField,
        handlers: { onClose: () => s.ticket.setPilot(false, null), onSend: () => this.sendToPilot(false, PANEL_SLOT), onConsent: () => this.sendToPilot(true, PANEL_SLOT), onKeep: () => { s.pilot.keep(); this.cx?.notify(); }, onTicket: (key) => { if (host !== null) s.ticket.openTicket(host, key); }, onTerminal: () => this.toOldPage("pilot") },
      },
    };
  }

  /** « Revue »: the clicks of the row of steps, the code and the foot, by the id the store keeps the ticket under (`host/key`). */
  private reviewHandlers(page: ReturnType<typeof ticketPageModel>, t: TicketStore, chat: PilotChat, review: ReviewStore, decide: DecideStore): TicketView["review"] {
    const o = t.open, id = o === null ? "" : `${o.host}/${o.key}`;
    const m = page.review, total = m?.pills.length ?? 0, now = m?.current ?? 0;
    return {
      onStep: (i) => review.goTo(id, i, total), onSlide: (first) => review.slideTo(id, first),
      onFile: (key, open) => review.toggleFile(id, key, open), onMore: (key) => review.moreLines(id, key),
      onBanner: () => review.toggleBanner(), onMode: (mode) => review.setMode(mode), onReadHere: () => review.acceptMoved(id), onProject: this.openProjectPage,
      // The only two things that fetch again: this click and the opening of the tab. « Rouvrir » is the Hosts page's gesture; it fetches nothing.
      onRetry: () => { if (o !== null && m !== null) review.refetch(o.host, id, o.key, m.repositories); },
      onReopen: () => { if (o !== null) void this.stores?.hosts.gestures.reopen(o.host); },
      onPrev: () => review.goTo(id, now - 1, total),
      onMark: () => { if (m?.commit != null) { review.markSeen(id, m.commit, now); review.goTo(id, now + 1, total); } },
      onFixes: () => { t.askFixes(); this.readChat(chat); }, fixes: page.header?.buttons.includes("fixes") === true,
      onKind: (kind) => review.setKind(id, kind), onPickFile: (subtask, path) => review.selectFile(id, subtask, path),
      onShip: () => this.openTerminal("ship", decide, page.decide.ship),
      onRelaunch: () => this.openTerminal("relaunch", decide, page.decide.relaunch),
      // « Accepter malgré le refus » asks first, here, naming the defects; only the yes opens the terminal, where the human is asked again.
      onAccept: () => decide.askAccept(id),
      onAcceptYes: () => this.openTerminal("accept", decide, page.decide.accept?.argv ?? null),
      onAcceptNo: () => decide.refuseAccept(),
    };
  }

  /** A decision gesture: a terminal on the command the engine gave, for the ticket and the host that are open (the store checks the command again). */
  private openTerminal(kind: "ship" | "accept" | "relaunch", decide: DecideStore, argv: string[] | null): void {
    const o = this.stores?.ticket.open;
    if (o === undefined || o === null || argv === null) return;
    void decide.open(kind, `${o.host}/${o.key}`, o.key, o.host, argv, WORDS.review.terminalTitle(kind, o.key, o.host));
  }

  /** What the engine must be asked for the tab shown: the branches fetched when the tab opens, the step's readings; leaving the tab lets the next opening fetch again. */
  private driveReview(page: ReturnType<typeof ticketPageModel>, t: TicketStore, review: ReviewStore): void {
    const o = t.open;
    if (o === null) return;
    const id = `${o.host}/${o.key}`;
    if (page.review === null) return review.leave(id);
    if (page.review.wants.fetch !== null) review.bringBranches(o.host, id, o.key, page.review.wants.fetch);
    if (page.review.wants.reads.length > 0) review.want(o.host, id, o.key, page.review.wants.reads);
  }

  render() {
    if (this.part !== "page") return pilotPart(this.part, readSnapshot(shared(PILOT_PART)), this.sendIntent, Date.now());
    const s = this.stores;
    if (s === null) return div(); // `herdr-app check` draws once with no init(): nothing to show yet
    const now = Date.now();
    const { shell: store, you, pilot, brief, ticket } = s;
    const zonesKey = ticket.open === null ? null : `${ticket.open.host}\u0000${ticket.open.key}`;
    if (zonesKey !== this.zonesOf) {
      this.zonesOf = zonesKey;
      for (const f of [this.commentField, this.panelField, this.reasonField]) f?.set_value("");
      // The filter of « Fichiers » is kept by ticket: the field shows the one of the ticket now open.
      this.filterField?.set_value(ticket.open === null ? "" : s.review.filter(`${ticket.open.host}/${ticket.open.key}`));
      s.decide.leave();
    }
    const host = store.host;
    // The CI field shows what was read when the edit opened, once: a refresh never puts the text back, and typing is never overwritten.
    const editing = s.project.edits.edits().ci?.repository ?? null;
    if (editing !== this.ciFieldFor) { this.ciFieldFor = editing; this.ciField?.set_value(s.project.edits.edits().ci?.text ?? ""); }
    const width = this.width ?? viewportWidth();
    const bp = s.briefPage;
    // The word's field follows the store only when the store emptied it (the request left, another brief opened): typing is never overwritten.
    if (bp.note === "" && (this.briefNoteField?.value() ?? "") !== "") this.briefNoteField?.set_value("");
    const briefModel = bp.open === null ? null : briefPageModel({ page: bp.loaded, shown: bp.shown, read: bp.shown === null ? undefined : bp.fileRead(bp.shown), card: bp.card, busy: bp.busy, confirm: bp.confirm, said: bp.said, refusal: bp.refusal, now, draft: { note: bp.note, ticked: bp.ticked, sent: bp.sent, posed: bp.posed, auto: bp.autoCard },
      citedBy: bp.open === null ? [] : s.briefs.citingBriefs(bp.open.set, bp.open.entry) });
    bp.shownCard = briefModel !== null && briefModel.state === "ready" ? briefModel.card : null;
    const listed0 = pageModel(store, you, ticket, s.tickets, now, s.briefs, s.pilotPage.active, briefModel, s.project, s.team, s.notebook, s.hosts);
    const listed = listed0.state === "tickets" ? listed0.model : undefined;
    const briefsListed = listed0.state === "briefs" ? listed0.model : undefined;
    const ticketPage = ticket.open === null ? null : ticketPageModel(ticket, now, {
      reads: s.docs, qa: s.qa, review: s.review, width, conversation: s.chat.of(panelHost(ticket.open, host)), chatFailed: s.chat.failed,
      consent: pilot.consent !== null && pilot.consent.host === (panelHost(ticket.open, host)) && pilot.consent.slot === PANEL_SLOT, sending: pilot.sending,
    });
    if (ticketPage !== null) this.driveReview(ticketPage, ticket, s.review);
    const pilotModel = listed0.state !== "pilot" ? null : this.pilotModelOf(s, host);
    const pilotExists = pilotModel !== null && pilotModel.state !== "none" && pilotModel.state !== "reading";
    return shell({
      widths: widthsFor(this.width ?? viewportWidth(), listed0.state === "tickets" || listed0.state === "briefs" || listed0.state === "brief" || ticketPage !== null ? s.ticket.pilot.open : false),
      rail: railModel(store),
      menu: menuModel(store, ticket.open !== null ? "ticket" : s.tickets.active ? "tickets" : s.briefs.active ? "briefs" : s.hosts.active ? "hosts" : s.project.active ? "project" : s.team.active ? "team" : s.notebook.active ? "notebook" : s.pilotPage.active ? "pilot" : "you", ticket.lastOf(host)),
      header: headerModel(store, now, listed, briefsListed, listed0.state === "project" ? { line: s.project.summary(), failed: listed0.model.phase === "failed" } : undefined, listed0.state === "team" ? listed0.model : undefined, listed0.state === "notebook" ? listed0.model : undefined, listed0.state === "hosts" ? { line: listed0.model.summary } : undefined),
      page: listed0,
      tickets: listed === undefined ? null : this.ticketsView(listed, s),
      briefs: briefsListed === undefined ? null : this.briefsView(briefsListed, s),
      project: listed0.state === "project" ? this.projectView(listed0.model, s) : null,
      hosts: listed0.state === "hosts" ? this.hostsView(listed0.model, s) : null,
      onProjectTerminal: this.openProjectTerminal,
      team: listed0.state !== "team" ? null : { model: listed0.model, queue: queueListModel(store, s.team, now), deps: depsViewModel(store, s.team, now), choice: s.team.view, widths: widthsFor(width), now, onOpen: (key) => { if (host !== null) ticket.openTicket(host, key); },
        onChoice: (choice) => s.team.setView(choice), depsHandlers: { onHover: (key, on) => s.team.hover(key, on), onToggle: (band) => s.team.toggleBand(band) } },
      pilot: pilotModel === null ? null : { sideBeside: widthsFor(width).sideBeside, now, columnOpen: s.pilotPage.columnOpen, layoutRefused: this.layoutDriver.mode.refused, onOpenTicket: (key) => { if (host !== null) { this.pilotWindow.leave(); ticket.openTicket(host, key); } }, onToggleColumn: () => s.pilotPage.toggleColumn(), actions: this.pilotActions(s, pilotModel), session: sessionColumn(s.pilotPage.controlOf(host), s.pilotPage.runningOf(host), pilotExists, now), model: pilotModel },
      notebook: listed0.state !== "notebook" ? null : { model: listed0.model, said: s.notebook.said ?? s.notebook.searchError, field: this.notebookField, loadingMore: s.notebook.loadingMore, widths: widthsFor(width), handlers: {
        onTab: (id) => s.notebook.setTab(id), onKind: (k) => s.notebook.setKind(k), onImportance: (i) => s.notebook.setImportance(i), onSort: (v) => s.notebook.setSort(v),
        onClearSearch: () => { this.notebookField?.set_value(""); s.notebook.clearSearch(); }, onMore: () => void s.notebook.loadMore(),
        onConsolidate: () => void s.notebook.consolidate(), onTeam: () => { const e = menuModel(store, "notebook").entries.find((x) => x.key === "team"); if (e !== undefined) this.onMenu(e); },
        onToggle: (id) => s.notebook.toggleSubject(id), onShowAll: (id) => s.notebook.showAll(id), onTicket: (key) => { if (host !== null) { s.notebook.close(); ticket.openTicket(host, key); } },
      } },
      brief: listed0.state === "brief" ? this.briefPageView(listed0.model, s) : null,
      ticket: ticketPage === null ? null : this.ticketView(ticketPage, ticket, s.follow, s.docs, s.chat, s.qa, s.review, s.decide),
      you: {
        whileModel: whileModel(store, you),
        widths: widthsFor(this.width ?? viewportWidth()),
        rows: { onGesture: this.onGesture, onOpen: (row) => ticket.openTicket(row.host, row.key), busy: you.busy },
        column: {
          // « Carnet » opens its page here; the other entries of the column are unchanged.
          onOpen: (page) => { const entry = page === "notebook" ? menuModel(store, "you").entries.find((e) => e.key === "notebook") : undefined; if (entry !== undefined) this.onMenu(entry); else this.toOldPage(page); },
          pilotBox: {
            field: this.pilotField, sending: pilot.sending, consent: pilot.consent !== null && pilot.consent.host === host && pilot.consent.slot === "you",
            onSend: () => this.sendToPilot(false), onConsent: () => this.sendToPilot(true), onKeep: () => { pilot.keep(); this.cx?.notify(); },
            onFallback: () => this.toOldPage("pilot"),
          },
        },
        brief: { state: brief.state, field: this.nameField, onName: () => void brief.name(this.nameField?.value() ?? ""), onCancel: () => brief.cancelNaming() },
      },
      onBrief: () => void brief.start(host),
      briefBusy: brief.state.phase === "picking" || brief.state.phase === "sending",
      message: store.message,
      onChoose: (h) => { s.hosts.close(); store.choose(h); },
      onHosts: this.openHostsPage,
      onMenu: this.onMenu,
      onResize: this.onResize,
    });
  }
}
