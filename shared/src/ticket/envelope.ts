// L'en-tête d'un fichier Markdown, sous ses deux formes (spec
// docs/superpowers/specs/2026-12-25-studio-exchange-format-design.md).
//
// La nouvelle, l'enveloppe que le Studio et le runtime échangent : une ligne
// `---`, une ligne `clé: valeur` par variable, une ligne `---`, puis le corps à
// l'octet près. L'ancienne, celle des fichiers écrits avant : les lignes
// `clé: valeur` dès le premier octet, une ligne vide, puis le corps. On lit les
// deux, on n'écrit que la nouvelle. Écrit à la main : ce fichier est copié dans
// le contrôle, qui n'a pas de `node_modules`. Ce n'est pas du YAML.
//
// Les cas de conformité, partagés mot pour mot avec le Studio, sont dans
// docs/superpowers/specs/2026-12-25-studio-exchange-format-vectors.json.

import { stripHidden } from "../safe-text/title.ts";
import { columnsAccepted, columnsBytes, sameColumns, splitColumns } from "./studio-columns.ts";

export class EnvelopeError extends Error {}

export type Field = readonly [key: string, value: string];
export type Envelope = { fields: [string, string][]; body: string };

const OPEN = "---\n";
// L'ancienne forme : des clés en minuscules et tirets seulement.
const LEGACY_LINE = /^([a-z][a-z-]*): ([^\n]*)$|^([a-z][a-z-]*):$/;

// Une clé d'enveloppe : non vide, sans `:` ni saut de ligne, sans espace au bord.
const isKey = (key: string): boolean => key !== "" && !/[:\r\n]/.test(key) && !key.startsWith(" ") && !key.endsWith(" ");

/** Le texte est-il sous la nouvelle forme (il s'ouvre par une ligne `---`) ? */
export const isEnvelope = (text: string): boolean => text.startsWith(OPEN);

// Les lignes d'en-tête d'une enveloppe, jusqu'à la première ligne `---` fermante ;
// `end` : où commence le corps. null : pas de ligne fermante.
function headerLines(text: string): { lines: string[]; end: number } | null {
  const lines: string[] = [];
  let at = OPEN.length;
  for (;;) {
    const nl = text.indexOf("\n", at);
    const line = nl === -1 ? text.slice(at) : text.slice(at, nl);
    if (line === "---") return { lines, end: nl === -1 ? text.length : nl + 1 };
    // La dernière ligne, sans saut de ligne, n'est pas la fermante : il n'y en a pas.
    if (nl === -1) return null;
    lines.push(line);
    at = nl + 1;
  }
}

function pairOf(line: string, n: number): [string, string] {
  const bad = (): never => {
    // Le numéro, pas la ligne : elle peut être du texte libre, qui finirait dans un journal.
    throw new EnvelopeError(`header line ${n} is not "key: value"`);
  };
  if (line.includes("\r")) bad();
  const cut = line.indexOf(": ");
  const key = cut === -1 ? (line.endsWith(":") ? line.slice(0, -1) : bad()) : line.slice(0, cut);
  if (!isKey(key)) bad();
  return [key, cut === -1 ? "" : line.slice(cut + 2)];
}

function noRepeat(fields: readonly Field[]): void {
  const seen = new Set<string>();
  for (const [key] of fields) {
    if (seen.has(key)) throw new EnvelopeError(`header key repeated: ${key}`);
    seen.add(key);
  }
}

/** Lit une enveloppe `---` … `---` ; tout écart à la grammaire est une EnvelopeError. */
export function parseEnvelope(text: string): Envelope {
  if (!isEnvelope(text)) throw new EnvelopeError("the document does not start with a \"---\" line");
  const head = headerLines(text);
  if (head === null) throw new EnvelopeError("the header has no closing \"---\" line");
  const fields = head.lines.map((line, i) => pairOf(line, i + 1));
  noRepeat(fields);
  return { fields, body: text.slice(head.end) };
}

/** Écrit une enveloppe : `clé: valeur` dans l'ordre donné, une valeur vide comprise (`clé: `). */
export function formatEnvelope(fields: readonly Field[], body: string): string {
  noRepeat(fields);
  let out = OPEN;
  for (const [key, value] of fields) {
    if (!isKey(key)) throw new EnvelopeError(`invalid header key: ${JSON.stringify(key)}`);
    if (/[\r\n]/.test(value)) throw new EnvelopeError(`header value has a newline: ${key}`);
    out += `${key}: ${value}\n`;
  }
  return `${out}---\n${body}`;
}

/** Lit l'ancienne forme : l'en-tête dès le premier octet, jusqu'à la première ligne vide. */
export function parseLegacy(text: string): Envelope {
  const cut = text.indexOf("\n\n");
  const head = cut === -1 ? text : text.slice(0, cut);
  const fields: [string, string][] = [];
  if (head !== "") {
    for (const [i, line] of head.split("\n").entries()) {
      const m = LEGACY_LINE.exec(line);
      if (!m) throw new EnvelopeError(`header line ${i + 1} is not "key: value"`);
      fields.push([(m[1] ?? m[3])!, m[2] ?? ""]);
    }
  }
  noRepeat(fields);
  return { fields, body: cut === -1 ? "" : text.slice(cut + 2) };
}

/** Lit un fichier à en-tête, sous l'une ou l'autre forme. Une ancienne forme ne s'ouvre jamais par `---`. */
export function parseHeaderFile(text: string): Envelope & { form: "envelope" | "legacy" } {
  return isEnvelope(text) ? { ...parseEnvelope(text), form: "envelope" } : { ...parseLegacy(text), form: "legacy" };
}

// --- L'en-tête d'un brief tenu avec le Studio ---
//
// Un brief est lu par des agents : son en-tête ne porte que des lignes
// `studio-`, bornées et sans caractère caché, comme celui d'un ticket. Les
// bornes : une valeur tient en STUDIO_VALUE_BYTES octets (le chemin d'un
// document, `studio-path`, est la plus longue ; un chemin de brief en fait 400
// au plus, un titre du Studio 200 caractères), l'en-tête entier en
// STUDIO_HEADER_BYTES. Un document rangé dans une base du Studio porte ensuite
// ses colonnes, après `studio-properties-revision` : leurs noms sont libres,
// leurs bornes à part (studio-columns.ts).
export const STUDIO_KEY = /^studio-[a-z-]+$/;
export const STUDIO_VALUE_BYTES = 1024;
export const STUDIO_HEADER_BYTES = 8192;

const bytes = (s: string): number => Buffer.byteLength(s, "utf8");

/** Une ligne `studio-clé: valeur` (ou `studio-clé:`), par sa forme : une ligne de texte qui commence par « studio- » n'en est pas une. */
export function isStudioLine(line: string): boolean {
  const cut = line.indexOf(": ");
  return STUDIO_KEY.test(cut === -1 ? (line.endsWith(":") ? line.slice(0, -1) : "") : line.slice(0, cut));
}

/**
 * L'en-tête d'un brief tel qu'on accepte de l'écrire : une enveloppe qui se lit, au moins une ligne, chaque clé
 * `studio-…`, chaque valeur une ligne bornée sans caractère de contrôle ni caractère caché, l'en-tête entier borné ;
 * puis, après `studio-properties-revision` seulement, les colonnes d'une base, sous leurs propres bornes.
 * null sinon : ce n'est pas un en-tête du Studio, même si le texte s'ouvre par `---`.
 */
export function studioHeaderOf(text: string): Envelope | null {
  let read: Envelope;
  try {
    read = parseEnvelope(text);
  } catch {
    return null;
  }
  const { studio, columns } = splitColumns(read.fields);
  if (studio.length === 0 || bytes(text) - bytes(read.body) - columnsBytes(columns) > STUDIO_HEADER_BYTES || !columnsAccepted(columns)) return null;
  for (const [key, value] of studio) {
    if (!STUDIO_KEY.test(key) || bytes(value) > STUDIO_VALUE_BYTES || stripHidden(value) !== value || /[\u2028\u2029]/.test(value)) return null;
  }
  return read;
}

/** Ces deux fichiers portent-ils les mêmes colonnes ? Un fichier sans en-tête du Studio n'en porte aucune. */
export function sameColumnsIn(a: string, b: string): boolean {
  const columns = (text: string) => splitColumns(studioHeaderOf(text)?.fields ?? []).columns;
  return sameColumns(columns(a), columns(b));
}

// --- Le corps d'un brief, que son en-tête se lise ou non ---
//
// La lecture tolérante est celle du Studio (`specDocumentBody` et
// `damagedHeaderBody`, lib/exchange-format/spec-document.ts chez lui), pour que
// les deux côtés jugent un changement sur le même corps :
//
// 1. L'enveloppe se lit : avec une clé `studio-`, le corps est ce qui suit la
//    ligne fermante ; sans, tout le texte est le corps (l'en-tête de l'auteur).
// 2. Elle ne se lit pas. Une marque d'ordre d'octets en tête est ignorée, `\r\n`
//    finit une ligne, une barrière est une ligne `---` suivie au plus d'espaces
//    et de tabulations. La première ligne est une barrière, une autre la suit,
//    et entre elles il n'y a que des lignes d'en-tête (vides, `studio-`, ou de
//    forme `clé: valeur`) dont une ligne `studio-` au moins : le corps est ce
//    qui suit la seconde barrière.
// 3. Sinon, la première ligne est une barrière et des lignes `studio-` la
//    suivent : la barrière et cette suite de lignes sont retirées, le reste est
//    le corps (une barrière plus bas est alors un filet du texte).
// 4. Sinon tout le texte est le corps.
//
// Un seul écart, voulu : pour le Studio une ligne `studio-` est une ligne qui
// commence par « studio- » ; ici c'est une ligne de forme `studio-clé: valeur`
// (isStudioLine). Un texte écrit à la main, `---`, « studio-wide rollout »,
// `---`, reste ainsi tout entier un corps, et documentToSend fait que le Studio
// écrive ce même corps.
type Line = { text: string; next: number };
function lenientLines(text: string, from: number): Line[] {
  const lines: Line[] = [];
  for (let at = from; at < text.length;) {
    const nl = text.indexOf("\n", at);
    const raw = nl === -1 ? text.slice(at) : text.slice(at, nl);
    at = nl === -1 ? text.length : nl + 1;
    lines.push({ text: raw.endsWith("\r") ? raw.slice(0, -1) : raw, next: at });
  }
  return lines;
}
const isFence = (line: string): boolean => line.replace(/[ \t]+$/, "") === "---";

function readBody(text: string, studioKey: (key: string) => boolean, studioLine: (line: string) => boolean): string {
  try {
    const { fields, body } = parseEnvelope(text);
    return fields.some(([key]) => studioKey(key)) ? body : text;
  } catch { /* lecture tolérante */ }
  const lines = lenientLines(text, text.startsWith("\uFEFF") ? 1 : 0);
  if (lines.length === 0 || !isFence(lines[0]!.text)) return text;
  const closing = lines.findIndex((line, i) => i > 0 && isFence(line.text));
  if (closing !== -1) {
    const between = lines.slice(1, closing);
    const headerLike = (line: string): boolean => line.trim() === "" || studioLine(line) || /^[^:]+:( |$)/.test(line);
    // Une ligne de texte avant ce `---` : c'est un filet du texte, pas la fermante perdue.
    if (between.some((l) => studioLine(l.text)) && between.every((l) => headerLike(l.text))) return text.slice(lines[closing]!.next);
  }
  let last = 0;
  while (last + 1 < lines.length && studioLine(lines[last + 1]!.text)) last += 1;
  return last === 0 ? text : text.slice(lines[last]!.next);
}

/** Le corps d'un brief, que son en-tête se lise ou non. Ne refuse jamais : un en-tête effacé ou abîmé ne bloque rien. */
export const bodyOf = (text: string): string => readBody(text, (key) => STUDIO_KEY.test(key), isStudioLine);

/** Le corps que le Studio écrirait s'il recevait ce texte : sa lecture, à l'identique. */
export const studioReading = (text: string): string => readBody(text, (key) => key.startsWith("studio-"), (line) => line.startsWith("studio-"));

/**
 * Ce qu'on envoie au Studio pour qu'il écrive exactement `bodyOf(text)` : le fichier tel quel quand sa lecture donne
 * ce corps, sinon le corps sous un en-tête neuf, qu'il ignore à coup sûr (une enveloppe qui se lit, avec une clé `studio-`).
 */
export function documentToSend(text: string): string {
  const body = bodyOf(text);
  return studioReading(text) === body ? text : `---\nstudio-type: brief\n---\n${body}`;
}
