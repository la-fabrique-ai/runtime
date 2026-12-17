// forge team project-waits (hôte) : ce que le projet voulu (le JSON du guide, sur stdin) ferait attendre,
// depuis l'état d'aujourd'hui des instances (T-18.2). Ne change rien : forge project le lit avant d'écrire.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import { configPath } from "../../services/config/paths.ts";
import { memoryWaits } from "../../services/project/memory-state.ts";
import type { TeamOptions } from "../../services/project/project.ts";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function projectWaitsCommand(ctx: Context, opts: TeamOptions): Promise<number> {
  let v: unknown;
  try { v = JSON.parse(await (opts.stdin ?? readStdin)()); } catch { throw new ForgeError("forge team project-waits reads a project as JSON on stdin"); }
  if (!isObject(v) || !isObject(v.executors)) throw new ForgeError("forge team project-waits: a project with executors is expected");
  const waits = await memoryWaits(ctx, configPath(), { executors: v.executors, control: isObject(v.control) ? v.control : {} });
  ctx.out(JSON.stringify({ version: 1, waits }));
  return 0;
}
