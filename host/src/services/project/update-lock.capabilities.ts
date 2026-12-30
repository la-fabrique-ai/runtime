// Ce que l'hôte sait faire du verrou de mise à jour, dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // `forge-host team update-lock take|release|read` (T-241.2) : le petit verrou qui dit « mise à jour ou installation en cours depuis
  // <poste>, depuis <heure> », avec un bail borné, et le champ facultatif `updateLock` de `status`. Un hôte sans elle n'a pas de verrou.
  "host.update-lock",
];
