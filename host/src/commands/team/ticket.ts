// forge team ticket <ticket> (hôte) : lu par forge fetch, forge ship et forge comments.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { execAsAgentArgv } from "../../services/incus/incus.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { CONTROL } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { followUpOf } from "../../../../shared/src/ticket/follow-up.ts";
import { proposalsOf } from "../../../../shared/src/ticket/review.ts";
import { dispensedChecks, proofsLeft } from "../../../../shared/src/ticket/required-checks.ts";
import type { Request, Run } from "../../../../shared/src/ticket/model.ts";
import { lastVerdict, reviewSeen } from "../../../../shared/src/ticket/verdicts.ts";
import { lastPreviewed } from "../../../../shared/src/ticket/previewed.ts";
import { ticketStacks, type ReplyTicket } from "../../services/project/ticket-stacks.ts";
import { hasLaunch } from "../../services/project/launch.ts";
import { ticketComments } from "../../workstation-api/reads.ts";
import { requireTicketId, TICKET_MS } from "../../workstation-api/control.ts";
import { commitsBehind } from "../../container-api/missions.ts";
import { nothingReasons } from "../../../../shared/src/ticket/verified.ts";

// `forge team ticket <ticket>` : une ligne JSON, la pile de chaque dépôt du
// ticket (ses sous-tâches d'implémentation par position, le bas d'abord), le
// nombre de correctifs, ce qui n'est pas fini et les fichiers de mission. Lu
// par le canal du Pilote, en aiuser, comme `forge team status`.
// Les demandes et les passages du contrôle sont lus après avoir vérifié leur forme : une
// dispense illisible n'est jamais « aucune dispense » (même règle que les commentaires).
const text = (v: unknown): boolean => typeof v === "string";
const textOrNull = (v: unknown): boolean => v === null || v === undefined || typeof v === "string";
function requestsOf(id: string, t: unknown): Request[] {
  const list = (t as { requests?: unknown }).requests;
  // Un contrôle d'avant ne dit pas `requests` : aucune dispense, comme avant.
  if (list === undefined) return [];
  const readable = Array.isArray(list) && list.every((r: Record<string, unknown> | null) => typeof r === "object" && r !== null &&
    text(r.text) && text(r.at) && textOrNull(r.answer) && textOrNull(r.answeredAt) && textOrNull(r.context) && textOrNull(r.subtask));
  if (!readable) throw new ForgeError(`${id}: the control's reply has no readable requests: the waived checks cannot be read`);
  // `answer` absent vaut `null` : une demande sans réponse, jamais une réponse.
  return (list as Request[]).map((r) => ({ ...r, answer: r.answer ?? null }));
}
function runsOf(id: string, t: unknown): Run[] {
  const list = (t as { runs?: unknown }).runs;
  if (list === undefined) return [];
  const readable = Array.isArray(list) && list.every((r: Record<string, unknown> | null) => typeof r === "object" && r !== null && text(r.kind) && text(r.startedAt) && text(r.subtask) && text(r.executor));
  if (!readable) throw new ForgeError(`${id}: the control's reply has unreadable runs: the waived checks cannot be read`);
  return list as Run[];
}

export async function ticketCommand(ctx: Context, p: ProjectConfig, raw: string | undefined): Promise<number> {
  const id = requireTicketId(raw);
  const read = async (argv: string[]): Promise<unknown | number> => {
    const r = await execAsAgentArgv(ctx, CONTROL, argv, { timeoutMs: TICKET_MS });
    if (r.timedOut) {
      ctx.err(`${CONTROL} did not answer in ${TICKET_MS / 1000} s`);
      return 2;
    }
    if (r.code !== 0) {
      ctx.err(printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`));
      return r.code === 1 ? 1 : 2;
    }
    try {
      return JSON.parse(r.stdout) as unknown;
    } catch {
      ctx.err(`${CONTROL} answered something that is not JSON`);
      return 2;
    }
  };
  const t = await read(["forge-team", "ticket", id, "--json"]);
  if (typeof t === "number") return t;
  const m = await read(["forge-team", "mission", id, "--json"]);
  if (typeof m === "number") return m;
  const { ticket, subtasks, startsFrom = null } = t as ReplyTicket;
  const mission = m as { spec: string | null; answers: string | null };
  const comments = ticketComments(id, t);
  // Le dernier commit vu en aperçu de chaque pile, dans son dépôt (null : aucun).
  // Le retard de chaque pile sur sa base, en commits (T-56) : null quand rien ne se dit (forge ship le dit, ne refuse rien).
  const stacks = await Promise.all(ticketStacks(id, p, ticket, subtasks, startsFrom).map(async (s) => ({
    ...s, previewed: lastPreviewed(comments, id, s.repository), launch: hasLaunch(p, s.repository),
    behind: await commitsBehind(ctx, s.repository, s.base, s.subtasks[0]!.branch),
  })));
  const requests = requestsOf(id, t);
  const runs = runsOf(id, t);
  ctx.out(JSON.stringify({
    id: ticket.id, title: ticket.title, status: ticket.status, stacks,
    fixes: subtasks.filter((s) => s.kind === "fix" && s.status !== "cancelled").length,
    unfinished: subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => s.id),
    cancelled: subtasks.filter((s) => s.status === "cancelled").length,
    spec: mission.spec, answers: mission.answers,
    // Le dernier verdict de QA (la borne de la boucle) : forge ship demande avant de livrer un ko.
    lastQa: lastVerdict(comments)?.verdict ?? null,
    // T-72 : ce que la revue a vu a-t-il bougé ? forge ship livre un ticket que le replacement a rouvert (`dev`, `qa`) tant que non ;
    // sinon `changed` dit ce qui a bougé. Absent d'un hôte d'avant : forge ship ne livre que `human-review` et `pr-review`.
    review: reviewSeen(ticket, subtasks, comments, runs),
    // Si un dépôt a de quoi faire un aperçu (par pile aussi) : forge ship compare alors le haut de la pile au commit vu.
    launch: stacks.some((s) => s.launch),
    // Ce que forge ship montre avant de demander (#380) : les preuves qui restent à l'humain, et les vérifications qu'il a dispensées.
    proofsLeft: proofsLeft(comments),
    dispensed: dispensedChecks(mission.spec, comments, requests, runs),
    // Les raisons « rien à faire » notées depuis la dernière QA (T-56) : des textes d'agent, cités ; forge ship les dit, sans rien refuser.
    nothingToDo: nothingReasons(comments),
    // La proposition de titre et de corps de la PR de chaque sous-tâche ; absente d'un ticket qui n'en a pas : forge ship fait le texte mécanique.
    followUp: followUpOf(comments),
    prProposals: proposalsOf(comments).map(({ subtask, title, body }) => ({ subtask, title, body })),
  }));
  return 0;
}
