// La commande de l'hôte `forge-host team accept-ticket` (hors protocole, T-155) : sur un ticket « à vous » dont la QA a refusé,
// l'humain accepte malgré le refus (une lecture des défauts, puis l'écriture avec le verdict lu). Les lectures d'un ticket portent
// alors `accepted` (facultatif) ; `forge ship` lit la même acceptation. Un hôte sans elle ne connaît pas le geste.
export const CAPABILITIES: readonly string[] = [
  "ticket.accept",
];
