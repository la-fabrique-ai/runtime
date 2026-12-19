// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble la liste
// (capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Les lectures et les gestes de l'humain parlent à l'orchestrateur par la socket de l'hôte (son conteneur, T-75),
  // sans lancer de programme par demande. Un hôte sans elle lit encore le contrôle : le protocole ne change pas.
  "orchestrator.socket",
];
