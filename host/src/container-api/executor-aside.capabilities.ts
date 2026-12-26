// Ce que l'hôte sait faire d'un exécuteur qui perd ses missions (T-183), dit à côté du code qui le porte : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le verbe `aside` du canal de l'orchestrateur (écarter un exécuteur et le faire refaire, ou l'écarter pour l'humain), le contrôle de sortie
  // avant une mission, et le champ optionnel `aside` de la lecture d'état d'un membre. Un hôte sans elle ne connaît rien de tout cela :
  // l'orchestrateur met quand même l'exécuteur de côté, et dit que le refaire revient à l'humain.
  "executors.set-aside",
];
