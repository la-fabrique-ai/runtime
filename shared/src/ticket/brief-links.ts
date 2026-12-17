// Le dossier des briefs vu de l'orchestrateur (spec des briefs, §6.1, §6.3) :
// les règles d'un jeu et d'un chemin, les marques du Pilote, et les liens d'un
// ticket vers les fichiers de brief dont il vient. Écrit ici, et non dans
// host/src/services/briefs/store.ts, parce que l'orchestrateur n'importe que node:* et ses
// dossiers ; l'hôte l'importe d'ici (host/src/services/briefs/store.ts le réexporte).
//
// Un lien : `<jeu>/<chemin dans le jeu>`, et le hash du fichier quand le ticket
// l'a lu ; null : le fichier a quitté le dossier des briefs. forge ne lit
// jamais un brief, sinon pour le hacher.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConnectorError, isTicketId } from "./model.ts";

// `version` : le numéro que l'hôte donnait au brief du fichier quand le lien a pris ce hash (T-41) ; absent d'un lien
// posé avant les numéros.
export type BriefLink = { path: string; hash: string | null; version?: number };

// Le nom d'un jeu : celui d'un dépôt (REPO_NAME de project-config.ts).
const SET_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const SEGMENT = /^[A-Za-z0-9._ -]+$/;
export const BRIEF_PATH_BYTES = 400;

export function isSetName(s: unknown): s is string {
  return typeof s === "string" && SET_NAME.test(s);
}

// Un chemin dans un jeu : relatif, des segments de [A-Za-z0-9._ -], ni « . »
// ni « .. », jamais sous `.forge`, 400 octets au plus.
export function isBriefPath(s: unknown): s is string {
  if (typeof s !== "string" || s === "" || Buffer.byteLength(s, "utf8") > BRIEF_PATH_BYTES) return false;
  const segments = s.split("/");
  if (segments[0]!.startsWith(".forge")) return false;
  return segments.every((x) => SEGMENT.test(x) && x !== "." && x !== "..");
}

// `<jeu>/<chemin>`, le jeu et le chemin chacun valide ; null sinon.
export function splitStorePath(p: unknown): { set: string; path: string } | null {
  if (typeof p !== "string") return null;
  const cut = p.indexOf("/");
  if (cut === -1) return null;
  const set = p.slice(0, cut);
  const path = p.slice(cut + 1);
  return isSetName(set) && isBriefPath(path) ? { set, path } : null;
}

// Écrit par un temporaire du même dossier puis un rename : jamais à moitié.
export function writeAtomic(file: string, data: string | Buffer): void {
  const tmp = `${file}.tmp-${randomUUID()}`;
  writeFileSync(tmp, data, { flag: "wx" });
  try {
    renameSync(tmp, file);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {}
    throw e;
  }
}

// Le SHA-256 d'un fichier ordinaire du dossier des briefs ; null pour un
// chemin invalide, un dossier, ou un lien symbolique n'importe où sur le
// chemin (aucun n'est suivi).
export function hashBrief(store: string, storePath: string): string | null {
  const f = briefFile(store, storePath);
  return f === null ? null : createHash("sha256").update(readFileSync(f.file)).digest("hex");
}

// Le fichier d'un chemin du dossier des briefs et sa taille, sans le lire ;
// null comme pour hashBrief.
export function briefFile(store: string, storePath: string): { file: string; bytes: number } | null {
  const p = splitStorePath(storePath);
  if (p === null) return null;
  let at = store;
  const parts = [p.set, ...p.path.split("/")];
  let bytes = 0;
  for (const [i, name] of parts.entries()) {
    at = join(at, name);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (st === undefined) return null;
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) return null;
    bytes = st.size;
  }
  return { file: at, bytes };
}

// Les fichiers d'un jeu et leur taille, sans suivre de lien ni compter `.forge`.
export function setTotals(store: string, set: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const walk = (dir: string, top: boolean) => {
    for (const name of readdirSync(dir)) {
      if (top && name === ".forge") continue;
      const st = lstatSync(join(dir, name));
      if (st.isDirectory()) walk(join(dir, name), false);
      else if (st.isFile()) {
        files += 1;
        bytes += st.size;
      }
    }
  };
  if (existsSync(join(store, set))) walk(join(store, set), true);
  return { files, bytes };
}

// ------------------------------------------------------------------ les liens

const linksDir = (store: string) => join(store, ".forge", "links");
export const linksPath = (store: string, ticket: string): string => join(linksDir(store), `${ticket}.json`);

// Un fichier de liens abîmé est un refus qui nomme le fichier dans le dossier
// des briefs, jamais un chemin de l'hôte : le message va jusqu'au Pilote.
export function readLinks(store: string, ticket: string): BriefLink[] {
  const file = linksPath(store, ticket);
  if (!existsSync(file)) return [];
  const damaged = () => new ConnectorError(`the brief links of ${ticket} (.forge/links/${ticket}.json) are damaged`);
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw damaged();
  }
  const links = (v as { version?: unknown; links?: unknown })?.links;
  if ((v as { version?: unknown })?.version !== 1 || !Array.isArray(links) ||
    !links.every((l) => splitStorePath((l as BriefLink)?.path) !== null && ((l as BriefLink).hash === null || typeof (l as BriefLink).hash === "string") &&
      ((l as BriefLink).version === undefined || (Number.isSafeInteger((l as BriefLink).version) && (l as BriefLink).version! >= 0)))) {
    throw damaged();
  }
  return (links as BriefLink[]).map((l) => (l.version === undefined ? { path: l.path, hash: l.hash } : { path: l.path, hash: l.hash, version: l.version }));
}

export function writeLinks(store: string, ticket: string, links: BriefLink[]): void {
  if (!isTicketId(ticket)) throw new Error(`not a ticket id: ${ticket}`);
  mkdirSync(linksDir(store), { recursive: true });
  writeAtomic(linksPath(store, ticket), `${JSON.stringify({ version: 1, links }, null, 2)}\n`);
}

// Les tickets dont les liens tiennent ce chemin, par id.
export function ticketsOf(store: string, storePath: string): string[] {
  if (!existsSync(linksDir(store))) return [];
  return readdirSync(linksDir(store))
    .map((n) => /^(.+)\.json$/.exec(n)?.[1])
    .filter((t): t is string => t !== undefined && isTicketId(t))
    .filter((t) => readLinks(store, t).some((l) => l.path === storePath))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

// ------------------------------------------------------------------ les marques du Pilote

// Les fichiers que le Pilote a écrits et que l'humain n'a pas encore rapportés,
// chacun avec son hash quand il l'a écrit : un fichier par jeu, hors du dossier
// du jeu (`.forge/pilot/<jeu>.json`), qu'un dépôt échange sans jamais y toucher.
export const pilotMarksPath = (store: string, set: string): string => join(store, ".forge", "pilot", `${set}.json`);

export function readPilotMarks(store: string, set: string): Record<string, string> {
  const file = pilotMarksPath(store, set);
  if (!existsSync(file)) return {};
  const damaged = () => new ConnectorError(`the Pilot's marks of ${set} (.forge/pilot/${set}.json) are damaged`);
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw damaged();
  }
  const files = (v as { files?: unknown })?.files;
  if ((v as { version?: unknown })?.version !== 1 || typeof files !== "object" || files === null || Array.isArray(files) ||
    !Object.entries(files).every(([k, h]) => isBriefPath(k) && typeof h === "string")) {
    throw damaged();
  }
  return { ...(files as Record<string, string>) };
}

export function writePilotMarks(store: string, set: string, files: Record<string, string>): void {
  mkdirSync(join(store, ".forge", "pilot"), { recursive: true });
  writeAtomic(pilotMarksPath(store, set), `${JSON.stringify({ version: 1, files }, null, 2)}\n`);
}
