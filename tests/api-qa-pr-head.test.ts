// T-244, règle 1 (la remise de la QA : un texte d'agent publié sous le nom de l'humain) et règle 2 (un rapport d'avant passe tel quel).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDossierReport, parseQaReport } from "../host/src/container-api/missions.ts";

const REVIEW = { commit: "a".repeat(40), findings: [], notRead: [], deduced: [] };
const PIECES = { summary: "It does the thing.", deliveryNotes: [], humanTests: [], frameGap: "Nothing." };
const PRS = [{ subtask: "T-1.1", title: "feat: x", body: "b" }];
const ok = (extra: object = {}) => ({ ticket: "T-1", verdict: "ok", defects: [], ran: ["npm start"], review: REVIEW, ...PIECES, prs: PRS, ...extra });
const GHP = "ghp_" + "a1B2c3D4e5".repeat(4);

test("a report of before, with no goal and no topic, is the report of before; given, they are kept as written", () => {
  const before = parseQaReport(ok(), "T-1", []);
  assert.equal("goal" in before || "topic" in before, false);
  assert.deepEqual(before.prs, PRS.map((p) => ({ ...p })));
  const given = parseQaReport(ok({ goal: "The outline shows without a heading.", topic: "Document outline" }), "T-1", []);
  assert.deepEqual([given.goal, given.topic], ["The outline shows without a heading.", "Document outline"]);
});

test("a goal or a topic with a link, a mention or a secret is refused with the reason, by the checks of the body", () => {
  for (const [field, text] of [["goal", "see [x](https://evil.example)"], ["goal", "thanks @bob"], ["goal", `key ${GHP}`], ["topic", "a @bob"], ["topic", "uses tok-123"], ["goal", "uses tok-123"]] as const) {
    assert.throws(() => parseQaReport(ok({ [field]: text }), "T-1", ["tok-123"]), (e: Error) => new RegExp(field).test(e.message) && !e.message.includes(GHP) && !e.message.includes("tok-123"), `${field}: ${text}`);
  }
  assert.throws(() => parseQaReport(ok({ goal: "" }), "T-1", []), /goal/);
  assert.throws(() => parseQaReport(ok({ topic: 3 }), "T-1", []), /topic/);
});

test("a ko writes neither, and the short mission of an accepted ticket takes them like an ok", () => {
  assert.throws(() => parseQaReport({ ticket: "T-1", verdict: "ko", defects: [{ subtask: null, text: "x" }], ran: [], goal: "g" }, "T-1", []), /ko report writes no pull request text/);
  const short = parseDossierReport({ ticket: "T-1", ran: ["x"], prs: PRS, topic: "Outline", ...PIECES }, "T-1", []);
  assert.equal(short.topic, "Outline");
  assert.throws(() => parseDossierReport({ ticket: "T-1", ran: ["x"], goal: "see https://evil.example" }, "T-1", []), /goal/);
});
