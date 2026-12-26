// La commande de l'hôte `forge-host team relaunch-ticket` (hors protocole, T-155) : sur un ticket « à vous » après trois refus de
// la QA, l'humain relance avec une consigne (les correctifs des défauts restants partent avec elle, le compte des refus repart de
// zéro). Les lectures d'un ticket portent alors `heldCause` et `offered` (facultatifs). Un hôte sans elle ne connaît pas le geste.
export const CAPABILITIES: readonly string[] = [
  "ticket.relaunch",
];
