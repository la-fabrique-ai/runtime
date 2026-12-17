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
  const r = await humanClient(ctx, { op: "pr-states", id, merged, ...(commits === undefined ? {} : { commits }) });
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
