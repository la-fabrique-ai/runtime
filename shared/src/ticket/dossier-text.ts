// Le dossier de la QA (T-147), rendu en texte : les sections que le compte rendu de relecture montre, dans l'ordre fixe
// des lectures (les notes de livraison, les tests de l'humain, l'écart avec le cadre, le résumé). Des textes d'agent, montrés
// comme des données ; une pièce vide dit « Nothing. », jamais rien : l'humain sait qu'elle a été regardée.
import { NOTHING_MARK, isNothingMark, type QaDossier } from "../container-api/qa-dossier.ts";

const one = (t: string): string => t.replace(/\s*\n\s*/g, " ").trim();

// T-148 : `written`, optionnel, le commit où chaque pièce a été écrite ; une pièce gardée après une QA du delta le dit.
export function dossierSections(d: QaDossier, written: Partial<Record<string, string>> = {}): string[] {
  const sections: string[] = [];
  const at = (piece: string): string => (written[piece] === undefined ? "" : `\n\n(written at commit ${written[piece]!.slice(0, 12)})`);
  if (d.deliveryNotes !== undefined) {
    sections.push(`## Delivery notes\n\n${d.deliveryNotes.length === 0 ? NOTHING_MARK : d.deliveryNotes.map((n) => `- ${n.kind}: ${one(n.text)}`).join("\n")}${at("deliveryNotes")}`);
  }
  if (d.humanTests !== undefined) {
    sections.push(`## Tests for you to run\n\n${d.humanTests.length === 0 ? NOTHING_MARK
      : d.humanTests.map((t, i) => `${i + 1}. Run: ${one(t.run)}\n   Expect: ${one(t.expect)}`).join("\n")}${at("humanTests")}`);
  }
  if (d.frameGap !== undefined) sections.push(`## Gap with the frame\n\n${isNothingMark(d.frameGap) ? NOTHING_MARK : d.frameGap.trim()}${at("frameGap")}`);
  if (d.summary !== undefined) sections.push(`## Summary of the ticket\n\n${d.summary.trim()}${at("summary")}`);
  return sections;
}

// Le texte que les lectures montrent d'un ticket (T-147) : le résumé écrit par la QA à son dernier ok remplace le texte du
// ticket, qui vient de son plan ; sans résumé de QA (pas encore passé en QA, un ko depuis, un rapport d'avant, un hôte d'avant)
// le texte du ticket reste, tel quel. Le texte du plan n'est jamais effacé de la base : seule la lecture change.
export const ticketText = (description: string, dossier: { summary?: string | null } | null | undefined): string => {
  const s = dossier?.summary;
  return typeof s === "string" && s.trim() !== "" ? s.trim() : description;
};
