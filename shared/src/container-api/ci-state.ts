// Un exécuteur qui fait un passage de CI (T-189) : ce que l'orchestrateur et l'hôte se disent, à un seul endroit.
//
// La CI n'est pas une mission : l'hôte lance la commande du dépôt dans un exécuteur libre (container-api/ci-run.ts) et le marque (`user.forge.ci`,
// le dépôt, la branche, l'échéance) avant le départ, jusqu'à la fin du passage. Pendant ce temps l'exécuteur ne reçoit aucune mission : son assign
// est refusé avec le code `executor-not-ready` (rebuild.ts), que l'orchestrateur reconnaît déjà.
// Ce que l'orchestrateur en lit, il le demande (`ci` de la lecture d'état) à un hôte qui annonce CI_STATE_CAPABILITY, jamais en devinant son âge :
// un orchestrateur plus ancien ne reçoit aucun champ de plus (sa lecture est stricte). Un champ à part de `redo` (rebuild.ts), qui ne reçoit aucune valeur de plus.
export type CiPass = { repository: string; branch: string };

// La capacité que l'hôte annonce (host/src/container-api/ci-state.capabilities.ts) : le champ `ci` de chaque exécuteur de la lecture d'état
// (demandé par `ci`), le champ `ci` de l'état d'un membre (workstation-api), et le code du refus d'assign d'un exécuteur en passage de CI.
export const CI_STATE_CAPABILITY = "executors.ci-state";

// Une marque lue de l'hôte est une donnée : deux textes courts, sans rien d'autre.
export const isCiPass = (v: unknown): v is CiPass => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const ok = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
  return Object.keys(o).length === 2 && ok(o.repository) && ok(o.branch);
};

// Ce que l'hôte rend d'une marque : les deux textes bornés comme le lecteur strict les accepte (un nom de branche long ne fait jamais refuser la lecture entière).
export const ciPassOf = (m: CiPass): CiPass => ({ repository: m.repository.slice(0, 200), branch: m.branch.slice(0, 200) });
