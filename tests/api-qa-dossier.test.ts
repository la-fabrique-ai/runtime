// T-147 : la forme du dossier d'une QA, contrôlée par l'hôte au `done`, sans agent.
// Règle 1 (un secret est refusé), règle 2 (le rapport avec et sans les pièces ; un genre hors liste), règle 3 (un ok sans
// pièce est refusé, une pièce « rien » est acceptée, un ko n'en exige aucune).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQaReport } from "../host/src/container-api/missions.ts";
import { DELIVERY_KINDS, DELIVERY_NOTES_MAX, SUMMARY_MAX } from "../shared/src/container-api/qa-dossier.ts";

const parse = (v: object, secrets: string[] = []) => parseQaReport({ ticket: "T-1", ...v }, "T-1", secrets);
const ok = (over: Record<string, unknown> = {}) => ({
  verdict: "ok", defects: [], ran: ["ran the app"], review: { commit: "a".repeat(40), findings: [], notRead: [], deduced: [] },
  summary: "The ticket adds a column in the ticket list (host/, workstation/).",
  deliveryNotes: [{ kind: "variable", text: "Add FORGE_COLUMN_WIDTH to the host configuration." }],
  humanTests: [{ run: "forge tickets", expect: "a Width column" }],
  frameGap: "No frame given by the connector.",
  ...over,
});
const without = (field: string) => { const r: Record<string, unknown> = ok(); delete r[field]; return r; };

test("an ok report carries the four pieces as given; a report without them is the report of before", () => {
  const r = parse(ok());
  assert.equal(r.summary, "The ticket adds a column in the ticket list (host/, workstation/).");
  assert.deepEqual(r.deliveryNotes, [{ kind: "variable", text: "Add FORGE_COLUMN_WIDTH to the host configuration." }]);
  assert.deepEqual(r.humanTests, [{ run: "forge tickets", expect: "a Width column" }]);
  assert.equal(r.frameGap, "No frame given by the connector.");
  const ko = parse({ verdict: "ko", defects: [{ subtask: null, text: "it fails" }] });
  for (const k of ["summary", "deliveryNotes", "humanTests", "frameGap"]) assert.equal(k in ko, false);
});

test("an ok without a piece is refused, each piece by its name", () => {
  for (const k of ["summary", "deliveryNotes", "humanTests", "frameGap"]) assert.throws(() => parse(without(k)), new RegExp(`qa\\.${k}`));
});

test("a piece with nothing to say is present and marked: an empty list, the word Nothing.", () => {
  const r = parse(ok({ deliveryNotes: [], humanTests: [], frameGap: "Nothing." }));
  assert.deepEqual([r.deliveryNotes, r.humanTests, r.frameGap], [[], [], "Nothing."]);
  // The summary is the one piece that is never empty.
  assert.throws(() => parse(ok({ summary: "Nothing." })), /qa\.summary/);
});

test("a ko writes no piece and needs none; a ko that gives one is refused", () => {
  assert.deepEqual(parse({ verdict: "ko", defects: [{ subtask: null, text: "x" }] }).defects.length, 1);
  assert.throws(() => parse({ verdict: "ko", defects: [{ subtask: null, text: "x" }], summary: "s" }), /a ko report writes no dossier piece/);
});

test("a delivery note kind outside the closed list is refused, each kind of the list is accepted", () => {
  for (const kind of DELIVERY_KINDS) assert.equal(parse(ok({ deliveryNotes: [{ kind, text: "t" }] })).deliveryNotes?.[0]?.kind, kind);
  assert.throws(() => parse(ok({ deliveryNotes: [{ kind: "chore", text: "t" }] })), /deliveryNotes\[0\]\.kind must be one of/);
});

test("a piece is bounded", () => {
  assert.throws(() => parse(ok({ summary: "x".repeat(SUMMARY_MAX + 1) })), /qa\.summary is longer/);
  const many = Array.from({ length: DELIVERY_NOTES_MAX + 1 }, () => ({ kind: "migration", text: "t" }));
  assert.throws(() => parse(ok({ deliveryNotes: many })), /at most/);
  assert.throws(() => parse(ok({ humanTests: [{ run: "forge tickets" }] })), /expect/);
});

test("a piece that holds a secret is refused, in each piece, and the refusal never repeats it", () => {
  const value = "hunter2-the-value-forge-handed-out";
  const shape = "FORGE_TOKEN=ghp_" + "a".repeat(36);
  const texts: [string, Record<string, unknown>][] = [
    ["summary", { summary: `Uses ${value}` }],
    ["deliveryNotes", { deliveryNotes: [{ kind: "variable", text: `Set it to ${value}` }] }],
    ["humanTests", { humanTests: [{ run: `curl -H ${value}`, expect: "200" }] }],
    ["frameGap", { frameGap: `It breaks ${value}` }],
  ];
  for (const [k, over] of texts) {
    assert.throws(() => parse(ok(over), [value]), (e: Error) => e.message.includes(`qa.${k}`) && !e.message.includes(value));
  }
  assert.throws(() => parse(ok({ deliveryNotes: [{ kind: "variable", text: shape }] })), (e: Error) => /secret/.test(e.message) && !e.message.includes(shape));
});
