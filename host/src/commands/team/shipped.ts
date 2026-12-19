// forge team shipped <ticket> (hôte) : forge ship a poussé la pile ; ses PR sur stdin, au canal réservé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { humanGesture } from "../../workstation-api/control.ts";

// Ce que lit `forge team shipped` sur stdin : le tableau [{subtask, url}…] des pull requests, ou, depuis la
// capacité `git.align`, {prs, alignments} où `alignments` est la correspondance (commit de l'équipe, commit
// signé) de chaque branche livrée. Rien n'est vérifié ici : le canal valide chaque champ, l'hôte compare les arbres.
function readPayload(text: string): { prs: unknown[]; alignments?: unknown } {
  const bad = new ForgeError("forge team shipped reads a JSON array of {subtask, url}, or {prs, alignments}, on stdin");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw bad;
  }
  if (Array.isArray(v)) return { prs: v };
  if (typeof v !== "object" || v === null || !Array.isArray((v as { prs?: unknown }).prs) ||
    Object.keys(v).some((k) => k !== "prs" && k !== "alignments")) throw bad;
  const o = v as { prs: unknown[]; alignments?: unknown };
  return o.alignments === undefined ? { prs: o.prs } : { prs: o.prs, alignments: o.alignments };
}

export async function shippedCommand(ctx: Context, a: string | undefined, opts: TeamOptions): Promise<number> {
  return humanGesture(ctx, a, async (id) => ({ op: "shipped", id, ...readPayload(await (opts.stdin ?? readStdin)()) }));
}
