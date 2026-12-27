// Un poste au courant pour les tests de l'hôte : il dépose une archive en disant avoir vu, de chaque brief qu'elle
// porte, la version que l'hôte en tient (null pour un brief que l'hôte n'a pas). `seen` force une version dite vue.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listSet, unpackArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { listVersions, pushEntries, type Pushed, type Seen } from "../../host/src/services/briefs/receive.ts";

export function deposit(store: string, set: string, tar: string, seen: Seen = {}, studioSet: string | null = null): Pushed {
  const tmp = mkdtempSync(join(tmpdir(), "forge-deposit-"));
  try {
    mkdirSync(join(tmp, "s"));
    unpackArchive(tar, join(tmp, "s", set));
    const names = [...new Set(listSet(join(tmp, "s"), set).map((f) => f.path.split("/")[0]!))];
    const host = listVersions(store, set);
    const given: Seen = Object.fromEntries(names.map((n) => [n, Object.hasOwn(seen, n) ? seen[n]! : host[n]?.version ?? null]));
    return pushEntries(store, set, tar, given, false, studioSet);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
