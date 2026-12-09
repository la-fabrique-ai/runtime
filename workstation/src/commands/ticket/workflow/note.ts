// forge ticket note <ticket>: add a precision to the ticket, the text read from --body-file.
import type { Context } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { bodyOf, byOf, gestureOf, type GestureOptions } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";

const USAGE = "forge ticket note <ticket> --body-file <file> --gesture <id> [--by <name>] [--json]";

export async function cmdTicketNote(ctx: Context, args: string[], opts: GestureOptions = {}): Promise<number> {
  const [id, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0) throw new UsageError(USAGE);
  const params = { id, text: bodyOf(opts.bodyFile, USAGE), gesture: gestureOf(opts.gesture, USAGE) };
  return sendRequest(ctx, opts.host, "ticket.note", params, { ...byOf(opts.by), json: opts.json }, (d) => said("ticket.note", d as Record<string, unknown>));
}
