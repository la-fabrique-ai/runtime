// Ce que l'hôte sait faire du commentaire de l'humain (T-145), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le verbe `ticket.comment` : un texte de l'humain sur un ticket à toute étape, qui remplace `ticket.note` et `ticket.tell`
  // (ceux-ci restent reçus). Un hôte sans elle ne reçoit un commentaire qu'avant le lancement, par note et tell.
  "ticket.comment",
];
