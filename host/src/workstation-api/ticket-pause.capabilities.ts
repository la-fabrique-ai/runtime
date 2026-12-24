// Ce que l'hôte sait faire de la pause d'un ticket, dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Mettre un ticket en pause (ses missions en cours arrêtées par l'opération d'arrêt, raison `paused`) et le reprendre : les
  // commandes de l'hôte `forge-host team pause-ticket` et `resume-ticket` (T-145), et, depuis T-151, les verbes du protocole
  // `ticket.pause` et `ticket.resume`, qui prennent le même chemin (le canal de l'humain) ; un client les lit dans `hello.verbs`.
  // `launch` et `pass-ticket` sur un ticket en pause le reprennent. Les lectures d'un ticket portent alors `parked` (facultatif).
  // Ce n'est pas la pause d'un exécuteur (`forge team pause <exécuteur>`). Un hôte sans elle ne connaît pas le geste.
  "ticket.pause",
];
