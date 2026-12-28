// T-202.2: the page « Équipe » of the new console, as data: the menu entry opens it here, the page model gives a card per executor from the reads that
// exist (`team.list`, `issues.list`), a card that changes state keeps its place, and the pages that existed do not change.
import assert from "node:assert/strict";
import { test } from "node:test";
import { menuModel } from "../console/screen-next/model/menu-model.ts";
import { pageModel } from "../console/screen-next/model/page-model.ts";
import { headerModel } from "../console/screen-next/model/header-model.ts";
import { TeamPageStore } from "../console/screen-next/store/team-page-store.ts";
import { TicketsStore } from "../console/screen-next/store/tickets-store.ts";
import { issue, make, member } from "./console-next-fixture.ts";

const flush = () => new Promise((resolve) => setImmediate(resolve));
const at = "2026-12-26T09:00:00.000Z";

async function opened(team: unknown[], extra: Record<string, () => unknown> = {}) {
  const t = make({ "issues.list": () => [issue("T-7", null, null, { title: "Page Équipe" })], "team.list": () => team, ...extra });
  await t.shell.refresh();
  t.you.tick();
  await flush();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  return { ...t, page };
}
const cardsOf = (model: ReturnType<typeof pageModel>) => {
  assert.equal(model.state, "team");
  const m = (model as Extract<typeof model, { state: "team" }>).model;
  assert.equal(m.phase, "ready");
  return (m as Extract<typeof m, { phase: "ready" }>).cards;
};

test("the menu entry « Équipe » opens a page of the new console, selected when it is the page shown", async () => {
  const { shell } = await opened([]);
  const entry = menuModel(shell, "team").entries.find((e) => e.key === "team")!;
  assert.deepEqual(entry.opens, { kind: "here", page: "team" });
  assert.equal(entry.selected, true);
  assert.equal(menuModel(shell, "you").entries.find((e) => e.key === "team")!.selected, false);
});

test("the page opens from the store, is kept by it, and gives a card per executor (the control is the Pilot's, not an executor)", async () => {
  const kept: boolean[] = [];
  const { shell, you } = await opened([member("control"), member("ex-1", { session: "working", mission: { kind: "dev", ticket: "T-7", subtask: "T-7.2" } }), member("ex-2")]);
  const page = new TeamPageStore((active) => kept.push(active), () => {});
  assert.equal(pageModel(shell, you, undefined, undefined, 0, undefined, false, undefined, undefined, page).state, "you");
  page.open(); page.open();
  page.close();
  page.close();
  assert.deepEqual(kept, [true, false], "a second open or close changes nothing");
  page.open();
  const cards = cardsOf(pageModel(shell, you, undefined, undefined, 0, undefined, false, undefined, undefined, page));
  assert.deepEqual(cards.map((c) => [c.name, c.badge, c.opens]), [["ex-1", "working", "T-7"], ["ex-2", "free", null]]);
  assert.equal((cards[0]!.doing as any).ticketTitle, "Page Équipe", "the title of the ticket comes from the list the frame reads");
});

test("before the team is read the page reads (skeleton), a failed read with nothing before says so, and a later failure keeps the cards, marked old", async () => {
  const t = make({ "issues.list": () => [], "team.list": () => new Error("hôte injoignable") });
  await t.shell.refresh();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  assert.equal((pageModel(t.shell, t.you, undefined, undefined, 0, undefined, false, undefined, undefined, page) as any).model.phase, "reading");
  t.you.tick();
  await flush();
  assert.equal((pageModel(t.shell, t.you, undefined, undefined, 0, undefined, false, undefined, undefined, page) as any).model.phase, "failed");
  const ok = await opened([member("ex-1")]);
  ok.advance(20_000);
  (ok as any).you.team.set("a", { phase: "ready", value: [member("ex-1")], stale: true, error: "plus de réponse" });
  const m = (pageModel(ok.shell, ok.you, undefined, undefined, 0, undefined, false, undefined, undefined, ok.page) as any).model;
  assert.deepEqual([m.phase, m.stale, m.cards.length], ["ready", "plus de réponse", 1]);
});

test("an executor that changes state keeps its place: free, then working, then set aside, then a new one after the others", async () => {
  let team: unknown[] = [member("ex-1"), member("ex-2"), member("ex-3")];
  const t = await opened(team, { "team.list": () => team });
  const names = () => cardsOf(pageModel(t.shell, t.you, undefined, undefined, 0, undefined, false, undefined, undefined, t.page)).map((c) => `${c.name}:${c.badge}`);
  assert.deepEqual(names(), ["ex-1:free", "ex-2:free", "ex-3:free"]);
  const read = async () => { t.advance(16_000); t.you.tick(); await flush(); };
  team = [member("ex-3"), member("ex-2", { mission: { kind: "dev", ticket: "T-7", subtask: "T-7.1" } }), member("ex-1", { aside: { state: "redo", reason: "lost-twice", since: at } }), member("ex-4")];
  await read();
  assert.deepEqual(names(), ["ex-1:aside", "ex-2:working", "ex-3:free", "ex-4:free"], "the host's order changed, the places did not");
  team = [member("ex-4"), member("ex-1", { aside: { state: "redone", reason: "lost-after-redo", since: at } })];
  await read();
  assert.deepEqual(names(), ["ex-1:redone", "ex-4:free"], "an executor that left is dropped");
});

test("the page names the same states as the card model: preparing, CI, rebuild and a preparation that failed", async () => {
  const t = await opened([
    member("a", { prepare: { state: "redo", fingerprint: null, at, seconds: 0 } }), member("b", { ci: { repository: "runtime", branch: "agent/T-7.2" } }),
    member("c", { rebuild: { state: "rebuilding", step: "clones", since: at } }), member("d", { prepare: { state: "failed", fingerprint: null, at, seconds: 3 } }),
  ]);
  assert.deepEqual(cardsOf(pageModel(t.shell, t.you, undefined, undefined, 0, undefined, false, undefined, undefined, t.page)).map((c) => [c.badge, c.doing.kind]), [["working", "preparing"], ["working", "ci"], ["working", "rebuilding"], ["aside", "prepare-failed"]]);
});

test("the other pages do not change: with the page « Tickets » shown, or a ticket open, the team page is not the one shown; the header names the team", async () => {
  const t = await opened([member("ex-1")]);
  const tickets = new TicketsStore(t.shell, t.reader, () => 0, () => {}, true);
  assert.equal(pageModel(t.shell, t.you, undefined, tickets, 0, undefined, false, undefined, undefined, t.page).state, "tickets");
  assert.equal(pageModel(t.shell, t.you, undefined, undefined, 0, undefined, false, undefined, undefined).state, "you");
  const model = pageModel(t.shell, t.you, undefined, undefined, 0, undefined, false, undefined, undefined, t.page) as any;
  const header = headerModel(t.shell, 0, undefined, undefined, undefined, model.model);
  assert.deepEqual([header.title, header.summary.kind], ["team", "executors"]);
});
