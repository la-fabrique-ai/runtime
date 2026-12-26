// T-155 : le dernier essai de la QA (le troisième refus de suite) et la marque de sécurité, contrôlés par l'hôte au `done`.
// Règle 2 (un contrat entre deux côtés : ce que l'hôte accepte, ce qu'il refuse) et règle 1 (la marque ne vient que de l'hôte :
// un rapport ne peut pas se la donner ; le geste de relance n'est un verbe ni du contrôle ni d'un exécuteur).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMissionRequest, parseQaReport } from "../host/src/container-api/missions.ts";
import { declaredCapabilities } from "../host/src/workstation-api/capabilities.ts";
import { allDefects } from "../shared/src/container-api/missions.ts";
import { qaPasses, verdictText } from "../shared/src/ticket/verdicts.ts";

const parse = (v: object, lastTry = false, secrets: string[] = []) => parseQaReport({ ticket: "T-1", ...v }, "T-1", secrets, lastTry);
const ko = (over: Record<string, unknown> = {}) => ({ verdict: "ko", defects: [{ subtask: "T-1.1", text: "empty", reason: "unmet" }], ran: [], ...over });
const PIECES = { summary: "What the ticket did.", deliveryNotes: [], humanTests: [{ run: "forge tickets", expect: "a column" }], frameGap: "Nothing." };
const PRS = [{ subtask: "T-1.1", title: "feat: one", body: "Body one" }];

test("a ko of the last try carries the pieces and the pull request texts of an ok; any other ko is refused if it does", () => {
  const r = parse(ko({ ...PIECES, prs: PRS }), true);
  assert.deepEqual([r.verdict, r.summary, r.prs?.length], ["ko", "What the ticket did.", 1]);
  assert.throws(() => parse(ko({ ...PIECES })), /a ko report writes no dossier piece/);
  assert.throws(() => parse(ko({ prs: PRS })), /a ko report writes no pull request text/);
});

test("on the last try no piece is required: some, none or one alone are accepted; a given piece is still checked", () => {
  assert.equal(parse(ko(), true).summary, undefined);
  assert.deepEqual(parse(ko({ frameGap: "Nothing." }), true).frameGap, "Nothing.");
  assert.throws(() => parse(ko({ summary: "Nothing." }), true), /qa\.summary/);
  assert.throws(() => parse(ko({ humanTests: [{ run: "x" }] }), true), /expect/);
  assert.throws(() => parse(ko({ prs: [{ subtask: "T-9.1", title: "t", body: "b" }] }), true), /not a sub-task of T-1/);
  const value = "hunter2-the-value-forge-handed-out";
  assert.throws(() => parse(ko({ summary: `uses ${value}` }), true, [value]), /secret|handed out/);
});

test("an ok is as strict as before on the last try", () => {
  const ok = { verdict: "ok", defects: [], ran: ["ran it"], review: { commit: "a".repeat(40), findings: [], notRead: [], deduced: [] } };
  assert.throws(() => parse(ok, true), /qa\.summary/);
});

test("the security mark is optional, a boolean, carried by a defect and a finding, and changes neither reason nor count", () => {
  const plain = parse(ko());
  const marked = parse(ko({ defects: [{ subtask: "T-1.1", text: "empty", reason: "unmet", security: true }] }));
  assert.deepEqual(marked.defects, [{ subtask: "T-1.1", text: "empty", reason: "unmet", security: true }]);
  assert.equal("security" in plain.defects[0]!, false);
  assert.equal(allDefects(marked).length, allDefects(plain).length);
  // false is the absence of the mark: an older orchestrator reads the report as before.
  assert.equal("security" in parse(ko({ defects: [{ subtask: null, text: "x", security: false }] })).defects[0]!, false);
  assert.throws(() => parse(ko({ defects: [{ subtask: null, text: "x", security: "yes" }] })), /qa\.defects\[0\]\.security must be true or false/);
  const finding = { subtask: "T-1.1", file: "a.ts", line: 3, text: "it leaks", reason: "introduced", security: true };
  const r = parse(ko({ defects: [], review: { commit: "a".repeat(40), findings: [finding], notRead: [], deduced: [] } }));
  assert.equal(r.review?.findings[0]?.security, true);
  assert.equal(allDefects(r)[0]?.security, true);
});

test("the mark is read again from the verdict comment of the ticket, with and without it", () => {
  const qa = parse(ko({ defects: [{ subtask: "T-1.1", text: "leaks a token", reason: "unmet", security: true }, { subtask: null, text: "slow" }] }));
  const note = verdictText(1, qa, "held for the human", 2);
  const pass = qaPasses([{ id: "c1", author: "orchestrator", kind: "note", text: note, at: "2026-12-24T10:00:00.000Z" } as never])[0]!;
  assert.deepEqual(pass.defects.map((d) => [d.text, d.security === true]), [["leaks a token", true], ["slow", false]]);
});

test("the mission mark is true or absent, and goes with a QA mission only", () => {
  const spec = { kind: "qa", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1", instruction: "x", files: { spec: null, answers: null, split: null }, briefs: [] };
  const assign = (m: unknown) => () => parseMissionRequest(JSON.stringify({ op: "assign", to: "agent-executor-1", mission: m }), "control", []);
  assert.doesNotThrow(assign({ ...spec, lastTry: true }));
  assert.throws(assign({ ...spec, lastTry: "yes" }), /lastTry is true or absent/);
  assert.throws(assign({ ...spec, kind: "dev", branch: "agent/T-1.2", lastTry: true }), /lastTry goes with a QA mission only/);
});

test("the host announces the last try and the security mark by named capabilities, and relaunch is the verb of neither the control nor an executor", async () => {
  const caps = await declaredCapabilities();
  for (const c of ["qa.last-try", "qa.security-mark", "ticket.relaunch"]) assert.ok(caps.includes(c), c);
  for (const kind of ["control", "executor"] as const) {
    for (const op of ["relaunch-ticket", "relaunch", "accept-ticket"]) {
      assert.throws(() => parseMissionRequest(JSON.stringify({ op, id: "T-1", text: "x" }), kind, []), /is not a verb/, `${kind} ${op}`);
    }
  }
});
