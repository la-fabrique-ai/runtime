// The line written to the Pilot from « À vous » (T-170.3): the guards of the old panel, written again. The conversation is named by a reading right before the
// send and goes with it; one send at a time; an outcome not known is read back before another send; a text typed for an earlier conversation does not go
// without the human's consent; the closed refusals are told. Stand-in engine, no Herdr.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PilotWriter } from "../console/screen-next/store/pilot-writer.ts";
import { engine, refused } from "./console-next-fixture.ts";

const conv = (over: Record<string, unknown> = {}) => ({ host: "a", session: "idle", conversation: "11111111-1111-1111-1111-111111111111", accepts: true, truncated: false, messages: [{ who: "pilot", at: "t1", text: "hello" }], ...over });

function writer(handlers: Record<string, (p: any) => any>) {
  const e = engine(handlers);
  let now = 1_000_000;
  const w = new PilotWriter(e.reader, e.reader, () => now, () => {});
  return { w, ...e, advance: (ms: number) => { now += ms; } };
}

test("a line goes with the conversation the reading right before named; the text is trimmed", async () => {
  const t = writer({ "pilot.messages": () => conv(), "pilot.send": () => null });
  const r = await t.w.send("a", "  bonjour  ");
  assert.equal(r.kind, "sent");
  assert.deepEqual(t.calls.map((c) => c.action), ["pilot.messages", "pilot.send"]);
  assert.deepEqual(t.calls[1]!.payload, { host: "a", text: "bonjour", conversation: "11111111-1111-1111-1111-111111111111" });
  assert.equal((await t.w.send("a", "   ")).kind, "empty");
});

test("nothing is sent when forge does not say the Pilot takes a message, and each reason is told (blocked, a session that cannot be verified, offline, no conversation named)", async () => {
  for (const [reading, why] of [
    [conv({ accepts: false, session: "blocked" }), "blocked"], [conv({ accepts: false, session: "lost" }), "offline"], [conv({ accepts: false, session: "idle" }), "cannot"],
    [conv({ host: "b" }), "cannot"], [conv({ conversation: undefined }), "no conversation"], [refused("pilot_session_unverified"), "unverified"], [refused("failed"), "not read"],
  ] as const) {
    const t = writer({ "pilot.messages": () => reading, "pilot.send": () => null });
    const r = await t.w.send("a", "hi");
    assert.equal(r.kind, "refused", why);
    assert.equal(t.count("pilot.send"), 0, `${why}: nothing sent`);
  }
});

test("a text typed for an earlier conversation does not go without consent; consent sends it to the current one, and keeping it sends nothing", async () => {
  let current = "11111111-1111-1111-1111-111111111111";
  const t = writer({ "pilot.messages": () => conv({ conversation: current }), "pilot.send": () => null });
  await t.w.refresh("a");
  t.w.draftChanged("a", "h");
  current = "22222222-2222-2222-2222-222222222222"; // the Pilot's conversation changed
  const first = await t.w.send("a", "hello");
  assert.equal(first.kind, "consent");
  assert.equal(t.count("pilot.send"), 0);
  assert.deepEqual(t.w.consent && [t.w.consent.text, t.w.consent.conversation], ["hello", current]);
  t.w.keep();
  assert.equal(t.w.consent, null);
  assert.equal((await t.w.send("a", "hello", true)).kind, "sent");
  assert.equal(t.calls.at(-1)!.payload.conversation, current, "consent sends to the conversation named now");
});

test("a text typed when no conversation was known is bound to the one named by the reading before the send, and goes", async () => {
  const t = writer({ "pilot.messages": () => conv(), "pilot.send": () => null });
  t.w.draftChanged("a", "x");
  assert.equal((await t.w.send("a", "x")).kind, "sent");
});

test("one send at a time: a second press while the first is under way sends nothing", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const t = writer({ "pilot.messages": () => conv(), "pilot.send": async () => { await gate; return null; } });
  const first = t.w.send("a", "one");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await t.w.send("a", "two"), { kind: "busy" });
  release();
  assert.equal((await first).kind, "sent");
  assert.equal(t.count("pilot.send"), 1);
});

test("an outcome not known is read back before any other send: found in the conversation it was delivered, not found after a generous delay it was not", async () => {
  let messages: any[] = [{ who: "pilot", at: "t1", text: "hello" }];
  let answer: any = refused("outcome_unknown", "no ack");
  const t = writer({ "pilot.messages": () => conv({ messages }), "pilot.send": () => answer });
  const unknown = await t.w.send("a", "bonjour");
  assert.equal(unknown.kind, "unknown");
  assert.ok(t.w.pending);
  // the conversation does not hold it yet: still unknown, and no new send goes
  answer = null;
  const still = await t.w.send("a", "bonjour");
  assert.equal(still.kind, "unknown");
  assert.equal(t.count("pilot.send"), 1);
  // it arrives: settled, the typed text can be cleared, and the next press sends anew
  messages = [...messages, { who: "human", at: "t2", text: "bonjour" }];
  const settled = await t.w.send("a", "bonjour");
  assert.deepEqual([settled.kind, "clear" in settled && settled.clear], ["settled", true]);
  assert.equal(t.count("pilot.send"), 1, "reading it back did not send anything");
  assert.equal((await t.w.send("a", "bonjour")).kind, "sent");
  assert.equal(t.count("pilot.send"), 2);
});

test("after a generous delay a text that is not in the conversation is told not delivered (and sends again only on the next press)", async () => {
  const t = writer({ "pilot.messages": () => conv(), "pilot.send": () => refused("outcome_unknown") });
  await t.w.send("a", "bonjour");
  t.advance(130_000);
  const r = await t.w.send("a", "bonjour");
  assert.deepEqual([r.kind, "clear" in r && r.clear], ["settled", false]);
  assert.equal(t.w.pending, false);
});

test("a refusal of pilot.send is told in the engine's words and keeps the text; a closed refusal sets nothing unknown", async () => {
  const t = writer({ "pilot.messages": () => conv(), "pilot.send": () => refused("pilot_conversation_changed", "la conversation a changé") });
  const r = await t.w.send("a", "bonjour");
  assert.deepEqual([r.kind, "clear" in r && r.clear], ["refused", false]);
  assert.ok("text" in r && r.text.includes("la conversation a changé"));
  assert.equal(t.w.pending, false);
});

test("a text typed under one host does not go to another host's Pilot without consent", async () => {
  const t = writer({ "pilot.messages": (p) => conv({ host: p.host }), "pilot.send": () => null });
  await t.w.refresh("a");
  t.w.draftChanged("a", "x");
  assert.equal((await t.w.send("b", "x")).kind, "consent");
  assert.equal(t.count("pilot.send"), 0);
});

test("a text typed before the first reading is bound by a reading made at the first character, so a later conversation change asks consent", async () => {
  let current = "11111111-1111-1111-1111-111111111111";
  const t = writer({ "pilot.messages": () => conv({ conversation: current }), "pilot.send": () => null });
  t.w.draftChanged("a", "x");
  await new Promise((r) => setImmediate(r));
  current = "22222222-2222-2222-2222-222222222222";
  assert.equal((await t.w.send("a", "x")).kind, "consent");
  assert.equal(t.count("pilot.send"), 0);
});

test("a message with a joiner (an emoji family) is recognised as delivered when read back: the engine hands the text as stored", async () => {
  const text = "ok 👨‍👩‍👧 fine";
  let messages: any[] = [{ who: "pilot", at: "t1", text: "hello" }];
  const t = writer({ "pilot.messages": () => conv({ messages }), "pilot.send": () => refused("outcome_unknown", "no ack") });
  assert.equal((await t.w.send("a", text)).kind, "unknown");
  messages = [...messages, { who: "human", at: "t2", text, shown: text }];
  const settled = await t.w.send("a", text);
  assert.deepEqual([settled.kind, "clear" in settled && settled.clear], ["settled", true]);
});
