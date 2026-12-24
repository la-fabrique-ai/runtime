// Le contrôle de forme du dossier d'une QA (T-147), par des règles fixes, sans agent, dans l'hôte : hors de l'instance de
// l'agent qui l'a écrit. Un ok porte chaque pièce, présente ou marquée « rien » ; un ko n'en porte aucune. Chaque texte est
// borné et sans secret (les formes de `prSecretProblems`, celles d'un texte de pull request, et les valeurs que forge a
// données). Un refus dit la règle et le champ, jamais la valeur ; le dossier refusé revient à la QA dans sa session.
import { ForgeError } from "../../../shared/src/system/context.ts";
import {
  DELIVERY_KINDS, DELIVERY_NOTE_MAX, DELIVERY_NOTES_MAX, FRAME_GAP_MAX, HUMAN_TEST_EXPECT_MAX, HUMAN_TEST_RUN_MAX, HUMAN_TESTS_MAX,
  isNothingMark, NOTHING_MARK, SUMMARY_MAX, type DeliveryNote, type HumanTest, type QaDossier,
} from "../../../shared/src/container-api/qa-dossier.ts";
import { prSecretProblems } from "../../../shared/src/safe-text/pr-secrets.ts";
import { checkText } from "./limits.ts";

export const DOSSIER_FIELDS = ["summary", "deliveryNotes", "humanTests", "frameGap"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Un texte de pièce : une chaîne non vide, dans sa borne, sans secret.
function piece(v: unknown, max: number, where: string, secrets: readonly string[]): string {
  if (typeof v !== "string") throw new ForgeError(`done: ${where} must be a text`);
  checkText(v, max, where, secrets);
  const found = prSecretProblems(v, secrets);
  if (found.length > 0) throw new ForgeError(`done: ${where}: ${found.join("; ")}: name the variable, never its value, then give it again`);
  return v;
}

// `lastTry` (T-155) : le refus du dernier essai porte les pièces qu'il a pu produire, chacune contrôlée comme celle d'un ok,
// aucune obligatoire (un trou est dit par la QA, il ne retient jamais plus).
export function parseDossier(v: Record<string, unknown>, verdict: "ok" | "ko", secrets: readonly string[], lastTry = false): QaDossier {
  const given = DOSSIER_FIELDS.filter((k) => v[k] !== undefined);
  if (verdict === "ko" && !lastTry) {
    if (given.length > 0) throw new ForgeError(`done: qa.${given[0]}: a ko report writes no dossier piece`);
    return {};
  }
  // Un ok : le résumé toujours, et chaque autre pièce présente (une pièce qui n'a rien à dire le dit).
  const fix = `give the piece, or mark it as nothing (an empty list, or the text ${NOTHING_MARK})`;
  const strict = verdict === "ok";
  const out: QaDossier = {};
  if (v.summary === undefined) {
    if (strict) throw new ForgeError("done: qa.summary: an ok report gives the summary of the ticket (what was done, in which areas of the repository)");
  } else {
    out.summary = piece(v.summary, SUMMARY_MAX, "qa.summary", secrets);
    if (isNothingMark(out.summary)) throw new ForgeError("done: qa.summary: the summary is never marked as nothing: say what the ticket did");
  }
  if (v.deliveryNotes === undefined) {
    if (strict) throw new ForgeError(`done: qa.deliveryNotes is missing: ${fix}`);
  } else {
  if (!Array.isArray(v.deliveryNotes)) throw new ForgeError("done: qa.deliveryNotes must be a list (empty when there is nothing to deliver)");
  if (v.deliveryNotes.length > DELIVERY_NOTES_MAX) throw new ForgeError(`done: qa.deliveryNotes holds at most ${DELIVERY_NOTES_MAX} notes`);
  out.deliveryNotes = v.deliveryNotes.map((n: unknown, i): DeliveryNote => {
    const at = `qa.deliveryNotes[${i}]`;
    if (!isObj(n)) throw new ForgeError(`done: ${at} must be an object`);
    const extra = Object.keys(n).find((k) => k !== "kind" && k !== "text");
    if (extra !== undefined) throw new ForgeError(`done: ${at} has an unknown field`);
    if (typeof n.kind !== "string" || !(DELIVERY_KINDS as readonly string[]).includes(n.kind)) throw new ForgeError(`done: ${at}.kind must be one of ${DELIVERY_KINDS.join(", ")}`);
    return { kind: n.kind as DeliveryNote["kind"], text: piece(n.text, DELIVERY_NOTE_MAX, `${at}.text`, secrets) };
  });
  }
  if (v.humanTests === undefined) {
    if (strict) throw new ForgeError(`done: qa.humanTests is missing: ${fix}`);
  } else {
  if (!Array.isArray(v.humanTests)) throw new ForgeError("done: qa.humanTests must be a list of steps (empty when there is nothing for the human to try)");
  if (v.humanTests.length > HUMAN_TESTS_MAX) throw new ForgeError(`done: qa.humanTests holds at most ${HUMAN_TESTS_MAX} steps`);
  out.humanTests = v.humanTests.map((t: unknown, i): HumanTest => {
    const at = `qa.humanTests[${i}]`;
    if (!isObj(t)) throw new ForgeError(`done: ${at} must be an object`);
    const extra = Object.keys(t).find((k) => k !== "run" && k !== "expect");
    if (extra !== undefined) throw new ForgeError(`done: ${at} has an unknown field`);
    return { run: piece(t.run, HUMAN_TEST_RUN_MAX, `${at}.run`, secrets), expect: piece(t.expect, HUMAN_TEST_EXPECT_MAX, `${at}.expect`, secrets) };
  });
  }
  if (v.frameGap === undefined) {
    if (strict) throw new ForgeError(`done: qa.frameGap is missing: ${fix}; with no frame given, say that there is none`);
  } else {
    out.frameGap = piece(v.frameGap, FRAME_GAP_MAX, "qa.frameGap", secrets);
  }
  return out;
}
