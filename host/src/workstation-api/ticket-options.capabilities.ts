// Ce que l'hôte sait faire des options d'un ticket (T-133), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le verbe `ticket.option` (approuver la spec, approuver le plan, lancer, à cocher d'avance) et les champs `options` de
  // `ticket.read`, `approval` de chaque version. Un hôte sans elle ne connaît aucune option : rien ne s'approuve ni ne se
  // lance sans un geste.
  "ticket.options",
];
