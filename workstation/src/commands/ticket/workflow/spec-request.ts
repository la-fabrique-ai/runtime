// forge spec request <ticket>: ask for the spec, once the interview is ended and every question answered.
import type { Context } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { byOf, type GestureOptions } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";

const USAGE = "forge spec request <ticket> [--by <name>] [--json]";

export async function cmdSpecRequest(ctx: Context, args: string[], opts: GestureOptions = {}): Promise<number> {
  const [id, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0) throw new UsageError(USAGE);
  const params = { id };
  return sendRequest(ctx, opts.host, "ticket.spec-request", params, { ...byOf(opts.by), json: opts.json }, (d) => said("ticket.spec-request", d as Record<string, unknown>));
}
