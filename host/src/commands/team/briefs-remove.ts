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
import { existsSync, lstatSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { studioFilesPath } from "../../../../shared/src/ticket/brief-files.ts";
import { readLinks } from "../../../../shared/src/ticket/brief-links.ts";
import { RpcError } from "../../../../shared/src/workstation-api/envelope.ts";
import { bumpVersions, withBriefsLock } from "../../services/briefs/versions.ts";
import { briefsDir, isBriefPath, isSetFolder, isSetName, pilotMarksPath, readPilotMarks, writePilotMarks } from "../../services/briefs/store.ts";
import { readable } from "../../services/briefs/write.ts";
import { readTickets } from "../../workstation-api/reads.ts";

// Les tickets dont un lien mène dans le jeu (ou dans ce brief du jeu, quand `brief` est dit), par id.
function linkedTickets(store: string, set: string, brief?: string): string[] {
  const dir = join(store, ".forge", "links");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => /^(.+)\.json$/.exec(n)?.[1]).filter((t): t is string => t !== undefined && isTicketId(t))
    .filter((t) => readLinks(store, t).some((l) => brief === undefined ? l.path.startsWith(`${set}/`) : l.path === `${set}/${brief}` || l.path.startsWith(`${set}/${brief}/`)))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

// Mis de côté d'un rename (le jeu disparaît d'un coup), puis effacé. Pas sous `.old-` : un dépôt y reprendrait le jeu.
// Sous le verrou de la poussée : un dépôt en cours finit avant, ou commence après (et ne trouve alors plus le jeu).
export function removeSet(store: string, set: string): void {
  withBriefsLock(store, () => readable(() => {
    const aside = join(store, `.removed-${set}-${randomUUID()}`);
    renameSync(join(store, set), aside);
    rmSync(pilotMarksPath(store, set), { force: true });
    rmSync(studioFilesPath(store, set), { force: true });
    rmSync(aside, { recursive: true, force: true });
  }));
}

// Le cœur du retrait, celui de la commande et du verbe `briefs.remove` (T-160) : mêmes contrôles, mêmes refus. Il lève des
// RpcError (`usage`, `not-found`, `refused`) ; la commande en fait des ForgeError, le verbe les rend tels quels. `set` et `brief`
// viennent d'un poste : revérifiés ici, jamais utilisés comme chemin sans l'être. `<jeu>/<brief>` : un seul brief, jamais plus profond.
export async function removeBriefs(ctx: Context, p: ProjectConfig, set: unknown, brief: unknown): Promise<{ set: string; brief?: string; removed: true; tickets: string[] }> {
  const store = briefsDir(p);
  if (brief !== undefined && (typeof brief !== "string" || !isBriefPath(brief) || brief.includes("/"))) {
    throw new RpcError("usage", `${JSON.stringify(String(brief).slice(0, 80))} is not a brief (a file or a folder at the root of a set): forge briefs remove <set>/<brief>`);
  }
  if (!isSetName(set)) throw new RpcError("usage", `${JSON.stringify(typeof set === "string" ? set : "")} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  if (!isSetFolder(store, set)) throw new RpcError("not-found", `no brief set ${set} on this host: forge briefs lists them`);
  if (p.briefs.studio?.set === set) {
    throw new RpcError("refused", `${set} is kept in step with Le Studio (project.briefs.studio): nothing removed. Stop that link first, then remove it.`);
  }
  const linked = linkedTickets(store, set, brief);
  if (linked.length > 0) {
    let underWay: Set<string>;
    try {
      underWay = new Set((await readTickets(ctx, p, {})).tickets.map((t) => t.id));
    } catch (e) {
      if (!(e instanceof RpcError) && !(e instanceof ForgeError)) throw e;
      throw new RpcError("refused", `tickets come from ${brief === undefined ? set : `${set}/${brief}`} (${linked.join(", ")}) and their state cannot be read (${e.message}): nothing removed.`);
    }
    const busy = linked.filter((t) => underWay.has(t));
    if (busy.length > 0) {
      throw new RpcError("refused", `tickets under way come from ${brief === undefined ? set : `${set}/${brief}`}: ${busy.join(", ")}. Nothing removed: they finish, or you cancel them, first.`);
    }
  }
  if (brief !== undefined) {
    // Un brief : mis de côté d'un rename sous le verrou ; son numéro monte (la suppression est un changement) et ses
    // marques du Pilote partent avec lui.
    withBriefsLock(store, () => readable(() => {
      const at = join(store, set, brief);
      if (lstatSync(at, { throwIfNoEntry: false }) === undefined) throw new RpcError("not-found", `no brief ${brief} in ${set} on this host: forge briefs lists them`);
      const aside = join(store, `.removed-${set}-${randomUUID()}`);
      renameSync(at, aside);
      bumpVersions(store, set, [brief]);
      const marks = readPilotMarks(store, set);
      writePilotMarks(store, set, Object.fromEntries(Object.entries(marks).filter(([path]) => path.split("/")[0] !== brief)));
      rmSync(aside, { recursive: true, force: true });
    }));
    return { set, brief, removed: true, tickets: linked };
  }
  removeSet(store, set);
  return { set, removed: true, tickets: linked };
}

export async function briefsRemoveCommand(ctx: Context, p: ProjectConfig, target: string | undefined): Promise<number> {
  // `<jeu>` : le jeu entier ; `<jeu>/<brief>` : un seul brief (T-41), jamais un chemin plus profond.
  const cut = target?.indexOf("/") ?? -1;
  const set = cut === -1 ? target : target!.slice(0, cut);
  const brief = cut === -1 ? undefined : target!.slice(cut + 1);
  try {
    ctx.out(JSON.stringify(await removeBriefs(ctx, p, set, brief)));
  } catch (e) {
    if (e instanceof RpcError) throw new ForgeError(e.message);
    throw e;
  }
  return 0;
}
