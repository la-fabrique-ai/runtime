// T-197 : les images des fichiers d'un brief, sur le poste de l'humain : ce que l'hôte a rendu de `brief.read` (champ `image`), gardé pour que l'écran
// le montre sans le redemander. Ce que l'hôte donne est lu comme une donnée : la signature, le poids annoncé et les dimensions de l'en-tête sont
// revérifiés ici (rien n'est décodé ni redimensionné), et l'image n'entre au cache qu'à ces conditions.
//
// Le fichier du cache porte une empreinte du contenu (sha-256, 32 premiers caractères hexadécimaux) et une extension tirée du format reconnu : jamais le nom du
// fichier du brief, ni un chemin, ni un texte de l'hôte. Il est écrit sous un dossier à part, à droits stricts, qu'un lien symbolique ne remplace pas. Mêmes bornes
// que les captures de la QA (48 fichiers, 32 Mio) : le plus ancien part le premier, un fichier relu est rafraîchi.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CAPTURES_MAX, CAPTURE_BYTES_MAX, type CaptureFormat } from "../../../../shared/src/container-api/qa-captures.ts";
import { inspectImage } from "../../../../shared/src/container-api/image-header.ts";

export const BRIEF_IMAGE_BOUNDS = { files: CAPTURES_MAX * 4, bytes: 32 * 1_048_576 } as const;
const EXT: Record<CaptureFormat, string> = { png: "png", jpeg: "jpg" };
const NAME = /^[0-9a-f]{32}\.(?:png|jpg)$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** What the host said of an image, as the engine reads it. */
export type ImageField = { format: string; width: number; height: number; data: string };
export type CheckedImage = { format: CaptureFormat; width: number; height: number; bytes: Buffer };

/**
 * The image of a `brief.read` answer, or null when it is not what was announced: strict base64, at most 1 MiB, the weight the answer's own `bytes` says, a PNG or JPEG
 * by its content, of the announced format and dimensions, at most 4096 px a side. A file that is not an image is never one here, whatever its name.
 */
export function checkImage(field: unknown, announcedBytes: number): CheckedImage | null {
  const f = field as Partial<ImageField> | null | undefined;
  if (typeof f !== "object" || f === null || typeof f.data !== "string" || typeof f.format !== "string" || !Number.isSafeInteger(f.width) || !Number.isSafeInteger(f.height)) return null;
  if (f.data.length > Math.ceil(CAPTURE_BYTES_MAX / 3) * 4 || !BASE64.test(f.data)) return null;
  const bytes = Buffer.from(f.data, "base64");
  if (bytes.length === 0 || bytes.length > CAPTURE_BYTES_MAX || bytes.length !== announcedBytes) return null;
  const seen = inspectImage(bytes);
  if ("refused" in seen || seen.format !== f.format || seen.width !== f.width || seen.height !== f.height) return null;
  return { format: seen.format, width: seen.width, height: seen.height, bytes };
}

type Held = { name: string; path: string; bytes: number; at: number };

export class BriefImageCache {
  readonly root: string;
  constructor(root: string) { this.root = root; }

  /** Keeps a checked image; returns its path, or null (the folder is suspect, the write failed). The oldest files go first when a bound is passed. */
  put(image: CheckedImage): string | null {
    const name = `${createHash("sha256").update(image.bytes).digest("hex").slice(0, 32)}.${EXT[image.format]}`;
    const path = join(this.root, name);
    try {
      mkdirSync(this.root, { recursive: true, mode: 0o700 });
      if (!lstatSync(this.root).isDirectory()) return null;
      if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) { const now = new Date(); utimesSync(path, now, now); } else {
        const tmp = join(this.root, `.${name}.${process.pid}.tmp`);
        rmSync(tmp, { force: true });
        writeFileSync(tmp, image.bytes, { mode: 0o600, flag: "wx" });
        renameSync(tmp, path);
      }
    } catch { return null; }
    this.evict(name);
    return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? path : null;
  }

  private held(): Held[] {
    let names: string[];
    try { names = readdirSync(this.root); } catch { return []; }
    const out: Held[] = [];
    for (const name of names) {
      if (!NAME.test(name)) continue;
      const path = join(this.root, name);
      try { const st = statSync(path); if (st.isFile()) out.push({ name, path, bytes: st.size, at: st.mtimeMs }); } catch { /* gone */ }
    }
    return out.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  }

  private evict(fresh: string): void {
    let left = this.held();
    let bytes = left.reduce((n, h) => n + h.bytes, 0);
    for (const h of left) {
      if (left.length <= BRIEF_IMAGE_BOUNDS.files && bytes <= BRIEF_IMAGE_BOUNDS.bytes) break;
      if (h.name === fresh) continue;
      rmSync(h.path, { force: true });
      bytes -= h.bytes;
      left = left.filter((x) => x !== h);
    }
  }
}
