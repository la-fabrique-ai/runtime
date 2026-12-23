// Le geste « lancer » (T-133), côté hôte : ce que l'action offre (approuver le plan, puis lancer), le verbe du protocole
// et sa capacité de `hello`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";

const reading = (preparation: unknown) => ({
  ticket: { id: "T-1", title: "t", status: "spec" }, subtasks: [], requests: [], comments: [], problems: [], preparation,
}) as Parameters<typeof actionsOf>[0];
const prep = (spec: object[], split: object[]) => ({ phase: "split-review", interviewEnded: true, questions: [], spec: { revisions: spec }, split: { revisions: split } });
const verbs = (t: Parameters<typeof actionsOf>[0]) => actionsOf(t).map((a) => a.verb);

test("a split in review not yet approved offers its approval, never the launch", () => {
  const t = reading(prep([{ revision: 1, approvedAt: "2026-12-22T10:00:00Z" }], [{ revision: 1, approvedAt: null }]));
  assert.ok(verbs(t).includes("ticket.approve"));
  assert.ok(!verbs(t).includes("ticket.launch"));
});

test("the spec and the split approved: the launch is offered, the approval is not", () => {
  const t = reading(prep([{ revision: 1, approvedAt: "2026-12-22T10:00:00Z" }], [{ revision: 2, approvedAt: "2026-12-22T11:00:00Z" }]));
  assert.ok(verbs(t).includes("ticket.launch"));
  assert.ok(!verbs(t).includes("ticket.approve"));
  assert.ok(actionsOf(t).some((a) => a.verb === "ticket.request-change" && a.params.file === "split" && a.params.revision === 2));
});

test("a launched ticket offers no launch", () => {
  const t = { ...reading({ ...prep([{ revision: 1, approvedAt: "x" }], [{ revision: 1, approvedAt: "x" }]), phase: "launched" }), ticket: { id: "T-1", title: "t", status: "dev" } };
  assert.ok(!verbs(t as Parameters<typeof actionsOf>[0]).includes("ticket.launch"));
});

test("the launch is a verb of the protocol, taking a ticket only, and the host announces its capability", async () => {
  const verb = VERBS["ticket.launch"];
  assert.equal(verb.params.safeParse({ id: "T-1" }).success, true);
  assert.equal(verb.params.safeParse({ id: "T-1", file: "split" }).success, false);
  assert.ok((await declaredCapabilities()).includes("ticket.launch"));
});
