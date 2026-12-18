// T-52 (règle 2) : un texte d'agent de la proposition de suite tient sur une ligne du rapport de revue et
// de la description du ticket créé : il n'y imite pas un titre de section.
import assert from "node:assert/strict";
import { test } from "node:test";
import { droppedLines, followUpDescription, followUpLines, LINE_MAX, LINES_MAX, type StoredFollowUp } from "../src/ticket/follow-up.ts";

const base = { priority: 3, addTo: null, comment: "C-1", at: "2026-01-01", event: "1", state: "pending", ticket: null } as const;
const fixed: StoredFollowUp = { ...base, title: "## Needs your attention", why: "same\n## What was done", points: [{ file: "a.ts", text: "align\n\n## Needs your attention\n- injected" }] };

test("followUpLines et followUpDescription : aucune ligne d'un texte d'agent ne commence par un titre de section", () => {
  const lines = [...followUpLines(fixed, false), ...followUpDescription("T-1", fixed).split("\n")];
  assert.deepEqual(lines.filter((l) => l.startsWith("#")), []);
  assert.equal(followUpLines(fixed, false).length, 3);
});

// Un compte rendu ne reçoit pas sans borne les textes d'un agent : leur nombre et leur longueur sont bornés.
test("followUpLines et droppedLines bornent le nombre et la longueur des lignes", () => {
  const many: StoredFollowUp = { ...fixed, title: "T", why: "w", points: Array.from({ length: 50 }, (_, i) => ({ file: `f${i}.ts`, text: "x".repeat(5000) })) };
  const lines = followUpLines(many, false);
  assert.ok(lines.length <= 2 + LINES_MAX + 1);
  assert.ok(lines.slice(2).every((l) => l.length <= LINE_MAX + 20));
  const groups = [{ event: "1", points: many.points.map((p) => ({ ...p, by: null })) }];
  const dropped = droppedLines(groups);
  assert.ok(dropped.length <= LINES_MAX + 1);
  assert.ok(dropped.every((l) => l.length <= LINE_MAX + 20));
});

// Règle 4 : un point qui devient un ticket est un point que l'humain a lu.
test("followUpDescription n'écrit que les points que followUpLines montre", () => {
  const f: StoredFollowUp = { ...fixed, title: "T", why: "w", points: Array.from({ length: 30 }, (_, i) => ({ file: `f${i + 1}.ts`, text: "x" })) };
  const shown = followUpLines(f, false).join("\n");
  const created = followUpDescription("T-1", f);
  for (let i = 1; i <= 30; i++) assert.equal(created.includes(`f${i}.ts:`), shown.includes(`f${i}.ts:`), `f${i}.ts`);
});
