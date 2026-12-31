import assert from "node:assert/strict";
import { test } from "node:test";
import { subtaskRows } from "../console/screen-next/ticket/subtasks.ts";

// T-258: a long title is a datum kept whole in its own cell of the row, apart from the pill (state): the shell gives the cell the width that is left (`min_w_0`).
test("sub-task row: a long title stays whole and is not carried by the state or the meta line", () => {
  const title = "A very long title ".repeat(12).trim();
  const detail = { mission: { subtaskLines: [{ id: "T-1.1", title, repository: "web", status: "ready", kind: "implementation" }] } } as never;
  const [row] = subtaskRows(detail, Date.now());
  assert.equal(row!.title, title);
  assert.ok(!row!.state.includes("very long"));
  assert.ok(![row!.repository, row!.executor, row!.duration, row!.kind, row!.resolves, row!.pr].some((x) => x !== null && x.includes("very long")));
});
