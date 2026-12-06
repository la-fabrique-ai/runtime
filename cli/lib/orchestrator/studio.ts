import { createStudioPublish } from "./studio-publish.ts";
import { exportToStudio } from "./studio-export.ts";
import { createBriefSync } from "./studio-briefs.ts";
import { briefChanged } from "./channel.ts";
import { readFileSync } from "node:fs";
import timers from "node:timers/promises";
import { parseStudioSettings, studioId, studioKey, type StudioSettings } from "../tickets/studio-source.ts";
import { StudioBaseError, type MarkdownBase } from "../tickets/markdown-base.ts";
import { isGitRef, isTitle, type Ticket } from "../tickets/model.ts";
import type { HostApi } from "./host.ts";
import { readStudioCredential } from "./studio-credential.ts";

import { object, StudioError, studioRequest, type Obj } from "./studio-http.ts";

const POLL_MS = 20_000;
const MAX_PROBLEMS = 64;
const MAX_PAGES = 1_000;

type Scan = {
  epic: { id: string; backlogId: string } | null; cursor: string | null; seen: Set<string>; pages: number;
  page: { items: unknown[]; index: number; next: string | null } | null;
  problems: string[];
};

function eligible(item: Obj, backlog: string, epic: { id: string; backlogId: string }): boolean {
  if (item.type !== "tache" || object(item.backlog).key !== backlog || object(item.backlog).id !== epic.backlogId ||
      !(item.parentId === null || studioId(item.parentId))) throw new StudioError("invalid Studio item identity.");
  if (item.parentId !== epic.id) return false;
  const category = object(item.status).category;
  if (category === "done") return false;
  if (category !== "todo" && category !== "in_progress") throw new StudioError("unreadable Studio status category.");
  return true;
}

export type ImportResult = { problems: string[]; retryAfterMs: number; quota?: boolean; afterReport?: () => void };

function report(problems: string[], message: string) {
  if (problems.length < MAX_PROBLEMS) problems.push(message);
  else if (problems.length === MAX_PROBLEMS) problems.push("Studio import: additional tasks also need attention.");
}

export function createStudioImport(settings: StudioSettings, db: MarkdownBase, base: HostApi["base"], send = fetch) {
  const { origin, epic, backlog, repository } = settings;
  const itemUrl = (key: string) => new URL("/api/v1/items/" + key, origin);
  let scan: Scan | null = null;
  return async (signal?: AbortSignal): Promise<ImportResult> => {
    let recovery: string[] = [];
    try {
      const imports = db.scanStudioImports(origin);
      recovery = imports.problems;
      const fresh = scan === null;
      scan ??= { epic: null, cursor: null, seen: new Set(), pages: 0, page: null, problems: [] };
      let token: string;
      try {
        token = readStudioCredential(settings.credential);
      } catch {
        throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
      }
      // Les tickets locaux partent avant chaque lecture de l'epic : un item
      // tout juste créé y est déjà rattaché à son ticket.
      if (fresh) {
        const exported = await exportToStudio(settings, db, token, send, signal);
        scan.problems.push(...exported.problems);
        if (exported.blocked) {
          const problems = [...recovery, ...scan.problems];
          scan = null;
          return { problems, retryAfterMs: POLL_MS };
        }
      }
      const read = (url: URL) => studioRequest(url, token, send, signal);
      // Le quota peut interrompre un détail ou la lecture de la page suivante.
      // Seules les réponses traitées font avancer la position.
      const state = scan;
      const started = Date.now();
      let branch: string | undefined;
      for (let pages = 0; pages < 50 && Date.now() - started < 15_000; ) {
        if (signal?.aborted) break;
        if (!state.page) {
          if (state.pages >= MAX_PAGES) throw new StudioError(`page limit reached (${MAX_PAGES}). Check the backlog and Studio pagination.`);
          const url = new URL("/api/v1/items", origin);
          url.search = new URLSearchParams({ backlog, type: state.epic ? "tache" : "epic", limit: "100" }).toString();
          if (!state.epic) url.searchParams.set("q", epic);
          if (state.cursor !== null) url.searchParams.set("cursor", state.cursor);
          const { items, nextCursor } = await read(url);
          if (!Array.isArray(items) || items.length > 100 || !(nextCursor === null ||
              (typeof nextCursor === "string" && nextCursor.length > 0 && nextCursor.length <= 4096))) {
            throw new StudioError("unreadable Studio page or cursor.");
          }
          state.page = { items, next: nextCursor, index: 0 };
          pages++;
          state.pages++;
        }
        const page = state.page;
        if (!state.epic) {
          // Le détail de l’epic peut contenir tout son historique et ses enfants.
          // La liste filtrée donne son UUID, même quand ce détail est trop grand.
          const match = page.items.map(object).find(it => it.key === epic);
          if (match) {
            const b = object(match.backlog);
            if (match.type !== "epic" || !studioId(match.id) || b.key !== backlog || !studioId(b.id)) {
              throw new StudioError("invalid epic identity. Check project.tickets.studio.");
            }
            state.epic = { id: match.id, backlogId: b.id };
            state.cursor = null;
            state.page = null;
            state.seen.clear();
            continue;
          }
          if (page.next === null) throw new StudioError("epic not found in the configured backlog. Check project.tickets.studio.");
          page.index = page.items.length;
        }
        if (page.index === page.items.length) {
          const next = page.next;
          if (next === null) {
            scan = null;
            return { problems: [...recovery, ...state.problems], retryAfterMs: POLL_MS };
          }
          if (state.seen.has(next)) throw new StudioError("pagination repeated a cursor. Check the Studio response.");
          state.seen.add(next);
          state.cursor = next;
          state.page = null;
          continue;
        }
        const summary = object(page.items[page.index]);
        const key = studioKey(summary.key, backlog) ? summary.key : null;
        try {
          if (!key || !studioId(summary.id)) throw new StudioError("invalid Studio item identity.");
          if (eligible(summary, backlog, state.epic!) && !imports.hasTicket(summary.id) && !db.resumeStudioTicket(origin, summary.id)) {
            const task = object((await read(itemUrl(key))).item);
            if (task.key !== key || task.id !== summary.id) throw new StudioError("Studio detail does not match the selected task.");
            if (!eligible(task, backlog, state.epic!)) {
              page.index++;
              continue;
            }
            const { title, description, priority } = task;
            if (!isTitle(title) || title.length > 200 || !(description === null || typeof description === "string") ||
                typeof priority !== "number" || !Number.isInteger(priority) || priority < 0 || priority > 4) {
              throw new StudioError("invalid title, description or priority.");
            }
            if (!branch) {
              const resolved = await base(repository);
              if (!resolved.present || !isGitRef(resolved.base)) throw new StudioError(`base branch unavailable for ${repository}. Run forge sync.`);
              branch = resolved.base;
            }
            db.importStudioTicket({ origin, id: summary.id, key, backlog }, {
              title, description: description ?? "", priority: (priority === 0 ? 0 : 5 - priority) as Ticket["priority"],
              repositories: [{ name: repository, base: branch }],
            });
          }
        } catch (error) {
          if (error instanceof StudioBaseError || (error instanceof StudioError && [401, 429].includes(error.status))) throw error;
          const reason = error instanceof StudioError ? error.message : "cannot import the task. Check the Markdown base and repository.";
          report(state.problems, `Studio ${key ?? "item"}: ${reason}`);
        }
        page.index++;
      }
      return { problems: [...recovery, ...state.problems], retryAfterMs: 1_000 };
    } catch (error) {
      const issue = error instanceof StudioError ? error : new StudioError(error instanceof StudioBaseError ? error.message : "cannot read the local import receipts. Check the Markdown base.");
      const problems = [...recovery, ...(scan?.problems ?? []), `Studio ${backlog} (${epic}): ${issue.message}`];
      if (issue.status !== 429) scan = null;
      return { problems, retryAfterMs: issue.retryAfterMs || POLL_MS, ...(issue.status === 429 && { quota: true }) };
    }
  };
}

// Le réseau du Studio a sa propre boucle. Une attente de quota ou de réponse
// n’interrompt ni le canal de lecture du contrôle ni les missions en cours.
// `briefs` : de quoi tenir un dossier des spécifications au pas d'un jeu,
// quand la config le demande (spec de la synchro des briefs avec le Studio).
export type StudioBriefsDeps = { store: string; stateFile: string; host: Pick<HostApi, "syncBrief"> };

export async function pollStudio(file: string, db: MarkdownBase, base: HostApi["base"], signal: AbortSignal,
  publish: (problems: string[]) => void, send = fetch, briefs?: StudioBriefsDeps): Promise<void> {
  let run: ReturnType<typeof createStudioImport> | undefined;
  while (!signal.aborted) {
    try {
      if (!run) {
        try {
          const settings = parseStudioSettings(JSON.parse(readFileSync(file, "utf8")), "Studio");
          const bridges: ((signal?: AbortSignal) => Promise<ImportResult>)[] = [createStudioPublish(settings, db, send), createStudioImport(settings, db, base, send)];
          if (settings.briefs && briefs) {
            const sync = createBriefSync({
              settings: { ...settings, briefs: settings.briefs }, store: briefs.store, stateFile: briefs.stateFile, host: briefs.host, send,
              noteChange: async (ticket, change, paths) => {
                await briefChanged({ tickets: db, log: line => console.log(`[orchestrator] studio briefs: ${line}`) }, ticket, change, paths);
              },
            });
            bridges.push(sync);
          }
          const due = bridges.map(() => 0), issues: string[][] = bridges.map(() => []);
          let first = 0;
          run = async signal => {
            let afterReport: ImportResult["afterReport"];
            // Après un quota, le pont suivant passe d'abord : chacun son tour.
            for (const i of bridges.map((_, k) => (first + k) % bridges.length)) {
              if (signal?.aborted || due[i] > Date.now()) continue;
              const pass = await bridges[i](signal);
              issues[i] = pass.problems;
              if (pass.afterReport) afterReport = pass.afterReport;
              due[i] = Date.now() + pass.retryAfterMs;
              if (pass.quota) {
                first = (i + 1) % bridges.length;
                return { problems: issues.flat(), retryAfterMs: pass.retryAfterMs, afterReport };
              }
            }
            return { problems: issues.flat(), retryAfterMs: Math.max(1, Math.min(...due) - Date.now()), afterReport };
          };
        } catch {
          publish(["Studio import: cannot read its configuration in the control container. Run forge team up."]);
          return;
        }
      }
      const { problems, retryAfterMs, afterReport } = await run(signal);
      publish(problems);
      afterReport?.();
      await timers.setTimeout(retryAfterMs, undefined, { signal });
    } catch {
      if (signal.aborted) return;
      run = undefined;
      const message = "Studio import: unexpected error. Import will retry in 20 seconds.";
      console.error(`[orchestrator] problem: ${message}`);
      // Le canal peut lui-même être à l’origine de l’exception.
      try { publish([message]); } catch {}
      await timers.setTimeout(POLL_MS, undefined, { signal }).catch(() => {});
    }
  }
}
