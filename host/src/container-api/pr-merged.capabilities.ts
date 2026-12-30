// Ce que l'hôte sait dire d'une pull request fusionnée (T-239), à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Les demandes `pr` (ce que le poste a lu de la pull request fusionnée : l'hôte refait la bonne base et « rien ne reste côté équipe »
  // dans ses miroirs) et `linked` (l'épreuve par l'arbre sans « non » contre un lien) du verbe `replace` avec `check`, et les formes de
  // réponse qu'elles font rendre (`pr-merged`, `pr-other-base`, `unproven` avec trois raisons de plus). Un hôte sans elle ne connaît ni
  // les clés ni ces formes : l'orchestrateur n'envoie jamais `pr` ni `linked` et lit l'ancienne forme.
  "replace.pr-merged",
];
