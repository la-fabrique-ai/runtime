// Une action que l'hôte propose pour un ticket (`actions` de ticket.read : un verbe et ses paramètres
// déjà remplis) : son libellé, et ce que la boucle de forge demande avant de l'envoyer (design de la
// petite CLI, §6). Ce qui manque se lit dans le schéma du verbe : un geste nouveau de l'hôte apparaît
// dans le menu sans code ici. La table des libellés est un confort, jamais une condition.
import { keptCommitsText } from "../../../../shared/src/ticket/review.ts";
import { describeParams, kindOf } from "../../../../shared/src/workstation-api/describe.ts";

export type HostAction = { verb: string; params: Record<string, unknown> };
export type Question = { key: string; kind: "text" | "boolean" | "choice"; choices?: string[] };
export type ActionPlan =
  | { kind: "run"; questions: Question[]; confirm: boolean }
  | { kind: "answer"; request: number; revision: number | null }
  | { kind: "unknown-verb" }
  | { kind: "unavailable"; key: string };

// Le libellé de chaque verbe connu ({clé} : la valeur remplie par l'hôte), et ceux qui s'envoient sans
// question : rien qu'un humain puisse regretter.
const LABELS: Record<string, string> = {
  "ticket.prepare": "Prepare the ticket (the Pilot interviews you)",
  "ticket.note": "Add a note",
  "ticket.tell": "Tell the Pilot something",
  "ticket.comment": "Comment on the ticket",
  "ticket.pause": "Pause the ticket: its missions stop (60 seconds to commit), nothing is lost",
  "ticket.resume": "Resume the ticket: it goes back to its rank",
  "ticket.merged": "Mark the ticket merged: the host checks every branch is in its base, then it is done with no QA",
  "ticket.spec-request": "Ask for the spec",
  "ticket.approve": "Approve the {file}, version {revision}",
  "ticket.request-change": "Ask for a change of the {file}, version {revision}",
  "ticket.resume-cancelled": "Resume the cancelled ticket as a new ticket, from its branches",
  "ticket.decide-brief": "The brief changed and it changes nothing: the ticket's transitions go on",
  "ticket.withdraw-change": "Withdraw the change you asked: the ticket's transitions go on",
  "ticket.cancel": "Cancel the ticket",
  "ticket.launch": "Launch the ticket: create its sub-tasks and start the development",
  "ticket.replace": "Replace the stack on its base, then run the QA again",
  "ticket.cancel-subtask": "Cancel sub-task {subtask}, its executor is released and the ticket goes on",
  "ticket.retry": "Retry what is stuck",
};
const NO_CONFIRMATION = new Set(["ticket.launch", "ticket.pause", "ticket.resume", "ticket.retry"]);
// Asked a yes even though a text (its reason) is asked first: it stops work under way.
const ALWAYS_CONFIRM = new Set(["ticket.cancel-subtask"]);
// Ce que la boucle remplit elle-même : le ticket, et un identifiant de geste neuf.
const FILLED = new Set(["id", "gesture"]);

/** What the loop asks before it sends the action, or why it cannot. */
export function planAction(a: HostAction): ActionPlan {
  const params = describeParams(a.verb);
  if (params === null) return { kind: "unknown-verb" };
  if (a.verb === "request.answer") {
    return { kind: "answer", request: Number(a.params.request), revision: typeof a.params.revision === "number" ? a.params.revision : null };
  }
  const missing = params.filter((p) => !FILLED.has(p.key) && !p.optional && !Object.hasOwn(a.params, p.key));
  const cannot = missing.find((p) => p.kind === "other");
  if (cannot !== undefined) return { kind: "unavailable", key: cannot.key };
  const questions: Question[] = missing.map((p) => (p.kind === "choice"
    ? { key: p.key, kind: "choice", choices: p.choices ?? [] }
    : { key: p.key, kind: p.kind as "text" | "boolean" }));
  const confirm = kindOf(a.verb) === "write" && (ALWAYS_CONFIRM.has(a.verb) || !questions.some((q) => q.kind === "text")) && !NO_CONFIRMATION.has(a.verb);
  return { kind: "run", questions, confirm };
}

/** The action's label in the menu: the table's, filled; else the verb's name and its parameters. */
export function labelOf(a: HostAction): string {
  if (a.verb === "request.answer") {
    return typeof a.params.revision === "number" ? `Answer question ${String(a.params.request)}` : `Answer request ${String(a.params.request)}`;
  }
  // Enchaîner et faire passer (T-160) : le sens, `on`, change la phrase.
  if (a.verb === "ticket.chain") return a.params.on === false ? "Stop chaining the ticket: it waits for the delivery of the ticket it starts from" : "Chain the ticket: it starts from the ticket it waits for as soon as that one passes its QA (a review that changes it replaces this one)";
  if (a.verb === "ticket.pass") return a.params.on === false ? "Remove the mark \"pass now\": the ticket goes back to its rank" : "Pass the ticket now: it goes before every rank, and the worst placed mission may be stopped (its commits are kept)";
  const template = LABELS[a.verb];
  // The sub-tasks stacked on the one to cancel are named in the question the human answers with a yes.
  if (a.verb === "ticket.cancel-subtask" && (typeof a.params.stacked === "string" || typeof a.params.partial === "string" || typeof a.params.pr === "string")) {
    const stacked = typeof a.params.stacked === "string" ? ` (${a.params.stacked} are stacked on it and go on without it)` : "";
    const partial = typeof a.params.partial === "string" ? `; ${keptCommitsText(a.params.partial.split(", "))}` : "";
    const pr = typeof a.params.pr === "string" ? ` (its pull request ${a.params.pr} leaves the stack)` : "";
    return `Cancel sub-task ${String(a.params.subtask)}${stacked}${pr}, its executor is released${partial}`;
  }
  if (template !== undefined) return template.replace(/\{(\w+)\}/g, (_m, key: string) => String(a.params[key] ?? "?"));
  const shown = Object.entries(a.params).filter(([k]) => k !== "id").map(([k, v]) => `${k}: ${String(v)}`);
  return shown.length > 0 ? `${a.verb} (${shown.join(", ")})` : a.verb;
}
