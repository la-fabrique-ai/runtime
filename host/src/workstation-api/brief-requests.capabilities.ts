// Ce que l'hôte sait faire de « Créer les tickets » d'un brief, dit à côté de lui : hello en assemble la liste (workstation-api/capabilities.ts).
// Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // T-214 : les verbes `briefs.request-tickets`, `briefs.requests`, `briefs.request-withdraw` et `briefs.options-set`. Un hôte sans elle n'en rend aucun :
  // le poste n'appelle rien et le dit (« hôte trop ancien »).
  "briefs.requests",
];
