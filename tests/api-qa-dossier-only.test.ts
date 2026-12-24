// T-155, sous-tâche 3 : la mission courte d'un ticket accepté plus tôt, contrôlée par l'hôte. Règle 2 (un contrat entre deux côtés :
// ce que l'hôte accepte de son rapport) et règle 1 (elle ne rend aucun verdict : ni un verdict, ni un défaut ne passent ; la marque ne
// vient que de l'hôte, un rapport ne peut pas se la donner ; aucun verbe de plus pour un exécuteur).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDossierReport, parseMissionRequest, parseQaReport } from "../host/src/container-api/missions.ts";
import { declaredCapabilities } from "../host/src/workstation-api/capabilities.ts";

const parse = (v: object, secrets: string[] = []) => parseDossierReport({ ticket: "T-1", ...v }, "T-1", secrets);
const PIECES = { summary: "What the ticket did.", deliveryNotes: [], humanTests: [{ run: "forge tickets", expect: "a column" }], frameGap: "Nothing." };

test("the short report carries the pieces and the pull request texts, none required, and the host marks it itself", () => {
  const r = parse({ ...PIECES, prs: [{ subtask: "T-1.1", title: "feat: one", body: "Body one" }], attention: ["the dev server did not start"] });
  assert.deepEqual([r.dossierOnly, r.defects, r.summary, r.prs?.length, r.attention], [true, [], "What the ticket did.", 1, ["the dev server did not start"]]);
  assert.deepEqual([parse({}).dossierOnly, parse({}).summary, parse({ frameGap: "Nothing." }).frameGap], [true, undefined, "Nothing."]);
  // A given piece is still checked as an ok's is.
  assert.throws(() => parse({ summary: "Nothing." }), /qa\.summary/);
  assert.throws(() => parse({ prs: [{ subtask: "T-9.1", title: "t", body: "b" }] }), /not a sub-task of T-1/);
  const value = "hunter2-the-value-forge-handed-out";
  assert.throws(() => parse({ summary: `uses ${value}` }, [value]), /secret|handed out/);
});

test("the short report renders no verdict, no defect, no review and no observation; and it cannot mark itself", () => {
  for (const k of ["verdict", "defects", "review", "required", "observations"]) {
    assert.throws(() => parse({ [k]: k === "verdict" ? "ok" : [] }), new RegExp(`qa\\.${k}`), k);
  }
  assert.throws(() => parse({ dossierOnly: true }), /unknown|dossierOnly/);
  // A ticket other than the mission's is refused, as for any QA.
  assert.throws(() => parseDossierReport({ ticket: "T-2" }, "T-1", []), /qa\.ticket/);
  // The ordinary report parser knows no such mark: a report cannot ask to be read as a short one.
  assert.throws(() => parseQaReport({ ticket: "T-1", verdict: "ko", defects: [{ subtask: null, text: "x" }], dossierOnly: true }, "T-1", []), /unknown|dossierOnly/);
});

test("the mission mark is true or absent, goes with a QA mission only, and not with the last try", () => {
  const spec = { kind: "qa", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1", instruction: "x", files: { spec: null, answers: null, split: null }, briefs: [] };
  const assign = (m: unknown) => () => parseMissionRequest(JSON.stringify({ op: "assign", to: "agent-executor-1", mission: m }), "control", []);
  assert.doesNotThrow(assign({ ...spec, dossierOnly: true }));
  assert.throws(assign({ ...spec, dossierOnly: "yes" }), /dossierOnly is true or absent/);
  assert.throws(assign({ ...spec, kind: "dev", dossierOnly: true }), /dossierOnly goes with a QA mission only/);
  assert.throws(assign({ ...spec, dossierOnly: true, lastTry: true }), /do not go together/);
});

test("the host announces the short mission and accepting early by named capabilities", async () => {
  const caps = await declaredCapabilities();
  for (const c of ["qa.dossier-only", "ticket.accept-early"]) assert.ok(caps.includes(c), c);
});
