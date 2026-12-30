// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `screens` d'un dépôt de project-read et de project-write (T-232) : les largeurs, la commande de capture et les
  // dossiers d'écran. Un hôte sans elle l'ignore : le poste ne le demande ni ne le montre.
  "project.screens",
];
