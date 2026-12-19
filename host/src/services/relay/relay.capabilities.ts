// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui (workstation-api/capabilities.ts).
export const CAPABILITIES: readonly string[] = [
  // La commande de l'hôte hors protocole `forge-host team relay-key` : la clé de l'App sur stdin, vers le
  // conteneur relais (mode contributeur).
  "contributor.relay-key",
  // `forge-host team relay-ready` : « ce dépôt est-il prêt ? », la demande en JSON sur stdin, une ligne de refus avec cause et remède.
  "contributor.relay-ready",
  // `forge-host team contributor` : le réglage par dépôt (activer après « prêt ? », désactiver, retirer l'App), et `contributor` dans `project-read`.
  "contributor.setting",
];
