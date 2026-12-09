// forge approve <ticket> <spec|split>: approve the last version; the split's approval launches the ticket.
import type { Context } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { byOf, revisionOf, type GestureOptions } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";

const USAGE = "forge approve <ticket> <spec|split> --revision <r> [--by <name>] [--json]";

export async function cmdApprove(ctx: Context, args: string[], opts: GestureOptions = {}): Promise<number> {
  const [id, file, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0 || (file !== "spec" && file !== "split")) throw new UsageError(USAGE);
  const params = { id, file: file as "spec" | "split", revision: revisionOf(opts.revision, USAGE, 1) };
  return sendRequest(ctx, opts.host, "ticket.approve", params, { ...byOf(opts.by), json: opts.json }, (d) => said("ticket.approve", d as Record<string, unknown>));
}
