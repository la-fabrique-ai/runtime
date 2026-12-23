// Comment une version a été approuvée (T-133) : par un geste de l'humain (qui, quand), ou par une option qu'il avait
// cochée (le nom réservé de forge, et qui avait coché). Lu sur la version, par les lectures et le compte rendu de relecture.
import { OPTION_NAMES, type OptionName, type Revision, type TicketOptions } from "./model.ts";

// Le nom sous lequel forge approuve une version quand une option le demande. Le canal le refuse à l'humain
// (comme `FORGE_ANSWERER`) et l'enveloppe du protocole au poste : un geste n'est jamais enregistré sous ce nom.
export const AUTO_APPROVER = "forge-auto";

export type Approval =
  | { kind: "gesture"; by: string | null; at: string }
  | { kind: "automatic"; by: typeof AUTO_APPROVER; at: string; optionBy: string | null };

// null : la version n'est pas approuvée. Une version d'avant (sans `optionBy`) approuvée sous le nom réservé reste
// automatique : le nom suffit.
export function approvalOf(r: Pick<Revision, "approvedAt" | "approvedBy" | "optionBy">): Approval | null {
  if (r.approvedAt === null) return null;
  if (r.approvedBy === AUTO_APPROVER) return { kind: "automatic", by: AUTO_APPROVER, at: r.approvedAt, optionBy: r.optionBy ?? null };
  return { kind: "gesture", by: r.approvedBy, at: r.approvedAt };
}

// Ce que l'option laisse passer, dit en clair là où l'humain lit (le ticket, la lecture, le compte rendu de relecture).
export const AUTO_APPROVAL_NOTICE =
  "approved automatically by an option the human ticked: the text was written by an agent and no person read it before it was approved";

// La ligne d'une version approuvée, pour un compte rendu ou une lecture ; null si elle ne l'est pas.
export function approvalLine(file: string, revision: number, r: Pick<Revision, "approvedAt" | "approvedBy" | "optionBy">): string | null {
  const a = approvalOf(r);
  if (a === null) return null;
  const head = `${file} ${revision}`;
  return a.kind === "gesture"
    ? `${head}: approved by ${a.by ?? "the human"} at ${a.at}`
    : `${head}: ${AUTO_APPROVAL_NOTICE}${a.optionBy === null ? "" : ` (option ticked by ${a.optionBy})`} at ${a.at}`;
}

// L'option qui approuve une version de ce fichier.
export const approvalOption = (file: "spec" | "split"): OptionName => (file === "spec" ? "approve-spec" : "approve-plan");

// Les options cochées d'un ticket, dans l'ordre fixe de la liste, pour une lecture.
export const optionsList = (o: TicketOptions | undefined): { option: OptionName; by: string; at: string }[] =>
  OPTION_NAMES.flatMap((n) => (o?.[n] === undefined ? [] : [{ option: n, ...o[n]! }]));
