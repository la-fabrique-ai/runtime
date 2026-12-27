// Les fichiers (PDF, PNG, JPEG) qu'un dossier du Studio pose dans un jeu de briefs, à côté des briefs qui les citent :
// ce que l'hôte et l'orchestrateur en vérifient tous les deux, et le relevé de ceux que le runtime a écrits.
//
// Le Studio est une source du dehors : le type se lit dans les octets, jamais seulement dans le nom, et rien d'autre
// que ces trois types n'entre. Un fichier n'est ni décodé ni lu pour ce qu'il dit.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isBriefPath, writeAtomic } from "./brief-links.ts";
import { ConnectorError } from "./model.ts";

// La borne du Studio (4 Mio), et celle d'un morceau : la requête de l'API de l'hôte en porte 2 Mio, base64 compris.
export const BRIEF_FILE_MAX = 4 * 1024 * 1024;
export const BRIEF_FILE_PART = 1024 * 1024;

export type BriefFileType = "application/pdf" | "image/png" | "image/jpeg";

const SHA256 = /^[0-9a-f]{64}$/;
export const isSha256 = (v: unknown): v is string => typeof v === "string" && SHA256.test(v);

const SIGNATURES: readonly (readonly [BriefFileType, Buffer])[] = [
  ["application/pdf", Buffer.from("%PDF-", "latin1")],
  ["image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ["image/jpeg", Buffer.from([0xff, 0xd8, 0xff])],
];
const EXTENSIONS: Record<string, BriefFileType> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

// Le type que dit le nom, en minuscules seulement ; null pour tout autre nom.
function typeOfName(path: string): BriefFileType | null {
  const m = /[^/]\.([a-z]+)$/.exec(path);
  return m !== null && Object.hasOwn(EXTENSIONS, m[1]!) ? EXTENSIONS[m[1]!]! : null;
}

// Un chemin d'un jeu qui se termine par le nom d'un de ces trois types : donc jamais un `.md`, ni un script.
export function isBriefFilePath(s: unknown): s is string {
  return isBriefPath(s) && typeOfName(s) !== null;
}

// Pourquoi ces octets ne sont pas le fichier annoncé à ce chemin ; null quand ils le sont.
export function briefFileRefusal(path: string, bytes: Buffer, sha256: string): string | null {
  if (bytes.length === 0) return "it is empty";
  if (bytes.length > BRIEF_FILE_MAX) return `it is over ${BRIEF_FILE_MAX} bytes`;
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) return "its bytes do not have the announced sha256";
  const type = SIGNATURES.find(([, signature]) => bytes.subarray(0, signature.length).equals(signature))?.[0];
  if (type === undefined) return "its bytes are not a PDF, a PNG or a JPEG";
  return type === typeOfName(path) ? null : "its bytes are not of the type its name says";
}

// ------------------------------------------------------------------ ce que le runtime a écrit

// `.forge/studio-files/<jeu>.json` : chaque fichier que l'hôte a écrit pour le Studio, avec son empreinte d'alors. L'hôte
// seul l'écrit. Un fichier absent de ce relevé, ou qui n'a plus cette empreinte, n'est pas au runtime : ni remplacé ni retiré.
export const studioFilesPath = (store: string, set: string): string => join(store, ".forge", "studio-files", `${set}.json`);

export function readStudioFiles(store: string, set: string): Map<string, string> {
  const file = studioFilesPath(store, set);
  if (!existsSync(file)) return new Map();
  const damaged = () => new ConnectorError(`the list of the Studio's files of ${set} (.forge/studio-files/${set}.json) is damaged`);
  let v: { version?: unknown; files?: unknown };
  try {
    v = JSON.parse(readFileSync(file, "utf8")) ?? {};
  } catch {
    throw damaged();
  }
  if (v.version !== 1 || typeof v.files !== "object" || v.files === null || Array.isArray(v.files)) throw damaged();
  const entries = Object.entries(v.files);
  if (!entries.every(([path, hash]) => isBriefFilePath(path) && isSha256(hash))) throw damaged();
  return new Map(entries as [string, string][]);
}

export function writeStudioFiles(store: string, set: string, files: ReadonlyMap<string, string>): void {
  const file = studioFilesPath(store, set);
  mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, `${JSON.stringify({ version: 1, files: Object.fromEntries(files) }, null, 2)}\n`);
}
