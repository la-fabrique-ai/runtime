// Les colonnes d'une base du Studio, reflétées dans l'en-tête d'un brief (plan
// docs/superpowers/plans/2026-12-27-studio-base-columns.md).
//
// Avec `format=document-properties`, le Studio écrit après ses lignes `studio-`
// la ligne `studio-properties-revision`, puis une ligne par colonne, sous le nom
// que l'humain lui a donné. Ce sont les seules lignes d'un en-tête sans préfixe
// `studio-`, et personne ne les relit : une valeur peut donc être coupée ou
// nettoyée en écrivant le fichier, jamais le corps. Ce fichier est copié dans le
// contrôle, sans `node_modules`.
import { stripHidden } from "../safe-text/title.ts";
import type { Field } from "./envelope.ts";

// La ligne après laquelle viennent les colonnes, et elles seules.
export const COLUMNS_MARK = "studio-properties-revision";
// Un texte du Studio fait 2 000 caractères au plus, 6 000 octets en UTF-8 : il tient entier.
export const COLUMN_VALUE_BYTES = 6_144;
// Toutes les lignes de colonnes d'un fichier.
export const COLUMNS_BYTES = 65_536;
// Trop de colonnes longues : la borne d'une valeur descend, la même pour toutes, jusqu'à ce que l'ensemble tienne.
const VALUE_STEPS = [COLUMN_VALUE_BYTES, 1_024, 256, 64, 3];
const CUT = "…";

const bytes = (s: string): number => Buffer.byteLength(s, "utf8");
const lineBytes = ([key, value]: Field): number => bytes(key) + bytes(value) + 3;
const total = (fields: readonly Field[]): number => fields.reduce((n, f) => n + lineBytes(f), 0);
const clean = (s: string): string => stripHidden(s.replace(/[\t\u2028\u2029]/g, " "));

/** Les lignes `studio-` d'un en-tête, puis ses colonnes : ce qui suit `studio-properties-revision` ; sans cette ligne, aucune. */
export function splitColumns(fields: readonly Field[]): { studio: Field[]; columns: Field[] } {
  const at = fields.findIndex(([key]) => key === COLUMNS_MARK);
  return at === -1 ? { studio: [...fields], columns: [] } : { studio: fields.slice(0, at + 1), columns: fields.slice(at + 1) };
}

/** Le nom d'une colonne tel que forge le montre, dans l'en-tête et les messages : sans caractère invisible. */
export const shownName = (name: string): string => clean(name).trim();

const isColumnName = (key: string): boolean =>
  key !== "" && key.trim() === key && !/[:\r\n]/.test(key) && !key.startsWith("studio-") && clean(key) === key;

/** Les octets des lignes de colonnes. */
export const columnsBytes = (columns: readonly Field[]): number => total(columns);

/** Ces colonnes sont-elles telles que cleanColumns les écrit : nommées, bornées, sans caractère caché ? */
export const columnsAccepted = (columns: readonly Field[]): boolean =>
  total(columns) <= COLUMNS_BYTES && columns.every(([key, value]) => isColumnName(key) && bytes(value) <= COLUMN_VALUE_BYTES && clean(value) === value);

export const sameColumns = (a: readonly Field[], b: readonly Field[]): boolean =>
  a.length === b.length && a.every(([key, value], i) => key === b[i]![0] && value === b[i]![1]);

function cut(value: string, max: number): string {
  if (bytes(value) <= max) return value;
  let out = "";
  let size = bytes(CUT);
  for (const char of value) {
    size += bytes(char);
    if (size > max) break;
    out += char;
  }
  return out + CUT;
}

/**
 * Les colonnes telles que le fichier les porte : sans caractère caché, chaque valeur coupée à sa borne (elle finit
 * alors par « … »), l'ensemble borné. Une colonne dont le nom nettoyé n'est pas une clé, ou en répète une, est omise.
 */
export function cleanColumns(columns: readonly Field[]): Field[] {
  const named: Field[] = [];
  const seen = new Set<string>();
  for (const [key, value] of columns) {
    const name = shownName(key);
    if (!isColumnName(name) || seen.has(name)) continue;
    seen.add(name);
    named.push([name, clean(value)]);
  }
  let fields = named;
  for (const step of VALUE_STEPS) {
    fields = named.map(([key, value]) => [key, cut(value, step)]);
    if (total(fields) <= COLUMNS_BYTES) return fields;
  }
  let size = 0;
  return fields.filter((f) => (size += lineBytes(f)) <= COLUMNS_BYTES);
}

// --- Les valeurs qu'un humain écrit ---

// La borne du Studio (200 colonnes par écriture), et celle d'un texte des canaux de forge.
export const COLUMN_VALUES_MAX = 200;
export const COLUMN_VALUES_BYTES = 65_536;

/** Ce qui manque à des valeurs à écrire (un objet JSON, une clé par nom de colonne) ; null quand elles peuvent partir. Leur sens, le Studio le juge. */
export function columnValuesProblem(values: unknown): string | null {
  if (typeof values !== "object" || values === null || Array.isArray(values)) return "the values must be a JSON object, one key per column name";
  const names = Object.keys(values);
  if (names.length === 0 || names.length > COLUMN_VALUES_MAX) return `the values must name 1 to ${COLUMN_VALUES_MAX} columns`;
  // Le Studio laisse tomber cette clé sans le dire.
  if (names.includes("__proto__")) return "a column named __proto__ cannot be written";
  if (bytes(JSON.stringify(values)) > COLUMN_VALUES_BYTES) return `the values are longer than ${COLUMN_VALUES_BYTES} bytes`;
  return null;
}
