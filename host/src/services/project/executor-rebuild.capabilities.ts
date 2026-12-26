// Ce que l'hôte sait dire d'un exécuteur à refaire ou en reconstruction (T-184), à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `rebuild` de la lecture d'état d'un membre (en reconstruction depuis… et l'étape, ou à son tour derrière un autre), et,
  // pour l'orchestrateur, `marks` de sa lecture d'état et le champ `redo` de chaque exécuteur. Un hôte sans elle ne dit rien de tout cela :
  // un exécuteur en reconstruction y est lu comme avant.
  "executors.rebuild-state",
];
