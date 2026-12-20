// Ce que l'hôte sait faire avec le geste « ce ticket est fusionné », dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // La commande de l'hôte `forge-host team merge-ticket` (hors protocole) : un ticket est dit fusionné dans tout état, après vérification de chaque branche
  // dans le dépôt de l'hôte (T-72). Un hôte sans elle ne connaît que `forge-host team merged`, en `pr-review`.
  "ticket.merged",
];
