// La mission courte d'une QA (T-155) : le dossier d'un ticket que l'humain a accepté plus tôt, sans verdict. L'hôte la marque
// (`dossierOnly`), refuse tout verdict et tout défaut dans son rapport, et ne demande ni relecture ni couverture. Un hôte sans elle
// ne connaît pas la marque de la mission.
export const CAPABILITIES: readonly string[] = [
  "qa.dossier-only",
];
