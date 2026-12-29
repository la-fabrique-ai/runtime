// Ce que l'hôte dit au poste des pull requests sans objet (T-221) : hello en assemble la liste (workstation-api/capabilities.ts).
// Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // `ticket.read` rend `prsToClose` (les pull requests qu'une sous-tâche annulée ou un ticket annulé laisse ouvertes), `tickets.list` en donne
  // le compte (`prsToCloseCount`), et la commande `forge-host team pr-closed` note ce que le poste en a fait. Un hôte sans elle : le poste ne ferme rien.
  "tickets.pr-closing",
];
