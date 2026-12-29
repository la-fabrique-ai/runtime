// forge team pr-closed <ticket> (hôte, T-221) : ce que le poste a fait des pull requests sans objet que l'hôte lui a dites, sur stdin.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { humanClient, requireTicketId } from "../../workstation-api/control.ts";

// `forge team pr-closed <ticket>` : la liste JSON `[{subtask, state, reason}]` (`state` : closed, already-closed ou merged ; `reason` :
// subtask-cancelled ou ticket-cancelled, celle que la lecture du ticket a donnée), au canal réservé ; une ligne `{"noted": n, "already": m}`.
// L'hôte ne ferme rien et n'écrit pas l'adresse : le contrôle la tient de ses sous-tâches et refuse une sous-tâche qu'il ne demande pas.
export async function prClosedCommand(ctx: Context, raw: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(raw);
  let closed: unknown;
  try {
    closed = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team pr-closed reads a JSON array of {subtask, state, reason} on stdin");
  }
  if (!Array.isArray(closed)) throw new ForgeError("forge team pr-closed reads a JSON array of {subtask, state, reason} on stdin");
  const r = await humanClient(ctx, { op: "pr-closed", id, closed });
  if (r.code !== 0) return r.code;
  let reply: { noted?: unknown; already?: unknown } = {};
  try {
    reply = JSON.parse(r.reply) as typeof reply;
  } catch {}
  if (typeof reply.noted !== "number") {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  ctx.out(JSON.stringify({ noted: reply.noted, already: typeof reply.already === "number" ? reply.already : 0 }));
  return 0;
}
