// A command run without its ticket (first install, §6.1, decision 60): it
// offers the tickets it applies to, read from the host. At a terminal, one
// ticket is a yes or no, several are a menu; without one (a script), nothing is
// asked: the usage, with those tickets listed.
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { readTickets, Unreachable } from "../services/host/reading.ts";
import type { LaptopHost } from "../services/host/state.ts";

export type PickOptions = { statuses: string[]; verb: string; usage: string };

// The same, for a command that exits 2 when the host does not answer: null
// once that is said on stderr (the caller returns 2).
export async function pickTicketOr2(ctx: Context, host: LaptopHost, opts: PickOptions): Promise<string | null> {
  try {
    return await pickTicket(ctx, host, opts);
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return null;
  }
}

export async function pickTicket(ctx: Context, host: LaptopHost, opts: PickOptions): Promise<string> {
  const { reply } = await readTickets(ctx, host, opts.statuses);
  const tickets = reply.tickets.filter((t) => opts.statuses.length === 0 || opts.statuses.includes(t.status));
  if (tickets.length === 0) {
    const where = opts.statuses.length === 0 ? "under way" : opts.statuses.join(", ");
    throw new ForgeError(`no ticket to ${opts.verb} (it takes one in ${where})`);
  }
  const label = (t: { id: string; title: string }) => `${t.id}  ${printableText(t.title)}`;
  // `pick` rend null sans terminal (ou sans réponse) : rien n'est demandé deux fois.
  const noTerminal = () => new ForgeError(`${opts.usage}\nIt takes one of:\n${tickets.map((t) => `  ${label(t)}`).join("\n")}`);
  if (tickets.length === 1) {
    const t = tickets[0]!;
    const yes = await ctx.prompt.pick(`${opts.verb} ${t.id} (${printableText(t.title)})?`, ["yes", "no"]);
    if (yes === null) throw noTerminal();
    if (yes !== 1) throw new ForgeError("nothing done");
    return t.id;
  }
  const n = await ctx.prompt.pick(`Which ticket to ${opts.verb}?`, tickets.map(label));
  if (n === null) throw noTerminal();
  return tickets[n - 1]!.id;
}
