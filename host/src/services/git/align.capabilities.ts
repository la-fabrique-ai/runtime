// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // `forge team shipped` accepte la correspondance (commit de l'équipe, commit signé) de chaque
  // branche livrée, et l'hôte aligne la branche de l'équipe sur les commits signés après l'avoir
  // vérifiée (verbe `align` du contrôle, services/git/align.ts). Un hôte sans elle refuse le champ.
  "git.align",
];
