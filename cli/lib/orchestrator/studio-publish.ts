import type { MarkdownBase } from "../tickets/markdown-base.ts";
import type { Publication } from "../tickets/studio-outbox.ts";
import { studioId, type StudioSettings, type StudioSource } from "../tickets/studio-source.ts";
import { readStudioCredential } from "./studio-credential.ts";
import type { ImportResult } from "./studio.ts";
import { object, StudioError, studioRequest } from "./studio-http.ts";

// Ne pas envoyer une partie d'un secret en tronquant d'abord le texte.
const privatePatterns = [
  /\b(?:bearer|basic)\s+\S+|-----BEGIN [^\n-]*(?:KEY|CERTIFICATE)-----/i,
  /(?:^|[^a-z0-9])(?:password|passwd|secret|token|api[_-]?key|mot de passe)["']?\s*[:=]\s*\S/i,
  /\b(?:gh[pousr]_|[a-z][a-z0-9]{0,24}_pat_|sk-(?:proj-)?|AKIA|xox[baprs]-)[\w-]{8,}/i,
  /:\/\/[^/\s]+:[^/\s]+@|\bfile:\/\//i,
  /(?:^|[\s('"=\x60])(?:~?\/|[a-z]:\\|\\\\|\$\{?HOME\}?\/)\S/im,
  /^[ \t]*(?:at .+:\d+:\d+\)?|Traceback \(most recent call last\)|\[(?:debug|info|warn|error)\]|(?:DEBUG|INFO|WARN|ERROR)\s|20\d\d-\d\d-\d\dT\S+\s)/im,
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
  return { marker, body: head + text + tail };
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

export function createStudioPublish(settings: StudioSettings, db: MarkdownBase, send = fetch) {
  let offset = 0;
  const outstanding = new Map<string, string>();
  return async (signal?: AbortSignal): Promise<ImportResult> => {
    let retryAfterMs = 20_000;
    const started = Date.now();
    let targets: ReturnType<MarkdownBase["studioTargets"]>;
    try {
      targets = db.studioTargets(settings.origin);
    } catch {
      return { problems: ["Studio publication: cannot verify local provenance. Check the Markdown base."], retryAfterMs };
    }
    const ids = new Set(targets.map(t => t.ticket));
    for (const id of outstanding.keys()) if (!ids.has(id)) outstanding.delete(id);
    let token: string | undefined;
    const request = (path: string, write?: Parameters<typeof studioRequest>[4]) => {
      try { token ??= readStudioCredential(settings.credential); } catch {
        throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
      }
      return studioRequest(new URL("/api/v1/" + path, settings.origin), token, send, signal, write, "Publication");
    };
    let busy = false;
    let quota = false;
    for (let count = 0; count < targets.length && !signal?.aborted; count++) {
      const { ticket, source } = targets[offset % targets.length];
      offset = (offset + 1) % targets.length;
      try {
        if (source.backlog !== settings.backlog) throw new StudioError("task belongs to another backlog. Check the Studio configuration.");
        const box = db.studioOutbox(ticket, source);
        try {
          if (!box.next()) { outstanding.delete(ticket); continue; }
          await box.deliver(async () => {
            for (let n = 0; n < 12 && !signal?.aborted; n++) {
              const event = box.next();
              if (!event) break;
              const path = "items/" + source.key;
              const remote = destination((await request(path)).item, source, settings);
              const { marker, body } = comment(ticket, event, token!);
              if (event.status) {
                const category = event.status === "todo" ? "todo" :
                  event.status === "done" || event.status === "cancelled" ? "done" : "in_progress";
                if (remote.category !== category) {
                  const { statuses } = await request("backlogs/" + settings.backlog + "/statuses");
                  if (!Array.isArray(statuses)) throw new StudioError("cannot read the backlog’s status categories.");
                  // La route garantit l’ordre (order, id). Une catégorie absente laisse le commentaire de phase.
                  const target = statuses.map(object).find(s => s.category === category);
                  if (target) {
                    if (!studioId(target.id)) throw new StudioError("cannot verify the destination status.");
                    db.assertStudioTarget(ticket, source);
                    const changed = object((await request(path, { method: "PATCH", data: { statusId: target.id } })).item);
                    if (changed.id !== source.id || object(changed.status).category !== category)
                      throw new StudioError("cannot confirm the status change. Publication will retry.");
                  }
                }
              }
              if (!remote.comments.some(text => text.endsWith("\n\n" + marker))) {
                db.assertStudioTarget(ticket, source);
                const saved = object((await request(path + "/comments", { method: "POST", data: { body } })).comment);
                if (!studioId(saved.id) || saved.body !== body) throw new StudioError("cannot confirm the comment. Publication will retry.");
              }
              box.acknowledge(event.seq);
              if (Date.now() - started > 10_000) break;
            }
            if (box.next()) busy = true;
            outstanding.delete(ticket);
          });
        } finally { box.db.close(); }
      } catch (error) {
        const issue = error instanceof StudioError ? error : new StudioError("cannot read the local publication journal. Check the Markdown base.");
        outstanding.set(ticket, ticket + ": Studio publication: " + issue.message);
        if (issue.retryAfterMs || issue.status === 401 || issue.status === 0 && issue.message.startsWith("could not reach")) {
          quota = issue.status === 429;
          retryAfterMs = issue.retryAfterMs || retryAfterMs;
          break;
        }
      }
      if (Date.now() - started > 10_000) { busy = true; break; }
    }
    const problems = [...outstanding.values()].slice(0, 64);
    if (outstanding.size > 64) problems.push("Studio publication: additional tasks also need attention.");
    return { problems, quota, retryAfterMs: busy && !quota && retryAfterMs === 20_000 ? 1_000 : retryAfterMs };
  };
}
