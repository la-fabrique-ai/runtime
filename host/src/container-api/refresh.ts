// Le verbe `refresh` (décision 51) : l'hôte rafraîchit seul le miroir
// d'origine de chaque dépôt qui a une clé de déploiement, au plus toutes les
// cinq minutes. Seulement les dépôts déclarés, seulement depuis leur adresse
// déclarée (refreshMirror met l'URL sur la ligne de commande), avec leur clé et
// rien d'autre. Le contrôle le demande à chaque tour : c'est l'hôte qui décide.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import { learnBase } from "../services/git/repo-base.ts";
import { hostPath } from "../services/config/host-paths.ts";
import { fetchMirrorLfs, refreshMirror } from "../services/git/mirror.ts";
import { repoOriginMirror } from "../services/project/project.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";

export const REFRESH_MS = 300_000;
// The time limits of a refresh: the fetch, then the LFS fetch (each of its two
// calls). Together under REFRESH_MS, so a refresh never overlaps the next one.
export const FETCH_MS = 120_000;
export const LFS_FETCH_MS = 75_000;

// Le délai au plus entre deux rafraîchissements d'un miroir à clé de déploiement, que l'orchestrateur annonce :
// la période, le fetch, et les deux appels du fetch LFS d'un dépôt qui en a, plus une minute de marge (le tour du
// contrôle).
export const refreshWithinMs = (lfs: boolean): number => REFRESH_MS + FETCH_MS + (lfs ? 2 * LFS_FETCH_MS : 0) + 60_000;

// La dernière tentative de chaque miroir, dans ce processus : un fetch qui
// échoue n'écrit pas FETCH_HEAD, et ne se retente pas avant cinq minutes ; un
// tour qui arrive pendant un fetch ne le relance pas.
const tried = new Map<string, number>();

// Le dernier fetch du miroir : la date de son FETCH_HEAD, 0 s'il n'y en a pas.
export function lastFetched(mirror: string): number {
  try {
    return statSync(join(mirror, "FETCH_HEAD")).mtimeMs;
  } catch {
    return 0;
  }
}

const firstLine = (s: string, code: number) => (s.trim().split("\n").at(-1) ?? "").slice(0, 500) || `exit code ${code}`;
// Un fetch coupé par son délai nomme la parade, avec le vrai nom du dépôt :
// le rafraîchissement depuis la machine de l'humain n'a pas de délai.
const why = (r: { stderr: string; code: number; timedOut?: boolean }, what: string, ms: number, name: string) =>
  r.timedOut ? `${what} timed out after ${ms / 1000} s: run forge team sync ${name} from your machine, which has no time limit`
    : firstLine(r.stderr, r.code);

export async function refreshKeyed(
  ctx: Context, p: ProjectConfig, now: Date,
): Promise<{ refreshed: string[]; failed: { repository: string; error: string }[] }> {
  const refreshed: string[] = [];
  const failed: { repository: string; error: string }[] = [];
  for (const [name, r] of Object.entries(p.repositories)) {
    if (r.deployKey === null) continue;
    const mirror = repoOriginMirror(name);
    const at = now.getTime();
    if (at - Math.max(lastFetched(mirror), tried.get(mirror) ?? 0) < REFRESH_MS) continue;
    tried.set(mirror, at);
    if (!existsSync(mirror)) {
      failed.push({ repository: name, error: "no origin mirror yet: run forge team converge" });
      continue;
    }
    const key = hostPath(r.deployKey);
    const f = await refreshMirror(ctx, mirror, r.repo, undefined, key, FETCH_MS);
    if (f.code !== 0) {
      failed.push({ repository: name, error: why(f, "git fetch", FETCH_MS, name) });
      continue;
    }
    try {
      // Un dépôt encore vide n'a rien à rafraîchir de plus ; il est rafraîchi quand même.
      if ((await learnBase(ctx, p, name, r.repo, mirror, { key })) === null) {
        refreshed.push(name);
        continue;
      }
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      failed.push({ repository: name, error: e.message });
      continue;
    }
    if (r.lfs) {
      const l = await fetchMirrorLfs(ctx, mirror, r.repo, undefined, key, LFS_FETCH_MS);
      if (l.code !== 0) {
        failed.push({ repository: name, error: `LFS: ${why(l, "git lfs fetch", LFS_FETCH_MS, name)}` });
        continue;
      }
    }
    refreshed.push(name);
  }
  return { refreshed, failed };
}

// Un rafraîchissement du miroir d'origine d'un seul dépôt, tout de suite, hors de la période de `refreshKeyed` : pour l'épreuve d'une
// pull request fusionnée (T-239), dont le commit de fusion n'est pas encore dans le miroir. Seulement un dépôt à clé de déploiement (les
// autres sont rafraîchis depuis la machine de l'humain), seulement depuis son adresse déclarée, comme `refreshKeyed`. Un échec n'est pas
// une erreur : l'appelant relit, et dit « pas prouvé ».
export async function refreshOrigin(ctx: Context, p: ProjectConfig, repository: string): Promise<void> {
  const r = Object.hasOwn(p.repositories, repository) ? p.repositories[repository] : undefined;
  const mirror = repoOriginMirror(repository);
  if (r === undefined || r.deployKey === null || !existsSync(mirror)) return;
  tried.set(mirror, Date.now());
  await refreshMirror(ctx, mirror, r.repo, undefined, hostPath(r.deployKey), FETCH_MS);
}
