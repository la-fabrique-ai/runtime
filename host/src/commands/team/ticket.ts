// forge team ticket <ticket> (hôte) : lu par forge fetch, forge ship et forge comments.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { execAsAgentArgv } from "../../services/incus/incus.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { CONTROL } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { lastVerdict } from "../../../../shared/src/ticket/verdicts.ts";
import { lastPreviewed } from "../../../../shared/src/ticket/previewed.ts";
import { readLaunch } from "../../services/project/launch.ts";
import { ticketComments } from "../../workstation-api/reads.ts";
import { requireTicketId, TICKET_MS } from "../../workstation-api/control.ts";

export type ReplySubtask = { id: string; repository: string; position: number; status: string; kind: string; pr: string | null; text: string };

export type ReplyTicket = {
  ticket: { id: string; title: string; status: string; repositories: { name: string; base: string }[] };
  subtasks: ReplySubtask[];
  comments: Comment[];
};

// La pile de chaque dépôt du ticket : ses sous-tâches d'implémentation non annulées, par position, le bas
// d'abord ; un dépôt sans sous-tâche n'en a pas. Lue aussi par l'aperçu (le haut de la pile qu'il lance).
export function ticketStacks(id: string, p: ProjectConfig, ticket: ReplyTicket["ticket"], subtasks: ReplySubtask[]) {
  return ticket.repositories.map((r) => {
    if (r.base.startsWith("stack:")) throw new ForgeError(`${id}: ${printableText(r.name)} is based on another ticket's stack, which comes with part 4`);
    const own = subtasks.filter((s) => s.kind === "implementation" && s.repository === r.name && s.status !== "cancelled")
      .sort((a, b) => a.position - b.position);
    return {
      repository: r.name, base: `origin/${r.base}`, specDir: p.repositories[r.name]?.specDir ?? null,
      subtasks: own.map((s) => ({ id: s.id, branch: `agent/${s.id}`, text: s.text.split("\n", 1)[0] ?? "", pr: s.pr })),
    };
  }).filter((s) => s.subtasks.length > 0);
}

// `forge team ticket <ticket>` : une ligne JSON, la pile de chaque dépôt du
// ticket (ses sous-tâches d'implémentation par position, le bas d'abord), le
// nombre de correctifs, ce qui n'est pas fini et les fichiers de mission. Lu
// par le canal du Pilote, en aiuser, comme `forge team status`.
// Une liste illisible compte comme présente : forge ship demande, et la lecture du ticket ne tombe pas avec elle.
function hasLaunch(): boolean {
  try {
    return readLaunch() !== null;
  } catch {
    return true;
  }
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
  const { ticket, subtasks } = t as ReplyTicket;
  const mission = m as { spec: string | null; answers: string | null };
  const stacks = ticketStacks(id, p, ticket, subtasks);
  ctx.out(JSON.stringify({
    id: ticket.id, title: ticket.title, status: ticket.status, stacks,
    fixes: subtasks.filter((s) => s.kind === "fix" && s.status !== "cancelled").length,
    unfinished: subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => s.id),
    cancelled: subtasks.filter((s) => s.status === "cancelled").length,
    spec: mission.spec, answers: mission.answers,
    // Le dernier verdict de QA (la borne de la boucle) : forge ship demande avant de livrer un ko.
    lastQa: lastVerdict(ticketComments(id, t))?.verdict ?? null,
    // Le dernier commit vu en aperçu, et si le projet a de quoi en faire un : forge ship compare.
    previewed: lastPreviewed(ticketComments(id, t), id),
    launch: hasLaunch(),
  }));
  return 0;
}
