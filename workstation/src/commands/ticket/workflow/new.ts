// forge ticket new: create a todo ticket from a screen (decisions 96 and 97). No ticket id in the
// request; the answer names the ticket created.
import type { Context } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { bodyOf, byOf, gestureOf, type GestureOptions } from "./options.ts";
import { HostAnswered, said, sendRequest } from "../../../services/host/answered.ts";
import { isBranchBase, isRepoName } from "../../../../../shared/src/ticket/model.ts";

const USAGE = "forge ticket new --title <title> --body-file <file> --gesture <id> [--repository <name>] [--base <branch>] [--by <name>] [--json]";

// A title, one line (the channel bounds its length).
function titleOf(v: string | undefined, usage: string): string {
  if (v === undefined || v.trim() === "" || /[\r\n]/.test(v)) throw new UsageError(`--title takes one line: ${usage}`);
  return v;
}

export async function cmdTicketNew(ctx: Context, args: string[], opts: GestureOptions = {}): Promise<number> {
  if (args.length > 0) throw new UsageError(USAGE);
  if (opts.repository !== undefined && !isRepoName(opts.repository)) throw new UsageError(`--repository takes a repository name: ${USAGE}`);
  if (opts.base !== undefined && (!isBranchBase(opts.base) || opts.base.startsWith("stack:"))) throw new UsageError(`--base takes a branch name: ${USAGE}`);
  const params = {
    title: titleOf(opts.title, USAGE), text: bodyOf(opts.bodyFile, USAGE), gesture: gestureOf(opts.gesture, USAGE),
    ...(opts.repository === undefined ? {} : { repository: opts.repository }), ...(opts.base === undefined ? {} : { base: opts.base }),
  };
  const by = byOf(opts.by);
  try {
    return await sendRequest(ctx, opts.host, "ticket.new", params, { ...by, json: opts.json }, (d) => said("ticket.new", d as Record<string, unknown>));
  } catch (e) {
    // At the terminal, the host's "repository parameter" is the --repository option (the line of --json stays the host's).
    if (opts.repository === undefined && e instanceof HostAnswered && e.message.includes("the repository parameter")) {
      throw new HostAnswered(e.message.replace("the repository parameter", "--repository"), e.line, e.exit);
    }
    throw e;
  }
}
