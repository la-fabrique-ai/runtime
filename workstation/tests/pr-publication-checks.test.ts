import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrText } from "../../shared/src/safe-text/pr-check.ts";
import { ensurePr, replacePrText } from "../src/services/git/pr.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

// T-140: the four checks run again on the text that leaves, in supervised mode: a text kept or changed after it was shown
// does not reach GitHub unchecked (rule 1, a boundary: what an agent's text may do on GitHub without a click).
const OR = "acme/widgets";
const url = "https://github.com/acme/widgets/pull/7";
const LIST = `gh pr list --repo ${OR} --head agent/t --state all --json url,state,baseRefName,mergeCommit`;
const ctxCreate = () => fakeContext({ rules: [{ match: LIST, stdout: "[]" }, { match: "gh pr create", stdout: url }] });
const ctxEdit = () => fakeContext({ rules: [{ match: "gh pr edit", stdout: "" }] });
const raw = { title: "feat: api", body: "cc @octocat ![x](https://evil.example/p.png?d=1) fixes #12 [a](https://example.com)" };
const inert = (): { title: string; body: string } => { const r = checkPrText(raw); assert.ok(r.ok); return r.text; };

test("a team text that was not made inert is refused at creation and at replacement, and nothing is sent to gh", async () => {
  const create = ctxCreate();
  await assert.rejects(ensurePr(create, "/r", OR, "agent/t", "main", raw), /not the text that was shown/);
  assert.ok(!create.calls.some((c) => c.includes("create")));
  const edit = ctxEdit();
  await assert.rejects(replacePrText(edit, "/r", OR, url, raw), /not the text that was shown/);
  assert.ok(!edit.calls.some((c) => c.includes("edit")));
});

test("the text made inert leaves as it is: the second pass changes nothing", async () => {
  const text = inert();
  const create = ctxCreate();
  assert.deepEqual(await ensurePr(create, "/r", OR, "agent/t", "main", text), { url, created: true });
  const sent = create.calls.find((c) => c.includes("create"))!;
  assert.equal(sent[sent.indexOf("--body") + 1], `${text.body}\n\nWritten by the Runtime agent team.`);
  const edit = ctxEdit();
  await replacePrText(edit, "/r", OR, url, text);
  assert.ok(edit.calls.some((c) => c.includes("edit")));
});

test("a text the human wrote leaves as written, but a secret in it refuses it without its value", async () => {
  const create = ctxCreate();
  await ensurePr(create, "/r", OR, "agent/t", "main", raw, "human");
  const sent = create.calls.find((c) => c.includes("create"))!;
  assert.equal(sent[sent.indexOf("--body") + 1], `${raw.body}\n\nWritten by the Runtime agent team.`);
  const token = `ghp_${"a".repeat(36)}`;
  for (const by of ["agent", "human"] as const) {
    const ctx = ctxCreate();
    await assert.rejects(ensurePr(ctx, "/r", OR, "agent/t", "main", { title: "feat: api", body: `token ${token}` }, by),
      (e: Error) => /refused/.test(e.message) && !e.message.includes(token));
    assert.ok(!ctx.calls.some((c) => c.includes("create")));
  }
});
