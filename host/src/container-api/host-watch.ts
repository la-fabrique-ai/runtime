// La surveillance de l'hôte (T-224) : un seul endroit calcule les alertes de l'hôte (mémoire, disque et inodes d'un exécuteur,
// pauses qui durent) avec les fonctions qui existent, sur une seule lecture des instances, et en garde le résultat
// (services/project/host-alerts.ts). Aucune décision d'attribution ne lit ce résultat : il n'informe que l'affichage.
import type { ApiDeps } from "./missions.ts";
import { listInstances } from "../services/incus/incus.ts";
import { currentDiskProblems } from "../services/project/disk-state.ts";
import { currentMemoryProblems } from "../services/project/memory-state.ts";
import { writeHostAlerts } from "../services/project/host-alerts.ts";
import { memberStatuses, pauseProblems } from "../workstation-api/reads.ts";

export const HOST_WATCH_MS = 60_000;

// Un calcul, écrit d'un coup. Un `df` lent ne retarde que ce minuteur-ci.
export async function computeHostAlerts(d: ApiDeps): Promise<void> {
  if (d.cfg.project === null) return;
  const at = d.now();
  const instances = await listInstances(d.ctx);
  const [memory, disk, seen] = await Promise.all([
    currentMemoryProblems(d.ctx, instances),
    currentDiskProblems(d.ctx, instances),
    memberStatuses(d.ctx, d.cfg.project, null, undefined, { marks: true, instances }).then((r) => r.members),
  ]);
  writeHostAlerts([...memory, ...disk, ...pauseProblems(seen, at)], at);
}

// Le minuteur : un premier calcul tout de suite, jamais deux en même temps, un échec dit et sans suite. `compute` : les tests le remplacent. Rend l'arrêt. `everyMs` à 0 : la surveillance ne démarre pas.
export function startHostWatch(d: ApiDeps, signal: AbortSignal, everyMs: number = HOST_WATCH_MS, compute: (d: ApiDeps) => Promise<void> = computeHostAlerts): () => void {
  if (everyMs <= 0) return () => {};
  let computing = false;
  const tick = () => {
    if (computing || signal.aborted) return;
    computing = true;
    compute(d).catch((e) => {
      d.ctx.err(`forge api: the host alerts were not computed: ${e instanceof Error ? e.message : String(e)}`);
    }).finally(() => { computing = false; });
  };
  tick();
  const timer = setInterval(tick, everyMs);
  return () => clearInterval(timer);
}
