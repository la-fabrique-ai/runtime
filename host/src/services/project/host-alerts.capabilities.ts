// Les alertes de l'hôte dans la lecture d'état (T-225.1), dites à côté du code qui les porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `hostAlerts` de la lecture `status` : les lignes d'alerte de l'hôte gardées (la ligne de non-lecture comprise) et
  // l'instant de leur calcul. Sans elle, un poste lit les alertes dans le champ `problems` de `tickets.list`.
  "status.host-alerts",
];
