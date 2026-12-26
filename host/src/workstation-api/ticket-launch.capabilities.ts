// Ce que l'hôte sait faire du geste « lancer » (T-133), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le verbe `ticket.launch` : approuver le plan ne crée plus la pile ; le lancement est un geste à part, et l'étape « prêt »
  // (`stage: "ready"`, raison `launch`) le précède. Un hôte sans elle lance à l'approbation du plan.
  "ticket.launch",
];
