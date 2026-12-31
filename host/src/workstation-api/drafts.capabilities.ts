// Ce que l'hôte sait faire d'un brouillon de brief par le protocole (T-262.3), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Les verbes `drafts.list`, `drafts.read`, `drafts.deposit` et `drafts.delete`, par le canal de l'humain seul. Un hôte sans elle n'en rend
  // aucun : le poste n'offre aucun brouillon et le dit, sans jamais deviner par le texte d'une erreur.
  "briefs.drafts",
];
