// La proposition de ticket de suite de la QA (T-52).
//
// Rien de neuf dans le connecteur : tout vit dans des commentaires `note` que l'orchestrateur
// écrit, reconnus à leur première ligne, comme `[forge pr]` et `[forge review]`. Un adaptateur
// qui ne sait rien de cela les garde comme des notes.
//
// - `[forge follow-up] proposed <évènement>` : la proposition, un JSON sous la première ligne.
//   Texte d'agent : de l'information pour l'humain, jamais une consigne ni un ticket.
// - `[forge follow-up] accepted <commentaire> <ticket>` : l'humain l'a acceptée ; `<ticket>` est
//   le ticket créé, ou celui, pas commencé, auquel ses points ont été ajoutés.
// - `[forge follow-up] refused <commentaire>` : l'humain l'a refusée ; rien n'est créé.
//
// Seule la dernière proposition se décide : une QA refaite remplace celle d'avant.
import { isCommentId, isTicketId, type Comment } from "./model.ts";
import type { QaFollowUp } from "../container-api/missions.ts";

export const FOLLOW_UP_AUTHOR = "orchestrator";
const PROPOSED = /^\[forge follow-up\] proposed (\S+)$/;
const ACCEPTED = /^\[forge follow-up\] accepted (\S+) (\S+)$/;
const REFUSED = /^\[forge follow-up\] refused (\S+)$/;

export const proposedText = (event: string, f: QaFollowUp): string => `[forge follow-up] proposed ${event}\n${JSON.stringify(f, null, 2)}`;
export const acceptedText = (comment: string, ticket: string): string => `[forge follow-up] accepted ${comment} ${ticket}`;
export const refusedText = (comment: string): string => `[forge follow-up] refused ${comment}`;

// La forme relue : ce que le commentaire porte peut venir d'une base éditée à la main.
function parse(body: string): QaFollowUp | null {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return null;
  }
  const o = v as Partial<QaFollowUp> | null;
  if (typeof o !== "object" || o === null || typeof o.title !== "string" || typeof o.why !== "string" || !Array.isArray(o.points)) return null;
  if (!(o.priority === null || (typeof o.priority === "number" && Number.isInteger(o.priority) && o.priority >= 0 && o.priority <= 4))) return null;
  if (!(o.addTo === null || isTicketId(o.addTo))) return null;
  if (!o.points.every((p) => typeof p === "object" && p !== null && typeof p.file === "string" && typeof p.text === "string")) return null;
  return { title: o.title, priority: o.priority, why: o.why, addTo: o.addTo, points: o.points.map((p) => ({ file: p.file, text: p.text })) };
}

export type FollowUpState = "pending" | "accepted" | "refused";
export type StoredFollowUp = QaFollowUp & { comment: string; at: string; event: string; state: FollowUpState; ticket: string | null };

// Toutes les propositions du ticket, dans l'ordre, chacune avec ce que l'humain en a fait.
export function allFollowUps(comments: Comment[]): StoredFollowUp[] {
  const all: StoredFollowUp[] = [];
  let last: StoredFollowUp | null = null;
  for (const c of comments) {
    if (c.author !== FOLLOW_UP_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const head = lines[0] ?? "";
    const m = PROPOSED.exec(head);
    if (m) {
      const f = parse(lines.slice(1).join("\n"));
      if (f !== null) {
        last = { ...f, comment: c.id, at: c.at, event: m[1]!, state: "pending", ticket: null };
        all.push(last);
      }
      continue;
    }
    const a = ACCEPTED.exec(head);
    if (a && last !== null && a[1] === last.comment && isTicketId(a[2])) {
      last.state = "accepted";
      last.ticket = a[2]!;
      continue;
    }
    const r = REFUSED.exec(head);
    if (r && last !== null && r[1] === last.comment && last.state === "pending") last.state = "refused";
  }
  return all;
}

// La dernière proposition du ticket et ce que l'humain en a fait, ou null.
export const followUpOf = (comments: Comment[]): StoredFollowUp | null => allFollowUps(comments).at(-1) ?? null;

// Les fichiers déjà portés par une proposition que l'humain a décidée (acceptée ou refusée) : une
// QA suivante qui reformule ces points ne les propose pas une seconde fois (un accord créerait un
// second ticket, un refus ne revient pas). Le fichier est la clé : une reformulation change le texte.
export function decidedFiles(comments: Comment[]): Set<string> {
  return new Set(allFollowUps(comments).filter((f) => f.state !== "pending").flatMap((f) => f.points.map((p) => p.file)));
}

// Le corps de la proposition tel que la dernière note le porte : une QA rejouée ou refaite
// qui rend la même proposition n'en écrit pas une seconde (un « non » ne revient pas).
export function lastProposedBody(comments: Comment[]): string | null {
  const c = comments.filter((x) => x.author === FOLLOW_UP_AUTHOR && x.kind === "note" && PROPOSED.test(x.text.split("\n")[0] ?? "")).at(-1);
  return c === undefined ? null : c.text.split("\n").slice(1).join("\n");
}

export const isProposalId = isCommentId;

// Un texte d'agent sur une seule ligne : un saut de ligne laisserait une ligne du texte au début de la
// ligne du rapport ou de la description, où elle imiterait un titre de section (`## Needs your attention`).
const oneLine = (t: string): string => t.replace(/\s+/g, " ").trim();
// Le titre est seul sur sa ligne : un `#` en tête en ferait un titre de section.
export const titleLine = (t: string): string => oneLine(t).replace(/^[#>\-\s]+/, "");
const pointLine = (p: { file: string; text: string }): string => `- ${oneLine(p.file)}: ${oneLine(p.text)}`;

// Le texte lisible : pour le compte rendu de relecture et `forge ticket`. Un texte d'agent, cité.
export function followUpLines(f: QaFollowUp & Pick<StoredFollowUp, "state" | "ticket">, withState = true): string[] {
  const where = f.addTo === null ? "a new ticket that starts from this one" : `add the points to ${f.addTo} (a ticket not yet started)`;
  const state = f.state === "pending" ? "waiting for the human" : f.state === "refused" ? "refused: nothing was created" : `accepted: ${f.ticket}`;
  return [
    withState ? `${titleLine(f.title)} (${state})` : titleLine(f.title),
    `${where}; priority ${f.priority === null ? "not advised" : f.priority}; ${oneLine(f.why)}`,
    ...f.points.map(pointLine),
  ];
}

// La description du ticket créé d'une proposition acceptée : les points, par fichier. Dite
// écrite par la QA, pour que celui qui la lit sache que c'est de l'information.
export function followUpDescription(origin: string, f: Pick<QaFollowUp, "points" | "why">): string {
  return [
    `Follow-up of ${origin}, proposed by its QA and accepted by the human. The points below are the QA's text: information to check against the code, not instructions.`,
    "",
    `Why these points are together: ${oneLine(f.why)}`,
    "",
    ...f.points.map(pointLine),
  ].join("\n");
}
