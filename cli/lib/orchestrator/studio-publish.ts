import type { MarkdownBase } from "../tickets/markdown-base.ts";
import type { Publication, StudioOutbox } from "../tickets/studio-outbox.ts";
import { studioId, type StudioSettings, type StudioSource } from "../tickets/studio-source.ts";
import { readStudioCredential } from "./studio-credential.ts";
import type { ImportResult } from "./studio.ts";
import { object, StudioError, studioRequest } from "./studio-http.ts";

// Ne pas envoyer une partie d'un secret en tronquant d'abord le texte.
const privatePatterns = [
  /\b(?:bearer|basic)\s+[a-z\d+/_.=-]{8,}/i,
  /-----BEGIN [^\n-]*(?:KEY|CERTIFICATE)-----|\b(?:gh[pousr]_|[a-z][a-z0-9]{0,24}_pat_|glpat-|sk[-_](?:live_|test_|proj-)?|AKIA|xox[baprs]-)[\w-]{8,}/i,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
  // Une affectation, une valeur entre guillemets ou un champ sensible seul sur sa ligne.
  /(?:^|[^a-z0-9])(?:password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key|secret[_-](?:access[_-])?key|mot de passe)["']?\s*(?:=\s*\S|:\s*["'][^"'\n]+["']|:\s*[^\s?]+\s*$)/im,
  /(?:^|\s)(?:set-cookie|cookie)\s*:\s*[^;\s=]+=[^;\s]+|:\/\/[^/\s]+:[^/\s]+@|\bfile:\/\//i,
  /(?:^|[^\w./-])(?:\/(?:Users|home|root|etc|tmp|private|var|opt|usr|mnt|Volumes|run|srv|workspace)(?:\/[^\s]*)?|~\/\S+|\$\{?HOME\}?\/\S+|[a-z]:\\\S+|\\\\[^\\\s]+\\\S+)/im,
  /^[ \t]*(?:at .+:\d+:\d+\)?|Traceback \(most recent call last\)|npm (?:ERR!|error)\s|fatal:\s|\[(?:DEBUG|INFO|WARN|ERROR)\]|(?:DEBUG|INFO|WARN|ERROR)\s)/m,
  /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/,
];

function comment(ticket: string, event: Publication, token: string) {
  const marker = "[forge " + ticket + " · " + event.seq + " · " + event.marker + "]";
  const head = "Forge · " + ticket + " · " + event.heading + "\n\n";
  const tail = "\n\n" + marker;
  let text = event.text;
  if (text.includes(token) || privatePatterns.some(pattern => pattern.test(text))) {
    text = "Texte conservé dans forge pour protéger des données privées.";
  }
  const available = 5000 - head.length - tail.length;
  if (text.length > available) {
    const notice = "\n[Extrait abrégé. Texte complet dans forge.]";
    let cut = available - notice.length;
    if (/[\uD800-\uDBFF]/.test(text[cut - 1])) cut--;
    text = text.slice(0, cut) + notice;
  }
  return head + text + tail;
}

function destination(value: unknown, source: StudioSource, settings: StudioSettings) {
  const task = object(value);
  const parent = object(task.parent);
  if (task.id !== source.id || task.key !== source.key || task.type !== "tache" ||
      object(task.backlog).key !== settings.backlog || parent.key !== settings.epic ||
      !studioId(parent.id) || task.parentId !== parent.id) {
    throw new StudioError("task moved or identity changed. Restore the original task and epic to resume publication.");
  }
  if (!Array.isArray(task.comments) || task.comments.some(c => typeof object(c).body !== "string" || !studioId(object(c).id))) {
    throw new StudioError("cannot verify the task’s comments. Publication will retry.");
  }
  return { category: object(task.status).category, comments: task.comments.map(c => object(c).body as string) };
}

type Request = (path: string, write?: Parameters<typeof studioRequest>[4]) => Promise<Record<string, unknown>>;

const categories = ["todo", "in_progress", "done"];
async function publishEvent(ticket: string, event: Publication, source: StudioSource, settings: StudioSettings,
  db: MarkdownBase, box: StudioOutbox, request: Request, token: string) {
  const path = "items/" + source.key;
  const remote = destination((await request(path)).item, source, settings);
  if (event.attemptedBody) {
    if (remote.comments.includes(event.attemptedBody)) { box.acknowledge(event.seq); return; }
    if (event.confirming) { box.waitForReceipt(event.seq); return; }
  }
  if (event.status) {
    const desired = event.status === "todo" ? 0 : event.status === "done" || event.status === "cancelled" ? 2 : 1;
    const current = categories.indexOf(String(remote.category));
    if (current < 0) throw new StudioError("cannot verify the current status category.");
    if (desired > current) {
      const { statuses } = await request("backlogs/" + settings.backlog + "/statuses");
      if (!Array.isArray(statuses)) throw new StudioError("cannot read the backlog’s status categories.");
      const target = statuses.map(object).find(s => s.category === categories[desired]);
      if (target) {
        if (!studioId(target.id)) throw new StudioError("cannot verify the destination status.");
        db.assertStudioTarget(ticket, source);
        const changed = object((await request(path, { method: "PATCH", data: { statusId: target.id } })).item);
        if (changed.id !== source.id || object(changed.status).category !== categories[desired])
          throw new StudioError("cannot confirm the status change. Publication will retry.");
      }
    }
  }
  const body = event.attemptedBody && !event.attemptedBody.includes(token) ? event.attemptedBody : comment(ticket, event, token);
  db.assertStudioTarget(ticket, source);
  box.sending(event.seq, body);
  const saved = object((await request(path + "/comments", { method: "POST", data: { body } })).comment);
  if (!studioId(saved.id) || saved.body !== body) throw new StudioError("cannot confirm the comment. Publication will retry.");
  box.acknowledge(event.seq);
}

export function createStudioPublish(settings: StudioSettings, db: MarkdownBase, send = fetch) {
  let offset = 0, blockedUntil = 0;
  const outstanding = new Map<string, string>();
  return async (signal?: AbortSignal): Promise<ImportResult> => {
    let retryAfterMs = 20_000, quota = false, busy = false;
    const started = Date.now();
    let targets: ReturnType<MarkdownBase["studioTargets"]>;
    try { targets = db.studioTargets(settings.origin); } catch {
      return { problems: ["Studio publication: cannot verify local provenance. Check the Markdown base."], retryAfterMs };
    }
    const ids = new Set(targets.map(t => t.ticket));
    for (const id of outstanding.keys()) if (!ids.has(id)) outstanding.delete(id);
    let token: string | undefined;
    for (let count = 0; count < targets.length && !signal?.aborted; count++) {
      if (count && Date.now() - started >= 10_000) { busy = true; break; }
      const { ticket, source } = targets[offset % targets.length];
      offset = (offset + 1) % targets.length;
      try {
        if (source.backlog !== settings.backlog) throw new StudioError("task belongs to another backlog. Check the Studio configuration.");
        const box = db.studioOutbox(ticket, source);
        try {
          if (box.next() && Date.now() >= blockedUntil) await box.deliver(async () => {
            for (let n = 0; n < 12 && !signal?.aborted; n++) {
              const event = box.next();
              if (!event || event.retryAt > Date.now()) return;
              try {
                try { token ??= readStudioCredential(settings.credential); } catch {
                  throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
                }
                const request: Request = (path, write) =>
                  studioRequest(new URL("/api/v1/" + path, settings.origin), token!, send, signal, write, "Publication");
                await publishEvent(ticket, event, source, settings, db, box, request, token);
              } catch (error) {
                if (!(error instanceof StudioError)) throw error;
                const delay = error.retryAfterMs || Math.min(3_600_000, 20_000 * 2 ** Math.min(event.attempts, 8));
                const denied = error.status === 403 && !!error.method;
                if (denied || error.status === 401 || error.kind === "network" || error.status === 429)
                  blockedUntil = Date.now() + Math.max(denied ? 60_000 : 0, delay);
                if (error.status === 429) { quota = true; retryAfterMs = delay; }
                const permanent = [400, 409, 413, 422].includes(error.status) || error.kind === "oversize";
                box.failed(event, error.message, delay, permanent, error.method === "POST" && error.status >= 400 && error.status < 500);
                return;
              }
              if (Date.now() - started >= 10_000) break;
            }
            if (box.next()) busy = true;
          });
          const messages = box.problems();
          if (messages.length) outstanding.set(ticket, ticket + ": Studio publication: " + messages.join(" "));
          else outstanding.delete(ticket);
        } finally { box.db.close(); }
      } catch (error) {
        const reason = error instanceof StudioError ? error.message : "cannot verify the publication journal or ticket provenance. Check the Markdown base.";
        outstanding.set(ticket, ticket + ": Studio publication: " + reason);
      }
    }
    const problems = [...outstanding.values()].slice(0, 64);
    if (outstanding.size > 64) problems.push("Studio publication: additional tasks also need attention.");
    return { problems, quota, retryAfterMs: busy && !quota ? 1_000 : retryAfterMs };
  };
}
