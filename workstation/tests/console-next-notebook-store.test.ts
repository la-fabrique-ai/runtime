// The store of the page « Carnet » (T-212.2): read when the page opens and every 30 s while it is shown, a read that fails keeps the page, a host without the notebook says so,
// « Consolider maintenant » is the only write (one request at a time, a refusal in one line), the subject opened and « tout afficher ».
import assert from "node:assert/strict";
import { test } from "node:test";
import { NotebookStore } from "../console/screen-next/store/notebook-store.ts";
import { NOTEBOOK_EVERY_MS } from "../console/screen-next/store/shell-store.ts";

const ENTRY = { id: "o1", ticket: "T-1", event: null, at: "2026-12-20T10:00:00.000Z", kind: "idea", files: [], title: "t", text: "x", urgent: false, author: "qa" };
const NOTEBOOK = { host: "a", canPage: true, entries: [ENTRY], truncated: false, pending: ["o1"], consolidation: { requested: false, running: false, failures: 0, stopped: false } };

function make(answers: Record<string, () => unknown>) {
  const calls: { action: string; payload: any }[] = [];
  let at = 0;
  const reply = async (action: string, payload: unknown) => {
    calls.push({ action, payload });
    const out = answers[action]?.();
    if (out === undefined) return { error: { code: "x", message: `no ${action}` } };
    return out instanceof Error ? { error: { code: (out as any).code ?? "refused", message: out.message } } : { data: out };
  };
  const kept: boolean[] = [];
  const s = new NotebookStore({ host: "a" } as any, reply, reply, () => at, () => {}, false, (a) => kept.push(a));
  return { s, calls, kept, advance: (ms: number) => { at += ms; }, sent: (a: string) => calls.filter((c) => c.action === a).length };
}
const settle = () => new Promise((r) => setImmediate(r));

test("the notebook is read when the page opens, then every 30 s while it is shown, and not once it is closed", async () => {
  const { s, advance, sent, kept } = make({ "notebook.read": () => NOTEBOOK });
  s.open();
  await settle();
  assert.equal(sent("notebook.read"), 1);
  assert.deepEqual(kept, [true]);
  advance(NOTEBOOK_EVERY_MS - 1); s.tick(); await settle();
  assert.equal(sent("notebook.read"), 1);
  advance(1); s.tick(); await settle();
  assert.equal(sent("notebook.read"), 2);
  s.close();
  advance(NOTEBOOK_EVERY_MS); s.tick(); await settle();
  assert.equal(sent("notebook.read"), 2);
  assert.equal(s.model().state, "ready");
});

test("a failed read keeps the page already read, marked old; a host that does not know the notebook says so", async () => {
  let down: Error | null = null, old = false;
  const { s, advance } = make({ "notebook.read": () => (old ? Object.assign(new Error("update"), { code: "host_outdated" }) : down ?? NOTEBOOK) });
  s.open(); await settle();
  down = new Error("down"); advance(NOTEBOOK_EVERY_MS); s.tick(); await settle();
  const m = s.model() as any;
  assert.equal(m.state, "ready");
  assert.equal(m.stale, "down");
  old = true; advance(NOTEBOOK_EVERY_MS); s.tick(); await settle();
  assert.equal(s.model().state, "outdated");
});

test("« Consolider maintenant » sends one request, a refusal is one line, and the notebook is read again", async () => {
  let refuse = true;
  const { s, sent } = make({ "notebook.read": () => NOTEBOOK, "notebook.consolidate": () => (refuse ? new Error("Rien n’attend.") : { host: "a", pending: 1, running: false, already: false }) });
  s.open(); await settle();
  await s.consolidate();
  assert.equal(sent("notebook.consolidate"), 1);
  assert.match(s.said ?? "", /Rien n’attend/);
  assert.equal(s.asking, false);
  refuse = false;
  await s.consolidate();
  assert.equal(s.said, null);
  assert.ok(sent("notebook.read") >= 3, "read again after each gesture");
});

test("while a request is on its way the button is inactive in its place, and a second gesture sends nothing", async () => {
  let release: (v: unknown) => void = () => {};
  const calls: string[] = [];
  const reply = async (action: string) => { calls.push(action); if (action === "notebook.consolidate") return new Promise((r) => { release = r; }); return { data: NOTEBOOK }; };
  const s = new NotebookStore({ host: "a" } as any, reply as any, reply as any, () => 0, () => {});
  s.open(); await settle();
  const first = s.consolidate();
  await settle();
  assert.deepEqual((s.model() as any).button, { enabled: false, why: "asking" });
  await s.consolidate();
  assert.equal(calls.filter((c) => c === "notebook.consolidate").length, 1);
  release({ data: { host: "a", pending: 1, running: false, already: true } });
  await first;
  assert.match(s.said ?? "", /déjà demandée/);
});

test("a subject opens on a click and closes on the second; « tout afficher » is kept for that subject; opening the page again starts from the default view", async () => {
  const { s } = make({ "notebook.read": () => NOTEBOOK });
  s.open(); await settle();
  s.toggleSubject("s1"); assert.equal(s.view.opened, "s1");
  s.toggleSubject("s1"); assert.equal(s.view.opened, null);
  s.showAll("s1"); s.setTab("pending"); s.setSort("seen");
  assert.ok(s.view.shownAll.has("s1"));
  s.close(); s.open();
  assert.equal(s.view.tab, "subjects");
  assert.equal(s.view.sort, "default");
});
