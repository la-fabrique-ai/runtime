// La commande de l'hôte `forge-host team accept-ticket` (hors protocole, T-155) : sur un ticket « à vous » dont la QA a refusé,
// l'humain accepte malgré le refus (une lecture des défauts, puis l'écriture avec le verdict lu). Les lectures d'un ticket portent
// alors `accepted` (facultatif) ; `forge ship` lit la même acceptation. Un hôte sans elle ne connaît pas le geste.
export const CAPABILITIES: readonly string[] = [
  "ticket.accept",
  // Accepter plus tôt (T-155) : après un premier ou un second refus, avant le troisième ; les correctifs en cours sont arrêtés et une
  // mission courte de QA produit le dossier (`qa.dossier-only`). Les lectures portent alors `awaiting` (facultatif).
  "ticket.accept-early",
];
