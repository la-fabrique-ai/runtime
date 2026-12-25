// T-162 : l'état de l'écran de la console quand la dernière version a été déposée par le Pilote pendant la relecture, et sans elle
// (un hôte plus ancien ne dit rien de plus : rien n'est montré). Un hôte fake, comme console-engine.test.ts.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runtime, whole } from "./console-fixture.ts";

describe("console: a version deposited during the review", { concurrency: 4 }, () => {
  const v = (revision: number, more: object = {}) => ({ revision, writtenAt: "2026-12-24T10:00:00.000Z", note: `Note ${revision}`, approvedAt: null, approvedBy: null, ...more });
  const items = [{ repository: "web", title: "L'index", text: "Un index", covers: [] }];
  const preparation = (specVersions: object[], splitVersions: object[]) => ({
    phase: "spec-review", since: "2026-12-24T09:00:00.000Z", openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: "2026-12-24T09:00:00.000Z" },
    questions: [], spec: { revisions: specVersions, text: "# But\n\nChercher" }, split: { revisions: splitVersions, items: splitVersions.length ? items : null },
  });

  test("the indicator reaches the spec and the plan, with the note as data", async (t) => {
    const r = runtime(t);
    r.put("ticket-T-3", whole("spec", { preparation: preparation([v(1), v(2, { depositedInReview: true })], [v(1), v(2, { depositedInReview: true })]) }));
    const { data } = await r.action("missions.show", { issueKey: "T-3" });
    assert.equal(data.spec.depositedInReview, true);
    assert.deepEqual([data.plan.depositedInReview, data.plan.note], [true, "Note 2"]);
  });

  test("the indicator is the last version's: an earlier deposit does not mark a later version", async (t) => {
    const r = runtime(t);
    r.put("ticket-T-3", whole("spec", { preparation: preparation([v(1, { depositedInReview: true }), v(2)], [v(1, { depositedInReview: true }), v(2)]) }));
    const { data } = await r.action("missions.show", { issueKey: "T-3" });
    assert.deepEqual([data.spec.depositedInReview, data.plan.depositedInReview], [undefined, undefined]);
  });

  test("an older host's reading, without the key, gives none", async (t) => {
    const r = runtime(t);
    r.put("ticket-T-3", whole("spec", { preparation: preparation([v(1), v(2)], [v(1)]) }));
    const { data } = await r.action("missions.show", { issueKey: "T-3" });
    assert.deepEqual([data.spec.depositedInReview, data.plan.depositedInReview], [undefined, undefined]);
  });
});
