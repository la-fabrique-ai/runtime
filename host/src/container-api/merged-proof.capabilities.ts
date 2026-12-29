// Ce que l'hôte sait dire d'une branche fusionnée dans sa base (T-220), à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // La demande `proof` du verbe `replace` avec `check` et les deux formes de réponse qu'elle fait rendre (`not-merged`, `unproven` avec sa
  // raison), en plus de `no-object` (fusionnée). Un hôte sans elle ne connaît ni la demande ni ces formes : l'orchestrateur n'envoie
  // jamais `proof` et lit l'ancienne forme, où « pas prouvé » n'existe pas.
  "replace.merged-proof",
];
