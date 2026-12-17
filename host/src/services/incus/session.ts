// Starting a project container: make sure it runs, with the egress
// rules honoured.
import type { Context } from "../../../../shared/src/system/context.ts";
import { inTime, mustSucceed } from "../../../../shared/src/system/context.ts";
import { isRunning } from "./containers.ts";
import { configUnset, instanceStatus, startInstance } from "./incus.ts";
import { MEMORY_STOPPED_KEY } from "./containers.ts";
import { egressBeforeStart } from "../egress/strict.ts";

// Every path that starts a container goes through here (assign and converge). The egress check comes first, even on a
// running container (sub-project 3's contract): a too-old Incus or a
// marker/NIC disagreement is refused before any `incus start`, and a strict
// container gets its proxy started.
// `timeoutMs` : l'`incus start` a un délai (l'API, dans sa file) ; dépassé,
// c'est un refus qui nomme l'étape.
export async function ensureRunning(ctx: Context, container: string, opts: { timeoutMs?: number } = {}): Promise<void> {
  await egressBeforeStart(ctx, container);
  if (await isRunning(ctx, container)) return;
  const started = await inTime(`incus start ${container}`, opts.timeoutMs, startInstance(ctx, container, opts));
  // La VM tourne : la marque « arrêtée faute de mémoire » n'a plus lieu d'être (au mieux : une marque restée
  // sur une VM qui tourne est retirée par le minuteur).
  const clear = () => configUnset(ctx, container, MEMORY_STOPPED_KEY, opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }).catch(() => {});
  if (started.code === 0) { await clear(); return; }
  // Another forge may have started it between our check and our start: only a
  // container that is still not Running makes this a failure.
  if ((await instanceStatus(ctx, container)) === "Running") { await clear(); return; }
  await mustSucceed("incus start", Promise.resolve(started));
}
