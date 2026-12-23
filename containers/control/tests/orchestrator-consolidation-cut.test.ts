// T-137.2 : une session de consolidation qui n'avance plus est coupée (règle 3 : une machine à états), et un échec est compté une
// seule fois, évènement rejoué compris (règle 6 : un bug qui est arrivé).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSOLIDATE_SUBTASK, type HostEvent } from "../../../shared/src/container-api/missions.ts";
import { entryFrom, type NotebookEntry } from "../../../shared/src/ticket/notebook.ts";
import type { ConsolidationResult } from "../../../shared/src/ticket/subjects.ts";
import { memoryControl } from "../src/orchestrator/consolidation-start.ts";
import { fileNotebook, type Notebook } from "../src/orchestrator/notebook.ts";
import { ERROR_RETRY_DELAYS_MS, STALLED_SESSION_MS } from "../src/orchestrator/tick.ts";
import { FakeHost, inQa, memCursor, turn } from "./orchestrator-tick-helpers.ts";

const entry = (id: string): NotebookEntry =>
  entryFrom({ id, ticket: "T-2", event: "1", at: "2026-12-20T10:00:00.000Z", author: "qa" }, { kind: "improvement", title: `Title ${id}`, files: [], text: `Text of ${id}`, urgent: false })!;
const notebookOf = (...ids: string[]): Notebook => {
  const nb = fileNotebook(join(mkdtempSync(join(tmpdir(), "forge-consolidation-cut-")), "notebook"));
  for (const id of ids) nb.add(entry(id));
  return nb;
};
const held = async (session: "error" | "blocked" | "working" | "done") => {
  const { tickets, host } = await inQa();
  const ex = host.executors[0]!;
  ex.mission = { kind: "consolidate", ticket: "", subtask: CONSOLIDATE_SUBTASK, repository: "web", branch: "", base: "" };
  ex.session = session;
  return { tickets, host, cursor: memCursor(), notebook: notebookOf("qa-1-0"), control: memoryControl() };
};

for (const [session, delay] of [["error", ERROR_RETRY_DELAYS_MS[0]!], ["blocked", ERROR_RETRY_DELAYS_MS[0]!], ["working", STALLED_SESSION_MS]] as const) {
  test(`a consolidation whose session is ${session} is cut after the delay of an ordinary mission: the executor is given back, one failure`, async () => {
    const { tickets, host, cursor, notebook, control } = await held(session);
    let at = 5_000_000;
    const go = () => turn({ tickets, host, cursor, notebook, consolidation: control, now: () => at });
    await go();
    assert.equal(control.read().failures, 0);
    assert.equal(host.executors[0]!.mission?.kind, "consolidate", "still held within the delay");
    at += delay - 1;
    await go();
    assert.equal(control.read().failures, 0);
    at += 1;
    await go();
    assert.notEqual(host.executors[0]!.mission?.kind, "consolidate", "the executor is back in the queue");
    assert.equal(control.read().failures, 1);
    await go();
    assert.equal(control.read().failures, 1, "counted once");
  });
}

const good: ConsolidationResult = { subjects: [{ id: null, title: "One", kind: "improvement", files: [], text: "Settled.", importance: "low", urgent: false, observations: ["qa-1-0"] }], setAside: [] };
const event = (kind: "done" | "no-object"): HostEvent =>
  (kind === "done"
    ? { id: 90, kind, executor: "a", ticket: "", subtask: CONSOLIDATE_SUBTASK, branch: "", report: null, mission: "consolidate", qa: null, consolidation: good }
    : { id: 90, kind, executor: "a", ticket: "", subtask: CONSOLIDATE_SUBTASK, text: "could not", mission: "consolidate" }) as HostEvent;

test("an event replayed after a release that failed counts one failure, not one per turn", async () => {
  const { tickets, host, cursor, notebook, control } = await held("done");
  host.events_.push(event("no-object"));
  host.failRelease = true;
  await turn({ tickets, host, cursor, notebook, consolidation: control });
  await turn({ tickets, host, cursor, notebook, consolidation: control });
  assert.equal(control.read().failures, 0, "nothing counted while the release fails");
  host.failRelease = false;
  await turn({ tickets, host, cursor, notebook, consolidation: control });
  assert.equal(control.read().failures, 1);
  assert.notEqual(host.executors[0]!.mission?.kind, "consolidate", "the executor is back in the queue");
});

test("a result already written is not refused when the event is replayed: it counts a success once", async () => {
  const { tickets, host, cursor, notebook, control } = await held("done");
  control.update((s) => { s.failures = 1; });
  host.events_.push(event("done"));
  host.failRelease = true;
  await turn({ tickets, host, cursor, notebook, consolidation: control });
  assert.equal(notebook.subjects().length, 1, "written on the first pass");
  assert.equal(control.read().failures, 1);
  host.failRelease = false;
  await turn({ tickets, host, cursor, notebook, consolidation: control });
  assert.equal(notebook.subjects().length, 1, "nothing doubled");
  assert.equal(control.read().failures, 0, "a success, not a refusal");
  assert.notEqual(host.executors[0]!.mission?.kind, "consolidate", "the executor is back in the queue");
});
