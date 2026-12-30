// forge team ticket <ticket> (hôte) : lu par forge fetch, forge ship et forge comments.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { execAsAgentArgv } from "../../services/incus/incus.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { CONTROL } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { followUpOf } from "../../../../shared/src/ticket/follow-up.ts";
import { recordOf } from "../../../../shared/src/ticket/qa-record.ts";
import { recordReading } from "../../../../shared/src/ticket/qa-record-reading.ts";
import { tourReading } from "../../../../shared/src/container-api/qa-tour.ts";
import { tourOf, tourStateOf } from "../../../../shared/src/ticket/tour.ts";
import { dossierOf, dossierReading, dossierWrittenOf } from "../../../../shared/src/ticket/dossier.ts";
import { prHeadOf } from "../../../../shared/src/ticket/pr-head.ts";
import { proposalsOf } from "../../../../shared/src/ticket/review.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import type { Run } from "../../../../shared/src/ticket/model.ts";
import { acceptanceOfLast } from "../../../../shared/src/ticket/accept.ts";
import { lastVerdict, reviewSeen } from "../../../../shared/src/ticket/verdicts.ts";
import { lastPreviewed } from "../../../../shared/src/ticket/previewed.ts";
import { ticketStacks, type ReplyTicket } from "../../services/project/ticket-stacks.ts";
import { hasLaunch } from "../../services/project/launch.ts";
import { ticketComments } from "../../workstation-api/reads.ts";
import { requireTicketId, TICKET_MS } from "../../workstation-api/control.ts";
import { commitsBehind } from "../../container-api/missions.ts";
import { ciBranchStates } from "../../../../shared/src/ticket/ci-notes.ts";
import { nothingReasons } from "../../../../shared/src/ticket/verified.ts";

// `forge team ticket <ticket>` : une ligne JSON, la pile de chaque dépôt du
// ticket (ses sous-tâches d'implémentation par position, le bas d'abord), le
// nombre de correctifs, ce qui n'est pas fini et les fichiers de mission. Lu
// par le canal du Pilote, en aiuser, comme `forge team status`.
// Les passages du contrôle sont lus après avoir vérifié leur forme : un passage illisible n'est jamais « aucun passage ».
const text = (v: unknown): boolean => typeof v === "string";
function runsOf(id: string, t: unknown): Run[] {
  const list = (t as { runs?: unknown }).runs;
  // Un contrôle d'avant ne dit pas `runs` : aucun passage, comme avant.
  if (list === undefined) return [];
  const readable = Array.isArray(list) && list.every((r: Record<string, unknown> | null) => typeof r === "object" && r !== null && text(r.kind) && text(r.startedAt) && text(r.subtask) && text(r.executor));
  if (!readable) throw new ForgeError(`${id}: the control's reply has unreadable runs: the review cannot be compared`);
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
  const runs = runsOf(id, t);
  ctx.out(JSON.stringify({
    id: ticket.id, title: ticket.title, status: ticket.status, stacks,
    fixes: subtasks.filter((s) => s.kind === "fix" && s.status !== "cancelled").length,
    // T-146 : le changement ouvert (fichier et version), absent sans changement ; forge ship refuse tant qu'il est ouvert.
    ...(ticket.changing === undefined ? {} : { changing: { file: ticket.changing.file, revision: ticket.changing.revision } }),
    unfinished: subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => s.id),
    cancelled: subtasks.filter((s) => s.status === "cancelled").length,
    spec: mission.spec, answers: mission.answers,
    // Le dernier verdict de QA (la borne de la boucle) : forge ship demande avant de livrer un ko.
    lastQa: lastVerdict(comments)?.verdict ?? null,
    // T-155 : l'humain a accepté ce dernier refus (qui, quand, quel verdict) ; null sinon. forge ship ne livre un refus qu'ainsi.
    accepted: ((a) => (a === null ? null : { event: a.event, by: a.by, at: a.at }))(acceptanceOfLast(comments)),
    // T-72 : ce que la revue a vu a-t-il bougé ? forge ship livre un ticket que le replacement a rouvert (`dev`, `qa`) tant que non ;
    // sinon `changed` dit ce qui a bougé. Absent d'un hôte d'avant : forge ship ne livre que `human-review` et `pr-review`.
    review: reviewSeen(ticket, subtasks, comments, runs),
    // Si un dépôt a de quoi faire un aperçu (par pile aussi) : forge ship compare alors le haut de la pile au commit vu.
    launch: stacks.some((s) => s.launch),
    // Les raisons « rien à faire » notées depuis la dernière QA (T-56) : des textes d'agent, cités ; forge ship les dit, sans rien refuser.
    nothingToDo: nothingReasons(comments),
    // T-174 : l'état de CI de chaque branche de la pile, tel que l'hôte l'a établi sur un commit (jamais un compte rendu d'agent) ;
    // forge ship dit les branches non vérifiées seules, sans rien refuser. Absent d'un hôte d'avant : forge ship ne dit rien de plus.
    ci: ciBranchStates(comments, [...new Set(stacks.flatMap((s) => s.subtasks.map((x) => x.branch)))]),
    // La proposition de titre et de corps de la PR de chaque sous-tâche ; absente d'un ticket qui n'en a pas : forge ship fait le texte mécanique.
    followUp: followUpOf(comments),
    // T-147 : le dossier de la dernière QA qui a dit ok, avant les textes de pull request ; null d'un ticket qui n'en a pas.
    dossier: dossierReading(dossierOf(comments), dossierWrittenOf(comments)),
    // T-156 : la visite guidée (les étapes, leur sensibilité, la marque « pas complète »), la sensibilité du ticket et celle de chaque sous-tâche ; null sans visite.
    // T-166 : sans visite contrôlée, l'état et sa cause (une liste fermée) à côté ; la sensibilité du ticket y est « inconnue ».
    tour: tourReading(tourOf(comments), tourStateOf(comments), subtasks.filter((x) => x.kind === "implementation" && x.status !== "cancelled" && !mergedOf(comments).has(x.id)).map((x) => x.id)),
    tourState: tourStateOf(comments),
    // T-148 : le relevé cumulé de ce que la QA a vérifié (chaque ligne avec son commit et sa marque) et ce qui est à revérifier ; null sans relevé.
    record: recordReading(recordOf(comments, id)),
    prProposals: proposalsOf(comments).map(({ subtask, title, body }) => ({ subtask, title, body })),
    // T-244 (capacité `tickets.pr-head`) : l'objectif et le sujet court de la dernière QA qui les a déposés ; absents sinon.
    ...(({ goal, topic }) => ({ ...(goal === undefined ? {} : { prGoal: goal }), ...(topic === undefined ? {} : { prTopic: topic }) }))(prHeadOf(comments)),
  }));
  return 0;
}
