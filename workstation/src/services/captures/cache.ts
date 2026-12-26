// T-181.2 : le cache des captures d'une QA, sur le poste de l'humain : ce que le moteur de la console (et, plus tard, `forge fetch`)
// a reçu de l'hôte par `capture.read`, gardé pour que l'écran le montre sans le redemander à chaque lecture.
//
// Ce cache n'écrit que dans son dossier, `<racine>/<ticket>/<id>.<png|jpg>`, et ce qui entre dans un nom de fichier est vérifié :
// le ticket (isTicketId), l'identifiant (la forme fermée de l'hôte : 24 caractères hexadécimaux) et l'extension (tirée du format
// connu, jamais d'un texte). Une légende, un nom d'agent ou un chemin n'y entre jamais. Un lien symbolique à la place d'un dossier
// du cache est refusé. Il est borné en nombre et en poids (un ticket garde au plus un dossier de la QA ; le tout, quelques tickets),
// et ce qui dépasse s'efface en commençant par le plus ancien. Il s'efface avec son ticket (`forget`, `prune`).
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CAPTURES_MAX, CAPTURE_BYTES_MAX, CAPTURE_FORMATS, type CaptureFormat } from "../../../../shared/src/container-api/qa-captures.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { CAPTURE_ID } from "../../../../shared/src/workstation-api/captures.ts";

export type CacheBounds = { perTicket: number; files: number; bytes: number };
// Un dossier de la QA est de 12 images au plus et de 8 Mio ; le cache en garde quatre tickets au plus, sans dépasser 32 Mio.
export const CACHE_BOUNDS: CacheBounds = { perTicket: CAPTURES_MAX, files: CAPTURES_MAX * 4, bytes: 32 * 1_048_576 };

const EXT: Record<CaptureFormat, string> = { png: "png", jpeg: "jpg" };
export const isCaptureFormat = (f: unknown): f is CaptureFormat => (CAPTURE_FORMATS as readonly unknown[]).includes(f);

type Held = { ticket: string; name: string; path: string; bytes: number; at: number };

export class CapturesCache {
  readonly root: string;
  readonly bounds: CacheBounds;
  constructor(root: string, bounds: CacheBounds = CACHE_BOUNDS) {
    this.root = root;
    this.bounds = bounds;
  }

  // Le nom d'un fichier du cache, ou null quand ce qui le compose n'a pas la forme permise.
  private file(ticket: string, id: string, format: unknown): { dir: string; path: string; name: string } | null {
    if (!isTicketId(ticket) || !CAPTURE_ID.test(id) || !isCaptureFormat(format)) return null;
    const dir = join(this.root, ticket);
    const name = `${id}.${EXT[format]}`;
    return { dir, path: join(dir, name), name };
  }

  /** Le chemin de l'image gardée, ou null (absente, ou autre chose qu'un fichier ordinaire). */
  pathOf(ticket: string, id: string, format: unknown): string | null {
    const f = this.file(ticket, id, format);
    if (f === null) return null;
    try {
      return lstatSync(f.path).isFile() ? f.path : null;
    } catch {
      return null;
    }
  }

  /** Garde une image reçue ; rend son chemin, ou null (nom refusé, image trop lourde, dossier suspect). Évince au besoin les plus anciennes. */
  put(ticket: string, id: string, format: unknown, bytes: Buffer): string | null {
    const f = this.file(ticket, id, format);
    if (f === null || bytes.length === 0 || bytes.length > CAPTURE_BYTES_MAX || bytes.length > this.bounds.bytes) return null;
    try {
      mkdirSync(this.root, { recursive: true, mode: 0o700 });
      if (lstatSync(this.root).isSymbolicLink()) return null;
      mkdirSync(f.dir, { recursive: true, mode: 0o700 });
      if (!lstatSync(f.dir).isDirectory()) return null;
      const tmp = join(f.dir, `.${id}.${process.pid}.tmp`);
      rmSync(tmp, { force: true });
      writeFileSync(tmp, bytes, { mode: 0o600, flag: "wx" });
      renameSync(tmp, f.path);
    } catch {
      return null;
    }
    this.evict(ticket, f.name);
    return this.pathOf(ticket, id, format);
  }

  /** Ne garde de ce ticket que les images nommées (un nouveau tour de la QA remplace le tour d'avant). */
  keep(ticket: string, kept: ReadonlySet<string>): void {
    if (!isTicketId(ticket)) return;
    for (const h of this.held().filter((x) => x.ticket === ticket)) {
      if (!kept.has(h.name.slice(0, h.name.lastIndexOf(".")))) rmSync(h.path, { force: true });
    }
  }

  /** Efface tout ce que le cache garde de ce ticket (terminé ou annulé). */
  forget(ticket: string): void {
    if (!isTicketId(ticket)) return;
    rmSync(join(this.root, ticket), { recursive: true, force: true });
  }

  /** Efface ce que le cache garde des tickets qui ne sont plus dans `live` (les tickets en cours que l'hôte donne). */
  prune(live: ReadonlySet<string>): void {
    let names: string[];
    try { names = readdirSync(this.root); } catch { return; }
    for (const name of names) if (isTicketId(name) && !live.has(name)) this.forget(name);
  }

  // Les fichiers gardés, du plus ancien au plus récent ; ce qui n'a pas la forme d'une image gardée n'est pas compté ni touché.
  private held(): Held[] {
    const out: Held[] = [];
    let tickets: string[];
    try { tickets = readdirSync(this.root); } catch { return out; }
    for (const ticket of tickets) {
      if (!isTicketId(ticket)) continue;
      let names: string[];
      try { names = readdirSync(join(this.root, ticket)); } catch { continue; }
      for (const name of names) {
        if (!/^[0-9a-f]{24}\.(?:png|jpg)$/.test(name)) continue;
        const path = join(this.root, ticket, name);
        try {
          const st = statSync(path);
          if (st.isFile()) out.push({ ticket, name, path, bytes: st.size, at: st.mtimeMs });
        } catch { /* parti entre-temps */ }
      }
    }
    return out.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  }

  // Les bornes : par ticket, puis en tout ; le fichier qui vient d'entrer est le dernier à partir.
  private evict(ticket: string, fresh: string): void {
    const drop = (h: Held) => rmSync(h.path, { force: true });
    const all = this.held();
    const mine = all.filter((h) => h.ticket === ticket && h.name !== fresh);
    for (const h of mine.slice(0, Math.max(0, mine.length + 1 - this.bounds.perTicket))) drop(h);
    let left = this.held();
    let bytes = left.reduce((n, h) => n + h.bytes, 0);
    for (const h of left) {
      if (left.length <= this.bounds.files && bytes <= this.bounds.bytes) break;
      if (h.ticket === ticket && h.name === fresh) continue;
      drop(h);
      bytes -= h.bytes;
      left = left.filter((x) => x !== h);
    }
  }
}
