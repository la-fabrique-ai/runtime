// `forge cancel <ticket>`, on the human's machine (briefs spec, §6.3): the
// ticket becomes `cancelled`, through the orchestrator's reserved channel on
// the host (`forge team cancel`). It is the human's gesture, never the
// Pilot's: it asks first, and does nothing without a terminal to ask. With
// --yes (#240), the confirmation was given elsewhere, in a console: no
// question, and a ticket id is required. The ticket's branches stay in the team mirror.
// With --json or --by (decision 98), it goes as a gesture of a screen
// (`forge team gesture`): --json needs --yes, the screen asked its own question.
import { pickTicketOr2 } from "../laptop/pick-ticket.ts";
import { ForgeError, type Context } from "../context.ts";
import { printable } from "../printable.ts";
import { remoteExec } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { isTicketId } from "../tickets/model.ts";
import { UsageError } from "../diagnostic.ts";
import { byOf, sendGesture } from "./gestures.ts";

export async function cmdCancel(
  ctx: Context, id: string | undefined, opts: { host?: string; yes?: boolean; json?: boolean; by?: string } = {},
): Promise<number> {
  const usage = "forge cancel takes a ticket id, such as T-3: forge cancel <ticket>";
  if (id !== undefined && !isTicketId(id)) throw new ForgeError(usage);
  const gesture = opts.json === true || opts.by !== undefined;
  if (opts.json === true && opts.yes !== true) throw new UsageError("forge cancel --json needs --yes: forge cancel <ticket> --yes --json");
  const by = byOf(opts.by);
  if (opts.yes === true && id === undefined) throw new ForgeError("forge cancel --yes needs a ticket id: forge cancel <ticket> --yes");
  const host = await selectHost(ctx, opts.host);
  if (id === undefined) {
    const picked = await pickTicketOr2(ctx, host, { statuses: [], verb: "cancel", usage });
    if (picked === null) return 2;
    id = picked;
  }
  // A gesture already confirmed on the screen: the channel itself refuses an unknown ticket.
  if (gesture && opts.yes === true) return sendGesture(ctx, host.name, { op: "cancel", id, ...by }, opts.json === true);
  const read = await remoteExec(ctx, host, ["forge", "team", "ticket", id]);
  if (read.code !== 0) throw new ForgeError(`${host.name}: ${printable(read.stderr.trim()) || `exit code ${read.code}`}`);
  let t: { title?: unknown; status?: unknown };
  try {
    t = JSON.parse(read.stdout);
  } catch {
    throw new ForgeError(`${host.name} answered something that is not a ticket`);
  }
  if (typeof t.title !== "string" || typeof t.status !== "string") throw new ForgeError(`${host.name} answered something that is not a ticket`);
  const answer = opts.yes === true ? 1 : await ctx.prompt.pick(`Cancel ${id} (${printable(t.title)}, ${printable(t.status)})? Its branches stay in the team mirror.`, ["yes", "no"]);
  if (answer !== 1) {
    ctx.err(`${id} is left as it is.`);
    return 1;
  }
  if (gesture) return sendGesture(ctx, host.name, { op: "cancel", id, ...by }, opts.json === true);
  const r = await remoteExec(ctx, host, ["forge", "team", "cancel", id]);
  if (r.code !== 0) throw new ForgeError(`${host.name}: ${printable(r.stderr.trim()) || `exit code ${r.code}`}`);
  ctx.out(`${id}: cancelled.`);
  return 0;
}
