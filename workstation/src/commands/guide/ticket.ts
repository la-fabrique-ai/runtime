// Un ticket dans la boucle de forge (design de la petite CLI, §5) : le lire ; les actions que l'hôte
// renvoie, dans son ordre ; celles qui tournent sur cette machine, selon le statut ; revenir. Le ticket
// est relu après chaque action, et son menu montré de nouveau.
import { existsSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { labelOf, type HostAction } from "../../services/host/action.ts";
import { readRevision, readTicketWhole, type TicketWhole } from "../../services/host/reading.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import { reviewSettingsPath } from "../../services/review/command.ts";
import { cmdComments } from "../git/comments.ts";
import { cmdFetch } from "../git/fetch.ts";
import { cmdPreview } from "../git/preview.ts";
import { cmdReview } from "../git/review.ts";
import { cmdReviewSetup } from "../git/review-setup.ts";
import { cmdShip } from "../git/ship.ts";
import { confirmText, itemFateLine, summaryLines } from "../../../../shared/src/ticket/plan-summary.ts";
import { planView } from "../../services/host/plan-view.ts";
import { printTicket } from "../ticket/show.ts";
import { runAction } from "./run-action.ts";

export type Leave = "back" | "quit";
type Entry = { label: string; run?: () => Promise<unknown> };

const p = (s: string) => printableText(s);

/** One ticket's menu, until Back, Ctrl-C or Esc. */
export async function ticketMenu(ctx: Context, host: LaptopHost, id: string): Promise<Leave> {
  for (;;) {
    let whole: TicketWhole;
    try {
      whole = (await readTicketWhole(ctx, host, id)).reply;
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
      return "back";
    }
    const t = whole.ticket;
    const entries: Entry[] = [
      { label: "Read the ticket", run: () => readEntry(ctx, host, whole) },
      ...hostEntries(ctx, host, id, whole),
      ...localEntries(ctx, host, id, t.status),
      { label: "Back" },
    ];
    const n = await ctx.prompt.pick(`${t.id} · ${p(t.title)} · ${t.status}`, entries.map((e) => e.label));
    if (n === null) return "back"; // Ctrl-C or Esc: one level up, never out of forge
    const entry = entries[n - 1]!;
    if (entry.run === undefined) return "back";
    try {
      await entry.run();
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
    }
  }
}

type Reviewed = "spec" | "split";
const reviewed = (a: HostAction): { file: Reviewed; revision: number } | null => {
  if (a.verb !== "ticket.approve" && a.verb !== "ticket.request-change") return null;
  const { file, revision } = a.params;
  return (file === "spec" || file === "split") && typeof revision === "number" ? { file, revision } : null;
};

// The host's actions, in its order. Approving a version and asking a change of it are one entry, where the first of
// them stood: its review, which shows the version whole before either is offered.
function hostEntries(ctx: Context, host: LaptopHost, id: string, whole: TicketWhole): Entry[] {
  // A host that offers the comment (T-145) offers note and tell for an older screen: the comment takes their place here.
  const all = whole.actions ?? [];
  const actions = all.some((a) => a.verb === "ticket.comment") ? all.filter((a) => a.verb !== "ticket.note" && a.verb !== "ticket.tell") : all;
  const entries: Entry[] = [];
  const grouped = new Set<string>();
  for (const a of actions) {
    const r = reviewed(a);
    if (r === null) {
      entries.push({ label: labelOf(a), run: () => runAction(ctx, host, id, a, whole) });
      continue;
    }
    const key = `${r.file} ${r.revision}`;
    if (grouped.has(key)) continue;
    grouped.add(key);
    const same = actions.filter((b) => { const x = reviewed(b); return x !== null && x.file === r.file && x.revision === r.revision; });
    entries.push({ label: `Review the ${r.file}, version ${r.revision}`, run: () => reviewEntry(ctx, host, id, r.file, r.revision, same, whole) });
  }
  return entries;
}

// A version whole (the spec's text; each sub-task of the split: its title, its repository, what it covers, its
// text), then what the host offers on it. Each gesture goes with the version shown; Back sends nothing.
async function reviewEntry(ctx: Context, host: LaptopHost, id: string, file: Reviewed, revision: number, offered: HostAction[], whole: TicketWhole): Promise<void> {
  const v = (await readRevision(ctx, host, id, file, String(revision))).reply;
  ctx.out("");
  ctx.out(`The ${file}, version ${v.revision}${v.approvedAt === null ? "" : " (approved)"}:`);
  // T-162: the Pilot deposited this version while the human was reviewing; a note of forge says so, the Pilot's note is data.
  if (whole.preparation?.[file].revisions.find((r) => r.revision === v.revision)?.depositedInReview === true) {
    ctx.out("  (deposited by the Pilot during the review, not as an answer to your gesture: read it before you approve)");
  }
  if (v.note.trim() !== "") ctx.out(`  (the Pilot's note: ${p(v.note)})`);
  if (v.text !== null) for (const l of p(v.text).replace(/\n$/, "").split("\n")) ctx.out(`  ${l}`);
  // T-164: after the launch, each item says its sub-task and its fate on a line of its own, apart from its text, and the
  // summary of what approving does comes before the menu. A host without the fates shows the version as before.
  const approving = offered.some((a) => a.verb === "ticket.approve");
  const view = file === "split" ? planView(whole, v.items, approving && v.approvedAt === null) : { changeOpen: false, fates: false, summary: null };
  for (const [i, it] of (v.items ?? []).entries()) {
    ctx.out("");
    ctx.out(`  ${i + 1}. ${p(it.title)}  (repository ${p(it.repository)})`);
    const fate = view.fates ? itemFateLine("loop", it, view.changeOpen) : null;
    if (fate !== null) ctx.out(`     ${fate}`);
    if (it.covers.length > 0) ctx.out(`     covers: ${it.covers.map(p).join("; ")}`);
    for (const l of p(it.text).replace(/\n$/, "").split("\n")) ctx.out(`     ${l}`);
  }
  ctx.out("");
  if (view.summary !== null) {
    ctx.out("Approving this version:");
    for (const l of summaryLines("loop", view.summary)) ctx.out(`  ${l}`);
    ctx.out("");
  }
  const confirm = view.summary?.needsConfirmation === true ? confirmText("loop", view.summary, v.revision) : undefined;
  const shown = offered.map((a) => ({ ...a, params: { ...a.params, revision: v.revision } }));
  const choices = [
    ...shown.filter((a) => a.verb === "ticket.approve").map((a) => ({ label: "Approve", run: () => runAction(ctx, host, id, a, whole, confirm === undefined ? {} : { confirm }) })),
    ...shown.filter((a) => a.verb === "ticket.request-change").map((a) => ({ label: "Ask for a change", run: () => runAction(ctx, host, id, a, whole) })),
    { label: "Back", run: undefined },
  ];
  const n = await ctx.prompt.pick(`The ${file}, version ${v.revision}`, choices.map((c) => c.label));
  const run = n === null ? undefined : choices[n - 1]!.run;
  if (run !== undefined) await run();
}

// What runs on this machine, by status (§5): the existing commands, unchanged.
function localEntries(ctx: Context, host: LaptopHost, id: string, status: string): Entry[] {
  const opts = { host: host.name };
  const ship: Entry = { label: "Ship it", run: () => cmdShip(ctx, id, opts) };
  if (status === "human-review") {
    return [
      { label: "Fetch its stack", run: () => cmdFetch(ctx, { ...opts, ticket: id }) },
      { label: "Preview it", run: () => cmdPreview(ctx, id, opts) },
      // With a review command set, the review; without one, setting it (#335).
      existsSync(reviewSettingsPath())
        ? { label: "Review the diff", run: () => cmdReview(ctx, id, opts) }
        : { label: "Set up a review command", run: () => cmdReviewSetup(ctx) },
      ship,
    ];
  }
  if (status === "pr-review") return [{ label: "Read the PR comments", run: () => cmdComments(ctx, id, opts) }, ship];
  return [];
}

// What `forge ticket <id>` prints, then the last spec and split, the open requests and questions in full.
async function readEntry(ctx: Context, host: LaptopHost, whole: TicketWhole): Promise<void> {
  printTicket(ctx, whole);
  const prep = whole.preparation ?? null;
  for (const file of ["spec", "split"] as const) {
    const last = prep?.[file].revisions.at(-1);
    if (last === undefined) continue;
    const v = (await readRevision(ctx, host, whole.ticket.id, file, String(last.revision))).reply;
    ctx.out("");
    ctx.out(`The ${file}, version ${v.revision}${v.approvedAt === null ? "" : " (approved)"}:`);
    if (v.text !== null) for (const l of p(v.text).replace(/\n$/, "").split("\n")) ctx.out(`  ${l}`);
    const view = file === "split" ? planView(whole, v.items, false) : null;
    for (const [i, it] of (v.items ?? []).entries()) {
      ctx.out(`  ${i + 1}. ${p(it.title)} (${p(it.repository)})`);
      const fate = view?.fates ? itemFateLine("loop", it, view.changeOpen) : null;
      if (fate !== null) ctx.out(`     ${fate}`);
    }
  }
  for (const q of prep?.questions.filter((x) => x.answer === null) ?? []) {
    ctx.out("");
    ctx.out(`Question ${p(q.id)} of the Pilot${q.type ? ` (${q.type})` : ""}:`);
    for (const l of p(q.text).replace(/\n$/, "").split("\n")) ctx.out(`  ${l}`);
    if (q.recommended !== null) ctx.out(`  recommended: ${p(q.recommended)}`);
  }
}
