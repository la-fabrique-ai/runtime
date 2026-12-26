// La lecture du relevé cumulé de la QA (T-148) : ce que `forge ticket`, sa forme JSON, `ticket.read` et le compte rendu de relecture
// montrent. Chaque ligne avec son commit et sa marque, et à part ce qui n'a plus de ligne : « à revérifier, pas refait ».
// La marque « inchangé depuis » est celle de l'hôte : une ligne d'un passage d'avant que l'orchestrateur a gardée parce que la
// comparaison des commits n'a touché rien de ce qu'elle couvre. Des textes d'agent : montrés comme des données, jamais suivis.
// Les champs sont optionnels pour qui les lit : un hôte d'avant n'en rend aucun, et le relevé reste dit absent (null).
import { COVERS_REPO, type VerifiedResult } from "../container-api/qa-verified.ts";
import type { RetiredWhy, QaRecord } from "./qa-record.ts";

export type RecordLineReading = {
  text: string; result: VerifiedResult; commit: string; covers: "repo" | string[];
  // Qui a établi la ligne : la QA (ce qu'elle déclare avoir vérifié) ou l'hôte (le résultat de CI, établi sans agent).
  by: "qa" | "host";
  // Vrai : « vérifié sur un commit d'avant, inchangé depuis » : l'hôte a établi que ce que la ligne couvre n'a pas changé.
  unchangedSince: boolean;
};
export type RecordRetiredReading = { text: string; commit: string; why: RetiredWhy };
export type RecordReading = { lines: RecordLineReading[]; toReverify: RecordRetiredReading[] };

export const UNCHANGED_MARK = "verified on an earlier commit, unchanged since";
const WHY: Record<RetiredWhy, string> = {
  changed: "what it covers changed",
  unclear: "the host could not say what changed",
  "record-full": "the record was full",
};

export function recordReading(r: QaRecord | null): RecordReading | null {
  if (r === null) return null;
  return {
    lines: r.lines.map((l) => ({ text: l.text, result: l.result, commit: l.commit, covers: l.covers, by: l.by, unchangedSince: l.by === "qa" && l.event < r.event })),
    toReverify: r.retired.map((x) => ({ text: x.text, commit: x.commit, why: x.why })),
  };
}

const one = (t: string): string => t.replace(/\s*\n\s*/g, " ").trim();
const covers = (c: RecordLineReading["covers"]): string => (c === COVERS_REPO ? "the whole repository" : c.join(", "));

// Les lignes du relevé en texte, une par ligne, puis ce qui est à revérifier. Vide pour un relevé vide.
// Un poste lit aussi un mot qu'il ne connaît pas (un hôte plus récent) : `result`, `by` et `why` y sont des textes.
export type RecordReadingLoose = {
  lines: (Omit<RecordLineReading, "result" | "by"> & { result: string; by: string })[];
  toReverify: (Omit<RecordRetiredReading, "why"> & { why: string })[];
};
export function recordLinesText(r: RecordReadingLoose): { verified: string[]; toReverify: string[] } {
  return {
    verified: r.lines.map((l) => `- ${l.result} (${l.by === "host" ? "host" : "QA"}, commit ${l.commit.slice(0, 12)}${l.unchangedSince ? `, ${UNCHANGED_MARK}` : ""}; covers ${covers(l.covers)}): ${one(l.text)}`),
    toReverify: r.toReverify.map((x) => `- ${one(x.text)} (last verified on ${x.commit.slice(0, 12)}; ${WHY[x.why as RetiredWhy] ?? x.why})`),
  };
}

// Les sections du compte rendu de relecture : « What the QA verified » (le relevé entier) et « To re-verify, not redone ».
export function recordSections(r: RecordReadingLoose | null | undefined): string[] {
  if (r == null) return [];
  const t = recordLinesText(r);
  const out: string[] = [];
  if (t.verified.length > 0) out.push(`### What the QA verified, line by line\n\n${t.verified.join("\n")}`);
  if (t.toReverify.length > 0) out.push(`### To re-verify, not redone\n\nThese lines of an earlier pass have no line any more: what they cover changed, or the host could not say it did not. Nobody verified them again.\n\n${t.toReverify.join("\n")}`);
  return out;
}
