// T-214.3, the card of the tickets of a brief without ticket, as data and as a state machine (rules 3 and 4): the state of the request (none, queued with a rank, running, done with no
// ticket, tickets made, host too old, unread), which buttons exist in each, the options ticked before the creation, the folded card that opens by itself, and the store: nothing leaves
// without the click, a second click sends nothing, the options are written only when touched, a refusal is said as it came.
import assert from "node:assert/strict";
import { test } from "node:test";
import { briefPageModel, type Draft, type Input, type ReadyModel } from "../console/screen-next/briefs/brief-page-model.ts";
import { BriefPageStore } from "../console/screen-next/store/brief-page-store.ts";
import { optionsCard, nextToPrepare, versionsCard, waitingForSpec } from "../../shared/src/console-engine/brief-page.ts";
import { arrived } from "../console/screen-next/state/loadable.ts";

const AT = "2026-12-29T10:00:00.000Z";
const NOW = Date.parse(AT) + 120_000;
const ticket = (key: string) => ({ key, title: `title ${key}`, status: "todo", options: [], preparing: null, canPrepare: false, version: 1, changingBrief: false, links: [], ticketStage: "request", problems: [] });
const pageOf = (tickets: any[], request: any, over: Record<string, unknown> = {}) => ({
  host: "a", set: "notes", entry: "d.md", kind: "file", title: "T", main: "d.md", version: 1, summary: {}, unread: 0, unreadTickets: 0, removable: true,
  files: [{ path: "d.md", shown: "d.md", bytes: 10, kind: "text" }],
  tickets, options: optionsCard(tickets as any), next: nextToPrepare(tickets as any), waiting: waitingForSpec(tickets as any), versions: versionsCard(1, tickets as any),
  support: { images: true, options: true, protocol: true }, request, ...over,
}) as any;
const asked = (view: object, supported = true) => ({ supported, view });
const NONE = asked({ state: "none" });
const QUEUED = asked({ state: "queued", at: AT, note: "Tranche ici", rank: 2, waits: "ticket", ticket: "T-210" });
const RUNNING = asked({ state: "running", at: AT, told: AT, note: "" });
const DONE = asked({ state: "done", at: AT, note: "" });
const draft = (over: Partial<Draft> = {}): Draft => ({ note: "", ticked: [], sent: false, posed: false, auto: false, ...over });
const model = (page: any, over: Partial<Input> = {}): ReadyModel => {
  const m = briefPageModel({ page: arrived(page), shown: "d.md", read: undefined, card: null, busy: null, confirm: null, said: null, refusal: null, now: NOW, ...over });
  assert.equal(m.state, "ready");
  return m as ReadyModel;
};
const kind = (m: ReadyModel) => m.tickets.request.kind;

test("the card of a brief without ticket in each state of the request, and the buttons each one has", () => {
  const idle = model(pageOf([], NONE)).tickets.request;
  assert.ok(idle.kind === "idle" && idle.create.enabled && !idle.create.busy && idle.earlier === null);
  // Queued: the rank, what she waits for, the word sent, « Retirer la demande »; no button to create.
  const queued = model(pageOf([], QUEUED)).tickets.request;
  assert.ok(queued.kind === "queued" && queued.title.includes("2") && queued.lines.some((l) => l.includes("T-210")) && queued.sentNote?.includes("Tranche ici") && queued.withdraw.busy === false);
  // Running: « Ouvrir le Pilote », since when; neither a button to create nor to withdraw.
  const running = model(pageOf([], RUNNING)).tickets.request;
  assert.ok(running.kind === "running" && running.lines.some((l) => l.includes("2 min")) && running.pilot.label !== "");
  assert.ok(!("create" in running) && !("withdraw" in running));
  // Done with no ticket: the button comes back, with the way to the Pilot's conversation.
  const done = model(pageOf([], DONE)).tickets.request;
  assert.ok(done.kind === "idle" && done.create.enabled && done.earlier?.pilot === true);
  // Tickets made: the list with the request that made them, the options told when written from here.
  const made = model(pageOf([ticket("T-211"), ticket("T-212")], DONE), { draft: draft({ posed: true }) });
  assert.ok(made.tickets.request.kind === "made" && made.tickets.request.lines.some((l) => l.length > 0));
  assert.deepEqual(made.tickets.rows.map((r) => r.key), ["T-211", "T-212"]);
  // Tickets and no request: the usual card.
  assert.equal(kind(model(pageOf([ticket("T-1")], NONE))), "none");
  // A host too old, a request or tickets that could not be read: no button.
  assert.equal(kind(model(pageOf([], asked({ state: "none" }, false)))), "outdated");
  assert.equal(kind(model(pageOf([], asked({ state: "unread" })))), "unread");
  assert.equal(kind(model(pageOf([], NONE, { unread: 2 }))), "unread");
});

test("the button keeps its place while the request is sent, and is off", () => {
  const sending = model(pageOf([], NONE), { busy: "request" }).tickets.request;
  assert.ok(sending.kind === "idle" && sending.create.busy && !sending.create.enabled);
  const withdrawing = model(pageOf([], QUEUED), { busy: "withdraw" }).tickets.request;
  assert.ok(withdrawing.kind === "queued" && withdrawing.withdraw.busy);
});

test("the options are ticked before the creation, locked once the request has left, and stay the CLI's words on an old host", () => {
  const before = model(pageOf([], NONE), { draft: draft({ ticked: ["launch"] }) });
  assert.ok(before.options.view.kind === "before" && before.options.view.enabled);
  assert.deepEqual(before.options.view.boxes.map((b) => [b.option, b.checked]), [["approve-spec", false], ["approve-plan", false], ["launch", true]]);
  for (const request of [QUEUED, RUNNING]) assert.ok((model(pageOf([], request), { draft: draft({ ticked: ["launch"] }) }).options.view as any).enabled === false);
  assert.equal((model(pageOf([], NONE), { busy: "request" }).options.view as any).enabled, false);
  assert.equal(model(pageOf([], asked({ state: "none" }, false))).options.view.kind, "empty");
  // With tickets the card is the tickets' own, as before.
  assert.equal(model(pageOf([ticket("T-1")], NONE)).options.view.kind, "ready");
});

test("the folded tickets card opens by itself at 960 px while the brief has no ticket, until the human picks a card", () => {
  assert.equal(model(pageOf([], NONE), { draft: draft({ auto: true }) }).card, "tickets");
  assert.equal(model(pageOf([], QUEUED), { draft: draft({ auto: true }) }).card, "tickets");
  assert.equal(model(pageOf([], NONE), { draft: draft({ auto: false }) }).card, null);
  assert.equal(model(pageOf([], NONE), { draft: draft({ auto: true }), card: "options" }).card, "options");
  assert.equal(model(pageOf([ticket("T-1")], NONE), { draft: draft({ auto: true }) }).card, null);
});

// ---- the store ----------------------------------------------------------------------------------------------------------------

function engine(request: () => any, tickets: () => any[] = () => [], answers: Record<string, (p: any) => unknown> = {}) {
  const calls: { action: string; payload: any }[] = [];
  const reply = async (action: string, payload: any) => {
    calls.push({ action, payload });
    if (action === "briefs.page") return { data: pageOf(tickets(), request()) };
    const make = answers[action];
    if (make === undefined) return { error: { code: "x", message: `no ${action}` } };
    const out = make(payload);
    return out instanceof Error ? { error: { code: (out as any).code ?? "refused", message: out.message } } : { data: out };
  };
  return { calls, read: reply, write: reply, writes: () => calls.filter((c) => c.action.startsWith("briefs.request") || c.action === "briefs.optionsSet") };
}
const store = (e: ReturnType<typeof engine>) => { let at = 0; return new BriefPageStore({ host: "a" } as any, e.read, e.write, () => (at += 100_000), () => {}, () => {}, () => {}); };

test("nothing is sent by opening, reading again, typing or ticking: only the click sends", async () => {
  const e = engine(() => NONE);
  const s = store(e);
  s.openBrief("a", "notes", "d.md");
  await s.refresh(true);
  s.setNote("un mot");
  s.tickOption("launch");
  s.tickOption("approve-spec");
  s.tickOption("approve-spec");
  await s.refresh(true);
  assert.deepEqual(s.ticked, ["launch"]);
  assert.deepEqual(e.writes(), []);
});

test("the click sends the word and the ticked options once; a second click while it is under way sends nothing", async () => {
  let request = NONE;
  const e = engine(() => request, () => [], { "briefs.requestTickets": () => { request = QUEUED; return { state: "queued", rank: 2 }; } });
  const s = store(e);
  s.openBrief("a", "notes", "d.md");
  await s.refresh(true);
  s.setNote("  un mot  ");
  s.tickOption("launch");
  const first = s.requestTickets();
  const second = s.requestTickets();
  await Promise.all([first, second]);
  assert.deepEqual(e.writes().map((c) => [c.action, c.payload]), [["briefs.requestTickets", { host: "a", set: "notes", entry: "d.md", note: "un mot", options: ["launch"] }]]);
  // The request is queued now: the button does not exist and a click sends nothing more.
  assert.equal(s.canRequest, false);
  await s.requestTickets();
  assert.equal(e.writes().length, 1);
  assert.deepEqual([s.sent, s.posed, s.note], [true, true, ""]);
});

test("the options are written only when the human touched a box (what a CLI deposit left is not erased)", async () => {
  const e = engine(() => NONE, () => [], { "briefs.requestTickets": () => ({ state: "queued", rank: 1 }) });
  const s = store(e);
  s.openBrief("a", "notes", "d.md");
  await s.refresh(true);
  await s.requestTickets();
  assert.deepEqual(e.writes().map((c) => c.payload), [{ host: "a", set: "notes", entry: "d.md" }]);
  // Ticked then cleared: the empty list is written, since the human touched the box.
  const f = engine(() => NONE, () => [], { "briefs.requestTickets": () => ({ state: "queued", rank: 1 }) });
  const t = store(f);
  t.openBrief("a", "notes", "d.md");
  await t.refresh(true);
  t.tickOption("launch"); t.tickOption("launch");
  await t.requestTickets();
  assert.deepEqual(f.writes().map((c) => c.payload.options), [[]]);
});

test("a refusal of the host is said as it came and nothing is marked sent; a queued request is withdrawn, a begun one says so", async () => {
  const e = engine(() => NONE, () => [], { "briefs.requestTickets": () => new Error("ce brief a déjà des tickets") });
  const s = store(e);
  s.openBrief("a", "notes", "d.md");
  await s.refresh(true);
  await s.requestTickets();
  assert.deepEqual([s.said?.lines.map((l) => l.text), s.sent], [["ce brief a déjà des tickets"], false]);
  // Withdraw: only from a queued request.
  let request = QUEUED;
  const w = engine(() => request, () => [], { "briefs.requestWithdraw": () => { request = NONE; return { withdrawn: true }; } });
  const t = store(w);
  t.openBrief("a", "notes", "d.md");
  await t.refresh(true);
  await t.withdraw();
  assert.deepEqual(w.writes().map((c) => c.action), ["briefs.requestWithdraw"]);
  assert.equal(t.canRequest, true);
  const running = engine(() => RUNNING);
  const u = store(running);
  u.openBrief("a", "notes", "d.md");
  await u.refresh(true);
  await u.withdraw();
  assert.deepEqual(running.writes(), []);
  const begun = engine(() => QUEUED, () => [], { "briefs.requestWithdraw": () => Object.assign(new Error("déjà commencée"), { code: "stale" }) });
  const v = store(begun);
  v.openBrief("a", "notes", "d.md");
  await v.refresh(true);
  await v.withdraw();
  assert.deepEqual(v.said?.lines.map((l) => l.text), ["déjà commencée"]);
});

test("a brief with tickets, a host too old or an unread request offers nothing to create", async () => {
  for (const [tickets, request] of [[[ticket("T-1")], NONE], [[], asked({ state: "none" }, false)], [[], asked({ state: "unread" })], [[], QUEUED], [[], RUNNING]] as const) {
    const e = engine(() => request, () => [...tickets]);
    const s = store(e);
    s.openBrief("a", "notes", "d.md");
    await s.refresh(true);
    s.tickOption("launch");
    await s.requestTickets();
    assert.deepEqual([s.canRequest, s.ticked, e.writes()], [false, [], []]);
  }
});

test("the folded card opens by itself for a new brief, and stops once a menu or a card is chosen", async () => {
  const s = store(engine(() => NONE));
  s.openBrief("a", "notes", "d.md");
  assert.equal(s.autoCard, true);
  s.toggleCard("options");
  assert.equal(s.autoCard, false);
  s.openBrief("a", "notes", "d.md");
  assert.equal(s.autoCard, false);
  s.openBrief("a", "notes", "e.md");
  assert.equal(s.autoCard, true);
});

test("the chip of the card that opened by itself folds it, and the chip of another card opens that one", () => {
  const s = store(engine(() => NONE));
  s.openBrief("a", "notes", "d.md");
  s.shownCard = "tickets";
  s.toggleCard("tickets");
  assert.deepEqual([s.card, s.autoCard], [null, false]);
  s.openBrief("a", "notes", "e.md");
  s.shownCard = "tickets";
  s.toggleCard("options");
  assert.deepEqual([s.card, s.autoCard], ["options", false]);
});
