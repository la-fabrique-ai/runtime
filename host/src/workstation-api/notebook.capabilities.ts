// Ce que l'hôte sait faire du carnet (T-113), dit à côté de lui : hello en assemble la liste (workstation-api/capabilities.ts).
// Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le verbe `notebook.read` : les entrées que les QA et la revue de l'humain ont déposées, urgentes d'abord. Un hôte sans elle ne
  // connaît pas le carnet (le poste dit de lancer `forge update --host`) ; il ne rend plus non plus la proposition de suite (`followUp`).
  "notebook.read",
  // Le verbe `notebook.consolidate` (T-128) : « Consolider maintenant ». Un hôte sans elle ne le connaît pas ; la lecture rend alors
  // seulement les observations.
  "notebook.consolidate",
  // T-212.1 : `notebook.read` prend `offset` et `limit` (la suite des observations) et rend toujours le texte de toutes les observations
  // en attente. Un hôte sans elle refuse ces champs (le verbe est strict) : le poste ne les envoie pas.
  "notebook.read-page",
];
