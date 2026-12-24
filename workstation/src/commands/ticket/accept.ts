// `forge ticket <id> accept`, sur la machine de l'humain (T-155) : « accepter malgré le refus de la QA ». La seule façon d'accepter :
// `forge ship` ne le demande plus et renvoie ici. En deux temps, comme `forge ticket <id> chain` : l'hôte rend d'abord le dernier
// verdict et ses défauts (rien n'est écrit), la commande les nomme, ceux de sécurité en tête et à part, et demande ; un non ne change
// rien. Le oui renvoie l'identité du verdict lu : l'orchestrateur refuse si ce n'est plus le dernier. Un hôte sans la capacité
// `ticket.accept` répond par une phrase.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> accept [--host <name>]";
type Said = { event: number; already: boolean; defects: { subtask: string | null; reason: string | null; security: boolean; text: string }[] };

function parse(stdout: string): Said {
  let r: unknown;
  try {
    r = JSON.parse(stdout.trim());
  } catch {
    throw new ForgeError("the host answered something that is not a reading of the last refusal of the QA");
  }
  const o = r as { event?: unknown; already?: unknown; defects?: unknown };
  if (!Number.isSafeInteger(o.event) || !Array.isArray(o.defects)) throw new ForgeError("the host answered something that is not a reading of the last refusal of the QA");
  const defects = o.defects.flatMap((d: unknown) => {
    const x = d as { subtask?: unknown; reason?: unknown; security?: unknown; text?: unknown };
    return typeof x.text === "string" ? [{ subtask: typeof x.subtask === "string" ? x.subtask : null, reason: typeof x.reason === "string" ? x.reason : null, security: x.security === true, text: x.text }] : [];
  });
  return { event: o.event as number, already: o.already === true, defects };
}

export async function cmdTicketAccept(ctx: Context, id: string | undefined, opts: { host?: string } = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "ticket.accept", "accepting a ticket despite the refusal of the QA");
  const ask = (more: string[]) => remoteExec(ctx, host, ["forge-host", "team", "accept-ticket", id, ...more]);
  const fail = (r: { stderr: string; code: number }, what: string) => new ForgeError(printable(r.stderr.trim()) || `${what} failed: exit code ${r.code}`);
  const read = await ask([]);
  if (read.code !== 0) throw fail(read, `forge-host team accept-ticket ${id}`);
  const said = parse(read.stdout);
  const line = (d: Said["defects"][number]) => `  ${d.subtask === null ? "(transverse)" : printable(d.subtask)}${d.reason === null ? "" : ` [${printable(d.reason)}]`}: ${printable(d.text)}`;
  const security = said.defects.filter((d) => d.security);
  ctx.out(`${id}: the QA refused it (verdict ${said.event}). Accepting ships it as it is; ${said.defects.length === 0 ? "the QA named no defect" : `its ${said.defects.length} defect${said.defects.length === 1 ? "" : "s"} go${said.defects.length === 1 ? "es" : ""} to the notebook`}.`);
  if (security.length > 0) {
    ctx.out("Security defects (kept in the ticket and the notebook, never named in a pull request):");
    for (const d of security) ctx.out(line(d));
  }
  const others = said.defects.filter((d) => !d.security);
  if (others.length > 0) {
    ctx.out("Defects:");
    for (const d of others) ctx.out(line(d));
  }
  if ((await ctx.prompt.pick(`Accept ${id} despite the QA's refusal?`, ["yes", "no"])) !== 1) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  const done = await ask([String(said.event), "confirm"]);
  if (done.code !== 0) throw fail(done, `forge-host team accept-ticket ${id} confirm`);
  ctx.out(`${id}: accepted despite the refusal of the QA. forge ship ${id} ships it without asking again.`);
  return 0;
}
