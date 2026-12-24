// « Accepter malgré le refus » (T-155) : l'humain, sur un ticket « à vous » dont la QA a refusé, dit « ces défauts ne retiennent pas
// le ticket ». Ce que le ticket garde : une note de l'orchestrateur que personne n'efface, `[forge accept] event <n> by <qui>`, où
// <n> est le verdict accepté (on n'accepte que le dernier), suivie des défauts acceptés, un par ligne ; sa date est celle du
// commentaire. Aucun champ du connecteur : un adaptateur ne la lit que comme du texte. Le programme, jamais la QA, décide de ce que
// dit la pull request d'une sous-tâche qui porte un défaut accepté : une phrase fixe, jamais le défaut d'un défaut de sécurité.
import { PR_BODY_MAX, prLength } from "../safe-text/pr-text.ts";
import { checkPrText } from "../safe-text/pr-check.ts";
import { DEFECT_REASONS, OBSERVATION_TEXT_MAX, type DefectReason, type QaObservation } from "../container-api/missions.ts";
import type { Comment } from "./model.ts";
import type { PrProposal } from "./review.ts";
import { lastVerdict, qaPasses, SECURITY_MARK, VERDICT_AUTHOR } from "./verdicts.ts";

// La phrase fixe d'une pull request à défaut accepté, et la ligne du compte rendu de relecture.
export const ACCEPTED_PR_SENTENCE = "A defect was accepted by the human despite the QA's refusal.";
export const ACCEPTED_REVIEW_LINE = "Accepted by the human despite the QA's refusal";

const FIRST = /^\[forge accept\] event ([1-9][0-9]{0,15}) by (.{1,80})$/;
const LINE_MAX = 300;
const REASON = new RegExp(`^\\[(${DEFECT_REASONS.join("|")})\\] `);

export type AcceptedDefect = { subtask: string | null; text: string; reason?: DefectReason; security?: true };
export type Acceptance = { event: number; by: string; at: string; defects: AcceptedDefect[] };

const oneLine = (t: string): string => (t.split("\n", 1)[0] ?? "").replace(/\s+/g, " ").trim().slice(0, LINE_MAX);

export function acceptanceNote(event: number, by: string, defects: AcceptedDefect[]): string {
  const lines = defects.map((d) => `- ${d.subtask ?? "(transverse)"}: ${d.reason === undefined ? "" : `[${d.reason}] `}${d.security === true ? `${SECURITY_MARK} ` : ""}${oneLine(d.text)}`);
  return `[forge accept] event ${event} by ${by}\n\n${lines.join("\n")}`.trimEnd();
}

// Les acceptations d'un ticket, de la plus ancienne à la plus récente. Seule l'orchestrateur écrit cette note.
export function acceptancesOf(comments: Comment[]): Acceptance[] {
  const out: Acceptance[] = [];
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = FIRST.exec(lines[0] ?? "");
    if (!m) continue;
    const defects: AcceptedDefect[] = [];
    for (const l of lines.slice(2)) {
      const d = /^- (\S+): (.*)$/.exec(l);
      if (!d) continue;
      const r = REASON.exec(d[2]!);
      let body = r ? d[2]!.slice(r[0].length) : d[2]!;
      const sec = body.startsWith(`${SECURITY_MARK} `);
      if (sec) body = body.slice(SECURITY_MARK.length + 1);
      defects.push({ subtask: d[1] === "(transverse)" ? null : d[1]!, text: body, ...(r ? { reason: r[1] as DefectReason } : {}), ...(sec ? { security: true as const } : {}) });
    }
    out.push({ event: Number(m[1]), by: m[2]!, at: c.at, defects });
  }
  return out;
}

// L'acceptation du dernier verdict du ticket, ou null : accepter un verdict ne vaut pas pour le suivant.
export function acceptanceOfLast(comments: Comment[]): Acceptance | null {
  const last = lastVerdict(comments);
  return last === null ? null : acceptancesOf(comments).findLast((a) => a.event === last.event) ?? null;
}

// Les défauts d'un verdict, tels que son commentaire les garde (le texte entier), ou null quand le verdict est inconnu.
export const defectsOfVerdict = (comments: Comment[], event: number): AcceptedDefect[] | null =>
  qaPasses(comments).findLast((p) => p.event === event)?.defects ?? null;

// Les défauts de sécurité en tête, à part des autres.
export const securityFirst = <T extends { security?: true }>(defects: T[]): T[] => [...defects.filter((d) => d.security), ...defects.filter((d) => !d.security)];

// ── Le carnet : un défaut restant va au carnet, groupé par sous-tâche pour tenir dans les bornes d'une entrée.
// L'identifiant ne dépend que de l'évènement et du rang : un rejeu écrit les mêmes, donc rien de plus.
export const acceptedEntryId = (event: number, rank: number): string => `acc-${event}-${rank}`;
const TEXT_ROOM = OBSERVATION_TEXT_MAX - 1_200;
const bytes = (t: string): number => Buffer.byteLength(t, "utf8");
function clip(t: string, max: number): string {
  if (bytes(t) <= max) return t;
  let out = t;
  while (bytes(out) > max - 3) out = out.slice(0, Math.floor(out.length * 0.9));
  return `${out}...`;
}

export function acceptedObservations(ticket: string, event: number, by: string, defects: AcceptedDefect[]): { id: string; observation: QaObservation }[] {
  const groups = new Map<string, AcceptedDefect[]>();
  for (const d of securityFirst(defects)) {
    const key = `${d.security === true ? "security" : "defect"}\u0000${d.subtask ?? "(transverse)"}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const out: { id: string; observation: QaObservation }[] = [];
  for (const [key, list] of groups) {
    const [kind, subtask] = key.split("\u0000") as [string, string];
    // Les défauts d'un groupe, par paquets que la borne du texte laisse tenir.
    const chunks: string[][] = [[]];
    let used = 0;
    for (const d of list) {
      const item = `- ${d.reason === undefined ? "" : `[${d.reason}] `}${clip(d.text, 3_000).replace(/\n/g, "\n  ")}`;
      if (used + bytes(item) > TEXT_ROOM && chunks.at(-1)!.length > 0) { chunks.push([]); used = 0; }
      chunks.at(-1)!.push(item);
      used += bytes(item) + 1;
    }
    for (const items of chunks) {
      out.push({
        id: acceptedEntryId(event, out.length),
        observation: {
          kind: kind === "security" ? "vulnerability" : "old-defect",
          title: `Accepted despite the QA's refusal: ${subtask}`, files: [], urgent: false,
          text: `${ticket}: the QA refused it (event ${event}) and ${by} accepted ${items.length === 1 ? "this defect" : "these defects"} on ${subtask}.\n\n${items.join("\n")}`,
        },
      });
    }
  }
  return out;
}

// ── La pull request : ce que le programme écrit, jamais la QA.
const squash = (t: string): string => t.toLowerCase().replace(/\s+/g, " ").trim();
// Le texte nomme-t-il un défaut de sécurité ? Un contrôle par code, limité à ce qu'il peut voir : une ligne du défaut (douze
// caractères et plus) recopiée telle quelle. Une paraphrase n'est pas vue : c'est la règle du skill de la QA, de la prose.
export function namesSecurityDefect(text: string, defects: AcceptedDefect[]): boolean {
  const hay = squash(text);
  return defects.filter((d) => d.security === true).some((d) =>
    d.text.split("\n").map(squash).filter((l) => l.length >= 12).some((l) => hay.includes(l)) || (squash(d.text).length < 12 && squash(d.text) !== "" && hay.includes(squash(d.text))));
}

// Le texte de la pull request d'une sous-tâche qui porte un défaut accepté : celui de la QA, moins ce qui recopie un défaut de
// sécurité, plus la phrase fixe. Sans texte de la QA, le titre de la sous-tâche et la phrase seule. Passe par le contrôle
// des textes de pull request ; ce qui ne passe pas retombe sur la phrase seule.
export function acceptedPrText(proposal: PrProposal | null, fallbackTitle: string, all: AcceptedDefect[]): PrProposal {
  let title = proposal?.title ?? fallbackTitle;
  let body = proposal?.body ?? "";
  if (namesSecurityDefect(title, all)) title = fallbackTitle;
  if (namesSecurityDefect(body, all)) body = "";
  body = body.replace(ACCEPTED_PR_SENTENCE, "").trim();
  const room = PR_BODY_MAX - prLength(ACCEPTED_PR_SENTENCE) - 2;
  if (prLength(body) > room) body = [...body].slice(0, room).join("").trimEnd();
  const text = { title, body: body === "" ? ACCEPTED_PR_SENTENCE : `${body}\n\n${ACCEPTED_PR_SENTENCE}` };
  const checked = checkPrText(text);
  if (checked.ok) return checked.text;
  const bare = checkPrText({ title: fallbackTitle, body: ACCEPTED_PR_SENTENCE });
  return bare.ok ? bare.text : { title: fallbackTitle, body: ACCEPTED_PR_SENTENCE };
}

// La note de « Needs your attention » : qui, quand, ce qui a été accepté, les défauts de sécurité à part, en tête.
export function acceptedReviewNote(a: Acceptance): string {
  const sec = a.defects.filter((d) => d.security === true);
  const rest = a.defects.filter((d) => d.security !== true);
  const line = (d: AcceptedDefect) => `${d.subtask ?? "(transverse)"}: ${oneLine(d.text)}`;
  return `${ACCEPTED_REVIEW_LINE} (${a.by}, ${a.at}; QA event ${a.event}): ${a.defects.length} defect${a.defects.length === 1 ? "" : "s"}, now in the notebook.` +
    (sec.length === 0 ? "" : `\nSecurity, not named in any pull request:\n${sec.map((d) => `- ${line(d)}`).join("\n")}`) +
    (rest.length === 0 ? "" : `\nOthers:\n${rest.map((d) => `- ${line(d)}`).join("\n")}`);
}
