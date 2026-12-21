import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanObservation, entryFrom, parseEntry, proposalEntryId, qaEntryId, sortEntries } from "../src/ticket/notebook.ts";

const obs = { kind: "old-defect" as const, title: "Old rounding", files: ["src/a.ts"], text: "It rounds down.", urgent: false };
const at = { id: "qa-3-0", ticket: "T-1", event: "3", at: "2026-12-21T10:00:00.000Z", author: "qa" as const };

// T-113 (règle 1) : un texte d'agent est nettoyé avant d'être écrit : pas de caractère de contrôle ni d'invisible, un titre sur une ligne.
test("an entry is cleaned and bounded before it is written", () => {
  const e = entryFrom(at, { ...obs, title: "Old\n## title​", text: "a\u001b[31mred‮\nb", files: ["a.ts\n", " "] });
  assert.equal(e?.title, "Old ## title");
  assert.equal(e?.text, "a[31mred\nb");
  assert.deepEqual(e?.files, ["a.ts"]);
  assert.equal(entryFrom(at, { ...obs, title: "x".repeat(301) }), null);
  assert.equal(entryFrom(at, { ...obs, text: "  " }), null);
  assert.equal(entryFrom(at, { ...obs, kind: "idea", urgent: true }), null, "urgent is for a vulnerability");
  assert.equal(entryFrom({ ...at, id: "../x" }, obs), null);
  assert.equal(cleanObservation({ ...obs, kind: "minor" as never }), null);
});

test("ids are drawn from the event and the rank, or the proposal and the rank", () => {
  assert.equal(qaEntryId("12", 3), "qa-12-3");
  assert.equal(proposalEntryId("000045", 1), "fu-000045-1");
});

// Un bug qui est arrivé (T-113.6) : l'auteur d'une entrée du Pilote est `pilot` ; l'ancienne valeur `human-review` se lit comme `pilot`.
test("an entry written with the old author human-review is read as pilot", () => {
  const e = entryFrom({ ...at, author: "pilot" }, obs)!;
  assert.equal(parseEntry({ ...e, author: "human-review" })?.author, "pilot");
  assert.equal(parseEntry({ ...e, author: "pilot" })?.author, "pilot");
});

test("parseEntry reads only what the notebook writes, and sortEntries is stable", () => {
  const e = entryFrom(at, obs)!;
  assert.deepEqual(parseEntry(JSON.parse(JSON.stringify(e))), e);
  assert.equal(parseEntry({ ...e, author: "root" }), null);
  assert.equal(parseEntry({ ...e, urgent: "true" }), null);
  assert.equal(parseEntry(null), null);
  const same = [{ ...e, id: "qa-2-0" }, { ...e, id: "qa-1-0" }];
  assert.deepEqual(sortEntries(same).map((x) => x.id), ["qa-1-0", "qa-2-0"]);
});
