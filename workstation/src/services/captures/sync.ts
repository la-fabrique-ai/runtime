// T-181.2 : de la liste des captures d'un dossier de QA (le champ `captures` de `ticket.read`) à des fichiers du cache du poste.
// Ce que l'hôte rend est lu comme une donnée : l'identifiant doit être celui demandé, le format un de ceux que la garde connaît, les
// octets en base64 strict, du poids annoncé et d'une signature de PNG ou de JPEG ; autre chose n'entre pas au cache. Aucune image
// n'est décodée, ni redimensionnée. Une image qui ne vient pas (l'hôte refuse, le délai est passé) n'arrête rien : elle est comptée.
import { CAPTURE_BYTES_MAX, type CaptureFormat } from "../../../../shared/src/container-api/qa-captures.ts";
import { capturesField, CAPTURE_ID } from "../../../../shared/src/workstation-api/captures.ts";
import type { CapturesCache } from "./cache.ts";
import { isCaptureFormat } from "./cache.ts";

export type CapturesField = ReturnType<typeof capturesField.parse>;
/** Le champ `captures` d'une lecture, lu : absent (un hôte d'avant), null (aucun tour n'en a gardé), illisible, ou sa forme. */
export type CapturesRead = { state: "absent" } | { state: "null" } | { state: "unreadable" } | { state: "field"; field: CapturesField };

export function readCapturesField(v: unknown): CapturesRead {
  if (v === undefined) return { state: "absent" };
  if (v === null) return { state: "null" };
  const parsed = capturesField.safeParse(v);
  return parsed.success ? { state: "field", field: parsed.data } : { state: "unreadable" };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const signatureOf = (b: Buffer): CaptureFormat | null =>
  b.length >= 8 && b.subarray(0, 8).equals(PNG) ? "png" : b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpeg" : null;

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** L'image d'une réponse de `capture.read`, ou null quand elle n'est pas ce qui a été demandé et annoncé. */
export function decodeCapture(result: { id: string; format: string; bytes: number; data: string }, wanted: string): { format: CaptureFormat; bytes: Buffer } | null {
  if (result.id !== wanted || !isCaptureFormat(result.format) || result.data.length > Math.ceil(CAPTURE_BYTES_MAX / 3) * 4 || !BASE64.test(result.data)) return null;
  const bytes = Buffer.from(result.data, "base64");
  if (bytes.length !== result.bytes || bytes.length === 0 || bytes.length > CAPTURE_BYTES_MAX || signatureOf(bytes) !== result.format) return null;
  return { format: result.format, bytes };
}

export type SyncedCapture = {
  id: string; format: string; caption: string; subtask: string | null; bytes: number; width: number; height: number;
  /** Le fichier du cache, ou null : l'image n'est pas (encore) là. */
  path: string | null;
};
export type Synced = { items: SyncedCapture[]; missing: number };

/**
 * Met au cache les images du dossier qui n'y sont pas, une à une (jamais plus que `budgetMs` en tout : ce qui reste vient à la lecture
 * suivante), et n'y garde que celles du dossier. `fetchImage` rend l'image d'un identifiant ou lève : un échec ne se propage pas.
 */
export async function syncCaptures(opts: {
  cache: CapturesCache; ticket: string; field: CapturesField;
  fetchImage: (id: string) => Promise<{ format: CaptureFormat; bytes: Buffer }>;
  budgetMs?: number; now?: () => number;
}): Promise<Synced> {
  const now = opts.now ?? Date.now;
  const until = now() + (opts.budgetMs ?? 20_000);
  const entries = opts.field.items.filter((i) => CAPTURE_ID.test(i.id));
  opts.cache.keep(opts.ticket, new Set(entries.map((i) => i.id)));
  const items: SyncedCapture[] = [];
  let missing = 0;
  for (const e of entries) {
    let path = opts.cache.pathOf(opts.ticket, e.id, e.format);
    if (path === null && now() < until) {
      try {
        const got = await opts.fetchImage(e.id);
        // The image is of the format the list announced: another one would be kept under a name the list never looks for.
        path = got.format === e.format ? opts.cache.put(opts.ticket, e.id, got.format, got.bytes) : null;
      } catch { path = null; }
    }
    if (path === null) missing += 1;
    items.push({ id: e.id, format: e.format, caption: e.caption, subtask: e.subtask, bytes: e.bytes, width: e.width, height: e.height, path });
  }
  return { items, missing };
}
