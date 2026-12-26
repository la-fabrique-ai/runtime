// Ce que l'hôte sait faire du troisième refus de la QA (T-155), dit à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le dernier essai d'une QA (mission `lastTry`) : l'hôte accepte, sur son refus seulement, les pièces de revue d'un accord
  // (textes de pull request, dossier), aucune obligatoire. Un hôte sans elle ne connaît pas la marque de la mission.
  "qa.last-try",
  // La marque de sécurité (`security`, booléen optionnel) d'un défaut et d'un constat de relecture du rapport de QA. Un hôte
  // sans elle refuse le rapport qui la porte.
  "qa.security-mark",
];
