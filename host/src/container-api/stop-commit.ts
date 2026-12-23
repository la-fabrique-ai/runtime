// Le commit « travail en cours » d'un arrêt de mission (T-132) : ce que l'agent n'a pas eu le temps de commiter
// en 60 secondes est enregistré par l'hôte, dans l'instance, sous le compte de l'agent.
//
// Tout `git` y est lancé par un argv, dans l'instance (jamais sur l'hôte, qui ne lance pas `git` dans un dossier
// qu'un agent écrit), et jamais par un shell. Le message est une constante : aucun texte d'une requête, d'un
// ticket ou d'un agent n'y entre. Ce fichier ne dépend pas de missions.ts : l'appelant donne `git` (le `gitIn` du
// clone) et `run` (une commande de l'instance), ce qui garde les bornes et les délais à un seul endroit.
import type { ExecResult } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import type { StopLoss } from "../../../shared/src/container-api/missions.ts";

export const WIP_MESSAGE = "chore: work in progress (mission stopped by forge)";
// Les bornes du commit : un fichier plus gros, ou ce qui dépasse la somme ou le nombre, n'est pas pris. Il reste
// dans le clone, où il est dit (un fichier suivi qui reste modifié laisse l'exécuteur `unknown`, sans rien perdre).
export const WIP_FILE_MAX = 10 * 1024 * 1024;
export const WIP_TOTAL_MAX = 100 * 1024 * 1024;
export const WIP_FILES_MAX = 5_000;
export const WIP_GIT_MS = 20_000;
// `git add` d'un grand arbre : plus long qu'une lecture.
export const WIP_ADD_MS = 60_000;
const CHUNK = 100;

export type WipGit = (timeoutMs: number, ...args: string[]) => Promise<ExecResult>;
export type WipRun = (argv: string[], timeoutMs: number) => Promise<ExecResult>;
export type WipResult = { committed: boolean; skipped: number };

type Entry = { path: string; deleted: boolean };

// `git status --porcelain=v1 -z` : « XY chemin » séparés par NUL. Sans renommages (`--no-renames`), un chemin par
// entrée. Un dépôt imbriqué ou un sous-module (chemin qui finit par `/`) n'est pas pris : un pointeur de
// sous-module ne se commite pas à la place de l'agent.
export function parseStatus(stdout: string): { entries: Entry[]; nested: number } {
  const entries: Entry[] = [];
  let nested = 0;
  for (const raw of stdout.split("\0")) {
    if (raw.length < 4) continue;
    const path = raw.slice(3);
    if (path.endsWith("/")) { nested += 1; continue; }
    entries.push({ path, deleted: raw[0] === "D" || raw[1] === "D" });
  }
  return { entries, nested };
}

// Une panne du commit, avec sa cause : un code de la liste fermée (STOP_LOSSES), jamais un texte de l'instance.
export class WipError extends ForgeError {
  readonly cause: StopLoss;
  constructor(cause: StopLoss, message: string) { super(message); this.cause = cause; }
}

const chunks = <T>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
const fail = (step: string, r: ExecResult): WipError =>
  new WipError(r.timedOut ? "silent" : "git-failed", r.timedOut ? `${step} timed out` : `${step} failed: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);

// Commite ce qui tient. Une panne (git qui échoue, délai, HEAD ailleurs que sur la branche) lève : rien n'est perdu,
// le clone reste comme il est, et l'appelant le dit. Jamais de `clean`, de `reset` ni de `checkout`.
export async function commitWorkInProgress(git: WipGit, run: WipRun, dir: string, branch: string): Promise<WipResult> {
  const status = await git(WIP_GIT_MS, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=all", "--no-renames");
  if (status.timedOut || status.code !== 0) throw fail("git status", status);
  const { entries, nested } = parseStatus(status.stdout);
  if (entries.length === 0) return { committed: false, skipped: nested };
  // Jamais sur une autre branche que celle de la mission (un rebase en cours, une tête détachée) : l'agent
  // n'a pas à y trouver un commit qu'il n'attend pas.
  const head = await git(WIP_GIT_MS, "symbolic-ref", "-q", "HEAD");
  if (head.code !== 0 || head.stdout.trim() !== `refs/heads/${branch}`) {
    throw new WipError("not-on-branch", `the clone is not on ${branch}: the work in progress is left as it is`);
  }
  // Les tailles : un `stat` par lot, dans l'ordre (les chemins ne passent que dans l'argv).
  const taken: string[] = [];
  let skipped = nested;
  let total = 0;
  const present = entries.filter((e) => !e.deleted);
  for (const e of entries.filter((x) => x.deleted)) {
    if (taken.length < WIP_FILES_MAX) taken.push(e.path); else skipped += 1;
  }
  for (const batch of chunks(present)) {
    const sizes = await run(["stat", "-c", "%s", "--", ...batch.map((e) => `${dir}/${e.path}`)], WIP_GIT_MS);
    const lines = sizes.stdout.split("\n").filter((l) => l !== "");
    if (sizes.timedOut || sizes.code !== 0 || lines.length !== batch.length) throw fail("sizing the changed files", sizes);
    batch.forEach((e, i) => {
      const size = Number(lines[i]);
      if (!Number.isFinite(size) || size > WIP_FILE_MAX || total + size > WIP_TOTAL_MAX || taken.length >= WIP_FILES_MAX) { skipped += 1; return; }
      total += size;
      taken.push(e.path);
    });
  }
  for (const batch of chunks(taken)) {
    const add = await git(WIP_ADD_MS, "--literal-pathspecs", "add", "-A", "--", ...batch);
    if (add.timedOut || add.code !== 0) throw fail("git add", add);
  }
  // Rien d'indexé (tout était trop gros) : pas de commit vide.
  const staged = await git(WIP_GIT_MS, "diff", "--cached", "--quiet");
  if (staged.timedOut || staged.code === 0) return { committed: false, skipped };
  if (staged.code !== 1) throw fail("git diff", staged);
  const commit = await git(WIP_ADD_MS, "-c", "commit.gpgsign=false", "commit", "--no-verify", "--no-gpg-sign", "-m", WIP_MESSAGE);
  if (commit.timedOut || commit.code !== 0) throw fail("git commit", commit);
  return { committed: true, skipped };
}
