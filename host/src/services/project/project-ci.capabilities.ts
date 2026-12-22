// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `ci` d'un dépôt de project-read et de project-write : un hôte sans elle l'ignore.
  "project.ci",
];
