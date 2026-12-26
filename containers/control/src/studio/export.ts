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

export type ExportResult = { problems: string[] };

// Le recul d'une création incertaine, par ticket : 20 s, doublé à chaque échec
// de suite, jusqu'à une heure (comme les publications). Il vit avec l'import
// et repart de zéro à la première réussite.
export type ExportBackoff = Map<string, { failures: number; until: number }>;
const BACKOFF_MS = 20_000;
const BACKOFF_MAX_MS = 3_600_000;
export const backoffDelay = (failures: number) => Math.min(BACKOFF_MAX_MS, BACKOFF_MS * 2 ** Math.min(failures - 1, 8));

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
    // La même échelle des deux côtés (1 urgente … 4 basse) ; 0 n'en est aucune et ne part pas.
    ...(ticket.priority >= 1 && ticket.priority <= 4 ? { priority: ticket.priority } : {}),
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
  if (error instanceof StudioError && error.status >= 500) {
    return `Studio export of ${ticket}: the Studio failed to create the task (HTTP ${error.status}). Runtime retries with a growing delay, up to an hour, ` +
      "and the rest of the import goes on. If it keeps failing, check the backlog in the Studio (for example its last item number), or remove the pending export in the ticket base's .studio-exports folder.";
  }
  return `Studio export of ${ticket}: ${error instanceof StudioError ? error.message : "cannot create the task. Check the Markdown base."}`;
}

const stops = (error: unknown) => error instanceof StudioError && [401, 429].includes(error.status);
// Un refus certain : le Studio n'a rien créé. 409 reste à part : la clé est
// consommée (l'item a été supprimé), la commande gardée attend l'humain.
const refused = (error: unknown) => error instanceof StudioError && [400, 403, 404, 413, 422].includes(error.status);

export async function exportToStudio(settings: StudioSettings, db: MarkdownBase, token: string,
  send: typeof fetch, signal?: AbortSignal, backoff: ExportBackoff = new Map(), now: () => number = Date.now): Promise<ExportResult> {
  const problems: string[] = [];
  // Une création incertaine (réseau, 5xx) garde sa commande, attend son recul
  // et ne retient plus l'import ; un refus certain la retire.
  let uncertain = false;
  const failed = (ticket: string, error: unknown) => {
    if (stops(error)) throw error;
    problems.push(reason(ticket, error));
    if (refused(error)) db.dropStudioExport(settings.origin, ticket);
    else if (!(error instanceof StudioError && error.status === 409) && !(error instanceof StudioBaseError)) {
      uncertain = true;
      const failures = (backoff.get(ticket)?.failures ?? 0) + 1;
      backoff.set(ticket, { failures, until: now() + backoffDelay(failures) });
    }
  };
  // D'abord les créations déjà commencées, avec leur commande gardée. Un recul
  // dont la commande a disparu (refus, 409, fichier retiré à la main) s'oublie.
  const pendings = db.pendingStudioExports(settings.origin);
  for (const ticket of [...backoff.keys()]) if (!pendings.some((p) => p.ticket === ticket)) backoff.delete(ticket);
  for (const pending of pendings) {
    const wait = backoff.get(pending.ticket);
    if (wait !== undefined && wait.until > now()) continue;
    try {
      await create(settings, db, pending, token, send, signal);
      backoff.delete(pending.ticket);
    } catch (error) {
      failed(pending.ticket, error);
    }
  }
  // Tant qu'une création incertaine attend son recul (jusqu'à une heure), les
  // tickets neufs ne partent pas : son état est inconnu. L'import, lui, continue.
  if (uncertain || [...backoff.values()].some((w) => w.until > now())) return { problems };

  const candidates = db.studioExportCandidates(settings.origin, settings.repository).slice(0, MAX_PER_PASS);
  if (candidates.length === 0) return { problems };
  const statuses = await statusIds(settings, token, send, signal);
  for (const id of candidates) {
    if (signal?.aborted) break;
    try {
      const ticket = await db.getTicket({ id });
      const pending = db.prepareStudioExport(settings.origin, id, exportBody(settings, ticket, token, statuses));
      await create(settings, db, pending, token, send, signal);
      backoff.delete(id);
    } catch (error) {
      failed(id, error);
      // Un jeton sans écriture refuse chaque création : une seule suffit.
      if (error instanceof StudioError && error.kind === "scope") break;
    }
  }
  return { problems };
}
