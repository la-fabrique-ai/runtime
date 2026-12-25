// La relance du Pilote qui attend son tour (T-167), dite à côté du code qui la porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ optionnel `pilotRestart` de la lecture `status` (la note « à relancer » avec sa raison, sa date, « depuis », et le dernier
  // démarrage frais) et le verbe `pilot.restart-drop` (« ne pas relancer »). `pilotStale: true` reste dit comme avant.
  "pilot.restart-note",
];
