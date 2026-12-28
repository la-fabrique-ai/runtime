// The sample tickets are keyed by id in the bands model (and in the details): two lines with one id overwrite each other (T-203.8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { LINES } from "../console/sample/data.ts";

test("the sample ticket ids are unique, and each ticket a sample ticket waits for exists", () => {
  const ids = LINES.map((l) => l.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  for (const l of LINES) for (const d of l.dependsOn ?? []) assert.ok(ids.includes(d.id), `${l.id} waits for ${d.id}, which is not a sample ticket`);
});
