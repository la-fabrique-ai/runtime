// T-200.3: the gestures of the Pilot's session. An irreversible gesture (rule 4): « Nouvelle session » and « Relancer maintenant » cut the turn in progress and the conversation, so
// while the Pilot works they ask first and a no sends nothing; at rest they act at once. « Démarrer le Pilote » starts a session where none runs, through the same engine action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PilotSessionStore } from "../console/screen-next/store/pilot-session-store.ts";

type Sent = { action: string; payload: Record<string, unknown> };
function setup(answer: (payload: Record<string, unknown>) => unknown = () => ({ data: { working: false } })) {
  const sent: Sent[] = [];
  let changes = 0, after = 0;
  const store = new PilotSessionStore(async (action, payload) => { sent.push({ action, payload: payload as Record<string, unknown> }); return answer(payload as Record<string, unknown>) as never; }, () => { changes++; }, () => { after++; });
  return { store, sent, changes: () => changes, after: () => after };
}
const flush = () => new Promise((r) => setImmediate(r));

test("« Nouvelle session » while the Pilot works asks first and sends nothing; a no leaves everything as it was", async () => {
  const { store, sent } = setup();
  store.ask("h", true);
  assert.equal(store.confirming, true);
  assert.equal(sent.length, 0);
  store.no();
  await flush();
  assert.equal(store.confirming, false);
  assert.equal(sent.length, 0, "a no asks nothing of the host");
});

test("a yes sends the gesture once, with cut; at rest the gesture goes at once, without cut", async () => {
  const a = setup();
  a.store.ask("h", true);
  void a.store.yes("h");
  await flush();
  assert.deepEqual(a.sent, [{ action: "agents.restartPilot", payload: { host: "h", cut: true } }]);
  assert.equal(a.store.confirming, false);
  const b = setup();
  b.store.ask("h", false);
  await flush();
  assert.deepEqual(b.sent, [{ action: "agents.restartPilot", payload: { host: "h" } }]);
  assert.equal(b.after(), 1, "the screen reads the session again once the host answered");
});

test("the host that says « working » to a gesture sent without cut makes the screen ask, and nothing was cut", async () => {
  const { store, sent } = setup((p) => ({ data: { working: p.cut !== true } }));
  store.ask("h", false);
  await flush();
  assert.equal(store.confirming, true);
  assert.equal(sent.length, 1);
  void store.yes("h");
  await flush();
  assert.equal(sent.length, 2);
  assert.equal(sent[1]?.payload.cut, true);
  assert.equal(store.confirming, false);
});

test("« Démarrer le Pilote » is the same engine action, without cut, and asks nothing when none runs", async () => {
  const { store, sent } = setup();
  void store.start("h");
  await flush();
  assert.deepEqual(sent, [{ action: "agents.restartPilot", payload: { host: "h" } }]);
  assert.equal(store.confirming, false);
});

test("one gesture at a time, and a refusal of the host is kept to be told", async () => {
  let release: (v: unknown) => void = () => {};
  const { store, sent } = setup(() => new Promise((r) => { release = r; }) as never);
  void store.start("h");
  void store.start("h");
  store.ask("h", false);
  assert.equal(sent.length, 1);
  release({ error: { code: "pilot-agent-credential", message: "log in first" } });
  await flush();
  assert.equal(store.failed, "log in first");
  assert.equal(store.busy, false);
});

test("a yes never goes to another host than the one the question was asked for", async () => {
  const { store, sent } = setup();
  store.ask("a", true);
  assert.equal(store.confirmingFor("b"), false, "the question is not shown on another host");
  void store.yes("b");
  await flush();
  assert.equal(sent.length, 0);
  assert.equal(store.confirming, false);
});
