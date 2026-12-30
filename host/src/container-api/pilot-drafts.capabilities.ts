// Ce que l'hôte sait faire d'un brouillon de brief écrit par le Pilote (T-262), dit à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Les verbes `draft-write` et `draft-mark` du canal du contrôle (écrire un brouillon, dire qu'il attend ou qu'il a fini). Un hôte sans
  // elle ne les connaît pas : le Pilote le sait par `status` et le dit, il n'écrit rien.
  "briefs.pilot-drafts",
];
