// Les verbes « Créer les tickets » d'un brief déposé (T-214, capacité `briefs.requests`) : la demande, son état, son retrait, et les options d'un
// brief sans ticket. Par le canal de l'humain seul : aucune lecture, aucun dépôt n'envoie une demande ; elle ne part que par `briefs.request-tickets`.
//
// La ligne que le Pilote reçoit est écrite ICI, de valeurs vérifiées : le nom du brief (`lineBrief`, la forme d'un nom de brief) et le mot de
// l'humain, nettoyé, d'une ligne, de 300 caractères au plus, sous la marque `human note:`. Aucun texte d'un brief, d'un ticket ou de l'hôte n'y entre.
import type { Context } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { AUTO_APPROVER } from "../../../shared/src/ticket/approval.ts";
import { isLabel, TICKET_STATUSES } from "../../../shared/src/ticket/model.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import { BRIEF_REQUEST_NOTE_MAX, cleanRequestNote } from "../../../shared/src/workstation-api/brief-request.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { briefsDir } from "../services/briefs/store.ts";
import { entryHash } from "../../../shared/src/ticket/brief-options.ts";
import { writeBriefOptions } from "../services/briefs/options.ts";
import { addRequest, expiredRequests, findRequest, readRequests, removeRequest, type BriefRequest } from "../services/briefs/requests.ts";
import { sessionInfo } from "../services/sessions/hc-session.ts";
import { lineBrief } from "../services/sessions/pilot-lines.ts";
import { dropNotice, NOTICE_MAX_CHARS, queueLine, queuedNotices, TELL_SETTLE_MS } from "../services/sessions/pilot-queue.ts";
import { CONTROL } from "../services/project/project.ts";
import { readControl } from "./control.ts";

// Le texte fixe de la demande : la forme de `openBriefNotice` (pilot.ts), l'humain demande ici les tickets du brief. Le mot, s'il y en a un, suit sous sa marque.
export function requestTicketsLine(brief: string, note: string): string {
  const base = `[forge] brief ${lineBrief(brief)}: the human asks you to create the tickets of this brief, by a gesture of the console; read the brief and its attachments`;
  return note === "" ? base : `${base}. human note: ${note}`;
}

// Le mot, nettoyé ; trop long, il est refusé (jamais coupé : l'humain voit ce qui part).
function noteOf(raw: string | undefined): string {
  const note = cleanRequestNote(raw ?? "");
  if ([...note].length > BRIEF_REQUEST_NOTE_MAX) throw new RpcError("usage", `the note for the Pilot is at most ${BRIEF_REQUEST_NOTE_MAX} characters on one line`);
  return note;
}

// Les chemins `<jeu>/<fichier>` des briefs des tickets que le contrôle tient, tous états : un ticket fini ou annulé compte, le brief « a des tickets ».
async function ticketLines(ctx: Context): Promise<{ id: string; briefs: string[]; queued: boolean; rank: number | null }[]> {
  const r = await readControl(ctx, { op: "tickets", status: [...TICKET_STATUSES] }) as { tickets?: unknown };
  if (!Array.isArray(r.tickets)) throw new RpcError("control-unreachable", "the control answered something unreadable");
  return r.tickets.map((t: Record<string, unknown>) => {
    const pilot = (typeof t.pilot === "object" && t.pilot !== null ? t.pilot : {}) as { queued?: unknown; rank?: unknown };
    return {
      id: typeof t.id === "string" ? t.id : "", briefs: Array.isArray(t.briefs) ? t.briefs.filter((b): b is string => typeof b === "string") : [],
      queued: pilot.queued === true, rank: typeof pilot.rank === "number" ? pilot.rank : null,
    };
  });
}
const cites = (paths: readonly string[], set: string, entry: string): boolean => paths.some((p) => p === `${set}/${entry}` || p.startsWith(`${set}/${entry}/`));

export async function requestTickets(ctx: Context, p: ProjectConfig, params: Params<"briefs.request-tickets">): Promise<Result<"briefs.request-tickets">> {
  const { set, entry } = params;
  // Le nom revérifié par la fonction des lignes du Pilote : un nom qui n'en est pas un ne part pas.
  let brief: string;
  try { brief = lineBrief(`${set}/${entry}`); } catch { throw new RpcError("usage", "not a brief of a set (such as product/first-brief.md)"); }
  const note = noteOf(params.note);
  if (entryHash(briefsDir(p), set, entry) === null) throw new RpcError("not-found", `${brief} is not a brief this host holds`);
  if ((await ticketLines(ctx)).some((t) => cites(t.briefs, set, entry))) throw new RpcError("refused", `${brief} already has tickets`);
  const line = requestTicketsLine(brief, note);
  if (line.length > NOTICE_MAX_CHARS) throw new RpcError("usage", "the note is too long for this brief name: shorten it");
  const kept = findRequest(set, entry);
  if (kept !== undefined && (await state(ctx, kept, Date.now())) !== "done") throw new RpcError("refused", `a request for ${brief} is already waiting or under way`);
  // La même ligne ne se met pas deux fois en file ; l'enregistrement a déjà refusé un second envoi, quel que soit le mot.
  if (queueLine(line) !== "queued") throw new RpcError("refused", `the request for ${brief} was not accepted by the Pilot's queue`);
  addRequest({ set, entry, at: Date.now(), note, line });
  return { set, entry, state: "queued", rank: Math.max(1, queuedNotices().indexOf(line) + 1) };
}

type RequestState = "queued" | "running" | "done";
// Une demande dont la ligne est tapée est « terminée » quand la session du Pilote est revenue au repos, la garde de 60 s passée (l'état de l'outil ne se
// met à jour qu'un instant après une ligne) ; une session qu'on ne lit pas, ou qui travaille, la laisse « en cours ».
async function state(ctx: Context, r: BriefRequest, now: number, rest?: boolean): Promise<RequestState> {
  if (queuedNotices().includes(r.line)) return "queued";
  // Une ligne qui n'est plus en file sans avoir été tapée (la file la plus ancienne cède) : rien n'est en cours, le geste revient.
  if (r.told === undefined) return "done";
  if (now - r.told < TELL_SETTLE_MS) return "running";
  const atRest = rest ?? await restNow(ctx);
  return atRest ? "done" : "running";
}
async function restNow(ctx: Context): Promise<boolean> {
  try {
    const s = (await sessionInfo(ctx, CONTROL, 7_000)).state;
    return s === "idle" || s === "done";
  } catch {
    return false;
  }
}

export async function readRequestsVerb(ctx: Context): Promise<Result<"briefs.requests">> {
  const now = Date.now();
  let all = readRequests();
  if (all.length === 0) return { requests: [] };
  // Le contrôle dit quels briefs ont des tickets (leur demande est alors finie : retirée) et quel ticket attend le Pilote devant les lignes.
  let lines: Awaited<ReturnType<typeof ticketLines>> | null = null;
  try { lines = await ticketLines(ctx); } catch { /* une lecture de moins : les états se disent quand même, sans retirer ni nommer */ }
  const waiting = (line: string) => queuedNotices().includes(line);
  for (const r of [...(lines === null ? [] : all.filter((x) => lines!.some((t) => cites(t.briefs, x.set, x.entry)))), ...expiredRequests(all, now, waiting)]) removeRequest(r.set, r.entry);
  all = readRequests();
  const notices = queuedNotices();
  const head = lines?.filter((t) => t.queued).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9))[0];
  const anyTold = all.some((r) => r.told !== undefined && !notices.includes(r.line));
  const rest = anyTold ? await restNow(ctx) : undefined;
  const requests: Result<"briefs.requests">["requests"] = [];
  for (const r of all) {
    const st = await state(ctx, r, now, rest);
    const rank = st === "queued" ? notices.indexOf(r.line) + 1 : 0;
    // Ce qu'une demande en file attend : la préparation d'un ticket (les lignes ne passent que sans ticket qui attend le Pilote), d'autres lignes, ou le Pilote.
    const waits = st !== "queued" ? undefined : head !== undefined ? "ticket" as const : rank > 1 ? "notices" as const : "pilot" as const;
    requests.push({
      set: r.set, entry: r.entry, at: new Date(r.at).toISOString(), note: r.note, state: st,
      ...(st === "queued" && { rank }), ...(waits !== undefined && { waits }), ...(waits === "ticket" && head !== undefined && { ticket: head.id }),
      ...(r.told !== undefined && { told: new Date(r.told).toISOString() }),
    });
  }
  return { requests };
}

export function withdrawRequest(params: Params<"briefs.request-withdraw">): Result<"briefs.request-withdraw"> {
  const { set, entry } = params;
  let brief: string;
  try { brief = lineBrief(`${set}/${entry}`); } catch { throw new RpcError("usage", "not a brief of a set"); }
  const kept = findRequest(set, entry);
  if (kept === undefined) throw new RpcError("not-found", `no request for ${brief}`);
  // La ligne reconstruite par l'hôte, jamais celle d'un client : elle doit être encore en file, sinon elle est tapée (ou perdue) : « déjà commencée ».
  const line = requestTicketsLine(brief, kept.note);
  if (kept.told !== undefined || line !== kept.line || !queuedNotices().includes(line)) throw new RpcError("stale", `the request for ${brief} has already begun`);
  dropNotice(line);
  removeRequest(set, entry);
  return { set, entry, withdrawn: true };
}

export async function setBriefOptions(ctx: Context, p: ProjectConfig, params: Params<"briefs.options-set">, by: string | null): Promise<Result<"briefs.options-set">> {
  const { set, entry, options } = params;
  const store = briefsDir(p);
  if (entryHash(store, set, entry) === null) throw new RpcError("not-found", `${set}/${entry} is not a brief this host holds`);
  // Un brief qui a des tickets : ses options sont celles de ses tickets, déjà posées par la page du brief.
  if ((await ticketLines(ctx)).some((t) => cites(t.briefs, set, entry))) throw new RpcError("refused", `${set}/${entry} already has tickets: their options are the tickets' own`);
  // Comme `forge briefs push` : liées au contenu courant de l'entrée ; une version de plus les remet à zéro. Sans option, elles se décochent.
  const name = isLabel(by) && by !== AUTO_APPROVER ? by : "console";
  writeBriefOptions(store, set, [entry], { by: name, options: [...options], request: true });
  return { set, entry, options: [...options] };
}
