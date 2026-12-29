// Une action de ticket.read, dans la boucle de forge : ce qui lui manque est demandé, elle est envoyée,
// et la réponse tient en une ligne (design de la petite CLI, §6). Rien n'est envoyé sur un Ctrl-C, un
// texte vide ou un non. Le ticket est relu ensuite par son menu, quoi que l'hôte ait répondu.
import { randomUUID } from "node:crypto";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { describeParams } from "../../../../shared/src/workstation-api/describe.ts";
import type { Params, VerbName } from "../../../../shared/src/workstation-api/verbs.ts";
import { labelOf, planAction, type HostAction, type Question } from "../../services/host/action.ts";
import { UNKNOWN_OUTCOMES } from "../../services/host/answered.ts";
import { readTicketWhole, type TicketWhole } from "../../services/host/reading.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import { isStarted } from "../../../../shared/src/ticket/plan-summary.ts";
import { closeAfterCancel } from "../../services/git/pr-close.ts";
import { handsOver, resumes, waitForChange } from "./wait.ts";

const RESUMES = "The work resumes with the orchestrator: a free executor takes it up.";

const p = (s: string) => printableText(s);

// A text typed, or null for nothing (Ctrl-C, an empty text, no terminal).
async function typed(ctx: Context, label: string): Promise<string | null> {
  const t = await ctx.prompt.ask(label);
  return t === null || t.trim() === "" ? null : t;
}

// A text written in the human's editor, or null for nothing (no editor, an empty text, cancelled).
async function edited(ctx: Context, label: string): Promise<string | null> {
  const t = (await ctx.prompt.edit?.(label)) ?? null;
  return t === null || t.trim() === "" ? null : t.replace(/\s+$/, "");
}

// The answer to one question, or undefined when nothing was answered. A text is asked under the
// action's label (its key added when the action asks for more than one text).
async function answer(ctx: Context, q: Question, label: string, texts: number, verb: string): Promise<unknown> {
  // The reason of a cancellation is asked by its name (the label is the confirmation's), and an empty one is asked again.
  if (q.kind === "text" && verb === "ticket.cancel-subtask" && q.key === "reason") {
    for (let tries = 0; tries < 3; tries++) {
      const t = await ctx.prompt.ask("Reason for the cancellation");
      if (t === null) return undefined;
      if (t.trim() !== "") return t;
      ctx.out("A reason is needed to cancel: type it, or Ctrl-C to keep the sub-task.");
    }
    return undefined;
  }
  if (q.kind === "text") return (await typed(ctx, texts > 1 ? `${label} (${q.key})` : label)) ?? undefined;
  if (q.kind === "boolean") return (await ctx.prompt.confirm(q.key)) ?? undefined;
  const choices = q.choices ?? [];
  const n = await ctx.prompt.pick(q.key, choices);
  return n === null ? undefined : choices[n - 1];
}

/** Asks what the action lacks, sends it, and says the answer in one line. */
export async function runAction(ctx: Context, host: LaptopHost, id: string, a: HostAction, whole: TicketWhole, opts: { confirm?: string } = {}): Promise<void> {
  const label = labelOf(a);
  const plan = planAction(a);
  if (plan.kind === "unknown-verb") {
    ctx.out(`${label}: this forge is older than ${host.name} and cannot send it: forge update`);
    return;
  }
  if (plan.kind === "unavailable") {
    ctx.out(`${label}: not available here (it needs ${plan.key}): forge call ${a.verb}`);
    return;
  }
  const params: Record<string, unknown> = { ...a.params };
  if (plan.kind === "answer") return answerChain(ctx, host, id, plan.request, plan.revision, whole);
  const texts = plan.questions.filter((q) => q.kind === "text").length;
  for (const q of plan.questions) {
    const v = await answer(ctx, q, label, texts, a.verb);
    if (v === undefined) return nothing(ctx);
    params[q.key] = v;
  }
  // T-164: a yes that names what the approval does (computed by the loop, never an agent's text) replaces the generic one.
  if (opts.confirm !== undefined ? (await ctx.prompt.confirm(`${opts.confirm}?`)) !== true : plan.confirm && (await ctx.prompt.confirm(`${label}?`)) !== true) return nothing(ctx);
  const keys = new Set((describeParams(a.verb) ?? []).map((k) => k.key));
  // What the host only tells the label (the sub-tasks stacked on the one to cancel) is not sent. Only for this verb:
  // the other verbs send their action's params as the host gave them.
  if (a.verb === "ticket.cancel-subtask") for (const k of Object.keys(params)) if (!keys.has(k)) delete params[k];
  if (keys.has("id")) params.id = id;
  // ticket.decide-brief: the channel takes a gesture only with the decision "change" (T-188).
  if (keys.has("gesture") && (a.verb !== "ticket.decide-brief" || params.decision === "change")) params.gesture = randomUUID();
  // A gesture that hands the ticket over, taken or of unknown outcome: the loop waits for what comes back.
  const sent = await send(ctx, host, a.verb, params, label);
  if (sent === "refused") return;
  // T-221: a cancellation that went through leaves pull requests without object: closed from here, with this machine's gh.
  if (sent === "done" && (a.verb === "ticket.cancel" || a.verb === "ticket.cancel-subtask")) await closeAfterCancel(ctx, host, id, process.cwd(), (l) => ctx.out(l));
  const started = isStarted(whole.ticket.status);
  if (handsOver(a.verb, params, started)) await waitForChange(ctx, host, id, a.verb, params);
  else if (resumes(a.verb, params)) ctx.out(RESUMES);
  // T-164: the spec of a ticket that has started is written by forge and the change closes: no step of the Pilot follows.
  else if (a.verb === "ticket.approve" && params.file === "spec" && started) ctx.out("The spec is approved: forge writes it and closes the change; the Pilot has nothing to write, the ticket goes on.");
}

function nothing(ctx: Context): void {
  ctx.out("Nothing sent.");
}

/**
 * Answers one question, then the next one still open of the same ticket, until the last: the Pilot's questions one
 * after the other, or the executors' requests. Each can be skipped: nothing is sent and it stays open. Ctrl-C goes back
 * to the menu. Once something was answered, the loop waits for what comes back.
 */
async function answerChain(ctx: Context, host: LaptopHost, id: string, first: number, revision: number | null, whole: TicketWhole): Promise<void> {
  const pilot = revision !== null;
  const seen = new Set<number>();
  let now: { request: number; revision: number | null } | undefined = { request: first, revision };
  let w = whole;
  let last: Record<string, unknown> | null = null;
  while (now !== undefined) {
    seen.add(now.request);
    const asked = await answerParams(ctx, now.request, now.revision, w);
    if (asked === null) {
      if (last === null) nothing(ctx);
      return;
    }
    if (asked === "skip") ctx.out(`${pilot ? "Question" : "Request"} ${now.request} skipped: it stays open.`);
    else {
      const params = { id, ...asked };
      const label = pilot ? `Answer question ${now.request}` : `Answer request ${now.request}`;
      if ((await send(ctx, host, "request.answer", params, label)) === "refused") return;
      last = params;
    }
    // The next one still open, as the host offers it now (a question the Pilot added included).
    try {
      w = (await readTicketWhole(ctx, host, id)).reply;
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
      return;
    }
    now = (w.actions ?? []).flatMap((x) => {
      if (x.verb !== "request.answer") return [];
      const r = Number(x.params.request);
      const rev = typeof x.params.revision === "number" ? x.params.revision : null;
      return (rev !== null) === pilot && !seen.has(r) ? [{ request: r, revision: rev }] : [];
    })[0];
  }
  if (last === null) return;
  if (handsOver("request.answer", last)) await waitForChange(ctx, host, id, "request.answer", last);
  else ctx.out(RESUMES);
}

// request.answer, written by hand: the request's or the question's text and its recommended answer;
// a question of the Pilot (a revision) may be accepted as recommended, a developer's request takes a text. "skip":
// nothing is sent; null: Ctrl-C, or nothing typed.
async function answerParams(ctx: Context, request: number, revision: number | null, whole: TicketWhole): Promise<Record<string, unknown> | "skip" | null> {
  const asked = whole.requests.find((r) => r.id === String(request)) ?? whole.preparation?.questions.find((q) => q.id === String(request));
  ctx.out("");
  if (asked !== undefined) {
    for (const l of p(asked.text).replace(/\n$/, "").split("\n")) ctx.out(l);
    if (asked.recommended !== null) ctx.out(`recommended: ${p(asked.recommended)}`);
  }
  const answerLabel = revision === null ? `Your answer to request ${request}` : `Your answer to question ${request}`;
  // The menu again after a no: nothing was sent, the human may retype, write elsewhere, accept or skip.
  const editor = ctx.prompt.edit !== undefined;
  const how = ["Type an answer (one line)", ...(editor ? ["Write it in my editor (several lines)"] : [])];
  const pilotMenu = revision !== null;
  for (;;) {
    const items = pilotMenu ? ["Accept the recommended answer", ...how, "Skip this question"] : [...how, "Skip this request"];
    const n = await ctx.prompt.pick(pilotMenu ? `Question ${request}` : `Request ${request}`, items);
    if (n === null) return null;
    if (n === items.length) return "skip";
    if (pilotMenu && n === 1) return { request, accept: true, revision };
    const way = n - (pilotMenu ? 1 : 0);
    const text = way === 1 ? await typed(ctx, answerLabel) : await edited(ctx, answerLabel);
    if (text === null) return null;
    // Nothing leaves unread: the whole text is shown, and a no goes back to the menu.
    ctx.out("");
    ctx.out("Your answer, as it will be sent:");
    for (const l of p(text).replace(/\n+$/, "").split("\n")) ctx.out(`  ${l}`);
    const ok = await ctx.prompt.confirm("Send this answer?");
    if (ok === null) return null;
    if (!ok) continue;
    return revision === null ? { request, text } : { request, text, revision };
  }
}

async function send(ctx: Context, host: LaptopHost, verb: string, params: Record<string, unknown>, label: string): Promise<"done" | "unknown" | "refused"> {
  const a = await callHost(ctx, host, verb as VerbName, params as Params<VerbName>);
  if (a.ok) {
    const d = a.data as { already?: unknown; pilot?: unknown; warnings?: { message?: unknown }[] };
    const already = d.already === true ? " (it was already done)" : "";
    const pilot = d.pilot === "told" ? ", the Pilot was told" : d.pilot === "started" ? ", the Pilot was started"
      : d.pilot === "not told" ? ", the Pilot was not told" : "";
    ctx.out(`${label}: done${already}${pilot}.`);
    for (const w of d.warnings ?? []) ctx.out(`  warning: ${p(String(w.message ?? ""))}`);
    return "done";
  }
  if (UNKNOWN_OUTCOMES.includes(a.error.code)) {
    ctx.err(`${label}: ${host.name} did not say whether it was done (${p(a.error.message)}); the ticket is read again.`);
    return "unknown";
  }
  ctx.err(`${a.error.code}: ${p(a.error.message)}`);
  return "refused";
}
