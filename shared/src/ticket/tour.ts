// La visite guidée d'un ticket (T-156) gardée dans le ticket : une note `[forge tour] <évènement>` de l'orchestrateur, écrite à
// l'acceptation d'un ok, dont le corps est la visite que l'hôte a contrôlée et complétée (container-api/qa-tour.ts). Même modèle que
// les notes `[forge pr]` et `[forge dossier]` : rien de neuf dans le connecteur, un adaptateur qui n'en sait rien la garde comme une
// note. La dernière visite vaut, sauf si un ko l'a suivie (elle parlerait d'un autre état de la pile).
import { isSensitivity, type QaTour, type Sensitivity, type TourFile, type TourRange, type TourStep } from "../container-api/qa-tour.ts";
import type { Comment } from "./model.ts";
import { REPORT_AUTHOR } from "./review.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

const TOUR_MARK = /^\[forge tour\] (\d+)$/;
const KO_LINE = /^\[forge qa\] ko event /;

export const tourNote = (event: number | string, tour: QaTour): string => `[forge tour] ${event}\n\n${JSON.stringify(tour, null, 2)}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (o: Record<string, unknown>, keys: string[], optional: string[] = []): boolean =>
  keys.every((k) => k in o) && Object.keys(o).every((k) => keys.includes(k) || optional.includes(k));

// La forme d'une visite lue (d'une note, ou d'un évènement de l'hôte) : null quand elle n'en est pas une, jamais une visite devinée.
export function readTour(v: unknown): QaTour | null {
  if (!isObj(v) || !only(v, ["commit", "steps"], ["complete"]) || typeof v.commit !== "string" || !Array.isArray(v.steps) || !(v.complete === undefined || v.complete === false)) return null;
  const steps: TourStep[] = [];
  for (const x of v.steps as unknown[]) {
    if (!isObj(x) || !only(x, ["title", "text", "files", "sensitivity", "reason"], ["subtasks", "generated"]) || typeof x.title !== "string" || typeof x.text !== "string" ||
      typeof x.reason !== "string" || !isSensitivity(x.sensitivity) || !Array.isArray(x.files) || !(x.generated === undefined || x.generated === true) ||
      !(x.subtasks === undefined || (Array.isArray(x.subtasks) && x.subtasks.every((t) => typeof t === "string")))) return null;
    const files: TourFile[] = [];
    for (const f of x.files as unknown[]) {
      if (!isObj(f) || !only(f, ["path"], ["ranges"]) || typeof f.path !== "string") return null;
      if (f.ranges === undefined) { files.push({ path: f.path }); continue; }
      if (!Array.isArray(f.ranges)) return null;
      const ranges: TourRange[] = [];
      for (const r of f.ranges as unknown[]) {
        if (!isObj(r) || !only(r, ["from", "to"]) || typeof r.from !== "number" || typeof r.to !== "number") return null;
        ranges.push({ from: r.from, to: r.to });
      }
      files.push({ path: f.path, ranges });
    }
    steps.push({ title: x.title, text: x.text, files, sensitivity: x.sensitivity as Sensitivity, reason: x.reason,
      ...(x.subtasks === undefined ? {} : { subtasks: x.subtasks as string[] }), ...(x.generated === true ? { generated: true as const } : {}) });
  }
  return { commit: v.commit, steps, ...(v.complete === false ? { complete: false as const } : {}) };
}

// La visite du dernier ok du ticket, ou null (aucune, abîmée, ou suivie d'un ko).
export function tourOf(comments: Comment[]): QaTour | null {
  let found: QaTour | null = null;
  for (const c of comments) {
    if (c.author === VERDICT_AUTHOR && c.kind === "note" && KO_LINE.test(c.text.split("\n", 1)[0] ?? "")) { found = null; continue; }
    if (c.author !== REPORT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    if (!TOUR_MARK.test(lines[0] ?? "")) continue;
    let json: unknown;
    try { json = JSON.parse(lines.slice(1).join("\n")); } catch { found = null; continue; }
    found = readTour(json);
  }
  return found;
}
