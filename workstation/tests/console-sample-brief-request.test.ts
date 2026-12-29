// T-214.3: the test console's sample has one brief per state of the request « Créer les tickets », and answers the write actions with the fixed refusal (nothing runs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { command } from "../console/sample/sample-engine.ts";

const ask = async (action: string, payload: object): Promise<any> => command(action, JSON.stringify(payload));

test("one sample brief per state of the request, and the gestures stay refused", async () => {
  const state = async (entry: string) => (await ask("briefs.page", { set: "notes", entry })).data.request;
  assert.deepEqual(await state("ideas.md"), { supported: true, view: { state: "none" } });
  assert.deepEqual([(await state("search.md")).view.state, (await state("search.md")).view.rank, (await state("alerts.md")).view.state, (await state("invoices.md")).view.state, (await state("legacy.md")).supported], ["queued", 2, "running", "done", false]);
  const made = (await ask("briefs.page", { set: "notes", entry: "refunds.md" })).data;
  assert.deepEqual([made.tickets.length > 0, made.request.view.state], [true, "done"]);
  for (const action of ["briefs.requestTickets", "briefs.requestWithdraw", "briefs.optionsSet"]) assert.ok((await ask(action, { set: "notes", entry: "ideas.md", options: [] })).error, action);
});
