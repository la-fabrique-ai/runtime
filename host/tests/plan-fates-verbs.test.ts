// Le sort des sous-tâches à l'approbation d'un plan (T-146, sous-tâche 2), côté hôte : la capacité de hello, les paramètres du verbe
// `ticket.approve` après le départ, et ce que l'hôte offre à l'humain quand le Pilote a déposé une version. Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";

test("the host announces the fate of sub-tasks by a named capability of hello", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.plan-fates"));
});

test("approving takes the sub-tasks to throw away and the yes; nothing else", () => {
  const ok = (p: object) => VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "split", revision: 2, ...p }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ discard: ["T-1.2"], confirm: true }), true);
  assert.equal(ok({ discard: ["nope"] }), false);
  assert.equal(ok({ confirm: false }), false);
  assert.equal(ok({ other: 1 }), false);
});

test("with a change open, a version deposited since and not approved is offered for approval; one from before is not", () => {
  const v = (n: number, writtenAt: string, approved: boolean) => ({ revision: n, writtenAt, approvedAt: approved ? writtenAt : null });
  const t = {
    ticket: { status: "dev" }, changing: { file: "spec", at: "2026-12-23T12:00:00.000Z" }, subtasks: [], requests: [], problems: [],
    preparation: { phase: "launched", interviewEnded: true, questions: [], spec: { revisions: [v(1, "2026-12-23T10:00:00.000Z", true)] },
      split: { revisions: [v(1, "2026-12-23T10:00:00.000Z", true), v(2, "2026-12-23T13:00:00.000Z", false)] } },
  } as unknown as Parameters<typeof actionsOf>[0];
  const offered = actionsOf(t).filter((a) => a.verb === "ticket.approve").map((a) => a.params);
  assert.deepEqual(offered, [{ file: "split", revision: 2 }]);
});
