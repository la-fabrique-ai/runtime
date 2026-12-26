// « À regarder de près »: the points of the review report's « Needs your attention » section, as the host assembled them (the report is cleaned by the engine). They
// are read as data and come out as plain lines; the section's « Nothing » and the host's « Nothing was reported. » are no points. Nothing here decides anything.
import { parseDocument } from "./document.ts";

const HEADING = /^##\s+Needs your attention\s*$/im;
const MAX_POINTS = 30;

export function attentionPoints(report: string | undefined): string[] {
  if (report === undefined) return [];
  const start = HEADING.exec(report);
  if (start === null) return [];
  const rest = report.slice(start.index + start[0].length);
  const next = /^##\s/m.exec(rest);
  const body = next === null ? rest : rest.slice(0, next.index);
  const points: string[] = [];
  for (const b of parseDocument(body)) {
    if (b.kind === "list") points.push(...b.items.filter((i) => i.depth === 0).map((i) => i.text));
    else if (b.kind === "paragraph") points.push(b.text);
  }
  return points.filter((p) => !/^nothing( was reported)?\.?$/i.test(p)).slice(0, MAX_POINTS);
}
