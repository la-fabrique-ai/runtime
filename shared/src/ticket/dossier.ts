// Le dossier de la QA (T-147) gardé dans le ticket : une note `[forge dossier] <évènement>` de l'orchestrateur, écrite à
// l'acceptation d'un ok, dont le corps est le JSON des pièces. Rien de neuf dans le connecteur : un adaptateur qui ne sait
// rien de cela la garde comme une note. Le dernier dossier vaut, sauf si un ko l'a suivi (il parlerait d'un autre état).
import { DELIVERY_KINDS, DOSSIER_ORDER, type DeliveryNote, type HumanTest, type QaDossier } from "../container-api/qa-dossier.ts";
import type { Comment } from "./model.ts";
import { REPORT_AUTHOR } from "./review.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

const DOSSIER_MARK = /^\[forge dossier\] (\d+)$/;
const KO_LINE = /^\[forge qa\] ko event /;

export const hasDossier = (d: QaDossier): boolean =>
  d.summary !== undefined || d.deliveryNotes !== undefined || d.humanTests !== undefined || d.frameGap !== undefined;

// T-148 : le commit où chaque pièce a été écrite (« written »), que l'orchestrateur garde d'une QA à l'autre quand une QA du delta
// ne change pas la pièce. Optionnel : un dossier d'avant n'en a pas, et un lecteur d'avant l'ignore.
export type DossierPiece = (typeof DOSSIER_ORDER)[number];
export type DossierWritten = Partial<Record<DossierPiece, string>>;

export const dossierNote = (event: number | string, d: QaDossier, written?: DossierWritten): string =>
  `[forge dossier] ${event}\n\n${JSON.stringify({ summary: d.summary, deliveryNotes: d.deliveryNotes, humanTests: d.humanTests, frameGap: d.frameGap, ...(written === undefined ? {} : { written }) }, null, 2)}`;

// Les commits d'une note : un mot de la liste des pièces, un commit complet ; autre chose est ignoré (le doute : pas de commit).
function parseWritten(json: string): DossierWritten {
  try {
    const w = (JSON.parse(json) as { written?: unknown }).written;
    if (typeof w !== "object" || w === null || Array.isArray(w)) return {};
    const out: DossierWritten = {};
    for (const k of DOSSIER_ORDER) { const x = (w as Record<string, unknown>)[k]; if (typeof x === "string" && /^[0-9a-f]{40}$/.test(x)) out[k] = x; }
    return out;
  } catch { return {}; }
}

// Le dernier dossier écrit, un ko qui l'a suivi compris (T-148 : après un refus et un correctif, la QA du delta refait les seules
// pièces que le delta touche, et garde les autres de ce dossier avec leur commit), et les commits où ses pièces ont été écrites.
export function previousDossier(comments: Comment[]): { dossier: QaDossier; written: DossierWritten } | null {
  let found: { dossier: QaDossier; written: DossierWritten } | null = null;
  for (const c of comments) {
    if (c.author !== REPORT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    if (!DOSSIER_MARK.test(lines[0] ?? "")) continue;
    const body = lines.slice(1).join("\n");
    const d = parse(body);
    if (d !== null) found = { dossier: d, written: parseWritten(body) };
  }
  return found;
}

// Une note abîmée (éditée à la main) n'est pas un dossier : rien, jamais une pièce devinée.
function parse(json: string): QaDossier | null {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return null; }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: QaDossier = {};
  if (o.summary !== undefined) { if (typeof o.summary !== "string") return null; out.summary = o.summary; }
  if (o.frameGap !== undefined) { if (typeof o.frameGap !== "string") return null; out.frameGap = o.frameGap; }
  if (o.deliveryNotes !== undefined) {
    if (!Array.isArray(o.deliveryNotes)) return null;
    const notes: DeliveryNote[] = [];
    for (const n of o.deliveryNotes as Record<string, unknown>[]) {
      if (typeof n !== "object" || n === null || typeof n.text !== "string" || !(DELIVERY_KINDS as readonly unknown[]).includes(n.kind)) return null;
      notes.push({ kind: n.kind as DeliveryNote["kind"], text: n.text });
    }
    out.deliveryNotes = notes;
  }
  if (o.humanTests !== undefined) {
    if (!Array.isArray(o.humanTests)) return null;
    const tests: HumanTest[] = [];
    for (const t of o.humanTests as Record<string, unknown>[]) {
      if (typeof t !== "object" || t === null || typeof t.run !== "string" || typeof t.expect !== "string") return null;
      tests.push({ run: t.run, expect: t.expect });
    }
    out.humanTests = tests;
  }
  return out;
}

// Le dossier du dernier ok du ticket avec les commits où ses pièces ont été écrites, ou null (aucun, abîmé, ou suivi d'un ko).
function lastOk(comments: Comment[]): { dossier: QaDossier; written: DossierWritten } | null {
  let found: { dossier: QaDossier; written: DossierWritten } | null = null;
  for (const c of comments) {
    if (c.author === VERDICT_AUTHOR && c.kind === "note" && KO_LINE.test(c.text.split("\n", 1)[0] ?? "")) { found = null; continue; }
    if (c.author !== REPORT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    if (!DOSSIER_MARK.test(lines[0] ?? "")) continue;
    const body = lines.slice(1).join("\n");
    const d = parse(body);
    found = d === null ? null : { dossier: d, written: parseWritten(body) };
  }
  return found;
}

// Le dossier du dernier ok du ticket, ou null (aucun, abîmé, ou suivi d'un ko).
export const dossierOf = (comments: Comment[]): QaDossier | null => lastOk(comments)?.dossier ?? null;
// Les commits où les pièces de ce dossier ont été écrites (T-148) ; vide d'un dossier d'avant ou sans dossier.
export const dossierWrittenOf = (comments: Comment[]): DossierWritten => lastOk(comments)?.written ?? {};

// La lecture du dossier (`ticket.read`, `forge ticket --json`) : chaque pièce, dans l'ordre fixe, `null` quand la QA ne l'a pas
// donnée (un rapport d'avant) ; une pièce « rien » reste une liste vide ou le mot, jamais `null`. Le tout est null sans dossier.
// T-148 : `written`, optionnel, le commit où chaque pièce a été écrite (une pièce gardée après une QA du delta garde le sien).
export type DossierReading = { deliveryNotes: DeliveryNote[] | null; humanTests: HumanTest[] | null; frameGap: string | null; summary: string | null; written?: DossierWritten };
export const dossierReading = (d: QaDossier | null, written?: DossierWritten): DossierReading | null =>
  d === null ? null : {
    deliveryNotes: d.deliveryNotes ?? null, humanTests: d.humanTests ?? null, frameGap: d.frameGap ?? null, summary: d.summary ?? null,
    ...(written === undefined || Object.keys(written).length === 0 ? {} : { written }),
  };
