// Ce que l'hôte sait faire avec les variables de la prévisualisation, dit à côté du code (workstation-api/capabilities.ts).
export const CAPABILITIES: readonly string[] = [
  // Les verbes `preview-env.orphans` et `preview-env.forget` : nommer, puis retirer, les variables d'un dépôt que le projet ne déclare plus.
  "preview.env-forget",
];
