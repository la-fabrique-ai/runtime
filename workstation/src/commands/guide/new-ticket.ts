// Un nouveau ticket depuis la boucle de forge (design de la petite CLI, §5 et §6), écrit à la main :
// ticket.new n'est jamais une action d'un ticket. Un titre, un texte, le dépôt quand le projet en
// déclare plusieurs (ceux que forge project a retenus dans hosts.json ; sans eux, le refus de l'hôte
// nomme le paramètre et les dépôts) ; un geste neuf.
import { randomUUID } from "node:crypto";
import type { Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { UNKNOWN_OUTCOMES } from "../../services/host/answered.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import type { LaptopHost } from "../../services/host/state.ts";

export async function newTicket(ctx: Context, host: LaptopHost): Promise<void> {
  const title = await ctx.prompt.ask("Title");
  if (title === null) return nothing(ctx);
  const text = await ctx.prompt.ask("What it is about");
  if (text === null) return nothing(ctx);
  const repositories = host.project?.repositories ?? [];
  let repository: string | undefined;
  if (repositories.length > 1) {
    const n = await ctx.prompt.pick("Repository", repositories);
    if (n === null) return nothing(ctx);
    repository = repositories[n - 1];
  }
  const a = await callHost(ctx, host, "ticket.new", { title, text, gesture: randomUUID(), ...(repository === undefined ? {} : { repository }) });
  if (a.ok) {
    ctx.out(`${a.data.ticket} created${a.data.already ? " (it already was)" : ""}.`);
    return;
  }
  if (UNKNOWN_OUTCOMES.includes(a.error.code)) {
    ctx.err(`${host.name} did not say whether the ticket was created (${printableText(a.error.message)}): look at the tickets before creating it again.`);
    return;
  }
  ctx.err(`${a.error.code}: ${printableText(a.error.message)}`);
}

function nothing(ctx: Context): void {
  ctx.out("Nothing sent.");
}
