// Ce que l'hôte sait dire d'un exécuteur en passage de CI (T-189), à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `ci` de la lecture d'état d'un membre (le dépôt et la branche du passage), et, pour l'orchestrateur, `ci` de sa lecture d'état,
  // le champ `ci` de chaque exécuteur et le code `executor-not-ready` du refus d'assign pendant le passage. Un hôte sans elle ne dit rien de tout cela :
  // un exécuteur en passage de CI y est lu libre, et son refus d'assign n'a pas de code.
  "executors.ci-state",
];
