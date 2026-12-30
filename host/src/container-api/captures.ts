// T-181 : les captures qu'une QA dépose avec son dossier, gardées par l'hôte HORS DE GIT, sous des bornes qu'il vérifie lui-même.
//
// Une image vient d'un agent : une donnée hostile possible. L'hôte ne la décode pas en entier, ne la redimensionne pas, ne lit pas ses
// métadonnées pour agir ; il lit sa signature (PNG, JPEG), son poids et ses dimensions (l'en-tête seul), et la garde sous un nom
// qu'il tire lui-même au hasard. Rien de ce que l'agent écrit (un nom de fichier, une légende) n'est un chemin ni du Markdown :
// l'étiquette et la légende sont nettoyées et bornées, et ne servent jamais à nommer un fichier. L'hôte n'ouvre aucun chemin
// que l'agent donne : les octets arrivent dans la requête (base64), par le canal de `forge-team`, jamais par un montage.
//
// Où : `<données de l'API>/captures/<ticket>/` sur l'hôte, à côté du journal ; aucun device ne le monte, ni le contrôle ni
// l'orchestrateur ne le voient.
//   pending/<id>.<ext> et pending.json  les images reçues pendant la QA en cours, pas encore rendues au dossier ;
//   current/<id>.<ext> et index.json    le dossier du dernier tour (CaptureRecord, shared/src/container-api/qa-captures.ts) ;
//   finished-since                      posé la première fois que le balayage voit le ticket terminé ou annulé.
// Un tour neuf (`commitCaptures`) remplace `current` en entier. La lecture (sous-tâche suivante) passe par `readCaptures` et
// `readCaptureImage`, rien d'autre ne lit ces fichiers.
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAPTION_MAX, CAPTURES_MAX, MOCKUP_NAME, CAPTURES_TICKET_BYTES_MAX, CAPTURE_BYTES_MAX, CAPTURE_SIDE_MAX, CLIENT_REFUSALS, LABEL_MAX, NONE_NOTE_MAX, NONE_REASONS,
  type CaptureEntry, type CaptureFormat, type CaptureRecord, type CaptureRefusal, type ClientRefusal, type NoneReason,
} from "../../../shared/src/container-api/qa-captures.ts";
import { inspectImage, NOT_AN_IMAGE } from "../../../shared/src/container-api/image-header.ts";
import { isSubtaskId, isTicketId } from "../../../shared/src/ticket/model.ts";
import { apiDataDir } from "../services/config/paths.ts";

export const capturesRoot = (): string => join(apiDataDir(), "captures");

const ID = /^[0-9a-f]{24}$/;
const ERASED = "erased";
const EXT: Record<CaptureFormat, string> = { png: "png", jpeg: "jpg" };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------- les textes d'un agent, nettoyés

// Lettres, chiffres, espace et quelques signes : ni `[ ] ( ) < > ! @ # * _ \ \` | ~ &` ni `:` (le texte ne peut devenir ni un lien,
// ni une image, ni une mention, ni une référence), et `www.` (qu'un rendu lierait de lui-même) perd son point.
const KEEP = /[^\p{L}\p{N} .,;'’\-/+=%?"]/gu;
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // Un début de ligne qui ouvrirait une liste (`- x`, `1. x`) ou un titre (`===`) est retiré : la légende reste du texte.
  const t = v.replace(KEEP, " ").replace(/\bwww\./gi, "www ").replace(/\s+/g, " ").trim().replace(/^(?:[-+=.\/%?"'’,; ]|\d+[. ])+/, "");
  return [...t].slice(0, max).join("").trim();
}
const cleanLabel = (v: unknown): string => cleanText(v, LABEL_MAX) || "image";

// L'image : signature, poids, dimensions (l'en-tête seul) : `inspectImage`, dans shared/src/container-api/image-header.ts (le moteur de la console la relit).
export { inspectImage, NOT_AN_IMAGE, type Inspected } from "../../../shared/src/container-api/image-header.ts";

// ---------------------------------------------------------------- le disque

type Pending = { images: Record<string, { format: CaptureFormat; width: number; height: number; bytes: number }>; refused: CaptureRefusal[]; calls?: number };
// Les envois qu'un tour peut faire, refusés compris : un agent qui boucle sur `capture` n'écrit pas sans fin.
export const CAPTURE_CALLS_MAX = CAPTURES_MAX * 3;
const ticketDir = (root: string, ticket: string): string => {
  if (!isTicketId(ticket)) throw new Error("not a ticket id");
  return join(root, ticket);
};
const writeJson = (path: string, value: unknown): void => {
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
};
function readPending(dir: string): Pending {
  try {
    const p = JSON.parse(readFileSync(join(dir, "pending.json"), "utf8")) as Pending;
    if (isObj(p.images) && Array.isArray(p.refused)) return p;
  } catch { /* none yet */ }
  return { images: {}, refused: [] };
}

// Une image reçue pendant la QA. `fresh` : la première d'un envoi, qui repart d'un dossier d'attente vide (ce qu'une QA arrêtée a
// laissé ne compte pas). Rend l'identifiant que l'hôte a tiré, ou la raison du refus, et la garde dans les refus du dossier.
export type Stored = { ok: true; id: string } | { ok: false; reason: string };
export function storeCapture(root: string, ticket: string, input: { data: unknown; label: unknown; fresh: unknown }): Stored {
  const dir = ticketDir(root, ticket);
  const label = cleanLabel(input.label);
  if (input.fresh === true) rmSync(join(dir, "pending"), { recursive: true, force: true });
  const pending: Pending = input.fresh === true ? { images: {}, refused: [] } : readPending(dir);
  pending.calls = (pending.calls ?? 0) + 1;
  const refuse = (reason: string): Stored => {
    if (pending.refused.length < CAPTURES_MAX * 2) pending.refused.push({ label, reason });
    mkdirSync(join(dir, "pending"), { recursive: true, mode: 0o700 });
    writeJson(join(dir, "pending.json"), pending);
    return { ok: false, reason };
  };
  // Le poids se juge avant de décoder le base64 : une requête emballée ne fait pas allouer plus.
  if (pending.calls > CAPTURE_CALLS_MAX) return refuse(`more than ${CAPTURE_CALLS_MAX} images sent in a round`);
  if (typeof input.data !== "string" || input.data === "") return refuse("no image data was sent");
  if (input.data.length > Math.ceil((CAPTURE_BYTES_MAX * 4) / 3) + 8) return refuse(`heavier than ${CAPTURE_BYTES_MAX} bytes`);
  const bytes = Buffer.from(input.data, "base64");
  if (bytes.length > CAPTURE_BYTES_MAX) return refuse(`heavier than ${CAPTURE_BYTES_MAX} bytes`);
  const seen = inspectImage(bytes);
  if ("refused" in seen) return refuse(seen.refused);
  const kept = Object.values(pending.images);
  if (kept.length >= CAPTURES_MAX) return refuse(`more than ${CAPTURES_MAX} images in a folder`);
  if (kept.reduce((n, i) => n + i.bytes, 0) + bytes.length > CAPTURES_TICKET_BYTES_MAX) return refuse(`the images of a ticket weigh more than ${CAPTURES_TICKET_BYTES_MAX} bytes`);
  // Le nom est tiré ici : rien de ce que l'agent a écrit n'y entre.
  const id = randomBytes(12).toString("hex");
  mkdirSync(join(dir, "pending"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "pending", `${id}.${EXT[seen.format]}`), bytes, { mode: 0o600, flag: "wx" });
  pending.images[id] = { format: seen.format, width: seen.width, height: seen.height, bytes: bytes.length };
  writeJson(join(dir, "pending.json"), pending);
  return { ok: true, id };
}

// ---------------------------------------------------------------- le dossier du tour

const CLIENT_REASON: Record<ClientRefusal, string> = {
  "not-a-regular-file": "not sent: not a regular file (a link, a folder or a device is never followed)",
  "outside-the-folder": "not sent: not a plain file name in the folder of the captures file",
  unreadable: "not sent: the file could not be read",
  "too-heavy": `heavier than ${CAPTURE_BYTES_MAX} bytes`,
};

// Ce que `forge-team done` joint (`captures`), lu sans jamais échouer : un champ abîmé ne vaut pas un verdict refusé.
type Manifest = { items: { id: string; caption: string; subtask: string | null; mockup?: string }[]; refused: CaptureRefusal[]; none: { reason: NoneReason; note: string } | null };
// `mockups` : les noms de fichier des briefs du ticket (T-232) ; un nom de maquette qui n'y est pas, ou qui est un chemin, un lien ou
// un texte quelconque, est ignoré : la capture reste, sans maquette.
function readManifest(v: unknown, ticket: string, mockups: readonly string[]): Manifest {
  const out: Manifest = { items: [], refused: [], none: null };
  if (!isObj(v)) return out;
  if (Array.isArray(v.items)) {
    for (const x of v.items.slice(0, CAPTURES_MAX * 2)) {
      if (!isObj(x) || typeof x.id !== "string") continue;
      // La sous-tâche doit être de ce ticket ; autre chose devient « aucune sous-tâche ».
      const subtask = typeof x.subtask === "string" && isSubtaskId(x.subtask) && x.subtask.startsWith(`${ticket}.`) ? x.subtask : null;
      const mockup = typeof x.mockup === "string" && MOCKUP_NAME.test(x.mockup) && mockups.includes(x.mockup) ? x.mockup : undefined;
      out.items.push({ id: x.id, caption: cleanText(x.caption, CAPTION_MAX), subtask, ...(mockup === undefined ? {} : { mockup }) });
    }
  }
  if (Array.isArray(v.refused)) {
    for (const x of v.refused.slice(0, CAPTURES_MAX * 2)) {
      if (isObj(x) && (CLIENT_REFUSALS as readonly unknown[]).includes(x.reason)) out.refused.push({ label: cleanLabel(x.label), reason: CLIENT_REASON[x.reason as ClientRefusal] });
    }
  }
  if (isObj(v.none) && (NONE_REASONS as readonly unknown[]).includes(v.none.reason)) {
    out.none = { reason: v.none.reason as NoneReason, note: cleanText(v.none.note, NONE_NOTE_MAX) };
  }
  return out;
}

// T-232 : la QA dit « aucune interface » (`none.reason` `no-interface`, sans image) ; l'hôte ne l'accepte que si le diff ne touche aucun écran
// (`screenChanged` : vrai refuse ; faux ou null, un diff illisible, accepte).
export function declaresNoInterface(field: unknown): boolean {
  // Les images listées ne comptent pas : l'agent peut lister ce que l'hôte n'a jamais reçu ; « aucune interface » et des images se contredisent.
  return isObj(field) && isObj(field.none) && field.none.reason === "no-interface";
}
export const refusesNoInterface = (field: unknown, screenChanged: boolean | null): boolean => screenChanged === true && declaresNoInterface(field);

// Garde le dossier du tour que la QA rend : les images qu'elle nomme et que l'hôte a reçues, avec leur légende nettoyée ; les refus ;
// et, sans image, la raison. Le tour d'avant est remplacé en entier. Ne lève rien pour une raison de contenu.
// `extra` (T-232) : `mockups`, les noms de fichier des briefs du ticket ; `screenChanged`, la décision de l'hôte sur le diff (vrai : le ticket
// change un écran ; null : non lue). La marque « écran non regardé » vient de là et de la raison `no-tool` ou `failed`, rien d'autre.
export function commitCaptures(root: string, ticket: string, field: unknown, now: Date, extra: { mockups?: readonly string[]; screenChanged?: boolean | null } = {}): CaptureRecord {
  const dir = ticketDir(root, ticket);
  const pending = readPending(dir);
  const m = readManifest(field, ticket, extra.mockups ?? []);
  const refused: CaptureRefusal[] = [...pending.refused, ...m.refused];
  const next = join(dir, "current.new");
  rmSync(next, { recursive: true, force: true });
  mkdirSync(next, { recursive: true, mode: 0o700 });
  const captures: CaptureEntry[] = [];
  for (const item of m.items) {
    const got = ID.test(item.id) ? pending.images[item.id] : undefined;
    if (got === undefined || captures.some((c) => c.id === item.id)) {
      refused.push({ label: item.caption === "" ? "image" : item.caption.slice(0, LABEL_MAX), reason: "listed in the captures file but never received by the host" });
      continue;
    }
    renameSync(join(dir, "pending", `${item.id}.${EXT[got.format]}`), join(next, `${item.id}.${EXT[got.format]}`));
    captures.push({ id: item.id, format: got.format, caption: item.caption, subtask: item.subtask, bytes: got.bytes, width: got.width, height: got.height, ...(item.mockup === undefined ? {} : { mockup: item.mockup }) });
  }
  const previous = readCaptures(root, ticket);
  const record: CaptureRecord = {
    round: (previous?.round ?? 0) + 1, at: now.toISOString(), captures, refused,
    none: captures.length > 0 ? null : (m.none ?? { reason: "not-given", note: "" }),
  };
  // Décidée sur le dossier tel que l'hôte le garde, jamais sur les mots de l'agent : un ticket qui change un écran et dont aucune image n'est
  // gardée est « écran non regardé », quelle que soit la raison dite (no-tool, failed, not-given, ou un no-interface qui aurait passé).
  if (extra.screenChanged === true && captures.length === 0) record.screenUnseen = true;
  writeJson(join(next, "index.json"), record);
  rmSync(join(dir, "current"), { recursive: true, force: true });
  renameSync(next, join(dir, "current"));
  rmSync(join(dir, "pending"), { recursive: true, force: true });
  rmSync(join(dir, "pending.json"), { force: true });
  return record;
}

// ---------------------------------------------------------------- la lecture (la sous-tâche suivante)

export function readCaptures(root: string, ticket: string): CaptureRecord | null {
  try {
    const r = JSON.parse(readFileSync(join(ticketDir(root, ticket), "current", "index.json"), "utf8")) as CaptureRecord;
    return isObj(r) && Array.isArray(r.captures) ? r : null;
  } catch {
    return null;
  }
}

// Une image du dossier, par l'identifiant que l'hôte a tiré (jamais un chemin) ; null si elle n'y est pas.
export function readCaptureImage(root: string, ticket: string, id: string): { format: CaptureFormat; bytes: Buffer } | null {
  const got = lookCapture(root, ticket, id);
  return got.kind === "image" ? { format: got.entry.format, bytes: got.bytes } : null;
}

// T-181.2 : ce que la lecture d'UNE image trouve, dit en quatre issues fermées. `erased` : le ticket est terminé ou annulé et l'hôte a
// effacé ses images (le balayage laisse un fichier `erased`, jamais un chemin d'agent) ; `unknown` : aucune image de ce nom dans le
// dossier du dernier tour ; `too-large` : le fichier gardé pèse plus que la borne de la garde (il n'est alors pas lu).
export type CaptureLook =
  | { kind: "image"; entry: CaptureEntry; bytes: Buffer }
  | { kind: "unknown" } | { kind: "too-large" } | { kind: "erased" };
export function lookCapture(root: string, ticket: string, id: string): CaptureLook {
  if (!ID.test(id)) return { kind: "unknown" };
  const record = readCaptures(root, ticket);
  const entry = record?.captures.find((c) => c.id === id);
  if (entry === undefined) return { kind: existsSync(join(ticketDir(root, ticket), ERASED)) && record === null ? "erased" : "unknown" };
  const file = join(ticketDir(root, ticket), "current", `${id}.${EXT[entry.format]}`);
  try {
    const st = lstatSync(file);
    if (!st.isFile()) return { kind: "unknown" };
    if (st.size > CAPTURE_BYTES_MAX) return { kind: "too-large" };
    return { kind: "image", entry, bytes: readFileSync(file) };
  } catch {
    return { kind: "unknown" };
  }
}

// ---------------------------------------------------------------- l'effacement

// Les images d'un ticket terminé ou annulé s'effacent 7 jours après le premier balayage qui l'a vu ainsi ; un ticket qui rouvre
// perd sa marque. `finished` : les tickets que l'orchestrateur dit `done` ou `cancelled`. Rend ceux qui ont été effacés.
export const CAPTURES_KEEP_MS = 7 * 24 * 3_600_000;
export function sweepCaptures(root: string, finished: ReadonlySet<string>, now: Date, keepMs = CAPTURES_KEEP_MS): string[] {
  if (!existsSync(root)) return [];
  const erased: string[] = [];
  for (const name of readdirSync(root)) {
    if (!isTicketId(name)) continue;
    const dir = join(root, name);
    const mark = join(dir, "finished-since");
    if (!finished.has(name)) { rmSync(mark, { force: true }); rmSync(join(dir, ERASED), { force: true }); continue; }
    if (existsSync(join(dir, ERASED))) continue;
    if (!existsSync(mark)) { writeFileSync(mark, `${now.toISOString()}\n`, { mode: 0o600 }); continue; }
    const since = Date.parse(readFileSync(mark, "utf8").trim());
    if (Number.isNaN(since) || now.getTime() - since >= keepMs) {
      rmSync(dir, { recursive: true, force: true });
      // Une pierre : la lecture d'une image dit « effacée avec son ticket », pas « inconnue » (les images n'y sont plus).
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, ERASED), `${now.toISOString()}\n`, { mode: 0o600 });
      erased.push(name);
    }
  }
  return erased;
}
