import type { MarkdownBase } from "../tickets/markdown-base.ts";
import { commentHash, studioText, type Publication, StudioOutbox } from "../tickets/studio-outbox.ts";
import { studioId, type StudioSettings, type StudioSource } from "../tickets/studio-source.ts";
import { readStudioCredential } from "./studio-credential.ts";
import type { ImportResult } from "./studio.ts";
import { object, StudioError, studioRequest } from "./studio-http.ts";

function comment(ticket: string, event: Publication, token: string, tail: string) {
  const head = "Forge · " + ticket + " · " + event.heading + "\n\n";
  let text = studioText(event.text, token);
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
function studioCategory(status: Publication["status"]) {
  return status === "todo" ? "todo" : status === "done" || status === "cancelled" ? "done" : "in_progress";
}
async function publishEvent(ticket: string, event: Publication | undefined, source: StudioSource, settings: StudioSettings,
  db: MarkdownBase, box: StudioOutbox, request: Request, token: string) {
  const path = "items/" + source.key;
  const category = studioCategory(event?.status ?? null);
  let target: Record<string, unknown> | undefined;
  if (event?.status) {
    const { statuses } = await request("backlogs/" + settings.backlog + "/statuses");
    if (!Array.isArray(statuses)) throw new StudioError("cannot read the backlog’s status categories.");
    target = statuses.map(object).find(s => s.category === category);
    if (target && !studioId(target.id)) throw new StudioError("cannot verify the destination status.");
  }
  const remote = destination((await request(path)).item, source, settings);
  box.resumeReads();
  const current = categories.indexOf(String(remote.category));
  const refusal = box.transitionRefusal();
  const wanted = refusal?.category ? categories.indexOf(refusal.category) : undefined;
  if (wanted !== undefined && current >= wanted) box.clearTransitionRefusal();
  else if (!event) box.deferStatusRead();
  else if (refusal?.issue) box.clearStatusReadError();
  if (!event) return false;
  const tail = "\n\n[forge " + ticket + " · " + event.seq + " · " + event.marker + "]";
  const head = "Forge · " + ticket + " · " + event.heading + "\n\n";
  const signed = remote.comments.filter(text => text.startsWith(head) && text.endsWith(tail));
  if (signed.length) {
    const edited = event.attemptedHash !== null && !signed.some(text => commentHash(text) === event.attemptedHash);
    box.acknowledge(event.seq, edited);
    return true;
  }
  if (event.confirming) { box.waitForReceipt(event.seq); return false; }
  if (target) {
    if (current < 0) throw new StudioError("cannot verify the current status category.");
    if (categories.indexOf(category) > current) {
      db.assertStudioTarget(ticket, source);
      try {
        const changed = object((await request(path, { method: "PATCH", data: { statusId: target.id as string } })).item);
        if (changed.id !== source.id || object(changed.status).category !== category)
          throw new StudioError("cannot confirm the status change. Publication will retry.");
        if (wanted !== undefined && categories.indexOf(category) >= wanted) box.clearTransitionRefusal();
      } catch (error) {
        if (!(error instanceof StudioError && error.kind !== "scope" && [403, 409, 422].includes(error.status))) throw error;
        box.transitionRefused(error.status, category);
      }
    }
  }
  db.assertStudioTarget(ticket, source);
  const body = comment(ticket, event, token, tail);
  box.sending(event.seq, body);
  const saved = object((await request(path + "/comments", { method: "POST", data: { body } })).comment);
  if (!studioId(saved.id) || saved.body !== body) throw new StudioError("cannot confirm the comment. Publication will retry.");
  box.acknowledge(event.seq);
  return true;
}

export function createStudioPublish(settings: StudioSettings, db: MarkdownBase, send = fetch) {
  let offset = 0, blockedUntil = 0, authFailures = 0;
  let authProbe: string | undefined;
  const outstanding = new Map<string, string>();
  return async (signal?: AbortSignal): Promise<ImportResult> => {
    let retryAfterMs = 20_000, quota = false, busy = false;
    const started = Date.now();
    let wakeAt = Infinity;
    const notices: string[] = [];
    const confirmations: (() => void)[] = [];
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
        try { token ??= readStudioCredential(settings.credential); } catch {
          throw new StudioError("cannot read the private token file. Check its ownership and run forge team up.");
        }
        const box = db.studioOutbox(ticket, source, token);
        try {
          let lastReadError: string | undefined;
          if (Date.now() < blockedUntil && ticket !== authProbe) wakeAt = Math.min(wakeAt, blockedUntil);
          else if (box.next() || box.transitionRefusal()) await box.deliver(async () => {
            for (let n = 0; n < 12 && !signal?.aborted; n++) {
              const event = box.next();
              if (!event && n > 0) return;
              const at = box.nextReadAt(event);
              if (at === undefined) return;
              if (at > Date.now()) { wakeAt = Math.min(wakeAt, at); return; }
              try {
                const request: Request = (path, write) =>
                  studioRequest(new URL("/api/v1/" + path, settings.origin), token!, send, signal, write, "Publication");
                if (await publishEvent(ticket, event, source, settings, db, box, request, token!)) authFailures = 0;
                if (ticket === authProbe) { authProbe = undefined; blockedUntil = 0; }
              } catch (error) {
                if (!(error instanceof StudioError)) throw error;
                if (error.status === 429 || error.status === 401 || error.kind === "scope") {
                  const now = Date.now();
                  quota = error.status === 429;
                  // Ce ticket peut revérifier son refus pendant le recul global du jeton.
                  authProbe = !quota && box.transitionRefusal()?.category ? ticket : undefined;
                  const delay = quota ? error.retryAfterMs : Math.min(3_600_000, 20_000 * 2 ** Math.min(authFailures++, 8));
                  blockedUntil = now + delay;
                  const ticketDelay = authProbe ? Math.max(20_000, error.retryAfterMs) : delay;
                  box.pauseReads(now + ticketDelay, quota ? null : error.message);
                  if (event && error.method === "POST") box.rejectedPost(event.seq);
                  if (quota) retryAfterMs = delay;
                  else wakeAt = Math.min(wakeAt, now + ticketDelay);
                  return;
                }
                box.resumeReads();
                const permanent = error.method === "POST" && [400, 409, 413, 422].includes(error.status);
                const delay = Math.min(3_600_000, (permanent ? 30_000 : 20_000) * 2 ** Math.min(event?.attempts ?? 0, 8));
                if (event) box.failed(event, error.message, delay, permanent ? error.status : 0, error.method === "POST" && error.status >= 400 && error.status < 500);
                else if (error.status === 404) {
                  box.clearTransitionRefusal();
                  lastReadError = error.message;
                } else box.deferStatusRead(error.message);
                return;
              }
              if (Date.now() - started >= 10_000) break;
            }
            if (box.next()) busy = true;
          });
          const edited = box.edited(64 - notices.length);
          if (edited.length) {
            const folder = box.folder;
            confirmations.push(() => StudioOutbox.confirmEdited(folder, edited));
            for (const { seq } of edited) notices.push(ticket + ": Studio publication: The comment for event " + seq + " was edited in Studio. Publication continues.");
          }
          const messages = box.problems();
          if (lastReadError) messages.push(lastReadError);
          if (messages.length) outstanding.set(ticket, ticket + ": Studio publication: " + messages.join(" "));
          else outstanding.delete(ticket);
        } finally { box.db.close(); }
      } catch (error) {
        const reason = error instanceof StudioError ? error.message : "cannot verify the publication journal or ticket provenance. Check the Markdown base.";
        outstanding.set(ticket, ticket + ": Studio publication: " + reason);
      }
    }
    const all = [...notices, ...outstanding.values()];
    const problems = all.slice(0, 64);
    if (all.length > 64) problems.push("Studio publication: additional tasks also need attention.");
    if (!quota) retryAfterMs = Math.min(busy ? 1_000 : retryAfterMs, Math.max(1, wakeAt - Date.now()));
    return { problems, quota, retryAfterMs, afterReport() {
      for (const confirm of confirmations) {
        try { confirm(); } catch { /* Un journal indisponible rejouera son avis. */ }
      }
    } };
  };
}
