// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `settings` de project.read (T-205.1) : LFS et dossier des specs par dépôt, mode strict et nombre d'exceptions de
  // sortie, connecteur, préfixe, identité des commits, d'où viennent les briefs. Un hôte sans elle ne le donne pas : le poste omet les lignes.
  "project.settings",
];
