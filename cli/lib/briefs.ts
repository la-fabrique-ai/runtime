// Le dossier des briefs sur l'hôte (spec des briefs, §6.1) : un sous-dossier
// par jeu de briefs, des fichiers et des dossiers seulement. forge ne lit
// jamais le contenu d'un brief, sinon pour le hacher ou le copier.
//
// À côté des jeux, forge garde ce qui est à lui sous `.forge/` (les liens des
// tickets, les changements, plans b et c), et dans chaque jeu `.forge/pilot.json` :
// les fichiers que le Pilote a écrits et que l'humain n'a pas encore rapportés.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ForgeError } from "./context.ts";
import { hostPath, realPath, within } from "./host-paths.ts";
import { mirrorsDir, workspacesDir } from "./paths.ts";
import { REPO_NAME, type ProjectConfig } from "./project-config.ts";

// Les bornes d'un jeu, refusées au dépôt.
export const BRIEF_BOUNDS = { files: 5000, fileBytes: 26_214_400, setBytes: 209_715_200, pathBytes: 400 };

// Les fichiers que le Pilote a écrits, dans le dossier d'un jeu.
export const PILOT_MARKS = ".forge/pilot.json";

const SEGMENT = /^[A-Za-z0-9._ -]+$/;

// Le nom d'un jeu : celui d'un dépôt (web, api-2).
export function isSetName(s: unknown): s is string {
  return typeof s === "string" && REPO_NAME.test(s);
}

// Un chemin dans un jeu : relatif, des segments de [A-Za-z0-9._ -], ni « . »
// ni « .. », jamais sous `.forge`, 400 octets au plus.
export function isBriefPath(s: unknown): s is string {
  if (typeof s !== "string" || s === "" || Buffer.byteLength(s, "utf8") > BRIEF_BOUNDS.pathBytes) return false;
  const segments = s.split("/");
  if (segments[0]!.startsWith(".forge")) return false;
  return segments.every((x) => SEGMENT.test(x) && x !== "." && x !== "..");
}

// Le dossier des briefs sur l'hôte, `~/` résolu, créé en 0700. Il ne se loge
// ni dans la base des tickets, ni dans les miroirs, ni dans les workspaces :
// il y serait monté ou réécrit avec eux.
export function briefsDir(p: ProjectConfig): string {
  const dir = realPath(hostPath(p.briefs.dir));
  const refuse = (why: string) =>
    new ForgeError(`project.briefs.dir (${p.briefs.dir}) ${why}: choose a folder of its own, such as ~/.local/share/agent-forge/briefs`);
  const inside: [string, string][] = [
    [hostPath(p.tickets.base), "the ticket base"], [mirrorsDir(), "forge's mirrors"], [workspacesDir(), "forge's workspaces"],
  ];
  for (const [d, what] of inside) {
    if (within(dir, realPath(d))) throw refuse(`lies inside ${what} (${d})`);
  }
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  return dir;
}

export function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Les fichiers d'un jeu, par chemin : jamais un lien (ni suivi ni listé),
// jamais `.forge`.
export function listSet(store: string, set: string): { path: string; bytes: number; hash: string }[] {
  const out: { path: string; bytes: number; hash: string }[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      if (rel === "" && name === ".forge") continue;
      const abs = join(dir, name);
      const path = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(abs, path);
      else if (st.isFile()) out.push({ path, bytes: st.size, hash: hashFile(abs) });
    }
  };
  walk(join(store, set), "");
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// Les marques du Pilote d'un jeu : chemin → hash quand il l'a écrit.
export function readPilotMarks(store: string, set: string): Record<string, string> {
  const file = join(store, set, PILOT_MARKS);
  if (!existsSync(file)) return {};
  const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
  const files = (v as { version?: unknown; files?: unknown })?.files;
  if ((v as { version?: unknown })?.version !== 1 || typeof files !== "object" || files === null || Array.isArray(files) ||
    !Object.entries(files).every(([k, h]) => isBriefPath(k) && typeof h === "string")) {
    throw new ForgeError(`${file} is damaged`);
  }
  return files as Record<string, string>;
}

// Écrites par un temporaire puis un rename : jamais à moitié.
export function writePilotMarks(store: string, set: string, files: Record<string, string>): void {
  const file = join(store, set, PILOT_MARKS);
  mkdirSync(join(store, set, ".forge"), { recursive: true });
  const tmp = `${file}.tmp-${randomUUID()}`;
  writeFileSync(tmp, `${JSON.stringify({ version: 1, files }, null, 2)}\n`, { flag: "wx" });
  try {
    renameSync(tmp, file);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {}
    throw e;
  }
}
