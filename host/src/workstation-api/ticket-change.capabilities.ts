// Ce que l'hôte sait faire du changement d'un ticket parti (T-146), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // `ticket.request-change` accepté à toute étape après le départ (le changement est ouvert : les transitions du ticket sont
  // retenues, aucune mission n'est arrêtée), le verbe `ticket.withdraw-change` qui retire la demande, et le champ `changing`
  // (facultatif) des lectures. Un hôte sans elle n'accepte un changement qu'avant le lancement.
  "ticket.change",
];
