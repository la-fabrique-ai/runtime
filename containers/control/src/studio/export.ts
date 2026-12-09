// L'export vers le Studio : un ticket local du dépôt du pont (créé par le
// Pilote, un écran ou à la main), ni fini ni annulé, devient une tâche de
// l'epic. La commande de création (sa clé d'idempotence et ses champs) est
// gardée dans la base avant l'envoi : après une réponse perdue, le même envoi
// rend le même item, sans doublon. L'identité rendue rejoint le ticket comme
// celle d'un ticket importé, et la publication des phases le suit ensuite.
// L'import ne lit pas l'epic tant qu'une création reste incertaine : il
// prendrait l'item pour une nouvelle tâche.
import type { StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import { studioId, studioKey } from "../../../../shared/src/ticket/studio-source.ts";
import { studioText } from "./outbox.ts";
import { StudioBaseError, type MarkdownBase, type StudioExport } from "../tickets/markdown-base.ts";
import type { Ticket, TicketStatus } from "../../../../shared/src/ticket/model.ts";
import { object, StudioError, studioRequest } from "../../../../shared/src/studio-http.ts";

const MAX_PER_PASS = 20;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 20_000;

// La catégorie du Studio de chaque statut d'un ticket encore ouvert.
const CATEGORY: Partial<Record<TicketStatus, "todo" | "in_progress">> = {
  todo: "todo", spec: "in_progress", dev: "in_progress", qa: "in_progress", "human-review": "in_progress", "pr-review": "in_progress",
};

export type ExportResult = { problems: string[]; blocked: boolean };

// Le premier statut de chaque catégorie, dans l'ordre du backlog.
async function statusIds(settings: StudioSettings, token: string, send: typeof fetch, signal?: AbortSignal): Promise<Map<string, string>> {
  const url = new URL(`/api/v1/backlogs/${settings.backlog}/statuses`, settings.origin);
  const { statuses } = await studioRequest(url, token, send, signal);
  const first = new Map<string, string>();
  for (const raw of Array.isArray(statuses) ? statuses : []) {
    const s = object(raw);
    if (typeof s.id === "string" && typeof s.category === "string" && !first.has(s.category)) first.set(s.category, s.id);
  }
  return first;
}

// La commande de création d'un ticket. Le texte passe le même filtre que les
// commentaires : un secret reconnu reste dans la base.
export function exportBody(settings: StudioSettings, ticket: Ticket, token: string, statuses: Map<string, string>): Record<string, unknown> {
  const filtered = studioText(ticket.title, token);
  const title = (filtered === ticket.title ? ticket.title : `Ticket ${ticket.id}`).slice(0, TITLE_MAX);
  const description = studioText(ticket.description, token).slice(0, DESCRIPTION_MAX);
  const category = CATEGORY[ticket.status];
  const statusId = category === undefined ? undefined : statuses.get(category);
  return {
    backlogKey: settings.backlog, type: "tache", parentKey: settings.epic, title,
    ...(description.trim() === "" ? {} : { description }),
    // Les priorités forge 1 à 4 sont celles du Studio 4 à 1 ; 0 n'en est aucune.
    ...(ticket.priority >= 1 && ticket.priority <= 4 ? { priority: 5 - ticket.priority } : {}),
    ...(statusId === undefined ? {} : { statusId }),
  };
}

async function create(settings: StudioSettings, db: MarkdownBase, pending: StudioExport, token: string,
  send: typeof fetch, signal?: AbortSignal): Promise<void> {
  const url = new URL("/api/v1/items", settings.origin);
  const withKey: typeof fetch = (input, init) =>
    send(input, { ...init, headers: { ...(init?.headers as Record<string, string>), "idempotency-key": pending.key } });
  const answer = await studioRequest(url, token, withKey, signal, { method: "POST", data: pending.body as Record<string, string> }, "Publication");
  const item = object(answer.item);
  if (!studioId(item.id) || object(item.backlog).key !== settings.backlog || !studioKey(item.key, settings.backlog)) {
    throw new StudioError("the Studio returned an item without a valid identity.");
  }
  db.adoptStudioTicket(pending.ticket, { origin: settings.origin, id: item.id, backlog: settings.backlog, key: item.key as string });
}

function reason(ticket: string, error: unknown): string {
  if (error instanceof StudioError && error.status === 409) {
    return `Studio export of ${ticket}: the Studio refused to create it again (its first item was deleted, or the command changed). ` +
      "Remove its pending export in the ticket base's .studio-exports folder to create a new task.";
  }
  if (error instanceof StudioBaseError) return error.message;
  return `Studio export of ${ticket}: ${error instanceof StudioError ? error.message : "cannot create the task. Check the Markdown base."}`;
}

const stops = (error: unknown) => error instanceof StudioError && [401, 429].includes(error.status);
// Un refus certain : le Studio n'a rien créé. 409 reste à part : la clé est
// consommée (l'item a été supprimé), la commande gardée attend l'humain.
const refused = (error: unknown) => error instanceof StudioError && [400, 403, 404, 413, 422].includes(error.status);

export async function exportToStudio(settings: StudioSettings, db: MarkdownBase, token: string,
  send: typeof fetch, signal?: AbortSignal): Promise<ExportResult> {
  const problems: string[] = [];
  // Une création incertaine (réseau, 5xx) garde sa commande et retient
  // l'import ; un refus certain la retire.
  let uncertain = false;
  const failed = (ticket: string, error: unknown) => {
    if (stops(error)) throw error;
    problems.push(reason(ticket, error));
    if (refused(error)) db.dropStudioExport(settings.origin, ticket);
    else if (!(error instanceof StudioError && error.status === 409) && !(error instanceof StudioBaseError)) uncertain = true;
  };
  // D'abord les créations déjà commencées, avec leur commande gardée.
  for (const pending of db.pendingStudioExports(settings.origin)) {
    try {
      await create(settings, db, pending, token, send, signal);
    } catch (error) {
      failed(pending.ticket, error);
    }
  }
  if (uncertain) return { problems, blocked: true };

  const candidates = db.studioExportCandidates(settings.origin, settings.repository).slice(0, MAX_PER_PASS);
  if (candidates.length === 0) return { problems, blocked: false };
  const statuses = await statusIds(settings, token, send, signal);
  for (const id of candidates) {
    if (signal?.aborted) break;
    try {
      const ticket = await db.getTicket({ id });
      const pending = db.prepareStudioExport(settings.origin, id, exportBody(settings, ticket, token, statuses));
      await create(settings, db, pending, token, send, signal);
    } catch (error) {
      failed(id, error);
      // Un jeton sans écriture refuse chaque création : une seule suffit.
      if (error instanceof StudioError && error.kind === "scope") break;
    }
  }
  return { problems, blocked: uncertain };
}
