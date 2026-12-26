// T-181.3 : le geste de `forge ship` vers l'extérieur qui porte les captures de la QA, en deux temps : AVANT toute publication, lire ce
// qui partirait, le dire (combien, vers quelle pull request, quel dépôt) et DEMANDER ; APRÈS l'ouverture des pull requests, téléverser.
// Un non, un gh trop ancien, l'absence de terminal sans le mot de l'humain (`--captures`) ou une lecture qui échoue livrent sans image :
// rien n'est téléversé, et la commande le dit. Un téléversement qui échoue n'arrête jamais la livraison (services/captures/ship-captures.ts).
// Fichier critique : ce qui part vers GitHub.
import type { Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { commandCapturesCache, readTicketCaptures } from "../../services/captures/ticket-captures.ts";
import { ghCanAttach, legend, plan, upload, type Target } from "../../services/captures/ship-captures.ts";
import type { LaptopHost } from "../../services/host/state.ts";

/** `yes` : l'humain l'a dit à la commande (`--captures`), rien n'est demandé ; `no` : `--no-captures`, rien n'est lu ni envoyé ; absent : on demande. */
export type CapturesChoice = "yes" | "no" | undefined;

const images = (n: number) => `${n} image${n === 1 ? "" : "s"}`;

export async function chooseCaptures(ctx: Context, a: {
  host: LaptopHost; ticket: string; ownerRepo: string; root: string; choice: CapturesChoice;
  // La sous-tâche (son identifiant) vers sa branche, pour chaque pull request que cette livraison ouvre ou met à jour ; le sommet de la pile.
  prs: ReadonlyMap<string, string>; top: string | null;
}): Promise<Target[]> {
  if (a.choice === "no") return [];
  const read = await readTicketCaptures(ctx, a.host, a.ticket, commandCapturesCache(a.host));
  if (read.state === "none") return [];
  if (read.state === "unread") {
    ctx.out(`QA captures: not read (${read.why === "old-host" ? `${a.host.name} does not read them: forge update` : read.why === "unreadable" ? "the host's list is not one this forge reads" : printable(read.message ?? "the host did not answer")}); shipping without them.`);
    return [];
  }
  const targets = plan(read.items, a.prs, a.top);
  const count = targets.reduce((n, t) => n + t.uploads.length, 0);
  if (read.missing > 0) ctx.out(`QA captures: ${images(read.missing)} did not come from the host (forge fetch ${a.ticket} says which); ${read.missing === 1 ? "it does" : "they do"} not go.`);
  if (count === 0) {
    if (read.missing === 0) ctx.out("QA captures: none has a pull request to go to.");
    return [];
  }
  const gh = await ghCanAttach(ctx, a.root);
  if (!gh.ok) {
    ctx.out(`QA captures: ${images(count)} not uploaded, ${gh.why}: shipping without them (update gh: forge init lists it).`);
    return [];
  }
  ctx.out(`QA captures: ${images(count)} would be uploaded to GitHub, in the text of ${targets.length === 1 ? "this pull request" : "these pull requests"} of ${printable(a.ownerRepo)} (whoever can read the repository sees them):`);
  for (const t of targets) ctx.out(`  ${printable(t.branch)}: ${images(t.uploads.length)}`);
  ctx.out("  An image can show a secret that no check of the text sees: look at them first (the console shows them in the QA folder, or forge fetch).");
  if (a.choice !== "yes") {
    const yes = await ctx.prompt.pick(`Upload ${images(count)} to ${printable(a.ownerRepo)}?`, ["yes", "no"]);
    if (yes === null) {
      ctx.out(`QA captures: not asked (no terminal): shipping without them. forge ship ${a.ticket} --captures says yes up front.`);
      return [];
    }
    if (yes !== 1) {
      ctx.out("QA captures: not uploaded (you said no); shipping without them.");
      return [];
    }
  }
  return targets;
}

/** Après les pull requests : téléverse, une pull request à la fois. Ne lève jamais ; dit ce qui n'est pas parti, et pourquoi. */
export async function publishCaptures(ctx: Context, ownerRepo: string, targets: readonly Target[], urls: ReadonlyMap<string, string>): Promise<void> {
  for (const t of targets) {
    const url = urls.get(t.branch);
    if (url === undefined) {
      ctx.out(`${t.branch}: ${images(t.uploads.length)} not uploaded, it has no pull request in this run`);
      continue;
    }
    let done;
    try {
      done = await upload(ctx, ownerRepo, url, t.uploads);
    } catch (e) {
      done = { ok: false as const, reason: printable(e instanceof Error ? e.message : String(e)), kept: false };
    }
    if (done.ok) ctx.out(`${t.branch}: ${images(done.count)} uploaded to ${url}`);
    else ctx.out(`${t.branch}: not uploaded to ${url} (${t.uploads.map((u) => `"${legend(u.caption)}"`).join(", ")}): ${done.reason}. The pull request is open${done.kept ? "" : " without them"}.`);
  }
}
