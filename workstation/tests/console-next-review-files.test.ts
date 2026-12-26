// T-180.4: the « Fichiers » view of the « Revue » tab on its view model and store (rule 3 for the choice and the click, rule 7 for the grouping and the filter): the ticket's files by repository then by
// sub-task, with the numbers of the steps that name them; a click opens the diff in the same code view; the filter is plain text; a file too big or binary is named, never cut in silence.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ReviewStore } from "../console/screen-next/store/review-store.ts";
import { reviewModel } from "../console/screen-next/ticket/review-model.ts";
import { widthsFor } from "../console/screen-next/state/widths.ts";
import { detail, engine } from "./console-next-fixture.ts";

const KEY = "a/T-1";
const line = (id: string, repository: string) => ({ id, title: `title ${id}`, repository, kind: "implementation", status: "done" });
const step = (title: string, subtasks: string[], files: string[]) => ({ title, text: "t", reason: "r", sensitivity: "normal", files, subtasks, generated: false });
const file = (path: string, over: Record<string, unknown> = {}) => ({ path, oldPath: null, status: "modified", added: 2, removed: 1, state: "shown", lines: [{ kind: "hunk", text: "@@", old: null, new: null }, { kind: "add", text: `in ${path}`, old: null, new: 1 }], ...over });
const FILES: Record<string, ReturnType<typeof file>[]> = {
  "T-1.1": [file("src/a.ts"), file("src/b.ts"), file("docs/Guide.md"), file("big.bin", { state: "binary", added: null, removed: null, lines: [] })],
  "T-1.2": [file("src/a.ts"), file("lib/(odd).ts")],
  "T-1.3": [file("x.ts")],
};
const d = (withVisit: boolean) => detail("T-1", {
  subtaskLines: [line("T-1.1", "web"), line("T-1.2", "web"), line("T-1.3", "api")],
  qaFolder: { visit: withVisit ? { commit: "c1", complete: true, steps: [step("one", ["T-1.1"], ["src/a.ts"]), step("two", ["T-1.1", "T-1.2"], ["src/a.ts", "lib/(odd).ts"])], omittedSteps: 0 } : null },
});
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

async function opened(withVisit = true) {
  const e = engine({
    "code.fetch": () => ({ state: "fetched", repository: "web", fetchError: null, branches: [], tourCommit: "c1", atTour: true }),
    "code.read": (p: any) => ({ state: "read", repository: "web", subtask: p.subtask, branch: "b", below: "o", atTour: true, tourCommit: "c1", files: FILES[p.subtask] ?? [], totals: { files: 1, added: 1, removed: 0 }, hit: [], limits: {} }),
  });
  const store = new ReviewStore(e.reader, {}, () => {}, () => {});
  const model = () => reviewModel(d(withVisit), KEY, store, 1440, widthsFor(1440), false);
  if (withVisit) store.setKind(KEY, "files");
  let m = model();
  store.bringBranches("a", KEY, "T-1", m.wants.fetch!);
  await settle();
  m = model();
  store.want("a", KEY, "T-1", m.wants.reads);
  await settle();
  return { store, model };
}

test("« Fichiers » lists every file by repository then by sub-task, each with the numbers of the steps that name it", async () => {
  const { model } = await opened();
  const m = model();
  assert.equal(m.mode, "files");
  assert.deepEqual(m.files!.groups.map((g) => [g.repository, g.subtasks.map((s) => s.id)]), [["web", ["T-1.1", "T-1.2"]], ["api", ["T-1.3"]]]);
  const rows = m.files!.groups[0]!.subtasks.flatMap((s) => s.rows.map((r) => [r.subtask, r.path, r.steps]));
  assert.deepEqual(rows.slice(0, 3), [["T-1.1", "src/a.ts", [1, 2]], ["T-1.1", "src/b.ts", []], ["T-1.1", "docs/Guide.md", []]]);
  assert.deepEqual(rows.find((r) => r[1] === "lib/(odd).ts")![2], [2]);
  assert.deepEqual([m.files!.matching, m.files!.total], [7, 7]);
});

test("a click on a file opens its diff in the same code view; the same click again closes it; a file that is binary is named, not drawn", async () => {
  const { model, store } = await opened();
  assert.deepEqual(model().blocks.flatMap((b) => b.files), [], "nothing is drawn before a click");
  store.selectFile(KEY, "T-1.1", "src/b.ts");
  let cards = model().blocks.flatMap((b) => b.files.map((f) => [b.subtask, f.path, f.open, f.rows.split !== null || f.rows.unified !== null]));
  assert.deepEqual(cards, [["T-1.1", "src/b.ts", true, true]]);
  store.selectFile(KEY, "T-1.1", "src/a.ts");
  assert.deepEqual(model().blocks.flatMap((b) => b.files.map((f) => f.path)), ["src/a.ts"], "only the file of the click, in its own sub-task");
  store.selectFile(KEY, "T-1.2", "src/a.ts");
  assert.deepEqual(model().blocks.flatMap((b) => b.files.map((f) => b.subtask + f.path)), ["T-1.2src/a.ts"]);
  store.selectFile(KEY, "T-1.1", "big.bin");
  const big = model().blocks.flatMap((b) => b.files)[0]!;
  assert.deepEqual([big.path, big.state, big.rows.split, big.rows.unified], ["big.bin", "binary", null, null]);
  store.selectFile(KEY, "T-1.1", "big.bin");
  assert.deepEqual(model().blocks.flatMap((b) => b.files), []);
});

test("the filter is plain text kept by ticket: it never becomes a pattern, so characters of a pattern match only themselves, and it keeps the case out of it", async () => {
  const { model, store } = await opened();
  const paths = () => model().files!.groups.flatMap((g) => g.subtasks.flatMap((s) => s.rows.map((r) => r.path)));
  store.setFilter(KEY, "GUIDE");
  assert.deepEqual(paths(), ["docs/Guide.md"]);
  store.setFilter(KEY, "src/.");
  assert.deepEqual(paths(), [], "« . » is a dot, not any character");
  store.setFilter(KEY, "(odd");
  assert.deepEqual(paths(), ["lib/(odd).ts"], "an open parenthesis is not an error");
  store.setFilter(KEY, ".*");
  assert.deepEqual([paths(), model().files!.matching], [[], 0]);
  store.setFilter(KEY, "x".repeat(5000));
  assert.ok(model().files!.filter.length <= 100);
  store.setFilter(KEY, "");
  assert.equal(model().files!.matching, 7);
});

test("a ticket without a walkthrough opens on « Fichiers » and says so; with one, the choice is the human's and « Visite » comes back", async () => {
  const none = await opened(false);
  const m = none.model();
  assert.deepEqual([m.mode, m.canVisit, m.notes.map((n) => n.kind), m.files !== null], ["files", false, ["no-visit"], true]);
  const both = await opened();
  both.store.setKind(KEY, "tour");
  const t = both.model();
  assert.deepEqual([t.mode, t.canVisit, t.files, t.foot.canNext], ["tour", true, null, true]);
  both.store.setKind(KEY, "files");
  const f = both.model();
  assert.deepEqual([f.banner, f.foot.canNext, f.foot.canMark], [null, false, false], "no step in hand in « Fichiers »");
});
