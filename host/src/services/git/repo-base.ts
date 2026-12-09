// La branche de base de chaque dépôt (première installation, §6.1) : sa branche
// par défaut chez le distant, lue par `git ls-remote --symref` (le HEAD du
// miroir est fixé une fois au clone et ne suit jamais), gardée à côté des
// miroirs dans `bases.json`. Une base déclarée dans la config l'emporte.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { HOST_GIT_CWD, GITHUB, remoteDefaultBranch, type GitRemote } from "./mirror.ts";
import { mirrorsDir } from "../config/paths.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { emptyRepo } from "../../../../shared/src/ticket/base-messages.ts";

const basesPath = () => join(mirrorsDir(), "bases.json");

function readBases(): Record<string, string | null> {
  if (!existsSync(basesPath())) return {};
  try {
    const v = JSON.parse(readFileSync(basesPath(), "utf8")) as { version?: unknown; bases?: unknown };
    if (v.version !== 1 || typeof v.bases !== "object" || v.bases === null) return {};
    return v.bases as Record<string, string | null>;
  } catch {
    return {};
  }
}

// Écrit par un fichier temporaire puis renommé : un lecteur ne voit jamais un fichier à moitié écrit.
export function recordBase(name: string, branch: string | null): void {
  const bases = { ...readBases(), [name]: branch };
  mkdirSync(mirrorsDir(), { recursive: true });
  const tmp = `${basesPath()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, bases }, null, 2) + "\n");
  renameSync(tmp, basesPath());
}

// La base déclarée, sinon la branche par défaut retenue ; null : aucune (un dépôt vide, ou jamais lu).
export function repoBase(p: ProjectConfig, name: string): string | null {
  const configured = p.repositories[name]?.base ?? null;
  if (configured !== null) return configured;
  const recorded = readBases()[name];
  return typeof recorded === "string" ? recorded : null;
}

// La phrase d'un dépôt sans commit, avec la commande à lancer (le vrai nom du dépôt).
export const EMPTY_REPO = (name: string, ownerRepo: string, host?: string): string => emptyRepo(name, ownerRepo, host);

// La base d'un dépôt pour l'orchestrateur : la déclarée ou la retenue ; à
// défaut (un hôte qui n'a pas encore relu son distant), la branche que vise le
// HEAD du miroir d'origine, quand le miroir l'a. null : aucune.
export async function knownBase(ctx: Context, p: ProjectConfig, name: string, mirror: string): Promise<string | null> {
  const base = repoBase(p, name);
  if (base !== null) return base;
  const head = await ctx.exec(["git", `--git-dir=${mirror}`, "symbolic-ref", "--short", "HEAD"], { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" } });
  const branch = head.code === 0 ? head.stdout.trim() : "";
  if (branch === "") return null;
  const has = await ctx.exec(["git", `--git-dir=${mirror}`, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`],
    { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" } });
  return has.code === 0 && has.stdout.trim() !== "" ? branch : null;
}

// Après un clone ou un fetch du miroir d'origine : la base du dépôt.
// - Un miroir sans aucune branche est un dépôt sans commit : null, sans
//   demander au distant.
// - Une base déclarée dans la config se passe du distant.
// - Sinon, la branche par défaut, lue chez le distant seulement quand aucune
//   n'est retenue, ou quand celle retenue n'est plus dans le miroir ; gardée
//   telle quelle autrement, pour ne pas ouvrir une connexion de plus (une
//   touche de clé matérielle) à chaque converge ou rafraîchissement. Une branche
//   par défaut renommée, l'ancienne restant, se règle en déclarant `base`.
// - Un distant illisible (pas d'agent transmis) est un avertissement : la base
//   retenue, ou à défaut celle que vise le HEAD du miroir.
export async function learnBase(
  ctx: Context, p: ProjectConfig, name: string, ownerRepo: string, mirror: string,
  opts: { key?: string; remote?: GitRemote } = {},
): Promise<string | null> {
  const git = (args: string[]) => ctx.exec(["git", `--git-dir=${mirror}`, ...args], { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" } });
  const heads = await git(["for-each-ref", "--count=1", "--format=%(refname)", "refs/heads"]);
  if (heads.code === 0 && heads.stdout.trim() === "") {
    recordBase(name, null);
    return null;
  }
  const configured = p.repositories[name]?.base ?? null;
  if (configured !== null) return configured;
  const known = readBases()[name];
  if (typeof known === "string" && (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${known}`])).code === 0) {
    return known;
  }
  try {
    const branch = await remoteDefaultBranch(ctx, ownerRepo, opts.remote ?? GITHUB, opts.key);
    recordBase(name, branch);
    return branch;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    const fallback = typeof known === "string" ? known : await knownBase(ctx, p, name, mirror);
    ctx.err(`WARNING: ${e.message}; kept ${fallback ?? "no base"}`);
    return fallback;
  }
}
