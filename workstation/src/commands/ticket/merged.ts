// `forge ticket <id> merged`, sur la machine de l'humain (T-72) : « ce ticket est fusionné », dans tout état où du
// code vit (dev, qa, human-review, pr-review). L'hôte vérifie dans son dépôt que chaque branche est dans le socle
// (`forge-host team merge-ticket`, jamais sur la parole de cette machine), dit ce qu'il défait (un exécuteur libéré,
// la QA qui ne partira pas), puis la commande demande avant de le faire : un non ne change rien. Un refus nomme la
// branche qui n'est pas dans le socle, et pourquoi ; une branche « pas prouvée » (T-220) se ferme sur la parole de l'humain, dite avant. Un hôte qui n'a pas la capacité `ticket.merged` répond par une phrase.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { hostHasVerb, readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { request } from "../../services/host/answered.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> merged [--host <name>]";
// L'hôte relit chaque branche dans son dépôt : plus long qu'un geste (host/src/commands/team/merged.ts).
const MS = 110_000;

// `unproven` (T-220, optional: a host from before says none): the branches the host could not prove, with its reason.
type Said = { already: boolean; undoes: string[]; merged: string[]; unproven: { branch: string; base: string; reason: string; detail: string }[] };

function parse(stdout: string): Said {
  let r: unknown;
  try {
    r = JSON.parse(stdout.trim());
  } catch {
    throw new ForgeError("the host answered something that is not a reading of the merge");
  }
  return toSaid(r);
}

function toSaid(r: unknown): Said {
  const o = (r ?? {}) as { already?: unknown; undoes?: unknown; merged?: unknown; unproven?: unknown };
  const list = (v: unknown): string[] => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : []);
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const unproven = Array.isArray(o.unproven)
    ? o.unproven.map((u: { branch?: unknown; base?: unknown; reason?: unknown; detail?: unknown }) => ({ branch: str(u?.branch), base: str(u?.base), reason: str(u?.reason), detail: str(u?.detail) }))
    : [];
  return { already: o.already === true, undoes: list(o.undoes), merged: list(o.merged), unproven };
}

export async function cmdTicketMerged(ctx: Context, id: string | undefined, opts: { host?: string } = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  const hello = await readCapabilities(ctx, host);
  requireCapability(hello, "ticket.merged", "the gesture \"this ticket is merged\"");
  // L'hôte qui annonce le verbe (T-160) : le protocole, les deux temps par le même verbe (son budget est le délai de la relecture
  // des branches) ; sinon la commande de l'hôte, comme avant. Dans les deux cas l'hôte relit chaque branche, jamais cette machine.
  const viaVerb = hostHasVerb(hello, "ticket.merged");
  // `word` : the human read why the host could not prove a branch and closes the ticket on their word (T-220).
  const ask = async (confirm: boolean, word = false): Promise<Said> => {
    if (viaVerb) return toSaid(await request(ctx, host, "ticket.merged", { id, ...(confirm ? { confirm: true as const } : {}), ...(word ? { word: true as const } : {}) }));
    const r = await remoteExec(ctx, host, ["forge-host", "team", "merge-ticket", id, ...(confirm ? ["confirm"] : []), ...(word ? ["word"] : [])], undefined, MS);
    if (r.code !== 0) throw new ForgeError(printable(r.stderr.trim()) || `forge-host team merge-ticket ${id}${confirm ? " confirm" : ""} failed: exit code ${r.code}`);
    return confirm ? toSaid({}) : parse(r.stdout);
  };
  // La lecture : rien n'est écrit, qu'une branche manque ou non.
  const said = await ask(false);
  if (said.already) {
    ctx.out(`${id} is already done.`);
    return 0;
  }
  if (said.unproven.length > 0) {
    // The host proves the rest and cannot prove these: closing the ticket is then on the human's word, said in its journal.
    ctx.out(`${id}: the host could not prove ${said.unproven.length === 1 ? "this branch is" : "these branches are"} in the base:`);
    for (const u of said.unproven) ctx.out(`  - ${printable(u.branch)} in ${printable(u.base)} (${printable(u.reason)}): ${printable(u.detail)}`);
    ctx.out("If you know they are merged, the ticket can be closed on your word; the journal will say it was closed by you, without proof. Closing it:");
  } else {
    ctx.out(`${id}: every branch is in its base on the host (${said.merged.join(", ")}). Marking it merged:`);
  }
  for (const u of said.undoes) ctx.out(`  - ${printable(u)}`);
  if ((await ctx.prompt.pick(said.unproven.length > 0 ? `Close ${id} on your word, without proof?` : `Mark ${id} merged?`, ["yes", "no"])) !== 1) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  await ask(true, said.unproven.length > 0);
  ctx.out(`${id} is done: merged, with no QA.`);
  return 0;
}
