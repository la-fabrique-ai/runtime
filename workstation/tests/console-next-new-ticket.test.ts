// « Nouveau ticket » of the page « Tickets » (T-178.3), on the store behind the form: a nominal case (created through `tickets.new`, the page of the ticket opened) and a
// failure (the host refuses: its sentence is shown, the typed text is not lost). The state of the form, not its words nor its layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { NewTicketStore } from "../console/screen-next/store/new-ticket-store.ts";
import type { Reader } from "../console/screen-next/store/shell-store.ts";

function setup(answer: (payload: any) => unknown) {
  const sent: { action: string; payload: any }[] = [];
  const opened: [string, string][] = [];
  const write: Reader = async (action, payload) => { sent.push({ action, payload }); return answer(payload) as any; };
  const s = new NewTicketStore(write, () => "a", () => 1_000, (host, key) => opened.push([host, key]), () => {});
  return { s, sent, opened };
}

test("a title and a need create the ticket through tickets.new only, then its page opens", async () => {
  const x = setup(() => ({ data: { issueKey: "T-77", already: false } }));
  x.s.open();
  assert.equal(await x.s.submit("  Export CSV  ", "Exporter les commandes.\nEn deux lignes."), true);
  assert.deepEqual(x.sent.map((w) => w.action), ["tickets.new"]);
  assert.deepEqual({ ...x.sent[0]!.payload, gesture: "g" }, { host: "a", title: "Export CSV", text: "Exporter les commandes.\nEn deux lignes.", gesture: "g" });
  assert.match(x.sent[0]!.payload.gesture, /^[A-Za-z0-9._-]{1,64}$/);
  assert.deepEqual(x.opened, [["a", "T-77"]]);
  assert.deepEqual(x.s.state, { open: false });
});

test("the host's refusal is shown as it said it, the form stays open and a second press sends a new ticket", async () => {
  let answer: unknown = { error: { code: "failed", message: "Le dépôt est à préciser (todo, web)." } };
  const x = setup(() => answer);
  x.s.open();
  assert.equal(await x.s.submit("Titre", "Besoin"), false);
  assert.deepEqual(x.s.state, { open: true, sending: false, error: "Le dépôt est à préciser (todo, web)." });
  assert.deepEqual(x.opened, []);
  answer = { data: { issueKey: "T-78", already: false } };
  assert.equal(await x.s.submit("Titre", "Besoin"), true);
  assert.equal(x.sent.length, 2);
  assert.notEqual(x.sent[0]!.payload.gesture, x.sent[1]!.payload.gesture);
});

test("an empty title, an empty need or a title over the verb's bound send nothing", async () => {
  const x = setup(() => ({ data: { issueKey: "T-1", already: false } }));
  x.s.open();
  for (const [title, need] of [["  ", "x"], ["x", " "], ["x".repeat(201), "x"]] as const) {
    assert.equal(await x.s.submit(title, need), false);
    assert.equal((x.s.state as { error: string | null }).error !== null, true);
  }
  assert.deepEqual(x.sent, []);
});

test("an unknown outcome sends the same gesture again for the same text, so the host never creates two tickets", async () => {
  let answer: unknown = { error: { code: "outcome_unknown", message: "?" } };
  const x = setup(() => answer);
  x.s.open();
  assert.equal(await x.s.submit("Titre", "Besoin"), false);
  answer = { data: { issueKey: "T-79", already: true } };
  assert.equal(await x.s.submit("Titre", "Besoin"), true);
  assert.equal(x.sent[0]!.payload.gesture, x.sent[1]!.payload.gesture);
});
