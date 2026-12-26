// Le script de préparation d'un projet (T-169) : ce que les deux côtés partagent. Le poste calcule l'empreinte du
// dossier qu'il envoie (pour dire l'effet avant d'agir), l'hôte celle du dossier qu'il garde ; une seule formule.
// Le dossier lui-même, sa lecture et son jeu dans un exécuteur sont dans host/src/services/project/prepare-*.ts.
import { createHash } from "node:crypto";

// Le fichier d'entrée, à la racine du dossier : le seul que l'hôte lance, en root, par ce chemin fixe.
export const PREPARE_ENTRY = "prepare.sh";

// Les bornes d'un dossier, plus basses que celles d'un jeu de briefs : un script est petit. Un dossier hors bornes est
// refusé en entier, sans rien garder.
export const PREPARE_BOUNDS = { files: 200, fileBytes: 1_048_576, setBytes: 20_971_520, pathBytes: 400 };

// Un chemin du dossier : relatif, des segments de [A-Za-z0-9._-], aucun ne commence par un point (ni fichier caché, ni
// « . », ni « .. »), 400 octets au plus.
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
export function isPreparePath(s: unknown): s is string {
  if (typeof s !== "string" || s === "" || Buffer.byteLength(s, "utf8") > PREPARE_BOUNDS.pathBytes) return false;
  return s.split("/").every((x) => SEGMENT.test(x));
}

// L'empreinte d'un dossier : le sha256 des chemins triés et du hash de chaque contenu. Le même dossier donne la même
// empreinte, quels que soient les droits, les dates et l'ordre de l'archive.
export function prepareFingerprint(files: readonly { path: string; hash: string }[]): string {
  const h = createHash("sha256");
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) h.update(`${f.path}\0${f.hash}\n`);
  return h.digest("hex");
}

export const PREPARE_FINGERPRINT = /^[0-9a-f]{64}$/;

// L'état fermé d'un exécuteur (clé d'instance `user.forge.prepare`, posée par l'hôte seul) :
// - `prepared` : le script de cette empreinte a tourné jusqu'au bout ;
// - `failed` : il a échoué ou dépassé son délai : l'instance n'a ni jeton, ni consignes, ni clone ;
// - `redo` : le script a changé (ou l'exécuteur n'a jamais joué le script du projet) alors qu'il tenait une mission ou
//   était en pause : plus aucune attribution, refait dès qu'il est libre.
// `fingerprint` : celle que cet exécuteur a jouée (ou tenté) ; null d'un exécuteur d'avant le script.
export type PrepareState = "prepared" | "failed" | "redo";
// `why` (T-183, optionnel) : ce qui a marqué l'exécuteur quand ce n'est pas le script : `ordered` (`redo` : l'orchestrateur a demandé de
// le refaire, la raison étant qu'il perdait ses missions, pas l'empreinte) ou `lost` (`failed` : écarté pour l'humain après avoir perdu
// ses missions, jamais un échec du script). Absent : la marque est celle du script.
export const PREPARE_WHY = ["ordered", "lost"] as const;
export type PrepareWhy = (typeof PREPARE_WHY)[number];
export type PrepareMark = { state: PrepareState; fingerprint: string | null; at: string; seconds: number; why?: PrepareWhy };

export function parsePrepareMark(raw: string | undefined): PrepareMark | "unreadable" | null {
  if (raw === undefined || raw === "") return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if ((v.state !== "prepared" && v.state !== "failed" && v.state !== "redo") || typeof v.at !== "string" || typeof v.seconds !== "number" || !Number.isFinite(v.seconds)) return "unreadable";
    if (v.fingerprint !== null && !(typeof v.fingerprint === "string" && PREPARE_FINGERPRINT.test(v.fingerprint))) return "unreadable";
    if (v.why !== undefined && !(PREPARE_WHY as readonly unknown[]).includes(v.why)) return "unreadable";
    return { state: v.state, fingerprint: v.fingerprint, at: v.at, seconds: v.seconds, ...(v.why === undefined ? {} : { why: v.why as PrepareWhy }) };
  } catch {
    return "unreadable";
  }
}
