// `forge retry <ticket>`, on the human's machine (first install, §6.1): the
// orchestrator forgets its waits for that ticket's sub-tasks and its QA, and
// tries again at its next turn. It changes no status. One request of the
// protocol, `ticket.retry`, through the host and the orchestrator's reserved
// channel; --by names who asked (decision 98), --json prints the answer line.
import { pickTicketOr2 } from "../../../ui/pick-ticket.ts";
import { ForgeError, type Context } from "../../../../../shared/src/system/context.ts";
import { selectHost } from "../../../services/host/state.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { byOf } from "./options.ts";
import { sendRequest } from "../../../services/host/answered.ts";

export type RetryOptions = { host?: string; json?: boolean; by?: string };

// 0: done; 1: refused (the message); 2: the host or its control container does not answer.
export async function cmdRetry(ctx: Context, id: string | undefined, opts: RetryOptions = {}): Promise<number> {
  const usage = "forge retry takes a ticket id, such as T-3: forge retry <ticket> [--host <name>]";
  if (id !== undefined && !isTicketId(id)) throw new ForgeError(usage);
  if (opts.json === true && id === undefined) throw new UsageError("forge retry --json needs a ticket id: forge retry <ticket> --json");
  const host = await selectHost(ctx, opts.host);
  if (id === undefined) {
    const picked = await pickTicketOr2(ctx, host, { statuses: ["dev", "qa"], verb: "retry", usage });
    if (picked === null) return 2;
    id = picked;
  }
  const ticket = id;
  return sendRequest(ctx, host, "ticket.retry", { id: ticket }, { ...byOf(opts.by), json: opts.json },
    (d) => typeof d.cleared === "number" && d.cleared > 0 ? `${ticket}: the orchestrator tries again at its next turn.` : `${ticket}: nothing was waiting.`);
}
