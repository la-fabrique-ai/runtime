// Les CPU d'une VM lancée par forge quand rien ne les fixe : Incus donne un
// seul CPU à une VM sans `limits.cpu`. Lue par l'hôte (exécuteurs, image) et par
// le guide (`forge project`). Un CPU est laissé à l'hôte ; les VM se partagent
// le reste, sans division par leur nombre, jamais plus que l'hôte n'en a (Incus
// refuse de démarrer une VM qui en demande plus).
export function defaultVmCpus(hostCpus: number): number {
  const host = Math.max(1, Math.floor(hostCpus));
  return Math.max(1, host - 1);
}

// La plage de CPU des instances de forge (`limits.cpu`) : à partir de 4 CPU sur
// l'hôte, `1-(N-1)` attache les instances aux CPU 1 à N-1 et laisse le CPU 0 à
// l'hôte (SSH, Incus, API des containers). En dessous, null : réserver un CPU
// diviserait la puissance des agents, rien ne change. Valeur par défaut seulement
// : un réglage de l'humain (`executors.cpu`, `limits.cpu`) l'emporte.
export const MIN_HOST_CPUS_FOR_RANGE = 4;

export function hostCpuRange(hostCpus: number): string | null {
  const host = Math.floor(hostCpus);
  if (!(host >= MIN_HOST_CPUS_FOR_RANGE)) return null;
  return `1-${host - 1}`;
}
