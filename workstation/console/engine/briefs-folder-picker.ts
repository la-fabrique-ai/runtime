// T-211.1 (critical file: it reads folder names of the maintainer's machine and writes the inventory through `setBriefsFolder`): the picker of the briefs folder of a host on the Hosts page
// (`briefs-folder.list`, `briefs-folder.choose`). The same guards as the clone picker (folder-picker.ts): one folder at a time from the home folder, the real path under the home folder, a link
// that leaves it is no entry, no hidden folder, no odd name, 200 entries at most. It runs no git and opens no file: it reads names only. Choosing checks the path again and writes `briefs.folder` only.
import { type Dirent, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { setBriefsFolder } from "../../src/services/host/briefs-folder.ts";
import { loadHosts, validHostName } from "../../src/services/host/state.ts";
import { CommandError, type BriefsFolderEntry, type Results } from "./contract.ts";
import { homeReal, ODD, PICKER_LIMITS, realFolder, shownPath, under } from "./folder-picker.ts";

const READ_MAX = 1_000; // the names of one sub-folder read to count its briefs: no more

function knownHost(host: unknown): string {
  if (typeof host !== "string" || !validHostName(host) || !loadHosts().some((h) => h.name === host)) throw new CommandError("Hôte inconnu.");
  return host;
}

/** What a folder holds, counted from its names: the entries that are a brief (a folder, or a Markdown file) and the Markdown files at its root. Hidden names are not counted. */
function countOf(dir: string): { briefs: number; markdown: number } {
  let names: Dirent[];
  try { names = readdirSync(dir, { withFileTypes: true }); } catch { return { briefs: 0, markdown: 0 }; }
  let briefs = 0, markdown = 0;
  for (const e of names.slice(0, READ_MAX)) {
    if (e.name.startsWith(".") || ODD.test(e.name)) continue;
    const md = e.isFile() && /\.md$/i.test(e.name);
    if (md) markdown++;
    if (md || e.isDirectory()) briefs++;
  }
  return { briefs, markdown };
}

export function listBriefsFolders(host: unknown, path: unknown): Results["briefs-folder.list"] {
  const name = knownHost(host);
  const home = homeReal();
  const here = realFolder(path === undefined ? home : path, home);
  let names: Dirent[];
  try { names = readdirSync(here, { withFileTypes: true }); } catch { throw new CommandError("Ce dossier n’est pas lisible."); }
  names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const found: { name: string; real: string }[] = [];
  for (const entry of names) {
    if (found.length > PICKER_LIMITS.entries) break;
    if (entry.name.startsWith(".") || entry.name.length > PICKER_LIMITS.name || ODD.test(entry.name)) continue;
    const real = join(here, entry.name);
    try {
      if (entry.isSymbolicLink()) {
        const target = realpathSync(real);
        if (under(target, home) && statSync(target).isDirectory()) found.push({ name: entry.name, real: target });
      } else if (entry.isDirectory()) found.push({ name: entry.name, real });
    } catch { /* gone or unreadable meanwhile: not listed */ }
  }
  const kept = found.slice(0, PICKER_LIMITS.entries);
  const entries: BriefsFolderEntry[] = kept.map((f) => ({ name: f.name, ...countOf(f.real) }));
  return { host: name, path: here, shown: shownPath(here), parent: here === home ? null : join(here, ".."), entries, truncated: found.length > kept.length };
}

export function chooseBriefsFolder(host: unknown, path: unknown): Results["briefs-folder.choose"] {
  const name = knownHost(host);
  const home = homeReal();
  const real = realFolder(path, home);
  if (real === home) throw new CommandError("Choisissez un dossier de briefs, pas le dossier personnel.");
  // The picker never lists a hidden folder: it does not take one either (`~/.ssh`, a dot folder of a tool).
  if (real.slice(home.length).split("/").some((segment) => segment.startsWith("."))) throw new CommandError("Choisissez un dossier visible, pas un dossier caché.");
  try { setBriefsFolder(name, real); } catch { throw new CommandError("Le dossier des briefs n’a pas pu être enregistré sur ce poste."); }
  const set = loadHosts().find((h) => h.name === name)?.briefs?.set ?? "";
  return { host: name, path: real, shown: shownPath(real), set };
}
