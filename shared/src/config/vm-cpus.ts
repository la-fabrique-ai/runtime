// Les CPU d'une VM lancée par forge quand rien ne les fixe : Incus donne un
// seul CPU à une VM sans `limits.cpu`. Lue par l'hôte (exécuteurs, image) et par
// le guide (`forge project`). Un CPU est laissé à l'hôte ; les VM se partagent
// le reste, sans division par leur nombre, jamais plus que l'hôte n'en a (Incus
// refuse de démarrer une VM qui en demande plus).
export function defaultVmCpus(hostCpus: number): number {
  const host = Math.max(1, Math.floor(hostCpus));
  return Math.max(1, host - 1);
}
