// forge team shipped <ticket> (hôte) : forge ship a poussé la pile ; ses PR sur stdin, au canal réservé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { parseTipClaims, recordShippedTips, type TipClaim } from "../../services/git/shipped-tips.ts";
import { humanClient, requireTicketId } from "../../workstation-api/control.ts";

// Ce que lit `forge team shipped` sur stdin : le tableau [{subtask, url}…] des pull requests, ou, depuis la
// capacité `git.align`, {prs, alignments} où `alignments` est la correspondance (commit de l'équipe, commit
// signé) de chaque branche livrée. Depuis la capacité `git.shipped-tip`, {prs, alignments?, tips?} où `tips` est le
// sommet signé que le poste vient de pousser pour chaque branche ([{branch, tip}]), que l'hôte garde (T-182). Depuis la
// capacité `git.shipped-tip-on-refusal` (T-198), l'hôte garde les sommets que le geste « livré » soit accepté ou refusé,
// le dit dans sa réponse, et accepte {tips} seul (`prs` absent ou vide : le poste s'est arrêté après un push, le canal n'est
// pas appelé). Le canal valide les liens et la correspondance ; `tips` se vérifie ici, avant tout, et ne va jamais au canal.
type Payload = { prs: unknown[]; alignments?: unknown; tips?: TipClaim[] };
function readPayload(text: string, id: string): Payload {
  const bad = new ForgeError("forge team shipped reads a JSON array of {subtask, url}, or {prs, alignments}, or {tips}, on stdin");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw bad;
  }
  if (Array.isArray(v)) return { prs: v };
  if (typeof v !== "object" || v === null || Object.keys(v).some((k) => k !== "prs" && k !== "alignments" && k !== "tips")) throw bad;
  const o = v as { prs?: unknown; alignments?: unknown; tips?: unknown };
  // `prs` peut manquer seulement quand le poste ne dit que des sommets.
  if (o.prs === undefined ? o.tips === undefined : !Array.isArray(o.prs)) throw bad;
  const prs = (o.prs ?? []) as unknown[];
  const out: Payload = { prs };
  if (o.alignments !== undefined) {
    if (prs.length === 0) throw bad;
    out.alignments = o.alignments;
  }
  if (o.tips !== undefined) {
    // Une branche du ticket seulement : celle d'une des pull requests quand il y en a, sinon une sous-tâche du ticket ;
    // jamais un nom que la livraison ne porte pas.
    const claims = parseTipClaims(o.tips);
    const named = new Set(prs.map((p) => (typeof p === "object" && p !== null && typeof (p as { subtask?: unknown }).subtask === "string" ? `agent/${(p as { subtask: string }).subtask}` : "")));
    const ofTicket = (b: string): boolean => b.startsWith(`agent/${id}.`);
    if (claims === null || claims.some((c) => (!ofTicket(c.branch) || (prs.length > 0 && !named.has(c.branch))))) {
      throw new ForgeError("forge team shipped: tips must be [{branch, tip}], one agent/<sub-task> of the pull requests (or of the ticket, without pull requests) each, a 40-digit commit id");
    }
    out.tips = claims;
  }
  return out;
}

export async function shippedCommand(ctx: Context, a: string | undefined, opts: TeamOptions): Promise<number> {
  const id = requireTicketId(a);
  const { tips: claimed, ...payload } = readPayload(await (opts.stdin ?? readStdin)(), id);
  const tips = claimed ?? [];
  // Sans pull request mais avec des sommets (un poste qui s'arrête après un push) le canal n'est pas appelé : il n'y a rien à
  // marquer. Une livraison vide sans sommets va au canal, qui la juge comme avant.
  const tipsOnly = payload.prs.length === 0 && claimed !== undefined;
  let code = 0;
  let thrown: unknown = null;
  if (!tipsOnly) {
    try {
      code = (await humanClient(ctx, { op: "shipped", id, ...payload })).code;
    } catch (e) {
      code = 2; // les sommets ci-dessous sont gardés quand même, l'erreur est relancée ensuite
      thrown = e;
    }
  }
  // Les sommets sont ce que le poste a poussé : gardés que le canal accepte ou refuse le geste « livré » (T-198), car GitHub
  // les porte dans les deux cas. Une écriture qui échoue ne défait pas une livraison que le canal a acceptée : elle se dit.
  let kept = 0;
  try {
    recordShippedTips(tips, new Date());
    kept = tips.length;
  } catch (e) {
    ctx.err(`${code === 0 ? "the delivery is recorded, but " : ""}the host could not keep its signed tips: ${e instanceof Error ? e.message : String(e)}`);
  }
  // La réponse dit lequel des deux a eu lieu, et combien de sommets sont gardés (capacité `git.shipped-tip-on-refusal`).
  if (claimed !== undefined) ctx.out(JSON.stringify({ marked: !tipsOnly && code === 0, tips: kept }));
  if (thrown !== null) throw thrown;
  return code;
}
