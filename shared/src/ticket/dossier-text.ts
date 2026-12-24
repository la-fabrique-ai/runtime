// Le dossier de la QA (T-147), rendu en texte : les sections que le compte rendu de relecture montre, dans l'ordre fixe
// des lectures (les notes de livraison, les tests de l'humain, l'écart avec le cadre, le résumé). Des textes d'agent, montrés
// comme des données ; une pièce vide dit « Nothing. », jamais rien : l'humain sait qu'elle a été regardée.
import { NOTHING_MARK, isNothingMark, type QaDossier } from "../container-api/qa-dossier.ts";

const one = (t: string): string => t.replace(/\s*\n\s*/g, " ").trim();

export function dossierSections(d: QaDossier): string[] {
  const sections: string[] = [];
  if (d.deliveryNotes !== undefined) {
    sections.push(`## Delivery notes\n\n${d.deliveryNotes.length === 0 ? NOTHING_MARK : d.deliveryNotes.map((n) => `- ${n.kind}: ${one(n.text)}`).join("\n")}`);
  }
  if (d.humanTests !== undefined) {
    sections.push(`## Tests for you to run\n\n${d.humanTests.length === 0 ? NOTHING_MARK
      : d.humanTests.map((t, i) => `${i + 1}. Run: ${one(t.run)}\n   Expect: ${one(t.expect)}`).join("\n")}`);
  }
  if (d.frameGap !== undefined) sections.push(`## Gap with the frame\n\n${isNothingMark(d.frameGap) ? NOTHING_MARK : d.frameGap.trim()}`);
  if (d.summary !== undefined) sections.push(`## Summary of the ticket\n\n${d.summary.trim()}`);
  return sections;
}

// Le texte que les lectures montrent d'un ticket (T-147) : le résumé écrit par la QA à son dernier ok remplace le texte du
// ticket, qui vient de son plan ; sans résumé de QA (pas encore passé en QA, un ko depuis, un rapport d'avant, un hôte d'avant)
// le texte du ticket reste, tel quel. Le texte du plan n'est jamais effacé de la base : seule la lecture change.
export const ticketText = (description: string, dossier: { summary?: string | null } | null | undefined): string => {
  const s = dossier?.summary;
  return typeof s === "string" && s.trim() !== "" ? s.trim() : description;
};
