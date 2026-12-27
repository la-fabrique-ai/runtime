// Ce que l'hôte sait faire des colonnes d'un brief, dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le verbe `briefs.columns` : écrire des valeurs de colonne d'un brief rangé dans une base du Studio. Un hôte sans elle
  // n'a aucune autre voie : le poste le dit, et n'envoie rien.
  "briefs.columns",
];
