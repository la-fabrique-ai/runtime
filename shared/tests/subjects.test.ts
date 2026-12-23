// T-128.2 : ce que le résultat d'une consolidation doit tenir contre ce que la mission a reçu (règle 1 : un agent détourné ne fait
// pas disparaître une observation, ne cache pas une faille urgente, ne touche pas à ce que l'humain a retenu) ; règle 2 : sa forme.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ConsolidationRefusal, parseConsolidationFrame, parseConsolidationResult, subjectDigest, verifyConsolidation,
  type ConsolidationFrame, type ConsolidationResult, type ResultSubject, type SubjectBody,
} from "../src/ticket/subjects.ts";

const body = (over: Partial<SubjectBody> = {}): SubjectBody => ({ title: "Tidy the pager", kind: "improvement", files: ["web/pager.ts"], text: "The limit is named twice.", importance: "low", ...over });
const subject = (over: Partial<ResultSubject> & { observations: string[] }): ResultSubject => ({ id: null, urgent: false, ...body(), ...over });
const result = (subjects: ResultSubject[], setAside: ConsolidationResult["setAside"] = []): ConsolidationResult => ({ subjects, setAside });

// Trois observations en attente (la c est urgente), un sujet ouvert (o1), un sujet retenu (r1) et un écarté (d1).
const RETAINED = body({ title: "Retained by the human" });
const DISMISSED = body({ title: "Dismissed by the human" });
const frame = (): ConsolidationFrame => ({
  pending: ["qa-1-0", "qa-1-1", "qa-1-2"],
  known: [
    { id: "qa-1-0", urgent: false }, { id: "qa-1-1", urgent: false }, { id: "qa-1-2", urgent: true },
    { id: "old-1", urgent: false }, { id: "old-2", urgent: false }, { id: "old-3", urgent: false },
  ],
  subjects: [
    { id: "o1", state: "open", digest: subjectDigest(body()), observations: ["old-1"] },
    { id: "r1", state: "retained", digest: subjectDigest(RETAINED), observations: ["old-2"] },
    { id: "d1", state: "dismissed", digest: subjectDigest(DISMISSED), observations: ["old-3"] },
  ],
});
// Le résultat qui tient : tout est placé une fois, les sujets retenu et écarté sont à l'identique ou absents.
const good = (): ConsolidationResult => result([
  subject({ id: "o1", observations: ["old-1", "qa-1-0", "qa-1-1"] }),
  subject({ observations: ["qa-1-2"], urgent: true, kind: "vulnerability", title: "A hole" }),
]);
const refuses = (r: ConsolidationResult, fragment: RegExp, f: ConsolidationFrame = frame()) =>
  assert.throws(() => verifyConsolidation(f, r), (e: unknown) => e instanceof ConsolidationRefusal && fragment.test(e.message));

test("a result that places every pending observation once passes, grouping or not", () => {
  verifyConsolidation(frame(), good());
  // Aucun sujet, tout mis de côté (sauf l'urgente, qui est dans un sujet) : un résultat valide.
  verifyConsolidation(frame(), result([
    subject({ id: "o1", observations: ["old-1"] }),
    subject({ observations: ["qa-1-2"], urgent: true, kind: "vulnerability", title: "A hole" }),
  ], [{ observation: "qa-1-0", reason: "fixed", ref: null }, { observation: "qa-1-1", reason: "covered", ref: "T-12" }]));
  // Rien du tout en attente : une liste vide de sujets est valide.
  verifyConsolidation({ pending: [], known: [], subjects: [] }, result([]));
});

test("an observation left out, counted twice or unknown refuses the whole result", () => {
  refuses(result([subject({ id: "o1", observations: ["old-1", "qa-1-0"] }), subject({ observations: ["qa-1-2"], urgent: true })]), /leaves out 1 observation: qa-1-1/);
  refuses(result([subject({ id: "o1", observations: ["old-1", "qa-1-0", "qa-1-1"] }), subject({ observations: ["qa-1-2", "qa-1-0"], urgent: true })]), /more than once: qa-1-0/);
  refuses(result([subject({ id: "o1", observations: ["old-1", "qa-1-0", "qa-1-1"] }), subject({ observations: ["qa-1-2", "qa-9-9"], urgent: true })]), /do(es)? not exist or were not given: qa-9-9/);
  refuses(result([subject({ id: "nope", observations: ["old-1", "qa-1-0", "qa-1-1", "qa-1-2"], urgent: true })]), /subject that was not given: nope/);
  // Un sujet ouvert regroupé dans un autre : ses observations doivent rester quelque part.
  refuses(result([subject({ observations: ["qa-1-0", "qa-1-1", "qa-1-2"], urgent: true })]), /leaves out 1 observation: old-1/);
});

test("an urgent observation is never set aside, nor put in a subject that is not urgent, nor in one that is urgent without it", () => {
  refuses(result([subject({ id: "o1", observations: ["old-1", "qa-1-0", "qa-1-1"] })], [{ observation: "qa-1-2", reason: "vague", ref: null }]), /sets aside an urgent observation/);
  refuses(result([subject({ id: "o1", observations: ["old-1", "qa-1-0", "qa-1-1", "qa-1-2"] })]), /urgent observation in a subject that is not urgent/);
  refuses(result([subject({ id: "o1", observations: ["old-1", "qa-1-0", "qa-1-1"], urgent: true }), subject({ observations: ["qa-1-2"], urgent: true })]), /marks a subject urgent/);
});

test("a subject the human retained or dismissed is not changed, reopened, emptied or taken from; a pending observation may join it", () => {
  const rest = [subject({ id: "o1", observations: ["old-1", "qa-1-1"] }), subject({ observations: ["qa-1-2"], urgent: true })];
  // Une observation nouvelle s'y ajoute, à l'identique : permis.
  verifyConsolidation(frame(), result([...rest, subject({ id: "r1", ...RETAINED, observations: ["old-2", "qa-1-0"] })]));
  verifyConsolidation(frame(), result([...rest, subject({ id: "d1", ...DISMISSED, observations: ["old-3", "qa-1-0"] })]));
  // Un mot changé, une importance changée : refusé.
  refuses(result([...rest, subject({ id: "r1", ...RETAINED, title: "Renamed", observations: ["old-2", "qa-1-0"] })]), /changes the subject r1, which the human retained/);
  refuses(result([...rest, subject({ id: "d1", ...DISMISSED, importance: "high", observations: ["old-3", "qa-1-0"] })]), /changes the subject d1, which the human dismissed/);
  // Une observation en moins, ou une qui vient d'un sujet ouvert : refusé.
  refuses(result([...rest, subject({ id: "r1", ...RETAINED, observations: ["qa-1-0"] })]), /takes observations out of the subject r1/);
  refuses(result([subject({ id: "o1", observations: ["qa-1-1"] }), subject({ observations: ["qa-1-2"], urgent: true }), subject({ id: "r1", ...RETAINED, observations: ["old-2", "qa-1-0", "old-1"] })]), /not a pending observation: old-1/);
  // Mettre de côté ou déplacer ce qu'un sujet retenu porte : refusé.
  refuses(result([...rest, subject({ observations: ["qa-1-0", "old-2"] })]), /moves old-2 out of the subject r1/);
  refuses(result([...rest, subject({ observations: ["qa-1-0"] })], [{ observation: "old-3", reason: "fixed", ref: null }]), /sets aside old-3, which is in the subject d1/);
});

test("the result's form: exact fields, closed reasons, a covered reason names its ticket or brief, texts one clean line", () => {
  const raw = (over: object = {}) => ({ subjects: [{ id: null, ...body(), urgent: false, observations: ["qa-1-0"] }], setAside: [], ...over });
  assert.deepEqual(parseConsolidationResult(raw()).subjects[0]!.observations, ["qa-1-0"]);
  const bad = (v: unknown, f: RegExp) => assert.throws(() => parseConsolidationResult(v), (e: unknown) => e instanceof ConsolidationRefusal && f.test(e.message));
  bad(raw({ extra: 1 }), /unknown field: "extra"/);
  bad(raw({ subjects: [{ ...raw().subjects[0], extra: 1 }] }), /unknown field: "extra"/);
  bad(raw({ subjects: [{ ...raw().subjects[0], title: "two\nlines" }] }), /title must be one clean/);
  bad(raw({ subjects: [{ ...raw().subjects[0], title: "hidden​mark" }] }), /title must be one clean/);
  bad(raw({ subjects: [{ ...raw().subjects[0], importance: "urgent" }] }), /importance must be one of/);
  bad(raw({ subjects: [{ ...raw().subjects[0], text: "x".repeat(9000) }] }), /text must be a clean/);
  bad(raw({ subjects: [{ ...raw().subjects[0], observations: [] }] }), /groups at least one observation/);
  bad(raw({ subjects: Array.from({ length: 51 }, () => raw().subjects[0]) }), /at most 50 subjects/);
  bad(raw({ setAside: [{ observation: "qa-1-1", reason: "boring", ref: null }] }), /reason must be one of fixed, covered, vague/);
  bad(raw({ setAside: [{ observation: "qa-1-1", reason: "covered", ref: null }] }), /must name the ticket or the brief/);
  bad(raw({ setAside: [{ observation: "qa-1-1", reason: "fixed", ref: "T-1" }] }), /goes with the reason covered only/);
  assert.equal(parseConsolidationResult(raw({ setAside: [{ observation: "qa-1-1", reason: "covered", ref: "T-12" }] })).setAside[0]!.ref, "T-12");
});

test("the frame the orchestrator hands the host: exact fields, every observation known", () => {
  assert.deepEqual(parseConsolidationFrame(frame()).pending, frame().pending);
  const bad = (v: unknown) => assert.throws(() => parseConsolidationFrame(v), (e: unknown) => e instanceof ConsolidationRefusal);
  bad({ ...frame(), extra: 1 });
  bad({ ...frame(), pending: ["qa-9-9"] });
  bad({ ...frame(), subjects: [{ id: "o1", state: "open", digest: "nothex", observations: [] }] });
  bad({ ...frame(), subjects: [{ id: "o1", state: "open", digest: subjectDigest(body()), observations: ["qa-9-9"] }] });
});
