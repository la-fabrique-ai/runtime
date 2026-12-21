// Ce que l'hôte sait faire des réglages des agents (T-121), dit à côté de lui : hello en assemble la liste (workstation-api/capabilities.ts).
// Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ `smallModel` d'un profil (agents.read, agents.write) : le nom du petit modèle des sous-agents du kit. Un hôte sans elle
  // refuserait le champ : le poste ne l'envoie qu'à un hôte qui l'a.
  "agents.small-model",
];
