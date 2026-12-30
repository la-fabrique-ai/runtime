// T-203.2: the view « Dépendances » of the page « Équipe »: the choice of the view is kept by `next.teamView` and an other form is ignored; a title an agent wrote is only cut; a
// ticket key the host gave that is not a plain key opens nothing and is never said; the bands keep their order and the hover lights real neighbours only.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssueSummary } from "../console/engine/contract.ts";
import { TeamPageStore, viewOf, type QueueView } from "../console/screen-next/store/team-page-store.ts";
import { depsViewModel, type DepsViewModel } from "../console/screen-next/team/deps-view.ts";
import { make } from "./console-next-fixture.ts";

const ticket = (key: string, deps: string[] = [], more: Partial<IssueSummary> = {}): IssueSummary => ({
  host: "a", key, title: `Titre ${key}`, status: "dev", priority: 3, ticketStage: "development", ticketState: "waiting",
  ...(deps.length > 0 ? { dependsOn: deps.map((k) => ({ key: k, status: "dev", satisfied: false })) } : {}), ...more }) as IssueSummary;

async function viewOfIssues(issues: IssueSummary[], page = new TeamPageStore(() => {}, () => {})) {
  const t = make({ "issues.list": () => issues, "team.list": () => [] });
  await t.shell.refresh();
  page.open();
  const read = () => {
    const m: DepsViewModel = depsViewModel(t.shell, page, t.now());
    assert.equal(m.phase, "ready");
    return m as Extract<DepsViewModel, { phase: "ready" }>;
  };
  return { page, read };
}
const cards = (m: Extract<DepsViewModel, { phase: "ready" }>) => m.bands.flatMap((b) => b.cards);

test("the view chosen is kept by next.teamView and read back; a value of another form reads as « Par priorité »", () => {
  const kept: QueueView[] = [];
  const page = new TeamPageStore(() => {}, () => {}, "dependencies", (v) => kept.push(v));
  assert.equal(page.view, "dependencies");
  page.setView("priority");
  page.setView("priority");
  assert.deepEqual(kept, ["priority"]);
  for (const odd of [null, undefined, "", "Dependencies", 1, {}, ["dependencies"]]) assert.equal(viewOf(odd), "priority");
  assert.equal(new TeamPageStore(() => {}, () => {}, { view: "dependencies" }).view, "priority");
});

test("a hostile title leaves cut, as text; a key that is not a plain key opens nothing and is not said", async () => {
  const evil = "T-9\n<script>x</script>";
  const long = `${"A".repeat(300)}\u202Efin`;
  const { read } = await viewOfIssues([
    ticket("T-1", [], { title: long }),
    ticket("T-2", [evil, "T-1"], { retained: true }),
    ticket("T-3", ["../../etc"], { retained: true }),
  ]);
  const all = cards(read());
  const t1 = all.find((c) => c.key === "T-1")!;
  assert.ok(Array.from(t1.title).length <= 80, "the title is cut");
  const t2 = all.find((c) => c.key === "T-2")!;
  assert.equal(t2.waitsFor?.key, "T-1");
  const t3 = all.find((c) => c.key === "T-3")!;
  assert.equal(t3.waitsFor, null);
  for (const c of [t2, t3]) {
    assert.ok(!c.line.includes("<script>") && !c.line.includes("etc"), "the hostile key is not said");
    assert.ok(![c.waitsFor?.key, ...c.neighbours].some((k) => k !== undefined && k !== null && !/^T-\d+$/.test(k)), "nothing but a plain key can be opened");
  }
});

test("a card whose own key is not a plain key cannot be opened", async () => {
  const { read } = await viewOfIssues([ticket("T-1"), ticket("x y;rm", [], { title: "odd" })]);
  const odd = cards(read()).find((c) => c.title === "odd")!;
  assert.equal(odd.openKey, null);
  assert.equal(cards(read()).find((c) => c.key === "T-1")!.openKey, "T-1");
});

test("the five bands are always there with their count; nothing is folded under ten waiting tickets", async () => {
  const { read } = await viewOfIssues([ticket("T-1", [], { ticketState: "running" }), ticket("T-2"), ticket("T-3", ["T-2"], { retained: true })]);
  assert.deepEqual(read().bands.map((b) => [b.count, b.folded]), [[0, false], [1, false], [1, false], [1, false], [0, false]]);
  assert.deepEqual((await viewOfIssues([])).read().bands.map((b) => b.count), [0, 0, 0, 0, 0]);
});

test("past ten waiting tickets the far band folds into one line with its count, and the page opens it; opening the page again closes it", async () => {
  const issues = [ticket("T-1"), ...Array.from({ length: 11 }, (_, i) => ticket(`T-${i + 2}`, ["T-1"], { retained: true }))];
  const { read, page } = await viewOfIssues(issues);
  const waiting = () => read().bands[3]!;
  assert.equal(waiting().folded, true);
  assert.deepEqual([waiting().cards.length, waiting().count], [0, 11]);
  page.toggleBand(3);
  assert.equal(waiting().folded, false);
  assert.equal(waiting().cards.length, 11);
  page.close();
  page.open();
  assert.equal(waiting().folded, true);
});

test("the order of a band holds when priorities do not change, and a new ticket comes after", async () => {
  const issues = [ticket("T-1"), ticket("T-2"), ticket("T-3")];
  const t = make({ "issues.list": () => issues, "team.list": () => [] });
  await t.shell.refresh();
  const page = new TeamPageStore(() => {}, () => {});
  page.open();
  const keys = () => (depsViewModel(t.shell, page, t.now()) as Extract<DepsViewModel, { phase: "ready" }>).bands[2]!.cards.map((c) => c.key);
  assert.deepEqual(keys(), ["T-1", "T-2", "T-3"]);
  // T-1 becomes the least urgent without leaving the band: the page keeps what is shown, and a new urgent ticket does not push in front.
  issues[0] = ticket("T-1", [], { priority: 4 });
  issues.push(ticket("T-4", [], { priority: 1 }));
  await t.shell.refresh();
  assert.deepEqual(keys(), ["T-1", "T-2", "T-3", "T-4"]);
});

test("the hover lights what the ticket waits for and what waits for it, and nothing else; leaving clears it", async () => {
  const { read, page } = await viewOfIssues([ticket("T-1", [], { ticketState: "running" }), ticket("T-2", ["T-1"], { retained: true }), ticket("T-3", ["T-2"], { retained: true }), ticket("T-4")]);
  const roles = () => Object.fromEntries(cards(read()).map((c) => [c.key, c.role]));
  assert.deepEqual(roles(), { "T-1": null, "T-2": null, "T-3": null, "T-4": null });
  page.hover("T-2", true);
  assert.deepEqual(roles(), { "T-1": "waitsOn", "T-2": "self", "T-3": "waiter", "T-4": null });
  page.hover("T-3", true);
  page.hover("T-2", false);
  assert.equal(roles()["T-3"], "self", "leaving a card that is not the hovered one changes nothing");
  page.hover("T-3", false);
  assert.deepEqual(Object.values(roles()), [null, null, null, null]);
});

test("a hover on a key that is not in the queue lights nothing", async () => {
  const { read, page } = await viewOfIssues([ticket("T-1"), ticket("T-2", ["T-1"], { retained: true })]);
  page.hover("T-77", true);
  assert.ok(cards(read()).every((c) => c.role === null));
});
