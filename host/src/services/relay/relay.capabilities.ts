// Ce que l'hôte sait faire avec le code de ce dossier, dit à côté de lui (workstation-api/capabilities.ts).
export const CAPABILITIES: readonly string[] = [
  // La commande de l'hôte hors protocole `forge-host team relay-key` : la clé de l'App sur stdin, vers le
  // conteneur relais (mode contributeur).
  "contributor.relay-key",
];
