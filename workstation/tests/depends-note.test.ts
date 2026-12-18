// A satisfied wait that holds nothing says nothing in a line (T-28.2): the line stays null, a state a screen reads as "no block".
import assert from "node:assert/strict";
import { test } from "node:test";
import { dependsNote } from "../src/services/host/reading.ts";

test("a wait that is satisfied and holds nothing gives no note in a line", () => {
  assert.equal(dependsNote({ dependsOn: [{ id: "T-1", status: "done", satisfied: true }], retained: false }), null);
});
