// forge prepare <ticket>: open a todo ticket for a screen, the Pilot interviews the human (lot 4).
import type { Context } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { byOf, type GestureOptions } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";

const USAGE = "forge prepare <ticket> [--by <name>] [--json]";

export async function cmdPrepare(ctx: Context, args: string[], opts: GestureOptions = {}): Promise<number> {
  const [id, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0) throw new UsageError(USAGE);
  const params = { id };
  return sendRequest(ctx, opts.host, "ticket.prepare", params, { ...byOf(opts.by), json: opts.json }, (d) => said("ticket.prepare", d as Record<string, unknown>));
}
