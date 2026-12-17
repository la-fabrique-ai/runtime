// What a ticket says of the tickets it waits for (T-28.2): a satisfied wait is silent in a line (it reads as a block),
// kept in the ticket's own page; a ticket held back only by its mirror says so.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dependsNote } from "../src/services/host/reading.ts";

const done = [{ id: "T-1", status: "done", satisfied: true }];
const open = [{ id: "T-1", status: "dev", satisfied: false }];

test("a wait that is satisfied and holds nothing says nothing in a line, and its trace stays in the detail", () => {
  assert.equal(dependsNote({ dependsOn: done, retained: false }), null);
  assert.match(dependsNote({ dependsOn: done, retained: false }, true) ?? "", /^waited for T-1 done$/);
  assert.match(dependsNote({ dependsOn: open, retained: true }) ?? "", /held back, not launched: waits for T-1 dev/);
});

test("a ticket held back with everything it waited for done says its mirror holds it", () => {
  assert.match(dependsNote({ dependsOn: done, retained: true, mirrorWait: "runtime: its mirror lacks it" }) ?? "", /held back, not launched: runtime: its mirror lacks it/);
  assert.doesNotMatch(dependsNote({ dependsOn: done, retained: true }) ?? "", /waits for/);
});
