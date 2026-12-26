import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTicket } from "../src/services/host/stack.ts";
import { confirmTexts } from "../src/commands/git/ship-texts.ts";
import { tourBlockPreview, type TourBlockInput } from "../../shared/src/safe-text/pr-tour-block.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const REPLY = {
  id: "T-3", title: "Paginate", status: "human-review",
  stacks: [{ repository: "web", base: "origin/main", specDir: null, subtasks: [{ id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null }] }],
  fixes: 0, unfinished: [], spec: "# Spec\n", answers: null, lastQa: null,
};

// T-156: the walkthrough read from the host (absent from an older host: none, never a refusal), and the summary shown whole before the question.
test("parseTicket reads the walkthrough when the host gives one, and none when it does not or it is unreadable", () => {
  const tour = { commit: "a".repeat(40), complete: false, sensitivity: "high", subtasks: {}, steps: [
    { title: "x", text: "t", files: [{ path: "a.ts" }], sensitivity: "high", reason: "r", subtasks: ["T-3.1"] }] };
  const t = parseTicket({ ...REPLY, tour }, "web", "h").tour;
  assert.equal(t?.complete, false);
  assert.equal(t?.steps[0]?.subtasks?.[0], "T-3.1");
  for (const v of [undefined, null, "x", { commit: 1, steps: [] }, { ...tour, steps: [{ title: 1 }] }]) {
    assert.equal(parseTicket({ ...REPLY, tour: v }, "web", "h").tour, null);
  }
});

test("the summary is shown whole before the question and goes with the choice as data, as shown", async () => {
  const input: TourBlockInput = { ticket: "T-3", ownerRepo: "acme/widgets", testedCommit: "a".repeat(40), complete: true,
    steps: [{ title: "Read me", sensitivity: "high", files: ["a.ts"] }] };
  const ctx = fakeContext({ answers: [1] });
  const out = await confirmTexts(ctx, [{ branch: "agent/T-3.1", n: 1, total: 1, proposal: { title: "feat: x", body: "body" },
    mechanical: async () => ({ title: "m", body: "" }), tour: input }]);
  const shown = tourBlockPreview(input, 6000);
  assert.ok(shown.split("\n").every((l) => ctx.out_lines.some((o) => o.includes(l))));
  assert.equal(out.get("agent/T-3.1")?.tour?.shown, shown);
});
