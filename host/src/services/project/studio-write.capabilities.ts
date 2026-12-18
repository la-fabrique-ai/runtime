// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // La commande de l'hôte hors protocole `forge-host studio-write` (connect studio).
  "studio.write",
  // Le champ optionnel `organisation` de studio-write : un hôte sans elle le refuse.
  "studio.organisation",
];
