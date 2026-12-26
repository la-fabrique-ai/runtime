// T-180.3: the « Revue » tab as a state machine on its view model and its store (rule 3), over a stand-in engine: the step in hand, seen, next; the steps seen kept by ticket and by the commit of the
// walkthrough (another commit starts them again and says so); no walkthrough; no clone; a ticket that moved since the QA; the loading that keeps the places; a refresh that keeps the step and the
// file; and the marks that decide nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ReviewStore, type SeenKept } from "../console/screen-next/store/review-store.ts";
import { reviewModel } from "../console/screen-next/ticket/review-model.ts";
import { widthsFor } from "../console/screen-next/state/widths.ts";
import { detail, engine } from "./console-next-fixture.ts";

const KEY = "a/T-1";
const line = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `title ${id}`, repository: "web", kind: "implementation", status: "done", ...over });
const step = (title: string, subtasks: string[], files: string[], over: Record<string, unknown> = {}) => ({ title, text: `what ${title} does`, reason: `why ${title}`, sensitivity: "normal", files, subtasks, generated: false, ...over });
const STEPS = [step("one", ["T-1.1"], ["a.ts"]), step("two", ["T-1.2"], ["b.ts", "c.ts"]), step("three", ["T-1.1", "T-1.2"], ["d.ts"], { sensitivity: "high" })];
const withVisit = (steps: unknown[] = STEPS, commit = "c1", complete = true) =>
  detail("T-1", { subtaskLines: [line("T-1.1"), line("T-1.2")], qaFolder: { visit: { commit, complete, steps, omittedSteps: 0 } } });
const fileView = (path: string) => ({ path, oldPath: null, status: "modified", added: 1, removed: 0, state: "shown", lines: [{ kind: "hunk", text: "@@", old: null, new: null }, { kind: "add", text: "x", old: null, new: 1 }] });
const FETCHED = { state: "fetched", repository: "web", fetchError: null, branches: [], tourCommit: "c1", atTour: true };
const read = (p: any) => ({ state: "read", repository: "web", subtask: p.subtask, branch: `agent/${p.subtask}`, below: "origin/main", atTour: true, tourCommit: "c1", files: (p.files ?? ["z.ts"]).map(fileView), totals: { files: 1, added: 1, removed: 0 }, hit: [], limits: {} });
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function setup(fetchReply: unknown = FETCHED, kept: unknown = {}) {
  const e = engine({ "code.fetch": () => fetchReply, "code.read": read });
  const saved: SeenKept[] = [];
  const store = new ReviewStore(e.reader, kept, (k) => saved.push(JSON.parse(JSON.stringify(k))), () => {});
  const model = (d = withVisit(), width = 1440) => reviewModel(d, KEY, store, width, widthsFor(width), false);
  /** What main.ts does at each drawing: the model says what to ask, the store asks. */
  const drive = async (d = withVisit(), width = 1440) => {
    let m = model(d, width);
    if (m.wants.fetch !== null) store.bringBranches("a", KEY, "T-1", m.wants.fetch);
    await settle();
    m = model(d, width);
    if (m.wants.reads.length > 0) store.want("a", KEY, "T-1", m.wants.reads);
    await settle();
    return model(d, width);
  };
  return { e, store, model, drive, saved };
}

test("opening the tab fetches the branches first and says so; the places are held (the steps, the banner, the foot's buttons) until the code arrives", async () => {
  const { store, model, e } = setup();
  const before = model();
  assert.equal(before.fetching, true);
  assert.deepEqual(before.pills.map((p) => p.title), ["one", "two", "three"], "the steps are the host's: they are there while the code is read");
  assert.deepEqual(before.blocks.map((b) => b.state), ["loading"]);
  assert.equal(before.foot.busy, true);
  assert.deepEqual([before.foot.canPrev, before.foot.canMark], [false, false], "the buttons are there and off while a reading is under way");
  assert.equal(e.count("code.read"), 0, "nothing is read before the fetch has answered");
  store.bringBranches("a", KEY, "T-1", before.wants.fetch!);
  assert.equal(model().fetching, true);
  await settle();
  const after = model();
  assert.equal(after.fetching, false);
  assert.deepEqual(after.wants.reads.map((w) => [w.subtask, w.files]), [["T-1.1", ["a.ts"]]], "one reading per sub-task of the step, with the step's files only");
});

test("the step in hand, the next and the previous; marking a step seen keeps it by ticket and commit and moves to the next, and nothing about a gesture changes", async () => {
  const { store, drive, model, saved } = setup();
  await drive();
  assert.deepEqual([model().current, model().foot.canPrev, model().foot.canNext, model().foot.atLast], [0, false, true, false]);
  store.markSeen(KEY, "c1", 0); store.goTo(KEY, 1, 3);
  let m = model();
  assert.deepEqual([m.current, m.pills.map((p) => p.seen), m.foot.seen, m.foot.total], [1, [true, false, false], 1, 3]);
  assert.deepEqual(saved.at(-1), { [KEY]: { commit: "c1", seen: [0] } });
  store.goTo(KEY, 99, 3);
  assert.deepEqual([model().current, model().foot.atLast], [2, true], "the step stays inside the walkthrough");
  const none = reviewModel(withVisit(), KEY, setup().store, 1440, widthsFor(1440), false).foot;
  const all = (() => { const s = setup().store; [0, 1, 2].forEach((i) => s.markSeen(KEY, "c1", i)); return reviewModel(withVisit(), KEY, s, 1440, widthsFor(1440), false).foot; })();
  assert.deepEqual([all.canPrev, all.canNext, all.canMark], [none.canPrev, none.canNext, none.canMark], "the steps seen condition no button");
});

test("a walkthrough redone at another commit starts the seen steps again and says so; marking one at the new commit replaces the old marks", () => {
  const { model, store } = setup(FETCHED, { [KEY]: { commit: "old", seen: [0, 1] } });
  const m = model(withVisit(STEPS, "new"));
  assert.deepEqual([m.pills.map((p) => p.seen), m.notes.some((n) => n.kind === "reset")], [[false, false, false], true]);
  store.markSeen(KEY, "new", 2);
  const after = model(withVisit(STEPS, "new"));
  assert.deepEqual([after.pills.map((p) => p.seen), after.notes.some((n) => n.kind === "reset")], [[false, false, true], false]);
  assert.deepEqual(model(withVisit(STEPS, "old")).pills.map((p) => p.seen), [false, false, false], "the old commit's marks are gone, not kept beside the new ones");
});

test("steps that overflow stay in the row: every step is a pill, the window keeps the step in hand and its neighbours, and « N sur M » is the step in hand", async () => {
  const many = Array.from({ length: 12 }, (_, i) => step(`A long title for step ${i + 1}`, ["T-1.1"], [`f${i}.ts`]));
  const { store, model } = setup();
  store.goTo(KEY, 5, 12);
  const m = model(withVisit(many), 960);
  assert.equal(m.pills.length, 12);
  assert.ok(m.row.overflow && m.row.first <= 4 && m.row.last >= 6 && m.row.last - m.row.first + 1 < 12);
  assert.deepEqual([m.row.position, m.row.total], [6, 12]);
  store.slideTo(KEY, 8);
  const slid = model(withVisit(many), 960);
  assert.deepEqual([slid.row.first, slid.current], [8, 5], "an arrow slides the row and leaves the step");
  store.goTo(KEY, 7, 12);
  assert.equal(model(withVisit(many), 960).row.first <= 6, true, "changing the step centres the row again");
});

test("a ticket without a walkthrough opens on its files, one block per sub-task, and says so; the « Divers » step is a step like the others", async () => {
  const { drive, e } = setup();
  const d = detail("T-1", { subtaskLines: [line("T-1.1"), line("T-1.2"), line("T-1.3", { kind: "fix" }), line("T-1.4", { status: "cancelled" })], qaFolder: { visit: null } });
  const m = await drive(d);
  assert.deepEqual([m.mode, m.notes.map((n) => n.kind), m.blocks.map((b) => b.subtask), m.pills.length], ["files", ["no-visit"], ["T-1.1", "T-1.2"], 0]);
  assert.ok(e.calls.filter((c) => c.action === "code.read").every((c) => c.payload.files === undefined), "no step: the whole of each sub-task is read");
  const misc = reviewModel(withVisit([step("x", ["T-1.1"], ["a.ts"]), step("rest", ["T-1.1"], [], { generated: true })], "c1", false), KEY, setup().store, 1440, widthsFor(1440), false);
  assert.deepEqual([misc.pills.at(-1)!.generated, misc.notes.map((n) => n.kind)], [true, ["incomplete"]], "an incomplete walkthrough is said at the head, and still read");
});

test("no clone set: the tab says so, reads no code, and the folder of the QA is untouched; the same for a clone that never fetched this team", async () => {
  for (const reply of [{ state: "no-clone", why: "not-set", repository: "web" }, { state: "no-remote", repository: "web" }]) {
    const { drive, e } = setup(reply);
    const m = await drive();
    assert.equal(m.blocked?.kind, reply.state);
    assert.equal(e.count("code.read"), 0);
    assert.deepEqual(m.blocks.map((b) => b.state), ["blocked"]);
    assert.equal(m.pills.length, 3, "the walkthrough is still there");
  }
});

test("a ticket that moved since the QA's commit is said at the head and nothing is shown under the QA's notes until the human asks for what is there", async () => {
  const { drive, store, e } = setup({ ...FETCHED, atTour: false });
  const m = await drive();
  assert.deepEqual([m.blocked?.kind, m.notes.some((n) => n.kind === "moved"), e.count("code.read")], ["moved", true, 0]);
  store.acceptMoved(KEY);
  const here = await drive();
  assert.deepEqual([here.blocked, e.count("code.read"), here.notes.some((n) => n.kind === "moved")], [null, 1, true], "what is there is read, and still marked as not the QA's");
});

test("a refresh of the ticket keeps the step and the file that was opened; leaving the tab makes the next opening fetch again", async () => {
  const { drive, store, model, e } = setup();
  const first = await drive();
  const file = first.blocks[0]!.files[0]!;
  store.goTo(KEY, 1, 3);
  const second = await drive(withVisit());
  store.toggleFile(KEY, second.blocks[0]!.files[0]!.key, second.blocks[0]!.files[0]!.open);
  const refreshed = model(withVisit()); // a new reading of the ticket: another object, the same content
  assert.deepEqual([refreshed.current, refreshed.blocks[0]!.files[0]!.open, file.open], [1, false, true]);
  assert.equal(e.count("code.fetch"), 1);
  store.leave(KEY);
  await drive();
  assert.equal(e.count("code.fetch"), 2);
  assert.equal(model().current, 1, "the step is still the one the human left");
});

test("a file is drawn up to 300 lines and the rest is said, drawn by a click: never cut in silence", async () => {
  const long = { ...fileView("big.ts"), lines: Array.from({ length: 700 }, (_, i) => ({ kind: "add", text: `l${i}`, old: null, new: i + 1 })) };
  const e = engine({ "code.fetch": () => FETCHED, "code.read": (p: any) => ({ ...read(p), files: [long] }) });
  const store = new ReviewStore(e.reader, {}, () => {}, () => {});
  const m0 = reviewModel(withVisit(), KEY, store, 960, widthsFor(960), false);
  store.bringBranches("a", KEY, "T-1", m0.wants.fetch!); await settle();
  store.want("a", KEY, "T-1", reviewModel(withVisit(), KEY, store, 960, widthsFor(960), false).wants.reads); await settle();
  const f = reviewModel(withVisit(), KEY, store, 960, widthsFor(960), false).blocks[0]!.files[0]!;
  assert.deepEqual([f.rows.unified!.length, f.more, f.total], [300, 400, 700]);
  store.moreLines(KEY, f.key);
  assert.equal(reviewModel(withVisit(), KEY, store, 960, widthsFor(960), false).blocks[0]!.files[0]!.more, 100);
});
