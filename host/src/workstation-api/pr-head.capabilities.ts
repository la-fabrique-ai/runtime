// Ce que l'hôte rend au poste de l'objectif et du sujet court d'un ticket (T-244) : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // `ticket.read` et `forge-host team ticket` rendent `prGoal` (l'objectif, quelques lignes) et `prTopic` (le sujet court), deux champs
  // facultatifs que la dernière QA qui les a déposés a fixés, après les contrôles du texte d'une pull request. Un hôte sans elle ne les rend pas :
  // le poste n'en attend aucun, et le sujet est alors le titre du ticket coupé.
  "tickets.pr-head",
];
