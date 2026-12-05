// `forge retry <ticket>`, on the human's machine (first install, §6.1): the
// orchestrator forgets its waits for that ticket's sub-tasks and its QA, and
// tries again at its next turn. It changes no status. Through the host
// (`forge team retry`) and the orchestrator's reserved channel. With --json or
// --by (decision 98), it goes as a gesture of a screen (`forge team gesture`).
import { pickTicketOr2 } from "../laptop/pick-ticket.ts";
import { ForgeError, type Context } from "../context.ts";
import { printableText } from "../printable.ts";
import { remoteExec } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { isTicketId } from "../tickets/model.ts";
import { UsageError } from "../diagnostic.ts";
import { byOf, sendGesture } from "./gestures.ts";

export type RetryOptions = { host?: string; json?: boolean; by?: string };

// 0: done; 1: refused (the message); 2: the host or its control container does not answer.
export async function cmdRetry(ctx: Context, id: string | undefined, opts: RetryOptions = {}): Promise<number> {
  const usage = "forge retry takes a ticket id, such as T-3: forge retry <ticket> [--host <name>]";
  if (id !== undefined && !isTicketId(id)) throw new ForgeError(usage);
  if (opts.json === true || opts.by !== undefined) {
    if (id === undefined) throw new UsageError("forge retry --json or --by needs a ticket id: forge retry <ticket> --json");
    return sendGesture(ctx, opts.host, { op: "retry", id, ...byOf(opts.by) }, opts.json === true);
  }
  const host = await selectHost(ctx, opts.host);
  if (id === undefined) {
    const picked = await pickTicketOr2(ctx, host, { statuses: ["dev", "qa"], verb: "retry", usage });
    if (picked === null) return 2;
    id = picked;
  }
  const r = await remoteExec(ctx, host, ["forge", "team", "retry", id]);
  const said = printableText(r.stderr.trim());
  if (r.code === 1) throw new ForgeError(said || `${host.name} refused`);
  if (r.code !== 0) {
    ctx.err(said || `${host.name} does not answer (exit code ${r.code})`);
    return 2;
  }
  let cleared: unknown;
  try {
    cleared = (JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { cleared?: unknown }).cleared;
  } catch {}
  if (typeof cleared !== "number") throw new ForgeError(`${host.name} answered something unreadable to retry`);
  ctx.out(cleared > 0 ? `${id}: the orchestrator tries again at its next turn.` : `${id}: nothing was waiting.`);
  return 0;
}
