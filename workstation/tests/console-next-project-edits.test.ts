// T-206.3, the state of the Project page's gestures here (rule 3, a state machine; rule 4 for the two irreversible ones): the CI field (read, typed, saved, refused, cancelled, a host without the verb),
// the folder picker (closed, open, the state of each folder, only a clone chosen), « Envoyer une version » and « Retirer » (they ask, a no does nothing), and hostile names cleaned and bounded.
// The store is driven with stand-ins for the engine; no wording is tested.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostSize } from "../console/engine/contract.ts";
import { projectModel } from "../console/screen-next/project/project-model.ts";
import type { CiValue } from "../console/screen-next/project/edit-types.ts";
import { arrived } from "../console/screen-next/state/loadable.ts";
import { ProjectEdits } from "../console/screen-next/store/project-edits-store.ts";
import type { Reply } from "../console/screen-next/engine/writes.ts";

type Call = { action: string; payload: Record<string, unknown> };
function setup(answers: Record<string, Reply | ((p: Record<string, unknown>) => Reply)> = {}, ci: CiValue | null | "absent" = { command: "pnpm run check", timeoutSeconds: 900 }) {
  const calls: Call[] = [];
  let reloads = 0;
  const shell = { host: "h" as string | null };
  const ask = async (action: string, payload: unknown): Promise<Reply> => {
    calls.push({ action, payload: payload as Record<string, unknown> });
    const a = answers[action];
    return typeof a === "function" ? a(payload as Record<string, unknown>) : a ?? { data: {} };
  };
  let changes = 0;
  const edits = new ProjectEdits(shell, ask, ask, () => { changes++; }, { ciOf: () => (ci === "absent" ? undefined : ci), reload: () => { reloads++; } });
  return { edits, calls, shell, reloads: () => reloads, changes: () => changes, writes: () => calls.filter((c) => c.action !== "folders.list") };
}

const repo = (more: object = {}): HostSize["repositories"][number] => ({ name: "web", repo: "acme/web", base: "main", readable: true, deployKey: true, clone: "~/w", ci: { command: "pnpm run check", timeoutSeconds: 900 }, lfs: false, specDir: null, ...more });
const size = (ciWrite: boolean): HostSize => ({ executors: { count: 1, memory: null, cpu: null, kind: null, disk: null }, control: { memory: null }, vm: false, repositories: [repo()], packages: [],
  settings: { executors: {}, tickets: {}, briefs: {} }, command: ["/bin/forge", "project", "--host", "h"], ...(ciWrite ? { ciWrite: true as const } : {}) });
const model = (s: ReturnType<typeof setup>, ciWrite = true) => projectModel({ size: arrived(size(ciWrite)), prepare: undefined, team: undefined, output: { open: false, executor: null, reads: new Map() }, expanded: new Set(), project: "p", edits: s.edits.edits() });
const rowOf = (m: ReturnType<typeof projectModel>, id: string) => m.repositories.cards[0]!.rows.find((r) => r.id === `repo:web:${id}`)!;

test("the CI: a host that announces the verb gets a field, one that does not gets the terminal; what is typed survives a new reading; Enregistrer sends the value that was read", async () => {
  const s = setup({ "ci.write": { data: { host: "h", repository: "web", ci: { command: "pnpm test", timeoutSeconds: 900 } } } });
  assert.deepEqual(rowOf(model(s, false), "ci").gestures.map((g) => g.kind), ["terminal"]);
  assert.deepEqual(rowOf(model(s), "ci").gestures.map((g) => g.kind), ["here"]);
  s.edits.openCi("web");
  s.edits.typeCi("pnpm test ");
  // A refresh builds the model again from a new reading (the CI changed on the host meanwhile): the field is still open with its text.
  const refreshed = projectModel({ size: arrived({ ...size(true), repositories: [repo({ ci: { command: "other" } })] }), prepare: undefined, team: undefined, output: { open: false, executor: null, reads: new Map() }, expanded: new Set(), project: null, edits: s.edits.edits() });
  assert.equal(refreshed.repositories.cards[0]!.rows.find((r) => r.id === "repo:web:ci")!.editor?.changed, true);
  assert.equal(s.edits.edits().ci?.text, "pnpm test ");
  await s.edits.saveCi();
  assert.deepEqual(s.calls.map((c) => [c.action, c.payload]), [["ci.write", { host: "h", repository: "web", ci: { command: "pnpm test", timeoutSeconds: 900 }, from: { command: "pnpm run check", timeoutSeconds: 900 } }]]);
  assert.equal(s.edits.edits().ci, null, "saved: the field closes");
  assert.equal(s.reloads(), 1, "and the page reads the project again");
});

test("the CI: a refusal is said and keeps what is typed; an unchanged field sends nothing; Annuler closes without a call; an empty field removes the CI", async () => {
  const s = setup({ "ci.write": { error: { code: "stale", message: "changed" } } });
  s.edits.openCi("web"); s.edits.typeCi("pnpm test");
  await s.edits.saveCi();
  const ci = s.edits.edits().ci!;
  assert.equal(ci.text, "pnpm test");
  assert.notEqual(ci.error, null);
  assert.equal(ci.saving, false);
  assert.notEqual(rowOf(model(s), "ci").editor?.error, null);
  assert.equal(s.reloads(), 0);
  s.edits.typeCi("pnpm run check");
  await s.edits.saveCi();
  assert.equal(s.calls.length, 1, "the same value as read: nothing is sent");
  s.edits.cancelCi();
  assert.equal(s.edits.edits().ci, null);
  assert.equal(s.calls.length, 1);
  const removing = setup({ "ci.write": { data: {} } });
  removing.edits.openCi("web"); removing.edits.typeCi("   ");
  await removing.edits.saveCi();
  assert.equal(removing.calls[0]!.payload.ci, null);
});

test("the CI: a host without the verb (nothing read to write on) opens no field; an unknown outcome is said and the project is read again", async () => {
  const none = setup({}, "absent");
  none.edits.openCi("web");
  assert.equal(none.edits.edits().ci, null);
  const lost = setup({ "ci.write": { error: { code: "outcome_unknown", message: "?" } } });
  lost.edits.openCi("web"); lost.edits.typeCi("x");
  await lost.edits.saveCi();
  assert.equal(lost.reloads(), 1);
  assert.equal(lost.edits.edits().ci?.text, "x");
});

const folders = (entries: object[], more: object = {}) => ({ data: { host: "h", repository: "web", repo: "acme/web", path: "/home/me/Workspace", shown: "~/Workspace", parent: "/home/me", entries, truncated: false, ...more } });
const ENTRIES = [{ name: "web", state: "clone", choosable: true }, { name: "web-wt", state: "worktree", choosable: false }, { name: "studio", state: "other", choosable: false }, { name: "notes", state: "not-git", choosable: false }];

test("the picker: closed, open (each folder says what it is), only a clone is offered « Choisir ce dossier », and the choice names the listed folder", async () => {
  const s = setup({ "folders.list": folders(ENTRIES), "clone.choose": { data: { host: "h", repository: "web", path: "/home/me/Workspace/web", shown: "~/Workspace/web" } } });
  assert.equal(model(s).repositories.cards[0]!.picker, null);
  await s.edits.openPicker("web");
  const picker = () => model(s).repositories.cards[0]!.picker!;
  const body = picker().body;
  assert.deepEqual(body.kind === "list" && body.entries.map((e) => [e.name, e.state, e.choosable]), [["web", "clone", true], ["web-wt", "worktree", false], ["studio", "other", false], ["notes", "not-git", false]]);
  for (const name of ["web-wt", "studio", "notes"]) {
    s.edits.select(name);
    assert.equal(picker().canChoose, false, name);
    await s.edits.choose();
  }
  assert.equal(s.writes().length, 0, "nothing else than a clone is ever sent to the engine");
  s.edits.select("web");
  assert.equal(picker().canChoose, true);
  await s.edits.choose();
  assert.deepEqual(s.writes().map((c) => [c.action, c.payload]), [["clone.choose", { host: "h", repository: "web", path: "/home/me/Workspace/web" }]]);
  assert.equal(s.edits.edits().picker, null, "chosen: the picker closes");
  assert.equal(s.reloads(), 1);
});

test("the picker: a folder opens by its listed name, the parent by the listed parent; a refusal of the engine is said and the picker stays; Fermer closes it", async () => {
  const s = setup({ "folders.list": folders(ENTRIES), "clone.choose": { error: { code: "failed", message: "not a clone" } } });
  await s.edits.openPicker("web");
  s.edits.openFolder("../etc");
  s.edits.openFolder("notes");
  await Promise.resolve();
  s.edits.parentFolder();
  await Promise.resolve();
  assert.deepEqual(s.calls.map((c) => c.payload.path), [undefined, "/home/me/Workspace/notes", "/home/me"]);
  s.edits.select("web");
  await s.edits.choose();
  assert.notEqual(s.edits.edits().picker?.error, null);
  assert.notEqual(s.edits.edits().picker, null);
  await s.edits.openPicker("web");
  assert.equal(s.edits.edits().picker, null);
});

test("a hostile folder name is left out and a long text is cut: the page shows only what it can say", async () => {
  const s = setup({ "folders.list": folders([{ name: "ok", state: "clone", choosable: true }, { name: "bad\u202Ename", state: "clone", choosable: true }, { name: "x".repeat(500), state: "other", choosable: false }, { name: "odd", state: "evil", choosable: true }], { shown: `~/${"y".repeat(900)}` }) });
  await s.edits.openPicker("web");
  const p = model(s).repositories.cards[0]!.picker!;
  assert.deepEqual(p.body.kind === "list" && p.body.entries.map((e) => e.name), ["ok"]);
  assert.ok((p.shown ?? "").length <= 300);
});

const PLAN = { data: { host: "h", repository: "web", sent: false, folder: "~/w/.runtime/prepare", fingerprint: "ab".repeat(32), files: 3 } };

test("« Envoyer une version » asks first with what would go; a no sends nothing; a yes sends the version that was shown; the answer is said", async () => {
  const s = setup({ "prepare.send": (p) => p.confirm === true ? { data: { ...PLAN.data, sent: true, executors: [{ executor: "e1", effect: "redone" }] } } : PLAN });
  await s.edits.askSend("web");
  const m = () => model(s).executors.send!;
  assert.deepEqual([m().phase, m().folder, m().version, m().files], ["asking", "~/w/.runtime/prepare", "abababa", 3]);
  assert.deepEqual(s.calls.map((c) => c.payload.confirm), [undefined], "asking sends nothing");
  s.edits.cancelSend();
  assert.equal(model(s).executors.send, null);
  assert.equal(s.calls.length, 1, "a no is no call");
  await s.edits.confirmSend();
  assert.equal(s.calls.length, 1, "a yes without a question open does nothing");
  await s.edits.askSend("web");
  await s.edits.confirmSend();
  assert.deepEqual(s.calls.at(-1)!.payload, { host: "h", repository: "web", confirm: true, fingerprint: "ab".repeat(32) });
  assert.equal(m().phase, "done");
  assert.equal(s.reloads(), 1);
});

test("« Envoyer une version »: a folder that changed (the engine refuses) is said and nothing is shown as sent; an unknown outcome reads the project again", async () => {
  const s = setup({ "prepare.send": (p) => p.confirm === true ? { error: { code: "stale", message: "changed" } } : PLAN });
  await s.edits.askSend("web");
  await s.edits.confirmSend();
  assert.equal(model(s).executors.send!.phase, "failed");
  const lost = setup({ "prepare.send": (p) => p.confirm === true ? { error: { code: "outcome_unknown", message: "?" } } : PLAN });
  await lost.edits.askSend("web");
  await lost.edits.confirmSend();
  assert.equal(lost.reloads(), 1);
});

test("« Retirer » asks first: a no does nothing, a yes closes the question and tells the caller to open the terminal; the engine is never asked", () => {
  const s = setup();
  assert.equal(s.edits.confirmRemove(), false, "no question open: no terminal");
  s.edits.askRemove("web");
  assert.equal(model(s).repositories.cards[0]!.removing, true);
  s.edits.cancelRemove();
  assert.equal(model(s).repositories.cards[0]!.removing, false);
  assert.equal(s.edits.confirmRemove(), false);
  s.edits.askRemove("web");
  assert.equal(s.edits.confirmRemove(), true);
  assert.equal(s.edits.edits().remove, null);
  assert.equal(s.calls.length, 0);
});
