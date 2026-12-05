import { readFileSync } from "node:fs";
import timers from "node:timers/promises";
import { parseStudioSettings, studioId, studioKey, type StudioSettings } from "../tickets/studio-source.ts";
import type { MarkdownBase } from "../tickets/markdown-base.ts";
import { isGitRef, isTitle, type Ticket } from "../tickets/model.ts";
import type { HostApi } from "./host.ts";
import { readStudioCredential } from "./studio-credential.ts";

const MAX_RESPONSE = 1024 * 1024;
const POLL_MS = 20_000;
const MAX_PROBLEMS = 64;

class StudioError extends Error {
  status: number;
  retryAfterMs: number;
  constructor(message: string, status = 0, retryAfterMs = 0) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

type Obj = Record<string, unknown>;
const object = (v: unknown): Obj => typeof v === "object" && v !== null && !Array.isArray(v) ? v as Obj : {};

async function get(url: URL, token: string, send: typeof fetch, signal?: AbortSignal): Promise<Obj> {
  const timeout = AbortSignal.timeout(6_000);
  try {
    const response = await send(url, { redirect: "error", headers: { authorization: `Bearer ${token}` },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      if (status === 429) {
        const delay = Number(response.headers.get("retry-after"));
        throw new StudioError("rate limit reached. Import will resume after Retry-After.", status,
          Number.isSafeInteger(delay) && delay > 0 ? delay * 1000 : 60_000);
      }
      if (status === 401) throw new StudioError("token refused or expired. Replace the credential and run forge team up.", status);
      if (status === 403) throw new StudioError("access refused. Check the token owner's backlog permissions.", status);
      if (status === 404) throw new StudioError("not found or inaccessible. Check the backlog and item keys.", status);
      throw new StudioError(`Studio returned HTTP ${status}. Import will retry.`, status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new StudioError("empty Studio response.");
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_RESPONSE) {
        await reader.cancel();
        throw new StudioError("Studio response exceeds 1 MiB.");
      }
      chunks.push(value);
    }
    try {
      return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
    } catch {
      throw new StudioError("unreadable Studio response.");
    }
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw new StudioError("could not reach the Studio. Check the HTTPS origin and network access.");
  }
}

type Scan = {
  epic: { id: string; backlogId: string } | null; cursor: string | null; seen: Set<string>;
  page: { items: unknown[]; index: number; next: string | null } | null;
  problems: string[];
};

export type ImportResult = { problems: string[]; retryAfterMs: number };

function report(problems: string[], message: string) {
  if (problems.length < MAX_PROBLEMS) problems.push(message);
  else if (problems.length === MAX_PROBLEMS) problems.push("Studio import: additional tasks also need attention.");
}

export function createStudioImport(settings: StudioSettings, db: MarkdownBase, base: HostApi["base"], send = fetch) {
  const { origin, epic, backlog, repository } = settings;
  const itemUrl = (key: string) => new URL("/api/v1/items/" + key, origin);
  let scan: Scan | null = null;
  let recovery: string[] | undefined;
  return async (signal?: AbortSignal): Promise<ImportResult> => {
    try {
      if (!recovery || recovery.length > 0) recovery = db.recoverStudioImports(origin);
      let token: string;
      try {
        token = readStudioCredential(settings.credential);
      } catch {
        throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
      }
      const read = (url: URL) => get(url, token, send, signal);
      scan ??= { epic: null, cursor: null, seen: new Set(), page: null, problems: [] };
      // Le quota peut interrompre un détail ou la lecture de la page suivante.
      // Seules les réponses traitées font avancer la position.
      const state = scan;
      const started = Date.now();
      let branch: string | undefined;
      for (let pages = 0; pages < 50 && Date.now() - started < 15_000; ) {
        if (signal?.aborted) break;
        if (!state.page) {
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
        const validTask = (item: Obj) => item.type === "tache" && object(item.backlog).key === backlog &&
          object(item.backlog).id === state.epic?.backlogId && item.parentId === state.epic?.id;
        try {
          if (!key || !studioId(summary.id)) throw new StudioError("invalid Studio item identity.");
          if (!validTask(summary)) throw new StudioError(`task is outside backlog ${backlog} or epic ${epic}.`);
          if (!db.resumeStudioTicket(origin, summary.id)) {
            const task = object((await read(itemUrl(key))).item);
            if (!validTask(task) || task.key !== key || task.id !== summary.id) throw new StudioError("Studio detail does not match the selected task.");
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
          if (error instanceof StudioError && [401, 429].includes(error.status)) throw error;
          const reason = error instanceof StudioError ? error.message : "cannot import the task. Check the Markdown base and repository.";
          report(state.problems, `Studio ${key ?? "item"}: ${reason}`);
        }
        page.index++;
      }
      return { problems: [...recovery, ...state.problems], retryAfterMs: 1_000 };
    } catch (error) {
      const issue = error instanceof StudioError ? error : new StudioError("cannot read the local import receipts. Check the Markdown base.");
      const problems = [...(recovery ?? []), ...(scan?.problems ?? []), `Studio ${backlog} (${epic}): ${issue.message}`];
      if (issue.status !== 429) scan = null;
      return { problems, retryAfterMs: issue.retryAfterMs || POLL_MS };
    }
  };
}

// Le réseau du Studio a sa propre boucle. Une attente de quota ou de réponse
// n’interrompt ni le canal de lecture du contrôle ni les missions en cours.
export async function pollStudio(file: string, db: MarkdownBase, base: HostApi["base"], signal: AbortSignal,
  publish: (problems: string[]) => void, send = fetch): Promise<void> {
  let run: ReturnType<typeof createStudioImport>;
  try {
    const settings = parseStudioSettings(JSON.parse(readFileSync(file, "utf8")), "Studio");
    run = createStudioImport(settings, db, base, send);
  } catch {
    publish(["Studio import: cannot read its configuration in the control container. Run forge team up."]);
    return;
  }
  while (!signal.aborted) {
    const { problems, retryAfterMs } = await run(signal);
    publish(problems);
    // Node coerces delays over 2^31-1 ms to 1 ms. Sleep in chunks for long quotas.
    const until = Date.now() + retryAfterMs;
    while (!signal.aborted && Date.now() < until) {
      try {
        await timers.setTimeout(Math.min(until - Date.now(), 2_147_483_647), undefined, { signal });
      } catch (e) {
        if (!signal.aborted) throw e;
      }
    }
  }
}
