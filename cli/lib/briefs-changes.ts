// Un brief qui change (spec des briefs, §6.3) : à un dépôt, l'hôte compare le
// hash de chaque fichier qu'un ticket tient à celui de son lien. Pour ceux qui
// ont changé (un fichier retiré compte comme changé), il garde la version
// d'avant sous `<dossier>/.forge/changes/<n>/before/<jeu>/<chemin>`, la liste
// des tickets et des chemins dans `change.json`, et chaque lien prend le
// nouveau hash tout de suite (null pour un fichier retiré). Prévenir
// l'orchestrateur est l'affaire de l'appelant. forge ne retire jamais un
// dossier de changement.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readLinks, ticketsOf, writeAtomic, writeLinks } from "./orchestrator/links.ts";
import { readStoreFile } from "./briefs.ts";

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
    writeLinks(store, ticket, readLinks(store, ticket).map((l) => (now.has(l.path) ? { path: l.path, hash: now.get(l.path)! } : l)));
  }
  return { change: n, tickets: tickets.map((t) => ({ ticket: t.ticket, paths: t.paths.map((x) => x.path) })) };
}
