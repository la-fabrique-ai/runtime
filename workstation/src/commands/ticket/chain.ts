// `forge ticket <id> chain on|off`, sur la machine de l'humain (T-134) : pose ou retire l'option « enchaîner » du ticket.
// Par défaut un ticket qui part du travail d'un autre attend que la revue de celui-ci soit validée (livré) ; avec l'option
// il part dès sa QA, et une revue qui change le ticket du bas fait alors replacer celui-ci. Le geste se fait en deux temps,
// comme `forge ticket <id> merged` : l'hôte rend d'abord ce qu'il changerait (`forge-host team chain-ticket`, sans écrire),
// la commande dit le prix et demande ; un non ne change rien. Un hôte sans la capacité `ticket.chain` répond par une phrase.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { hostHasVerb, readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { request } from "../../services/host/answered.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> chain on|off [--host <name>]";

type Said = { already: boolean; effect: string; price: string | null; waits: string | null };

function parse(stdout: string): Said {
  let r: unknown;
  try {
    r = JSON.parse(stdout.trim());
  } catch {
    throw new ForgeError("the host answered something that is not a reading of the chain gesture");
  }
  return toSaid(r);
}

function toSaid(r: unknown): Said {
  const o = (r ?? {}) as { already?: unknown; effect?: unknown; price?: unknown; waits?: unknown };
  return {
    already: o.already === true, effect: typeof o.effect === "string" ? o.effect : "none",
    price: typeof o.price === "string" ? o.price : null, waits: typeof o.waits === "string" ? o.waits : null,
  };
}

// Ce que le geste change maintenant, une phrase.
function effectText(chain: boolean, said: Said): string {
  const on = said.waits === null ? "the ticket it waits for" : printable(said.waits);
  switch (said.effect) {
    case "starts-now": return `it starts now from ${on}'s branch (its QA is done, its review is not)`;
    case "starts-at-qa": return `it will start from ${on}'s branch as soon as ${on} passes its QA`;
    case "waits": return `it stops being able to start from ${on}'s branch: it waits until ${on} is delivered`;
    default: return chain ? "nothing changes now" : "nothing changes now (a ticket already started stays on its branch)";
  }
}

export async function cmdTicketChain(ctx: Context, id: string | undefined, setting: string | undefined, opts: { host?: string } = {}): Promise<number> {
  if (id === undefined || !isTicketId(id) || (setting !== "on" && setting !== "off")) throw new ForgeError(USAGE);
  const chain = setting === "on";
  const host = await selectHost(ctx, opts.host);
  const hello = await readCapabilities(ctx, host);
  requireCapability(hello, "ticket.chain", "the \"chain\" option of a ticket");
  // L'hôte qui annonce le verbe (T-160) : le protocole, les deux temps par le même verbe ; sinon la commande de l'hôte, comme avant.
  const viaVerb = hostHasVerb(hello, "ticket.chain");
  const ask = async (confirm: boolean): Promise<Said> => {
    if (viaVerb) return toSaid(await request(ctx, host, "ticket.chain", { id, on: chain, ...(confirm ? { confirm: true as const } : {}) }));
    const r = await remoteExec(ctx, host, ["forge-host", "team", "chain-ticket", id, setting, ...(confirm ? ["confirm"] : [])]);
    if (r.code !== 0) throw new ForgeError(printable(r.stderr.trim()) || `forge-host team chain-ticket ${id} ${setting}${confirm ? " confirm" : ""} failed: exit code ${r.code}`);
    return confirm ? toSaid({}) : parse(r.stdout);
  };
  // La lecture : rien n'est écrit.
  const said = await ask(false);
  if (said.already) {
    ctx.out(`${id} is already ${chain ? "chained" : "not chained"}.`);
    return 0;
  }
  ctx.out(`${id}: ${effectText(chain, said)}.`);
  if (said.price !== null) {
    ctx.out(`  Price: if a review changes ${said.waits === null ? "the ticket below" : printable(said.waits)}, ${id} is replaced on its new branch (a replacement, then a new QA).`);
  }
  if ((await ctx.prompt.pick(`${chain ? "Chain" : "Unchain"} ${id}?`, ["yes", "no"])) !== 1) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  await ask(true);
  ctx.out(`${id} is ${chain ? "chained" : "not chained any more"}.`);
  return 0;
}
