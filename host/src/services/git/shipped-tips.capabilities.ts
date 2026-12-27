// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui : hello en assemble
// la liste (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // `forge team shipped` accepte le champ `tips` (le dernier sommet signé poussé de chaque branche) et le garde ;
  // `forge team shipped-tips` rend celui des branches qu'on lui nomme (T-182). Un hôte sans elle refuse le champ.
  "git.shipped-tip",
  // `forge team shipped` garde les sommets aussi quand le geste « livré » est refusé, accepte {tips} sans pull requests,
  // et répond une ligne {"marked": bool, "tips": n} quand l'appel porte `tips` (T-198). Sans elle : l'ancien comportement.
  "git.shipped-tip-on-refusal",
];
