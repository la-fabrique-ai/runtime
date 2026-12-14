// Les CPU d'une VM lancée par forge quand rien ne les fixe : Incus donne un
// seul CPU à une VM sans `limits.cpu`. Lue par l'hôte (exécuteurs, image) et par
// le guide (`forge project`). Un CPU est laissé à l'hôte ; les VM s'y partagent
// le reste, deux CPU au moins chacune, jamais plus que l'hôte n'en a (Incus
// refuse de démarrer une VM qui en demande plus).
export function defaultVmCpus(hostCpus: number, vmCount: number): number {
  const host = Math.max(1, Math.floor(hostCpus));
  const count = Math.max(1, Math.floor(vmCount));
  return Math.min(host, Math.max(2, Math.floor((host - 1) / count)));
}
