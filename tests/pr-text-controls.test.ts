import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQaReport } from "../host/src/container-api/missions.ts";
import { checkPrText } from "../shared/src/safe-text/pr-check.ts";
import { cleanPrText } from "../shared/src/safe-text/pr-text.ts";
import { prTextProblems } from "../workstation/src/services/git/pr-text.ts";

// T-140, rule 2 (a contract between two sides): the host, at `done` of a QA, and the workstation read one
// text the same way: same secrets, same bound, and the host keeps the text the shared function made inert.
const REVIEW = { commit: "a".repeat(40), findings: [], notRead: [], deduced: [] };
// T-147 : le dossier qu'un ok porte (qa-dossier.test.ts le contrôle) ; les autres tests du rapport le prennent tel quel.
const PIECES = { summary: "It does the thing.", deliveryNotes: [], humanTests: [], frameGap: "Nothing." };
const done = (body: string, secrets: string[] = []) => () =>
  parseQaReport({ ticket: "T-1", verdict: "ok", defects: [], ran: ["npm start"], review: REVIEW, ...PIECES, prs: [{ subtask: "T-1.1", title: "feat: x", body }] }, "T-1", secrets);

test("the host and the workstation refuse and accept the same texts for their secrets", () => {
  const ghp = "ghp_" + "a1B2c3D4e5".repeat(4);
  for (const body of ["plain text", `token ${ghp}`, `token ${ghp.replace("_", "&#95;")}`, "https://user:hunter2pw@host.example/", "password: correct-horse-battery", "see docs/a.md"]) {
    const host = (() => { try { done(body)(); return true; } catch { return false; } })();
    const poste = prTextProblems(cleanPrText({ title: "feat: x", body })).length === 0;
    assert.equal(host, poste, body);
    assert.equal(host, checkPrText({ title: "feat: x", body }).ok, body);
  }
});

test("at done, the refusal gives the reason and not the value; the text kept is the one made inert", () => {
  const ghp = "ghp_" + "a1B2c3D4e5".repeat(4);
  assert.throws(done(`token ${ghp}`), (e: Error) => /qa\.prs\[0\]/.test(e.message) && /secret/.test(e.message) && !e.message.includes(ghp));
  assert.throws(done("uses tok-123 here", ["tok-123"]), (e: Error) => /secret|handed out/.test(e.message) && !e.message.includes("tok-123"));
  const kept = done("Why: [docs](https://evil.example/x) ![i](https://evil.example/i.png) @bob closes #12")().prs?.[0]?.body ?? "";
  assert.match(kept, /<code>https:\/\/evil\.example\/x<\/code>/);
  assert.doesNotMatch(kept, /\]\(|!\[|@bob\b(?!<)|closes #12/);
  // the QA that rewrites its file gets the same text back: nothing changes a second time
  assert.equal(done(kept)().prs?.[0]?.body, kept);
});
