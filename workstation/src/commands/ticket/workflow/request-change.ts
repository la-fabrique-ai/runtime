// forge request-change <ticket> <spec|split>: ask for a change on the last version.
import type { Context } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { bodyOf, byOf, gestureOf, revisionOf, type GestureOptions } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";

const USAGE = "forge request-change <ticket> <spec|split> --revision <r> --body-file <file> --gesture <id> [--by <name>] [--json]";

export async function cmdRequestChange(ctx: Context, args: string[], opts: GestureOptions = {}): Promise<number> {
  const [id, file, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0 || (file !== "spec" && file !== "split")) throw new UsageError(USAGE);
  const params = { id, file: file as "spec" | "split", revision: revisionOf(opts.revision, USAGE, 1), text: bodyOf(opts.bodyFile, USAGE), gesture: gestureOf(opts.gesture, USAGE) };
  return sendRequest(ctx, opts.host, "ticket.request-change", params, { ...byOf(opts.by), json: opts.json }, (d) => said("ticket.request-change", d as Record<string, unknown>));
}
