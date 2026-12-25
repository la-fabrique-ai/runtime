// Ce que l'hôte sait faire du script de préparation d'un projet (T-169), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Les commandes de l'hôte hors protocole `forge-host team prepare-push`, `prepare-read` et `prepare-remove` (le script de préparation
  // des exécuteurs, que seul l'humain envoie), le champ optionnel `prepare` de la lecture d'état d'un membre (l'état fermé de l'exécuteur,
  // l'empreinte jouée, la fin de la sortie) et le verbe `executor.prepare-output`. Un hôte sans elle ne connaît rien de tout cela : le
  // poste ne l'offre pas.
  "project.prepare",
];
