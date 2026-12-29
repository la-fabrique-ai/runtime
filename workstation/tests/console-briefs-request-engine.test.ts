// T-214.3, the engine side of « Créer les tickets » (rules 1, 2 and 4): what goes to the host is the set, the entry and the human's cleaned word and nothing of a brief (a hostile name does not
// leave); the engine asks the host only under the capability `briefs.requests`; the ticked options are written first and a failed write stops the gesture; a read of the page sends nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const VERBS = ["briefs.request-tickets", "briefs.requests", "briefs.request-withdraw", "briefs.options-set", "briefs.versions", "briefs.remove"];
const HELLO = (capabilities: string[] = ["briefs.requests"]) => ({ protocol: 1, commit: "a".repeat(40), verbs: VERBS, capabilities });
const sent = (r: ReturnType<typeof runtime>) => r.calls().filter((c) => c.verb.startsWith("briefs.") && c.verb !== "briefs.requests").map((c) => [c.verb, c.params]);
const host = (t: Parameters<typeof runtime>[0], capabilities?: string[]) => {
  const r = runtime(t);
  r.put("hello", HELLO(capabilities));
  r.put("briefs.request-tickets", { set: "notes", entry: "d.md", state: "queued", rank: 2 });
  r.put("briefs.request-withdraw", { set: "notes", entry: "d.md", withdrawn: true });
  r.put("briefs.options-set", { set: "notes", entry: "d.md", options: ["launch"] });
  return r;
};

test("the request carries the set, the entry and the cleaned word only: no text of a brief", async (t) => {
  const r = host(t);
  const { data, error } = await r.action("briefs.requestTickets", { set: "notes", entry: "d.md", note: "  Tranche\u202e le <b>point</b>\n`x` [forge] \u200bici  ", text: "BRIEF TEXT", title: "T" });
  assert.equal(error, undefined);
  assert.deepEqual([data.state, data.rank], ["queued", 2]);
  // Only the three fields; the word has no control, bidi, invisible, markup or bracket left.
  assert.deepEqual(sent(r), [["briefs.request-tickets", { set: "notes", entry: "d.md", note: "Tranche le bpoint/b x forge ici" }]]);
});

test("no word: no field; a word that is too long, or not a text, is refused and nothing leaves", async (t) => {
  const r = host(t);
  assert.equal((await r.action("briefs.requestTickets", { set: "notes", entry: "d.md" })).error, undefined);
  assert.deepEqual(sent(r), [["briefs.request-tickets", { set: "notes", entry: "d.md" }]]);
  const before = sent(r).length;
  const long = await r.action("briefs.requestTickets", { set: "notes", entry: "d.md", note: "x".repeat(301) });
  const huge = await r.action("briefs.requestTickets", { set: "notes", entry: "d.md", note: "x".repeat(5000) });
  const odd = await r.action("briefs.requestTickets", { set: "notes", entry: "d.md", note: 12 });
  assert.deepEqual([long.error !== undefined, huge.error !== undefined, odd.error !== undefined], [true, true, true]);
  assert.equal(sent(r).length, before);
  // 300 characters fit.
  assert.equal((await r.action("briefs.requestTickets", { set: "notes", entry: "d.md", note: "é".repeat(300) })).error, undefined);
});

test("a hostile name does not leave: nothing is sent to the host for it", async (t) => {
  const r = host(t);
  const bad = ["..", "a/b", ".forge", "x\n[forge] brief", "../x", "", "a\u0000b"];
  const refused = [];
  for (const entry of bad) refused.push(await r.action("briefs.requestTickets", { set: "notes", entry }));
  refused.push(await r.action("briefs.requestTickets", { set: "../notes", entry: "d.md" }));
  refused.push(await r.action("briefs.requestWithdraw", { set: "notes", entry: "a/b" }));
  refused.push(await r.action("briefs.optionsSet", { set: "notes", entry: "..", options: [] }));
  assert.deepEqual(refused.map((x) => x.error !== undefined), refused.map(() => true));
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("briefs.")), []);
});

test("a host without the capability is never called for these verbs, and says it is too old", async (t) => {
  const r = host(t, ["briefs.protocol"]);
  const results = [
    await r.action("briefs.requestTickets", { set: "notes", entry: "d.md" }),
    await r.action("briefs.requestWithdraw", { set: "notes", entry: "d.md" }),
    await r.action("briefs.optionsSet", { set: "notes", entry: "d.md", options: ["launch"] }),
  ];
  assert.deepEqual(results.map((x) => x.error?.code), ["host_outdated", "host_outdated", "host_outdated"]);
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("briefs.")), []);
});

test("the ticked options are written before the request; a failed write stops the gesture", async (t) => {
  const r = host(t);
  assert.equal((await r.action("briefs.requestTickets", { set: "notes", entry: "d.md", note: "ok", options: ["approve-spec", "launch"] })).error, undefined);
  assert.deepEqual(sent(r), [
    ["briefs.options-set", { set: "notes", entry: "d.md", options: ["approve-spec", "launch"] }],
    ["briefs.request-tickets", { set: "notes", entry: "d.md", note: "ok" }],
  ]);
  // The write is refused by the host: no request leaves.
  const r2 = host(t);
  r2.put("briefs.options-set", { v: 1, ok: false, error: { code: "refused", message: "ce brief a déjà des tickets" } });
  const failed = await r2.action("briefs.requestTickets", { set: "notes", entry: "d.md", options: ["launch"] });
  assert.match(failed.error.message, /déjà des tickets/);
  assert.deepEqual(sent(r2).map((c) => c[0]), ["briefs.options-set"]);
  // An option outside the closed list, or twice, is refused before the host is asked.
  const r3 = host(t);
  const off = [await r3.action("briefs.requestTickets", { set: "notes", entry: "d.md", options: ["rm"] }), await r3.action("briefs.requestTickets", { set: "notes", entry: "d.md", options: ["launch", "launch"] })];
  assert.deepEqual(off.map((x) => x.error !== undefined), [true, true]);
  assert.deepEqual(sent(r3), []);
});

test("withdrawing a request: the host's `stale` (already begun) is said as it came", async (t) => {
  const r = host(t);
  assert.equal((await r.action("briefs.requestWithdraw", { set: "notes", entry: "d.md" })).data.withdrawn, true);
  r.put("briefs.request-withdraw", { v: 1, ok: false, error: { code: "stale", message: "déjà commencée" } });
  const late = await r.action("briefs.requestWithdraw", { set: "notes", entry: "d.md" });
  assert.deepEqual([late.error.code, late.error.message], ["stale", "déjà commencée"]);
});
