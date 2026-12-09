// Un ticket dans la boucle de forge (design de la petite CLI, §5) : le lire ; les actions que l'hôte
// renvoie, dans son ordre ; celles qui tournent sur cette machine, selon le statut ; revenir. Le ticket
// est relu après chaque action, et son menu montré de nouveau.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { labelOf } from "../../services/host/action.ts";
import { readRevision, readTicketWhole, type TicketWhole } from "../../services/host/reading.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import { cmdComments } from "../git/comments.ts";
import { cmdFetch } from "../git/fetch.ts";
import { cmdPreview } from "../git/preview.ts";
import { cmdShip } from "../git/ship.ts";
import { printTicket } from "../ticket/show.ts";
import { runAction } from "./run-action.ts";

export type Leave = "back" | "quit";
type Entry = { label: string; run?: () => Promise<unknown> };

const p = (s: string) => printableText(s);

/** One ticket's menu, until Back (or a question left unanswered, "quit"). */
export async function ticketMenu(ctx: Context, host: LaptopHost, id: string): Promise<Leave> {
  for (;;) {
    let whole: TicketWhole;
    try {
      whole = (await readTicketWhole(ctx, host, id)).reply;
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
      return "back";
    }
    const t = whole.ticket;
    const entries: Entry[] = [
      { label: "Read the ticket", run: () => readEntry(ctx, host, whole) },
      ...(whole.actions ?? []).map((a) => ({ label: labelOf(a), run: () => runAction(ctx, host, id, a, whole) })),
      ...localEntries(ctx, host, id, t.status),
      { label: "Back" },
    ];
    const n = await ctx.prompt.pick(`${t.id} · ${p(t.title)} · ${t.status}`, entries.map((e) => e.label));
    if (n === null) return "quit";
    const entry = entries[n - 1]!;
    if (entry.run === undefined) return "back";
    try {
      await entry.run();
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
    }
  }
}

// What runs on this machine, by status (§5): the existing commands, unchanged.
function localEntries(ctx: Context, host: LaptopHost, id: string, status: string): Entry[] {
  const opts = { host: host.name };
  const ship: Entry = { label: "Ship it", run: () => cmdShip(ctx, id, opts) };
  if (status === "human-review") {
    return [
      { label: "Fetch its stack", run: () => cmdFetch(ctx, { ...opts, ticket: id }) },
      { label: "Preview it", run: () => cmdPreview(ctx, id, opts) },
      ship,
    ];
  }
  if (status === "pr-review") return [{ label: "Read the PR comments", run: () => cmdComments(ctx, id, opts) }, ship];
  return [];
}

// What `forge ticket <id>` prints, then the last spec and split, the open requests and questions in full.
async function readEntry(ctx: Context, host: LaptopHost, whole: TicketWhole): Promise<void> {
  printTicket(ctx, whole);
  const prep = whole.preparation ?? null;
  for (const file of ["spec", "split"] as const) {
    const last = prep?.[file].revisions.at(-1);
    if (last === undefined) continue;
    const v = (await readRevision(ctx, host, whole.ticket.id, file, String(last.revision))).reply;
    ctx.out("");
    ctx.out(`The ${file}, version ${v.revision}${v.approvedAt === null ? "" : " (approved)"}:`);
    if (v.text !== null) for (const l of p(v.text).replace(/\n$/, "").split("\n")) ctx.out(`  ${l}`);
    for (const [i, it] of (v.items ?? []).entries()) ctx.out(`  ${i + 1}. ${p(it.title)} (${p(it.repository)})`);
  }
  for (const q of prep?.questions.filter((x) => x.answer === null) ?? []) {
    ctx.out("");
    ctx.out(`Question ${p(q.id)} of the Pilot:`);
    for (const l of p(q.text).replace(/\n$/, "").split("\n")) ctx.out(`  ${l}`);
    if (q.recommended !== null) ctx.out(`  recommended: ${p(q.recommended)}`);
  }
}
