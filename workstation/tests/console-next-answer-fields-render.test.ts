// T-218.1: the field of a question is made before the question is drawn, never while drawing (rule 6, a bug that happened: Herdr App refuses
// `TextareaState.new` during a drawing; the tests' plain field did not). The factory here throws when called during a drawing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AnswerDrafts, type DraftField } from "../console/screen-next/shell/answer-drafts.ts";

class Field implements DraftField {
  text = "";
  value() { return this.text; }
  set_value(t: string) { this.text = t; }
}
const q = (id: string) => ({ kind: "question" as const, id });

function setup() {
  let drawing = false;
  const drafts = new AnswerDrafts(() => { if (drawing) throw new Error("cannot run during render"); return new Field(); }, async () => true);
  // What the screen does: the head of « Suivi » and the tab « Questions » only read.
  const draw = (questions: ReturnType<typeof q>[]) => { drawing = true; try { return questions.map((x) => drafts.field(x)); } finally { drawing = false; } };
  return { drafts, draw };
}

test("a drawing never makes a field: a question without one is drawn without, and the field is there at the next drawing", () => {
  const { drafts, draw } = setup();
  assert.deepEqual(draw([q("q1")]), [undefined]);
  drafts.ensure([q("q1")]);
  const [f] = draw([q("q1")]);
  assert.ok(f);
  assert.equal(draw([q("q1")])[0], f, "the same field each time, « Suivi » and « Questions » alike");
});

test("a question arriving while the ticket is open gets its field from the handler, and the typed text of the others is kept", () => {
  const { drafts, draw } = setup();
  drafts.ensure([q("q1")]);
  draw([q("q1")])[0]!.set_value("typed");
  drafts.ensure([q("q1"), q("q2")]);
  const [a, b] = draw([q("q1"), q("q2")]);
  assert.equal(a!.value(), "typed");
  assert.ok(b);
  drafts.clear();
  assert.deepEqual(draw([q("q1")]), [undefined], "another ticket opened: nothing is kept");
});

test("opening a ticket whose detail is cached: the handler empties the old drafts then makes the new fields, and the next drawing finds them", () => {
  const { drafts, draw } = setup();
  drafts.prepare("A", [q("q1")]);
  draw([q("q1")])[0]!.set_value("typed for A");
  drafts.prepare("B", [q("q2")]); // one notify: the ticket changed and its detail is already there
  assert.deepEqual(draw([q("q1")]), [undefined], "nothing typed for A is kept");
  const [f] = draw([q("q2")]);
  assert.ok(f, "B's field is there at the first drawing");
  assert.equal(f.value(), "");
  drafts.prepare("B", [q("q2")]);
  assert.equal(draw([q("q2")])[0], f, "the same ticket again: the field and its text stay");
  drafts.prepare(null, []);
  assert.deepEqual(draw([q("q2")]), [undefined]);
});
