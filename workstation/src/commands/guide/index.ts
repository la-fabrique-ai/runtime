// La boucle de forge (design de la petite CLI, §5) : `forge`, tapé seul à un terminal. L'accueil lit
// tickets.list à chaque fois qu'il est montré : ce qui attend l'humain d'abord, puis tous les tickets,
// un nouveau ticket, les briefs, le Pilote, quitter. Elle ne calcule jamais où en est un ticket : ses
// entrées sont celles que l'hôte renvoie.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { readTickets, type TicketLine } from "../../services/host/reading.ts";
import { problemsReader } from "../../services/host/host-alerts.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { cmdConsole } from "../machine/console.ts";
import { briefsMenu } from "./briefs.ts";
import { waitingTickets } from "./home.ts";
import { newTicket } from "./new-ticket.ts";
import { pilotMenu } from "./pilot.ts";
import { ticketMenu, type Leave } from "./ticket.ts";
import { cmdReviewSetup } from "../git/review-setup.ts";

/** The loop: the home until Quit, or Ctrl-C or Esc at the home (anywhere else, they go one level up). */
export async function cmdGuide(ctx: Context, opts: { host?: string }): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  // T-225: one reader for the session, so the host's alerts are read in `status` at most every 30 seconds however often the home is shown.
  const problems = problemsReader(ctx, host);
  for (;;) {
    if ((await home(ctx, host, problems)) === "quit") return 0;
  }
}

type Entry = { label: string; run?: () => Promise<Leave | void> };

async function home(ctx: Context, host: LaptopHost, problems: (listProblems: string[]) => Promise<string[]>): Promise<Leave> {
  let tickets: TicketLine[] = [];
  // Une lecture refusée ne dit pas que rien n'attend : l'erreur seule est dite.
  let read = true;
  try {
    const { reply } = await readTickets(ctx, host, []);
    tickets = reply.tickets;
    for (const problem of await problems(reply.problems)) ctx.out(`! ${printableText(problem)}`);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(e.message);
    read = false;
  }
  const waiting = waitingTickets(tickets);
  if (read && waiting.length === 0) ctx.out("Nothing waits for you.");
  const entries: Entry[] = [
    ...waiting.map((w) => ({ label: `${w.id}  ${w.title}  ${w.why}`, run: () => ticketMenu(ctx, host, w.id) })),
    { label: `All tickets (${tickets.length})`, run: () => allTickets(ctx, host, tickets) },
    { label: "New ticket", run: () => newTicket(ctx, host) },
    { label: "Briefs", run: () => briefsMenu(ctx, host) },
    { label: "Pilot", run: () => pilotMenu(ctx, host) },
    { label: "Open the console", run: async () => { await cmdConsole(ctx); } },
    { label: "Your review command", run: async () => { await cmdReviewSetup(ctx); } },
    { label: "Quit" },
  ];
  const n = await ctx.prompt.pick(host.name, entries.map((e) => e.label));
  if (n === null) return "quit";
  const entry = entries[n - 1]!;
  if (entry.run === undefined) return "quit";
  try {
    return (await entry.run()) === "quit" ? "quit" : "back";
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(e.message);
    return "back";
  }
}

// Every ticket; a ticket's menu left comes back here, read again (one level up), Back or Ctrl-C goes home.
async function allTickets(ctx: Context, host: LaptopHost, first: TicketLine[]): Promise<Leave> {
  let tickets = first;
  for (;;) {
    const labels = [...tickets.map((t) => `${t.id}  ${printableText(t.title)}  ${t.status}`), "Back"];
    const n = await ctx.prompt.pick("All tickets", labels);
    if (n === null) return "back"; // Ctrl-C or Esc: one level up
    if (n > tickets.length) return "back";
    await ticketMenu(ctx, host, tickets[n - 1]!.id);
    tickets = (await readTickets(ctx, host, [])).reply.tickets;
  }
}
