// `forge ticket <id> pass on|off`, sur la machine de l'humain (T-134) : « faire passer maintenant » pose (ou retire) sur le ticket
// une marque, avec ton nom et l'heure, qui le met devant tous les rangs de la file jusqu'à sa fin. Si aucun exécuteur n'est libre,
// forge arrête la mission la moins bien placée parmi les tickets non marqués (ses commits sont gardés, sa sous-tâche reprend à son
// rang). Le geste se fait en deux temps, comme `forge ticket <id> merged` : l'hôte rend d'abord ce qu'il ferait (`forge-host team
// pass-ticket`, sans écrire), la commande le dit et demande ; un non ne change rien. Un hôte sans la capacité `ticket.pass` répond
// par une phrase.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> pass on|off [--host <name>]";

type Said = { already: boolean; effect: string; interrupts: { ticket: string; subtask: string | null; mission: string } | null };

function parse(stdout: string): Said {
  let r: unknown;
  try {
    r = JSON.parse(stdout.trim());
  } catch {
    throw new ForgeError("the host answered something that is not a reading of the pass-now gesture");
  }
  const o = r as { already?: unknown; effect?: unknown; interrupts?: { ticket?: unknown; subtask?: unknown; mission?: unknown } | null };
  const i = o.interrupts;
  return {
    already: o.already === true, effect: typeof o.effect === "string" ? o.effect : "nothing",
    interrupts: i && typeof i.ticket === "string" && typeof i.mission === "string" ? { ticket: i.ticket, subtask: typeof i.subtask === "string" ? i.subtask : null, mission: i.mission } : null,
  };
}

// Ce que le geste ferait maintenant, une phrase.
function effectText(id: string, said: Said): string {
  const i = said.interrupts;
  switch (said.effect) {
    case "free-executor": return `an executor is free: ${id} takes it, nothing is stopped`;
    case "interrupts":
      return i === null ? "a mission is stopped" : `it stops the ${printable(i.mission)} mission of ${printable(i.ticket)}${i.subtask === null ? "" : ` (${printable(i.subtask)})`}: its commits are kept and it resumes at its rank`;
    case "waits": return `every executor carries a marked ticket (or none answers): nothing is stopped, ${id} waits as the first of the queue`;
    case "running": return `${id} already has a mission under way: it keeps the first place for what comes next`;
    default: return `${id} has nothing to hand out now: the mark is set, it launches nothing, answers nothing and lifts no wait`;
  }
}

export async function cmdTicketPass(ctx: Context, id: string | undefined, setting: string | undefined, opts: { host?: string } = {}): Promise<number> {
  if (id === undefined || !isTicketId(id) || (setting !== "on" && setting !== "off")) throw new ForgeError(USAGE);
  const pass = setting === "on";
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "ticket.pass", "the \"pass now\" gesture of a ticket");
  const ask = (confirm: boolean) => remoteExec(ctx, host, ["forge-host", "team", "pass-ticket", id, setting, ...(confirm ? ["confirm"] : [])]);
  // La lecture : rien n'est écrit.
  const read = await ask(false);
  if (read.code !== 0) throw new ForgeError(printable(read.stderr.trim()) || `forge-host team pass-ticket ${id} ${setting} failed: exit code ${read.code}`);
  const said = parse(read.stdout);
  if (said.already && said.effect !== "interrupts") {
    ctx.out(`${id} is already ${pass ? "marked to pass now" : "not marked"}.`);
    return 0;
  }
  ctx.out(pass ? `${id}: ${effectText(id, said)}.` : `${id}: the mark is removed; the ticket goes back to its rank.`);
  if ((await ctx.prompt.pick(`${pass ? "Pass now" : "Remove the mark of"} ${id}?`, ["yes", "no"])) !== 1) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  const done = await ask(true);
  if (done.code !== 0) throw new ForgeError(printable(done.stderr.trim()) || `forge-host team pass-ticket ${id} ${setting} confirm failed: exit code ${done.code}`);
  ctx.out(pass ? `${id} passes now.` : `${id} goes back to its rank.`);
  return 0;
}
