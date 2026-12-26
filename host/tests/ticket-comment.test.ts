// Le commentaire de l'humain (T-145), côté hôte : le verbe du protocole et sa capacité de `hello`, ce que l'action offre, et
// `ticket.note` et `ticket.tell` toujours dans le protocole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";

const reading = (status: string) => ({ ticket: { status }, subtasks: [], requests: [], comments: [], problems: [], preparation: null }) as unknown as Parameters<typeof actionsOf>[0];

test("the comment is a verb of the protocol taking a ticket, a text and a gesture; note and tell stay", async () => {
  const verb = VERBS["ticket.comment"];
  assert.equal(verb.params.safeParse({ id: "T-1", text: "x", gesture: "g" }).success, true);
  assert.equal(verb.params.safeParse({ id: "T-1", text: "x" }).success, false);
  assert.equal(verb.params.safeParse({ id: "T-1", text: "x", gesture: "g", kind: "message" }).success, false);
  for (const v of ["ticket.comment", "ticket.note", "ticket.tell"] as const) assert.ok(HANDLERS[v], v);
  assert.ok((await declaredCapabilities()).includes("ticket.comment"));
});

test("a ticket that is not finished offers the comment at every status; a finished one offers nothing", () => {
  for (const status of ["todo", "spec", "dev", "qa", "human-review", "pr-review"]) {
    assert.ok(actionsOf(reading(status)).some((a) => a.verb === "ticket.comment"), status);
  }
  assert.deepEqual(actionsOf(reading("done")), []);
  // A cancelled ticket offers no comment, only the resume (T-146).
  assert.deepEqual(actionsOf(reading("cancelled")), [{ verb: "ticket.resume-cancelled", params: {} }]);
});
