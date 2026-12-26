// forge team shipped <ticket> (hôte) : forge ship a poussé la pile ; ses PR sur stdin, au canal réservé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { parseTipClaims, recordShippedTips, type TipClaim } from "../../services/git/shipped-tips.ts";
import { humanGesture } from "../../workstation-api/control.ts";

// Ce que lit `forge team shipped` sur stdin : le tableau [{subtask, url}…] des pull requests, ou, depuis la
// capacité `git.align`, {prs, alignments} où `alignments` est la correspondance (commit de l'équipe, commit
// signé) de chaque branche livrée. Depuis la capacité `git.shipped-tip`, {prs, alignments?, tips?} où `tips` est le
// sommet signé que le poste vient de pousser pour chaque branche ([{branch, tip}]), que l'hôte garde (T-182). Le canal
// valide les liens et la correspondance ; `tips` se vérifie ici, avant tout, et ne va jamais au canal.
function readPayload(text: string): { prs: unknown[]; alignments?: unknown; tips?: TipClaim[] } {
  const bad = new ForgeError("forge team shipped reads a JSON array of {subtask, url}, or {prs, alignments}, on stdin");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw bad;
  }
  if (Array.isArray(v)) return { prs: v };
  if (typeof v !== "object" || v === null || !Array.isArray((v as { prs?: unknown }).prs) ||
    Object.keys(v).some((k) => k !== "prs" && k !== "alignments" && k !== "tips")) throw bad;
  const o = v as { prs: unknown[]; alignments?: unknown; tips?: unknown };
  const out: { prs: unknown[]; alignments?: unknown; tips?: TipClaim[] } = { prs: o.prs };
  if (o.alignments !== undefined) out.alignments = o.alignments;
  if (o.tips !== undefined) {
    // Une branche de la livraison seulement : celle d'une des pull requests, jamais un nom que la livraison ne porte pas.
    const claims = parseTipClaims(o.tips);
    const named = new Set(o.prs.map((p) => (typeof p === "object" && p !== null && typeof (p as { subtask?: unknown }).subtask === "string" ? `agent/${(p as { subtask: string }).subtask}` : "")));
    if (claims === null || claims.some((c) => !named.has(c.branch))) {
      throw new ForgeError("forge team shipped: tips must be [{branch, tip}], one agent/<sub-task> of the pull requests each, a 40-digit commit id");
    }
    out.tips = claims;
  }
  return out;
}

export async function shippedCommand(ctx: Context, a: string | undefined, opts: TeamOptions): Promise<number> {
  let tips: TipClaim[] = [];
  const code = await humanGesture(ctx, a, async (id) => {
    const { tips: claimed, ...payload } = readPayload(await (opts.stdin ?? readStdin)());
    tips = claimed ?? [];
    return { op: "shipped", id, ...payload };
  });
  // Gardé seulement quand le canal a accepté la livraison : ce que l'hôte retient est ce que l'humain a livré.
  // Une écriture qui échoue ne défait pas une livraison que le canal a acceptée : elle se dit, la livraison reste faite.
  if (code === 0) {
    try {
      recordShippedTips(tips, new Date());
    } catch (e) {
      ctx.err(`the delivery is recorded, but the host could not keep its signed tips: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return code;
}
