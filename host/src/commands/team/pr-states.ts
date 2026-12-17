// forge team pr-states <ticket> (hôte) : appelé par forge sync, les sous-tâches fusionnées sur stdin.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { humanClient, requireTicketId } from "../../workstation-api/control.ts";

// `forge team pr-states <ticket>` : la liste JSON des sous-tâches fusionnées (ou
// `{merged, commits}`), sur stdin, au canal réservé ; une ligne `{"done": …}`.
export async function prStatesCommand(ctx: Context, raw: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(raw);
  let merged: unknown;
  try {
    merged = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team pr-states reads a JSON array of sub-task ids on stdin");
  }
  // Un tableau d'ids (forge sync d'avant), ou { merged, commits } (T-28) : les commits de fusion, que le
  // contrôle garde pour savoir que le miroir a la fusion.
  let commits: unknown;
  if (typeof merged === "object" && merged !== null && !Array.isArray(merged)) {
    ({ commits } = merged as { commits?: unknown });
    merged = (merged as { merged?: unknown }).merged;
  }
  if (!Array.isArray(merged)) throw new ForgeError("forge team pr-states reads a JSON array of sub-task ids on stdin");
  // Un contrôle d'avant T-28 refuse le champ `commits` (« unknown field ») : l'hôte réessaie alors sans lui, les
  // ids seuls (contrat, règle 2). Le message du premier refus n'est rendu que s'il n'a pas donné lieu à ce réessai.
  const held: string[] = [];
  let r = await humanClient(commits === undefined ? ctx : { ...ctx, err: (l: string) => void held.push(l) }, { op: "pr-states", id, merged, ...(commits === undefined ? {} : { commits }) });
  if (commits !== undefined && r.code === 1 && /unknown field commits/.test(r.reply)) {
    r = await humanClient(ctx, { op: "pr-states", id, merged });
  } else {
    for (const l of held) ctx.err(l);
  }
  if (r.code !== 0) return r.code;
  let done: unknown;
  try {
    done = (JSON.parse(r.reply) as { done?: unknown }).done;
  } catch {}
  if (typeof done !== "boolean") {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  ctx.out(JSON.stringify({ done }));
  return 0;
}
