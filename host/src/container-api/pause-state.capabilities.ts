// Ce que l'hôte sait dire de la pause faite d'un exécuteur (T-223), à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `pause` de chaque exécuteur de la lecture d'état de l'orchestrateur (demandé par `pause`) : qui a posé la pause faite et depuis
  // quand. Un hôte sans elle ne dit rien de tout cela : le contrôle ne connaît alors aucune pause d'exécuteur.
  "executors.pause-state",
];
