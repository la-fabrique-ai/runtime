// Un brief qui change (spec des briefs, §6.3) : à un dépôt, l'hôte compare le
// hash de chaque fichier qu'un ticket tient à celui de son lien. Pour ceux qui
// ont changé (un fichier retiré compte comme changé), il garde la version
// d'avant sous `<dossier>/.forge/changes/<n>/before/<jeu>/<chemin>`, la liste
// des tickets et des chemins dans `change.json`, et chaque lien prend le
// nouveau hash tout de suite (null pour un fichier retiré). Prévenir
// l'orchestrateur est l'affaire de l'appelant. forge ne retire jamais un
// dossier de changement.
import { existsSync, mkdirSync, readdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readLinks, ticketsOf, writeAtomic, writeLinks } from "../../../../shared/src/ticket/brief-links.ts";
import { readStoreFile } from "./store.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { noticeReceipt } from "../sessions/pilot-notice.ts";
import type { PilotDelivery } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { lineCount, lineSet } from "../sessions/pilot-lines.ts";
import { queueLiveLine } from "../sessions/pilot-notice.ts";
import { readable } from "./write.ts";
import { humanClient } from "../../workstation-api/control.ts";

export type ChangeRecord = { change: number; tickets: { ticket: string; paths: string[] }[] };
// `added` : un fichier lié qui avait quitté le jeu, remis par ce dépôt.
type What = "changed" | "removed" | "added";

const changesDir = (store: string) => join(store, ".forge", "changes");

// Le prochain numéro : 1, 2, … après le plus grand déjà là.
function nextChange(store: string): number {
  if (!existsSync(changesDir(store))) return 1;
  const used = readdirSync(changesDir(store)).filter((n) => /^[1-9][0-9]*$/.test(n)).map(Number);
  return used.length === 0 ? 1 : Math.max(...used) + 1;
}

// `before` : le dossier du jeu tel qu'il est encore ; `after` : le hash de
// chaque fichier du jeu nouveau. Rien de lié n'a changé : null, rien n'est écrit.
export function recordChange(
  store: string, set: string, before: string, diff: { changed: string[]; removed: string[]; added?: string[] }, after: Map<string, string>,
  versions?: Record<string, number>,
): ChangeRecord | null {
  const touched = new Map<string, { path: string; what: What }[]>();
  const candidates: [string, What][] = [
    ...diff.changed.map((p) => [p, "changed"] as [string, What]), ...diff.removed.map((p) => [p, "removed"] as [string, What]),
    ...(diff.added ?? []).map((p) => [p, "added"] as [string, What]),
  ];
  for (const [p, what] of candidates.sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const storePath = `${set}/${p}`;
    const now = what === "removed" ? null : after.get(p) ?? null;
    for (const ticket of ticketsOf(store, storePath)) {
      // Un lien qui a déjà ce hash (le même dépôt renvoyé) ne compte pas ; un
      // fichier ajouté ne compte que pour un lien qui l'avait perdu (null).
      const link = readLinks(store, ticket).find((l) => l.path === storePath);
      if (link === undefined || link.hash === now || (what === "added" && link.hash !== null)) continue;
      touched.set(ticket, [...(touched.get(ticket) ?? []), { path: storePath, what }]);
    }
  }
  if (touched.size === 0) return null;
  const n = nextChange(store);
  const dir = join(changesDir(store), String(n));
  mkdirSync(join(changesDir(store)), { recursive: true });
  mkdirSync(dir);
  const kept = new Set<string>();
  for (const paths of touched.values()) {
    for (const { path, what } of paths) {
      // Un fichier remis n'a pas d'avant.
      if (what === "added" || kept.has(path)) continue;
      kept.add(path);
      const inSet = path.slice(set.length + 1);
      const to = join(dir, "before", set, inSet);
      mkdirSync(dirname(to), { recursive: true });
      // Sans suivre de lien : le Pilote lit ce dossier.
      writeFileSync(to, readStoreFile(store, path));
    }
  }
  const tickets = [...touched.entries()].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }))
    .map(([ticket, paths]) => ({ ticket, paths }));
  writeAtomic(join(dir, "change.json"), `${JSON.stringify({ version: 1, set, at: new Date().toISOString(), tickets }, null, 2)}\n`);
  // Le lien prend le nouveau hash tout de suite : l'avant est dans le changement.
  for (const { ticket, paths } of tickets) {
    const now = new Map(paths.map((x) => [x.path, x.what === "removed" ? null : after.get(x.path.slice(set.length + 1)) ?? null]));
    // Et le numéro que le brief a maintenant (T-41) : le ticket dit de quelle version il part.
    writeLinks(store, ticket, readLinks(store, ticket).map((l) => {
      if (!now.has(l.path)) return l;
      const version = versions?.[l.path.slice(set.length + 1).split("/")[0]!];
      return version === undefined ? { path: l.path, hash: now.get(l.path)! } : { path: l.path, hash: now.get(l.path)!, version };
    }));
  }
  return { change: n, tickets: tickets.map((t) => ({ ticket: t.ticket, paths: t.paths.map((x) => x.path) })) };
}

// La ligne d'un changement de brief : le nom du jeu et deux nombres, jamais un chemin ni un texte du brief.
export const briefsChangedNotice = (set: string, touched: number, n: number): string =>
  `[forge] briefs ${lineSet(set)}: ${lineCount(touched)} tickets touched by a change (/workspace/briefs/.forge/changes/${lineCount(n)}/)`;

// Un changement des briefs d'un ticket (briefs-changes.ts), dit à
// l'orchestrateur ticket par ticket par le canal réservé, puis au Pilote par
// une ligne (dans la file des lignes) : le jeu et un nombre, jamais un chemin ni un texte.
export async function tellChange(ctx: Context, store: string, n: number): Promise<{ tickets: { ticket: string; outcome: string }[]; pilot: string; pilotDelivery?: PilotDelivery }> {
  const file = join(store, ".forge", "changes", String(n), "change.json");
  let record: { set: string; tickets: { ticket: string; paths: { path: string }[] }[] };
  try {
    record = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new ForgeError(`change ${n} has no readable change.json in ${store}`);
  }
  const tickets: { ticket: string; outcome: string }[] = [];
  for (const t of record.tickets) {
    const r = await humanClient(ctx, { op: "brief-changed", id: t.ticket, change: n, paths: t.paths.map((x) => x.path) });
    let outcome = "not told";
    if (r.code === 0) {
      try {
        const v = JSON.parse(r.reply) as { outcome?: unknown };
        if (typeof v.outcome === "string") outcome = v.outcome;
      } catch {}
    }
    tickets.push({ ticket: t.ticket, outcome });
  }
  const untold = tickets.filter((t) => t.outcome === "not told").map((t) => t.ticket);
  if (untold.length > 0) ctx.err(`the orchestrator was not told of ${untold.join(", ")}: forge team briefs-changed ${n} sends it again`);
  const touched = tickets.filter((t) => t.outcome === "stopped" || t.outcome === "noted" || t.outcome === "held").length;
  if (touched === 0) return { tickets, pilot: "nothing" };
  const delivery = await queueLiveLine(ctx, briefsChangedNotice(record.set, touched, n));
  return { tickets, ...noticeReceipt(delivery) };
}
