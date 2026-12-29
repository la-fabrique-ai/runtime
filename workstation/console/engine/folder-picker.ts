// T-206.2: the folder picker of the Project page (`folders.list`) and the choice of a clone (`clone.choose`). The engine lists ONE folder of this machine at a time, from the home folder, and says
// for each name whether it is a clone of the repository the project declares; choosing a folder checks it again and only then writes `clones` in `hosts.json` (`setClone`, as `forge project` does).
// It reads names of folders and the address of an origin (git-read.ts, the one place that runs git: critical file); it opens no file and follows no link out of the home folder.
import { type Dirent, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { printable } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { parseGithubUrl } from "../../src/services/git/clone.ts";
import { setClone } from "../../src/services/git/clones.ts";
import { CommandError, type FolderEntry, type FolderState, type Results } from "./contract.ts";
import { folderOrigin } from "./git-read.ts";

/** What one listing holds at most, and the longest folder name it shows (a longer or odder one is left out, never cut: a cut name would lead nowhere). */
export const PICKER_LIMITS = { entries: 200, name: 120, parallel: 6 } as const;
export const ODD = new RegExp(`\\p{Cc}|${INVISIBLE.source}`, "u"); // a control or invisible character: no `g` flag, which would make `test` remember its place

/** The home folder, as it really is. */
export function homeReal(): string {
  try {
    const home = homedir();
    if (home === "" || !home.startsWith("/")) throw new Error();
    return realpathSync(home);
  } catch { throw new CommandError("Le dossier personnel est illisible."); }
}
export const under = (path: string, home: string): boolean => path === home || path.startsWith(home.endsWith(sep) ? home : home + sep);

/** A folder the maintainer named: an absolute path with no control character, whose real path is a folder of the home folder (a link out is no way out). The real path. */
export function realFolder(path: unknown, home: string): string {
  if (typeof path !== "string" || path === "" || path.length > 4096 || !path.startsWith("/") || /[\u0000-\u001f\u007f]/.test(path)) throw new CommandError("Dossier invalide.");
  let real: string;
  try {
    real = realpathSync(path);
    if (!statSync(real).isDirectory()) throw new Error();
  } catch { throw new CommandError("Ce dossier n’existe pas ou n’est pas lisible."); }
  if (!under(real, home)) throw new CommandError("Seuls les dossiers de votre dossier personnel peuvent être parcourus.");
  return real;
}

/** The home folder written `~`, the text cleaned and bounded (it is shown to the human, on their own console). */
export function shownPath(path: string): string {
  const home = homedir();
  const clean = [...printable(path).replace(INVISIBLE, "")].join("");
  const short = clean === home ? "~" : clean.startsWith(`${home}/`) ? `~${clean.slice(home.length)}` : clean;
  return [...short].slice(0, 300).join("");
}

/** What a folder is to the repository `repo` (`owner/name`): from its origin (`parseGithubUrl`, compared without regard to case) and from where its `.git` is (a main tree, or a linked one). */
export async function stateOf(dir: string, repo: string): Promise<FolderState> {
  const found = await folderOrigin(dir);
  if (found === null) return "not-git";
  const named = found.url === null ? null : parseGithubUrl(found.url);
  if (named === null || named.toLowerCase() !== repo.toLowerCase()) return "other";
  return found.kind === "main" ? "clone" : "worktree";
}

/** Runs `work` on each item, a few at a time (each is a pair of git calls: the machine is not asked for 200 at once). */
async function bounded<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PICKER_LIMITS.parallel, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await work(items[i]!); }
  }));
  return out;
}

export async function listFolder(host: string, repository: string, repo: string, path: unknown): Promise<Results["folders.list"]> {
  const home = homeReal();
  const here = realFolder(path === undefined ? home : path, home);
  let names: Dirent[];
  try { names = readdirSync(here, { withFileTypes: true }); } catch { throw new CommandError("Ce dossier n’est pas lisible."); }
  const candidates: { name: string; real: string }[] = [];
  // In name order, and no further than one over the bound: a home folder with a great number of links is not resolved whole.
  names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of names) {
    if (candidates.length > PICKER_LIMITS.entries) break;
    const name = entry.name;
    if (name.startsWith(".") || name.length > PICKER_LIMITS.name || ODD.test(name)) continue;
    const real = join(here, name);
    try {
      // A link is followed only to a folder that stays under the home folder; a file, a device, a link out or a broken link is no entry.
      if (entry.isSymbolicLink()) {
        const target = realpathSync(real);
        if (under(target, home) && statSync(target).isDirectory()) candidates.push({ name, real: target });
      } else if (entry.isDirectory()) candidates.push({ name, real });
    } catch { /* gone or unreadable meanwhile: not listed */ }
  }
  const kept = candidates.slice(0, PICKER_LIMITS.entries);
  const states = await bounded(kept, (c) => stateOf(c.real, repo));
  const entries: FolderEntry[] = kept.map((c, i) => ({ name: c.name, state: states[i]!, choosable: states[i] === "clone" }));
  return { host, repository, repo, path: here, shown: shownPath(here), parent: here === home ? null : join(here, ".."), entries, truncated: candidates.length > kept.length };
}

/** The choice: the folder is checked again here, whatever the screen offered, and only a clone of the right repository (its main working tree) is recorded. */
export async function chooseClone(host: string, repository: string, repo: string, path: unknown): Promise<Results["clone.choose"]> {
  const home = homeReal();
  const real = realFolder(path, home);
  if (real === home) throw new CommandError("Choisissez un dossier qui est un clone de ce dépôt.");
  const state = await stateOf(real, repo);
  if (state !== "clone") {
    throw new CommandError(state === "worktree" ? `Ce dossier est un arbre de travail de ${printable(repo)}, pas son clone principal : choisissez le clone.`
      : state === "other" ? `Ce dossier n’est pas un clone de ${printable(repo)} : seul un clone de ce dépôt peut être choisi.` : "Ce dossier n’est pas un dépôt git.");
  }
  try { setClone(host, repository, real); } catch { throw new CommandError("Le clone n’a pas pu être enregistré sur ce poste."); }
  return { host, repository, path: real, shown: shownPath(real) };
}
