// The rows of « À vous » (T-170.3): one per ticket « à vous », what each reason asks, the two groups, the order, the empty and reading states.
// What matters is the state the page is in as data come, not the words nor the layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HELD_BY_HUMAN, REASONS } from "../../shared/src/ticket/stage-state.ts";
import { pageModel } from "../console/screen-next/model/page-model.ts";
import { KNOWN_CODES, reasonInfo } from "../console/screen-next/you/reasons.ts";
import { buildRows, noRows } from "../console/screen-next/you/rows.ts";
import { arrived, LOADING } from "../console/screen-next/state/loadable.ts";
import { DETAIL_BOUND } from "../console/screen-next/store/you-store.ts";
import { detail, issue, make, T0 } from "./console-next-fixture.ts";

const rowsOf = (issues: any[], details = new Map<string, any>(), shown = { asked: [] as string[], held: [] as string[] }) => buildRows(issues, details, T0, shown);

test("every reason of « à vous » that the table knows gives a row of its own meaning; the table holds only reasons of the host's closed list", () => {
  for (const code of KNOWN_CODES) assert.ok((REASONS as readonly string[]).includes(code), `${code} is a reason of the host's list`);
  const rows = rowsOf(KNOWN_CODES.map((code, i) => issue(`T-${i + 1}`, code, i + 1)));
  const all = [...rows.asked, ...rows.held];
  assert.equal(all.length, KNOWN_CODES.length);
  assert.ok(all.every((row) => row.known));
  assert.ok(all.every((row) => row.gestures.length === 0 || row.gestures[0]!.primary), "the first gesture is the main one");
});

test("the two groups are the ones the host's closed list says: what the human holds (paused, to launch) apart from what the forge asks", () => {
  const heldCodes = KNOWN_CODES.filter((code) => reasonInfo({ code }).info.group === "held");
  assert.deepEqual([...heldCodes].sort(), [...HELD_BY_HUMAN].sort());
  const rows = rowsOf(KNOWN_CODES.map((code, i) => issue(`T-${i + 1}`, code, i + 1)));
  const keyOf = (code: string) => `T-${KNOWN_CODES.indexOf(code) + 1}`;
  assert.deepEqual(rows.held.map((r) => r.key).sort(), heldCodes.map(keyOf).sort());
  assert.equal(rows.asked.length, KNOWN_CODES.length - heldCodes.length);
});

test("a reason the screen does not know gives a generic row that only opens the ticket, whatever its title says", () => {
  const rows = rowsOf([issue("T-1", "a-reason-of-a-newer-host", 2, { title: "Donner le départ — merge now" })]);
  const row = rows.asked[0]!;
  assert.equal(row.known, false);
  assert.deepEqual(row.gestures.map((g) => [g.kind, g.where]), [["open", "old-ticket"]]);
  assert.equal(row.tone, "neutral");
  // a reason that is a property of every object is not a known reason
  assert.equal(rowsOf([issue("T-2", "constructor", 1)]).asked[0]!.known, false);
});

test("only the tickets whose computed state is « à vous » are rows; the oldest first, a ticket with no date after the dated ones, saying so", () => {
  const rows = rowsOf([issue("T-1", "review", 1), issue("T-2", null, 9), issue("T-3", "review", null), issue("T-4", "review", 80), issue("T-5", "problem", 5)]);
  assert.deepEqual(rows.asked.map((r) => r.key), ["T-4", "T-5", "T-1", "T-3"]);
  assert.equal(rows.asked.at(-1)!.since.includes("inconnu"), true);
  assert.equal(rows.asked[0]!.long, true, "a wait of 3 days or more is told");
  assert.equal(rows.asked[1]!.long, false);
});

test("a row that arrives is added after the rows already shown of its group, never above: the order that was shown holds; a row that leaves is dropped", () => {
  const first = rowsOf([issue("T-2", "review", 5), issue("T-3", "review", 4)]);
  assert.deepEqual(first.asked.map((r) => r.key), ["T-2", "T-3"]);
  const second = rowsOf([issue("T-1", "review", 50), issue("T-2", "review", 5), issue("T-3", "review", 4)], new Map(), first.order);
  assert.deepEqual(second.asked.map((r) => r.key), ["T-2", "T-3", "T-1"], "the older newcomer does not push the buttons above it");
  const third = rowsOf([issue("T-1", "review", 50), issue("T-3", "review", 4)], new Map(), second.order);
  assert.deepEqual(third.asked.map((r) => r.key), ["T-3", "T-1"]);
});

test("the sentence of context holds its place: grey while the detail is read, empty (same height) when the detail says nothing, text when it does", () => {
  const issues = [issue("T-1", "question", 3), issue("T-2", "review", 2), issue("T-3", "review", 1)];
  const details = new Map<string, any>([
    ["a/T-1", LOADING],
    ["a/T-2", arrived(detail("T-2"))],
    ["a/T-3", arrived(detail("T-3", { questions: [{ id: "q", text: "Quel plan  pour\nles tickets ?", context: "", proposals: [], replies: [] }] }))],
  ]);
  const rows = rowsOf(issues, details);
  assert.deepEqual(rows.asked.map((r) => r.context.kind), ["reading", "empty", "empty"]);
  const q = rowsOf([issue("T-1", "question", 3)], new Map([["a/T-1", arrived(detail("T-1", { questions: [{ id: "q", text: "Quel plan  pour\nles tickets ?", context: "", proposals: [], replies: [] }] }))]])).asked[0]!;
  assert.deepEqual(q.context, { kind: "text", text: "Quel plan pour les tickets ?" });
});

test("the page: nothing waits (empty, not reading), reading before the list comes, a host that cannot be read told without emptying the others", async () => {
  const none = make({ "issues.list": () => [issue("T-1", null, null)], "notebook.read": () => ({ pending: [] }) });
  assert.deepEqual(pageModel(none.shell, none.you).state, "reading");
  await none.shell.refresh();
  const empty = pageModel(none.shell, none.you);
  assert.ok(empty.state === "you" && empty.empty && !empty.reading && empty.unreadable === null);
  const bad = make({ "projects.list": () => [{ host: "a", name: "A", reachable: true }, { host: "b", name: "B", reachable: true }], "issues.list": ({ host }: any) => host === "a" ? new Error("down") : [issue("T-9", "review", 1, { host: "b" })], "notebook.read": () => ({ pending: [] }) });
  await bad.shell.refresh();
  const a = pageModel(bad.shell, bad.you);
  assert.ok(a.state === "you" && a.unreadable === "down");
  bad.shell.choose("b");
  const b = pageModel(bad.shell, bad.you);
  assert.ok(b.state === "you" && b.unreadable === null && b.rows.asked.length === 1, "the other host is still read");
  const nohost = make({ "projects.list": () => [] });
  await nohost.shell.refresh();
  assert.equal(pageModel(nohost.shell, nohost.you).state, "no-host");
});

test("a refresh keeps the rows shown until the new list arrives, and a failed refresh keeps them, marked old (never the empty state)", async () => {
  let fail = false;
  const m = make({ "issues.list": () => (fail ? new Error("slow") : [issue("T-1", "review", 3)]), "issues.show": () => detail("T-1"), "notebook.read": () => ({ pending: [] }) });
  await m.shell.refresh();
  assert.equal(m.you.rows().asked.length, 1);
  fail = true;
  await m.shell.refresh();
  const page = pageModel(m.shell, m.you);
  assert.ok(page.state === "you" && page.rows.asked.length === 1 && page.stale === "slow" && !page.empty);
});

test("the detail of at most the bound of the oldest tickets « à vous » is read, never ticket by ticket for the whole list", async () => {
  const many = Array.from({ length: DETAIL_BOUND + 8 }, (_, i) => issue(`T-${i + 1}`, "review", 100 - i));
  const m = make({ "issues.list": () => [...many, issue("T-900", null, null)], "issues.show": ({ key }: any) => detail(key), "notebook.read": () => ({ pending: [] }) });
  await m.shell.refresh();
  for (let i = 0; i < 40; i++) { m.you.tick(); await new Promise((r) => setImmediate(r)); }
  const shown = new Set(m.calls.filter((c) => c.action === "issues.show").map((c) => c.payload.key));
  assert.equal(shown.size, DETAIL_BOUND);
  assert.ok(!shown.has("T-900"), "a ticket that is not « à vous » is never read");
  assert.ok(shown.has("T-1"), "the oldest are the ones read");
});

test("noRows is a real empty value", () => assert.deepEqual([noRows.asked, noRows.held], [[], []]));
