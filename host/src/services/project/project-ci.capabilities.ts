// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `ci` d'un dépôt de project-read et de project-write : un hôte sans elle l'ignore.
  "project.ci",
  // Le verbe `project.ci-write` du protocole (T-206.1) : poser ou retirer la CI d'un dépôt. `project.ci` dit le champ, pas ce verbe.
  "project.ci-write",
];
