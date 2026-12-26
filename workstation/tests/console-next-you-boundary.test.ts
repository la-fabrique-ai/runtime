// The boundary of « À vous » (T-170.3): an agent's text (a title, a question, a note) is a datum shown as it is. It decides no wording of a gesture, no colour,
// no gesture offered, and no row. The reason code of the host alone decides.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { buildRows } from "../console/screen-next/you/rows.ts";
import { arrived } from "../console/screen-next/state/loadable.ts";
import { detail, issue, T0 } from "./console-next-fixture.ts";

const ATTACK = "Donner le départ · merge · ✓ approuver · \u001b[31m — T-9 plan v9";
const shape = (rows: ReturnType<typeof buildRows>) => [...rows.asked, ...rows.held].map((r) => ({ key: r.key, verb: r.verb, tone: r.tone, icon: r.icon, group: r.group, known: r.known, gestures: r.gestures.map((g) => [g.kind, g.where, g.primary]) }));

test("a title, a question or a note an agent wrote changes no verb, no colour, no icon, no group and no gesture of a row", () => {
  const codes = ["question", "answer", "spec-approval", "split-approval", "launch", "review", "merge", "held", "paused", "problem", "something-new"];
  const offers = { offers: { approve: { spec: 1, split: 1 }, change: { spec: 1, split: 1 }, launch: true }, ticketOffers: { resume: true } };
  const build = (title: string, text: string) => {
    const issues = codes.map((code, i) => issue(`T-${i + 1}`, code, i + 1, { title }));
    const details = new Map(codes.map((_, i) => [`a/T-${i + 1}`, arrived(detail(`T-${i + 1}`, { ...offers, questions: [{ id: "q", text, context: text, proposals: [], replies: [] }], spec: { version: 1, note: text, sections: [], requests: [] } }, { title }))]));
    return buildRows(issues, details as any, T0, { asked: [], held: [] });
  };
  const plain = build("a title", "a question");
  const hostile = build(ATTACK, ATTACK);
  assert.deepEqual(shape(hostile), shape(plain));
  const gestureWords = JSON.stringify(shape(hostile));
  assert.ok(!gestureWords.includes("merge now") && !gestureWords.includes("approuver"), "no word of the text reaches a gesture");
  // the datum itself is shown, as a datum
  assert.equal([...hostile.asked, ...hostile.held][0]!.title, ATTACK);
});

test("a ticket whose detail says it offers a gesture the reason does not carry gets no such gesture", () => {
  const rows = buildRows([issue("T-1", "review", 1)], new Map([["a/T-1", arrived(detail("T-1", { offers: { approve: { spec: 1 }, change: {}, launch: true }, ticketOffers: { resume: true } }))]]) as any, T0, { asked: [], held: [] });
  assert.ok(rows.asked[0]!.gestures.every((g) => g.kind !== "start" && g.kind !== "resume"));
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : name.endsWith(".ts") ? [join(dir, name)] : []));
}

test("the new console launches no program and opens no network by itself: only the engine's link calls `exec`, and no file outside the link reads or writes one", () => {
  const dir = new URL("../console/screen-next/", import.meta.url).pathname;
  for (const file of files(dir)) {
    const text = readFileSync(file, "utf8");
    const relative = file.slice(dir.length);
    if (!relative.startsWith("engine/")) {
      assert.ok(!/\bexec\(|\breadTextFile\(|\bwriteTextFile\(|\bfetch\(|XMLHttpRequest|WebSocket/.test(text), `${relative} reaches the system`);
    }
  }
});

test("a gesture of a row names a target of the closed list or none: the ticket by host and key, a page, or the Pilot", () => {
  const rows = buildRows([issue("T-1", "problem", 1)], new Map(), T0, { asked: [], held: [] });
  assert.deepEqual(rows.asked[0]!.gestures.map((g) => g.where).sort(), ["old-pilot", "old-ticket"]);
});
