// forge team briefs-remove <jeu> (hôte, #329) : un jeu de briefs retiré du dossier des briefs, appelé par
// forge briefs remove après un oui sur la machine de l'humain. Une ligne JSON dit ce qui est parti.
//
// Ce qu'il ne touche jamais :
// - le jeu que le Studio tient à son pas (project.briefs.studio) : le pont le recréerait, ou retirerait ses fichiers
//   du Studio ; refusé ;
// - un jeu dont vient un ticket en cours (ni done ni cancelled) : ses missions en ont une copie sous
//   /etc/forge/mission/briefs/, et un changement de brief les arrêterait ; refusé, tickets nommés. Sans lecture des
//   tickets (le contrôle arrêté), refusé aussi ;
// - les liens des tickets finis ou annulés : ils restent, leurs fichiers se lisent absents (ticket.read, present: false) ;
// - les dossiers de changement (.forge/changes/) : forge n'en retire jamais.
// Les fichiers que le Pilote a écrits et que l'humain n'a pas rapportés partent avec le jeu : forge briefs remove le
// dit avant le oui.
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { readLinks } from "../../../../shared/src/ticket/brief-links.ts";
import { RpcError } from "../../../../shared/src/workstation-api/envelope.ts";
import { briefsDir, isSetFolder, isSetName, pilotMarksPath } from "../../services/briefs/store.ts";
import { readable } from "../../services/briefs/write.ts";
import { readTickets } from "../../workstation-api/reads.ts";

// Les tickets dont un lien mène dans le jeu, par id.
function linkedTickets(store: string, set: string): string[] {
  const dir = join(store, ".forge", "links");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => /^(.+)\.json$/.exec(n)?.[1]).filter((t): t is string => t !== undefined && isTicketId(t))
    .filter((t) => readLinks(store, t).some((l) => l.path.startsWith(`${set}/`)))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export async function briefsRemoveCommand(ctx: Context, p: ProjectConfig, set: string | undefined): Promise<number> {
  const store = briefsDir(p);
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set ?? "")} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  if (!isSetFolder(store, set)) throw new ForgeError(`no brief set ${set} on this host: forge briefs lists them`);
  if (p.briefs.studio?.set === set) {
    throw new ForgeError(`${set} is kept in step with Le Studio (project.briefs.studio): nothing removed. Stop that link first, then remove it.`);
  }
  const linked = linkedTickets(store, set);
  if (linked.length > 0) {
    let underWay: Set<string>;
    try {
      underWay = new Set((await readTickets(ctx, p, {})).tickets.map((t) => t.id));
    } catch (e) {
      if (!(e instanceof RpcError) && !(e instanceof ForgeError)) throw e;
      throw new ForgeError(`tickets come from ${set} (${linked.join(", ")}) and their state cannot be read (${e.message}): nothing removed.`);
    }
    const busy = linked.filter((t) => underWay.has(t));
    if (busy.length > 0) {
      throw new ForgeError(`tickets under way come from ${set}: ${busy.join(", ")}. Nothing removed: they finish, or you cancel them, first.`);
    }
  }
  // Mis de côté d'un rename (le jeu disparaît d'un coup), puis effacé. Pas sous `.old-` : un dépôt y reprendrait le jeu.
  readable(() => {
    const aside = join(store, `.removed-${set}-${randomUUID()}`);
    renameSync(join(store, set), aside);
    rmSync(pilotMarksPath(store, set), { force: true });
    rmSync(aside, { recursive: true, force: true });
  });
  ctx.out(JSON.stringify({ set, removed: true, tickets: linked }));
  return 0;
}
