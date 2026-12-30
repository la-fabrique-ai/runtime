// T-238.2: when the « Revue » tab fetches the branches (rule 3, a state machine): once per opening, once more per « Récupérer de nouveau », never for a refresh of the ticket or a change of step;
// and each reason the engine gives shows its gesture (rule 2: the engine's closed list of reasons is what the screen reads). A closed connection fetches nothing from the screen's side beyond
// the one question the engine answers by itself without a signature, and « Rouvrir » is the Hosts page's gesture, which fetches nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ReviewStore } from "../console/screen-next/store/review-store.ts";
import { reviewModel } from "../console/screen-next/ticket/review-model.ts";
import { widthsFor } from "../console/screen-next/state/widths.ts";
import { detail, engine } from "./console-next-fixture.ts";

const KEY = "a/T-1";
const D = () => detail("T-1", { subtaskLines: [{ id: "T-1.1", title: "t", repository: "web", kind: "implementation", status: "done" }], qaFolder: { visit: { commit: "c1", complete: true, steps: [
  { title: "one", text: "t", reason: "r", sensitivity: "normal", files: ["a.ts"], subtasks: ["T-1.1"], generated: false }, { title: "two", text: "t", reason: "r", sensitivity: "normal", files: ["b.ts"], subtasks: ["T-1.1"], generated: false }], omittedSteps: 0 } } });
const FETCHED = { state: "fetched", repository: "web", fetchError: null, branches: [], tourCommit: "c1", atTour: true };
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const read = (p: any) => ({ state: "read", repository: "web", subtask: p.subtask, branch: "b", below: "o", atTour: true, tourCommit: "c1", files: [], totals: { files: 0, added: 0, removed: 0 }, hit: [], limits: {} });

function setup(fetchReply: unknown = FETCHED) {
  const e = engine({ "code.fetch": () => fetchReply, "code.read": read });
  const store = new ReviewStore(e.reader, {}, () => {}, () => {});
  const model = () => reviewModel(D(), KEY, store, 1440, widthsFor(1440), false);
  /** What main.ts does at each drawing. */
  const draw = async () => {
    let m = model();
    if (m.wants.fetch !== null) store.bringBranches("a", KEY, "T-1", m.wants.fetch);
    await settle();
    m = model();
    if (m.wants.reads.length > 0) store.want("a", KEY, "T-1", m.wants.reads);
    await settle();
    return model();
  };
  return { e, store, model, draw };
}

test("one fetch per opening and one more per « Récupérer de nouveau »: none for a refresh, a change of step, or a redraw", async () => {
  const { e, store, model, draw } = setup();
  await draw(); await draw(); await draw();
  store.goTo(KEY, 1, 2);
  await draw();
  assert.equal(e.count("code.fetch"), 1);
  store.refetch("a", KEY, "T-1", model().repositories);
  assert.equal(model().fetching, true, "the tab says it fetches while the answer is out");
  assert.deepEqual(model().pills.map((p) => p.title), ["one", "two"], "the steps stay while the branches are fetched");
  await draw(); await draw();
  assert.equal(e.count("code.fetch"), 2);
  store.refetch("a", KEY, "T-1", model().repositories); store.refetch("a", KEY, "T-1", model().repositories);
  await draw();
  assert.equal(e.count("code.fetch"), 3, "a second click while the first fetch is out adds none");
});

test("each reason of the engine shows its gesture; the last resort is given only where no gesture settles it; git's text never reaches the screen", async () => {
  const cases: [unknown, string, string | null, boolean][] = [
    [{ state: "connection-closed", repository: "web" }, "connection-closed", "reopen", false],
    [{ state: "no-clone", why: "not-set", repository: "web" }, "no-clone", "project", false],
    [{ state: "no-clone", why: "not-a-clone", repository: "web" }, "no-clone", "project", false],
    [{ state: "no-remote", repository: "web", why: "team-unknown" }, "no-remote", null, true],
  ];
  for (const [reply, kind, gesture, manual] of cases) {
    const { draw, e } = setup(reply);
    const m = await draw();
    assert.deepEqual([m.blocked?.kind, (m.blocked as any)?.gesture, (m.blocked as any)?.manual], [kind, gesture, manual]);
    assert.equal(e.count("code.read"), 0);
    assert.equal(m.pills.length, 2, "the steps stay readable");
  }
  for (const why of ["timeout", "failed"]) {
    const m = await setup({ ...FETCHED, fetchError: why }).draw();
    assert.deepEqual(m.notes.filter((n) => n.kind === "fetch-failed").map((n: any) => [n.why, n.gesture]), [[why, "retry"]], "what the clone holds is read, and the retry is offered");
  }
});

test("a fetch the host refuses (an error of the engine) is a failure with « Récupérer de nouveau », whatever text came with it", async () => {
  const e = engine({ "code.fetch": () => { throw new Error("fatal: could not read from 'ssh://evil; rm -rf'"); }, "code.read": read });
  const store = new ReviewStore(e.reader, {}, () => {}, () => {});
  const m0 = reviewModel(D(), KEY, store, 1440, widthsFor(1440), false);
  store.bringBranches("a", KEY, "T-1", m0.wants.fetch!);
  await settle();
  const m = reviewModel(D(), KEY, store, 1440, widthsFor(1440), false);
  assert.deepEqual(m.blocked, { kind: "fetch-failed", gesture: "retry", manual: true });
  assert.ok(!JSON.stringify(m.blocked).includes("evil"));
});
