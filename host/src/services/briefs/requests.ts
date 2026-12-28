// Les demandes « Créer les tickets » d'un brief (T-214) : un petit enregistrement de l'hôte, le seul lien d'une demande à son brief (la file du
// Pilote ne tient que des tickets, la file des lignes que du texte). Un fichier du dossier de données de l'API, borné : au plus
// REQUESTS_MAX enregistrements (le plus ancien cède), chacun {jeu, entrée, heure d'envoi, mot nettoyé, ligne, heure où la ligne a été tapée}.
// Rien d'un brief, d'un ticket ni de l'hôte n'y entre : le jeu et l'entrée sont revérifiés, le mot est celui de l'humain, nettoyé. Seul le code
// décide ; rien ici ne parle au Pilote.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiDataDir } from "../config/paths.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { BRIEF_REQUEST_NOTE_MAX } from "../../../../shared/src/workstation-api/brief-request.ts";

export const REQUESTS_MAX = 200;
// Un enregistrement qui n'est plus en file ne se garde pas au-delà : la carte d'un brief « sans ticket créé » revient après ce délai.
export const REQUEST_KEEP_MS = 24 * 3_600_000;
const FILE = "brief-requests.json";

export type BriefRequest = { set: string; entry: string; at: number; note: string; line: string; told?: number };

const path = (): string => join(apiDataDir(), FILE);

const valid = (v: unknown): v is BriefRequest => {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.set === "string" && isSetName(r.set) && typeof r.entry === "string" && isBriefPath(r.entry) && !r.entry.includes("/")
    && typeof r.at === "number" && Number.isFinite(r.at) && typeof r.note === "string" && [...r.note].length <= BRIEF_REQUEST_NOTE_MAX
    && typeof r.line === "string" && (r.told === undefined || (typeof r.told === "number" && Number.isFinite(r.told)));
};

// Illisible ou absent : aucune demande ; une ligne mal formée est ignorée.
export function readRequests(): BriefRequest[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(path(), "utf8"));
    return Array.isArray(raw) ? raw.filter(valid) : [];
  } catch {
    return [];
  }
}

function writeRequests(list: BriefRequest[]): void {
  mkdirSync(apiDataDir(), { recursive: true });
  const tmp = `${path()}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(list.slice(-REQUESTS_MAX))}\n`, { mode: 0o600 });
  renameSync(tmp, path());
}

export const findRequest = (set: string, entry: string): BriefRequest | undefined => readRequests().find((r) => r.set === set && r.entry === entry);

// Une demande par brief : l'enregistrement d'une demande finie est remplacé par la nouvelle.
export function addRequest(r: BriefRequest): void {
  writeRequests([...readRequests().filter((x) => !(x.set === r.set && x.entry === r.entry)), r]);
}

export function removeRequest(set: string, entry: string): void {
  const all = readRequests();
  const kept = all.filter((x) => !(x.set === set && x.entry === entry));
  if (kept.length !== all.length) writeRequests(kept);
}

// La ligne vient d'être tapée au Pilote : l'enregistrement le sait (l'hôte la retire de la file des lignes juste après). Sans enregistrement
// pour cette ligne (un avis qui n'est pas une demande), rien ne bouge.
export function markRequestTold(line: string, now: number): void {
  const all = readRequests();
  const at = all.findIndex((x) => x.line === line && x.told === undefined);
  if (at < 0) return;
  all[at] = { ...all[at]!, told: now };
  writeRequests(all);
}

// Les enregistrements qui ne se gardent plus : plus vieux que REQUEST_KEEP_MS, hors celui dont la ligne attend encore dans la file (`waiting`).
export function expiredRequests(all: readonly BriefRequest[], now: number, waiting: (line: string) => boolean): BriefRequest[] {
  return all.filter((r) => now - r.at > REQUEST_KEEP_MS && !waiting(r.line));
}
