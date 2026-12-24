// Le contrôle de forme des lignes « ce que la QA a vérifié » (T-148), par des règles fixes, sans agent, dans l'hôte. Une ligne
// est un texte d'agent : une ligne de texte bornée, sans secret, son résultat dans une liste fermée, le commit complet sur lequel
// elle a tourné, et ce qu'elle couvre. Un refus dit la règle et le champ, jamais la valeur.
import { ForgeError } from "../../../shared/src/system/context.ts";
import {
  COVERS_REPO, VERIFIED_COVERS_MAX, VERIFIED_LINES_MAX, VERIFIED_PATH, VERIFIED_RESULTS, VERIFIED_TEXT_MAX, type QaVerifiedLine,
} from "../../../shared/src/container-api/qa-verified.ts";
import { prSecretProblems } from "../../../shared/src/safe-text/pr-secrets.ts";
import { checkText } from "./limits.ts";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FULL_SHA = /^[0-9a-f]{40}$/;

export function parseVerified(v: unknown, secrets: readonly string[]): QaVerifiedLine[] {
  if (!Array.isArray(v)) throw new ForgeError("done: qa.verified must be a list of verification lines");
  if (v.length > VERIFIED_LINES_MAX) throw new ForgeError(`done: qa.verified holds at most ${VERIFIED_LINES_MAX} lines`);
  return v.map((x: unknown, i): QaVerifiedLine => {
    const at = `qa.verified[${i}]`;
    if (!isObj(x)) throw new ForgeError(`done: ${at} must be an object`);
    if (Object.keys(x).some((k) => k !== "text" && k !== "result" && k !== "commit" && k !== "covers")) throw new ForgeError(`done: ${at} has an unknown field`);
    if (typeof x.text !== "string" || /[\r\n]/.test(x.text)) throw new ForgeError(`done: ${at}.text must be one line of text`);
    checkText(x.text, VERIFIED_TEXT_MAX, `${at}.text`, secrets);
    const found = prSecretProblems(x.text, secrets);
    if (found.length > 0) throw new ForgeError(`done: ${at}.text: ${found.join("; ")}: name the variable, never its value, then give it again`);
    if (typeof x.result !== "string" || !(VERIFIED_RESULTS as readonly string[]).includes(x.result)) throw new ForgeError(`done: ${at}.result must be one of ${VERIFIED_RESULTS.join(", ")}`);
    if (typeof x.commit !== "string" || !FULL_SHA.test(x.commit)) throw new ForgeError(`done: ${at}.commit must be the full sha (40 hex digits) of the commit the line was verified on`);
    let covers: QaVerifiedLine["covers"];
    if (x.covers === COVERS_REPO) covers = COVERS_REPO;
    else if (Array.isArray(x.covers) && x.covers.length >= 1 && x.covers.length <= VERIFIED_COVERS_MAX && x.covers.every((p) => typeof p === "string" && VERIFIED_PATH.test(p))) covers = x.covers as string[];
    else throw new ForgeError(`done: ${at}.covers must be "${COVERS_REPO}" (the whole repository) or 1 to ${VERIFIED_COVERS_MAX} repository paths (a folder ends with /)`);
    return { text: x.text, result: x.result as QaVerifiedLine["result"], commit: x.commit, covers };
  });
}
