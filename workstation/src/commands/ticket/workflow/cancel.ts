// `forge cancel <ticket>`, on the human's machine (briefs spec, §6.3): the
// ticket becomes `cancelled`, through the orchestrator's reserved channel on
// the host: one request of the protocol, `ticket.cancel`. It is the human's
// gesture, never the Pilot's: it asks first (the ticket read by `ticket.read`),
// and does nothing without a terminal to ask. With --yes (#240), the
// confirmation was given elsewhere, in a console: no question, and a ticket id
// is required. The ticket's branches stay in the team mirror. --by names who
// asked (decision 98); --json prints the answer line and needs --yes, the
// screen asked its own question.
import { pickTicketOr2 } from "../../../ui/pick-ticket.ts";
import { ForgeError, type Context } from "../../../../../shared/src/system/context.ts";
import { printable } from "../../../../../shared/src/safe-text/printable.ts";
import { readTicketWhole } from "../../../services/host/reading.ts";
import { selectHost } from "../../../services/host/state.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { byOf } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";

export async function cmdCancel(
  ctx: Context, id: string | undefined, opts: { host?: string; yes?: boolean; json?: boolean; by?: string } = {},
): Promise<number> {
  const usage = "forge cancel takes a ticket id, such as T-3: forge cancel <ticket>";
  if (id !== undefined && !isTicketId(id)) throw new ForgeError(usage);
  if (opts.json === true && opts.yes !== true) throw new UsageError("forge cancel --json needs --yes: forge cancel <ticket> --yes --json");
  const by = byOf(opts.by);
  if (opts.yes === true && id === undefined) throw new ForgeError("forge cancel --yes needs a ticket id: forge cancel <ticket> --yes");
  const host = await selectHost(ctx, opts.host);
  if (id === undefined) {
    const picked = await pickTicketOr2(ctx, host, { statuses: [], verb: "cancel", usage });
    if (picked === null) return 2;
    id = picked;
  }
  const ticket = id;
  const send = () => sendRequest(ctx, host, "ticket.cancel", { id: ticket }, { ...by, json: opts.json }, (d) => said("ticket.cancel", d));
  // Confirmed elsewhere: the channel itself refuses an unknown ticket.
  if (opts.yes === true) return send();
  const { reply } = await readTicketWhole(ctx, host, ticket);
  const t = reply.ticket;
  const answer = await ctx.prompt.pick(`Cancel ${ticket} (${printable(t.title)}, ${printable(t.status)})? Its branches stay in the team mirror.`, ["yes", "no"]);
  if (answer !== 1) {
    ctx.err(`${ticket} is left as it is.`);
    return 1;
  }
  return send();
}
