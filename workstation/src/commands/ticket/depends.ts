// `forge ticket <id> depend <ticket>` and `forge ticket <id> undepend <ticket>`, on the human's
// machine (T-12): add or remove a ticket that <id> waits for, while <id> is not launched. The
// refusals (unknown, itself, a loop, cancelled, an adapter without the data) are the host's, said as
// it says them.
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { sendRequest } from "../../services/host/answered.ts";

const USAGE = "forge ticket <id> depend <ticket> [--json] [--host <name>], forge ticket <id> undepend <ticket> [--json] [--host <name>]";

export async function cmdTicketDepends(
  ctx: Context, id: string | undefined, how: "depend" | "undepend", on: string | undefined, opts: { host?: string; json?: boolean } = {},
): Promise<number> {
  if (id === undefined || !isTicketId(id) || on === undefined || !isTicketId(on)) {
    throw new UsageError(`forge ticket ${how} takes two ticket ids, such as T-3 and T-2\n${USAGE}`);
  }
  const verb = how === "depend" ? "ticket.depends-add" : "ticket.depends-remove";
  return sendRequest(ctx, opts.host, verb, { id, on }, { json: opts.json },
    () => (how === "depend" ? `${id} now waits for ${on}.` : `${id} no longer waits for ${on}.`));
}
