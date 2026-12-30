// `forge ticket <id>`, on the human's machine (briefs spec, §6.6):
// read the ticket from the host, never from a session on it. `--json` prints the host's line as it
// is (docs/reading.md); otherwise a readable form, every text from the ticket base passed through
// printableText.
import { KO_LIMIT } from "../../../../shared/src/ticket/verdicts.ts";
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { dependsNote, guarded, pendingNote, pilotNote, readRevision, readTicketWhole, readTickets, stageNote, stuckLines, waitsFor, type ReadingOptions, type TicketLine, type TicketWhole } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import { priorityWord } from "../../../../shared/src/ticket/priority-words.ts";
import { effectiveNote, shownEffective, type EffectivePriority } from "../../../../shared/src/ticket/effective-priority.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { lastRoundLines } from "../../../../shared/src/ticket/last-round.ts";
import { recordLinesText } from "../../../../shared/src/ticket/qa-record-reading.ts";
import { ticketText } from "../../../../shared/src/ticket/dossier-text.ts";
import { itemFateLine, summaryLines } from "../../../../shared/src/ticket/plan-summary.ts";
import { planView } from "../../services/host/plan-view.ts";
import { REPLACING_LINE, replacedAfterShip, RESHIP_LINE } from "../../../../shared/src/ticket/delivered.ts";
import { shippedOnce } from "../../../../shared/src/ticket/waiting.ts";
import { replacementLine, replacementOf, replacementsOf, waitsLine } from "../../../../shared/src/ticket/replacement.ts";

const p = (s: string) => printableText(s);

const TICKET_USAGE = "forge ticket takes a ticket id, such as T-3: forge ticket <id> [--json] [--spec|--answers|--split]";

export async function cmdTicket(ctx: Context, id: string | undefined, opts: ReadingOptions = {}): Promise<number> {
  if (id !== undefined && !isTicketId(id)) throw new ForgeError(TICKET_USAGE);
  const host = await selectHost(ctx, opts.host);
  if (id === undefined) {
    const picked = await pickTicketOr2(ctx, host, { statuses: [], verb: "show", usage: TICKET_USAGE });
    if (picked === null) return 2;
    id = picked;
  }
  return guarded(ctx, opts.json, async () => {
    const { raw, reply } = await readTicketWhole(ctx, host, id);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    // The last version of the spec of a ticket prepared on a screen, before its approval: the version, said as not
    // approved (on stderr: stdout stays the text alone).
    const lastSpec = reply.preparation?.spec.revisions.at(-1);
    if (opts.file === "spec" && lastSpec !== undefined && lastSpec.approvedAt === null) {
      const v = (await readRevision(ctx, host, id, "spec", String(lastSpec.revision))).reply;
      ctx.err(`The spec of ${id}, version ${v.revision}, is not approved yet.`);
      for (const l of p(v.text ?? "").replace(/\n$/, "").split("\n")) ctx.out(l);
      return 0;
    }
    if (opts.file !== undefined) {
      const text = reply.mission[opts.file];
      if (text === null) throw new ForgeError(`${id} has no ${opts.file} file`);
      for (const l of p(text).replace(/\n$/, "").split("\n")) ctx.out(l);
      return 0;
    }
    // The effective priority (T-79) needs who waits for this ticket, which `ticket.read` does not say: the whole list does.
    // A host that cannot say it, or a list that fails, leaves the own priority.
    const effective = await readTickets(ctx, host, []).then(({ reply: list }) => shownEffective(list.tickets).get(id), () => undefined);
    printTicket(ctx, reply, effective);
    return 0;
  });
}

// What `forge ticket <id>` prints of a ticket read whole; the loop of forge prints it the same way.
export function printTicket(ctx: Context, reply: TicketWhole, effective?: EffectivePriority): void {
  const t = reply.ticket;
  const line: TicketLine = {
    id: t.id, title: t.title, status: t.status, priority: t.priority, held: reply.held, lastQa: reply.lastQa, prs: [], awaits: reply.awaits ?? null,
    waiting: reply.requests.filter((r) => r.answer === null).length, subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 },
  };
  const w = waitsFor(line);
  ctx.out(`${t.id} [${t.status}] priority ${priorityWord(t.priority)}${effective === undefined ? "" : ` (${effectiveNote(effective)})`} ${p(t.title)}${w === null ? "" : `  (${w})`}`);
  const where = stageNote(reply);
  if (where !== null) ctx.out(where);
  // T-173: at the head, before the report and the other lines: a held ticket says what the last QA round reproaches; the earlier rounds come apart, with the one fate the program knows.
  if (reply.lastRound != null) {
    ctx.out("");
    for (const l of lastRoundLines(reply.lastRound)) ctx.out(p(l));
  }
  // T-155: held after three refusals of the QA, with the gestures offered.
  // T-237.2: not once the human accepted that refusal: the ticket is then to review, and the "accepted by" line below says so.
  if (reply.heldCause === "three-refusals" && reply.accepted == null) {
    ctx.out(`held after ${KO_LIMIT} refusals of the QA in a row: ${(reply.offered ?? []).includes("relaunch") ? `forge ticket ${t.id} relaunch (your instruction on stdin) sends the remaining defects back to work with it` : "the defects stay in the ticket"}`);
  }
  // T-155: a refusal accepted early: the ticket is not yours yet, it waits for the short QA that produces the dossier.
  if (reply.awaiting === "dossier") ctx.out("waiting for the dossier: you accepted the QA's last refusal; a short QA (no verdict) produces the dossier, then the ticket comes to you");
  // T-155: what was accepted of the last refusal, by whom and when; or the gesture that accepts it.
  if (reply.accepted != null) {
    ctx.out(`accepted by ${p(reply.accepted.by)} at ${p(reply.accepted.at)} despite the QA's refusal (verdict ${reply.accepted.event}), ${reply.accepted.defects.length} defect${reply.accepted.defects.length === 1 ? "" : "s"}:`);
    for (const d of [...reply.accepted.defects.filter((x) => x.security), ...reply.accepted.defects.filter((x) => !x.security)]) {
      ctx.out(`  ${d.security ? "[security] " : ""}${d.subtask === null ? "(transverse)" : p(d.subtask)}: ${p(d.text)}`);
    }
  } else if ((reply.offered ?? []).includes("accept")) {
    ctx.out(`forge ticket ${t.id} accept accepts the defects of the QA's refusal and ships despite it (it asks first, naming them)`);
  }
  if (typeof t.createdBy === "string") ctx.out(`created on a screen by ${p(t.createdBy)}`);
  // The options the human ticked (T-133): what is let through without them.
  for (const o of t.options ?? []) ctx.out(`option ${p(o.option)}: ticked by ${p(o.by)} at ${p(o.at)}${o.option === "launch" ? "" : " (it approves the next version without a person reading it)"}`);
  const dep = dependsNote(reply, true);
  if (dep !== null) ctx.out(`${dep}  (forge ticket ${t.id} undepend <ticket> removes one)`);
  if (reply.chain) ctx.out(`chained by ${p(reply.chain.by)}: it starts from the ticket it waits for as soon as that one passes its QA (forge ticket ${t.id} chain off removes it)`);
  if (reply.pass) {
    const i = reply.pass.interrupted;
    ctx.out(`passes now, by ${p(reply.pass.by)} (forge ticket ${t.id} pass off removes the mark)${i ? `; it stopped the ${p(i.mission)} mission of ${p(i.ticket)}${i.subtask === null ? "" : ` (${p(i.subtask)})`}` : ""}`);
  }
  // Each review deposited: what it waits for, or that it is closed (the ticket is cancelled or done).
  for (const r of reply.pendingFixes ?? []) {
    const closed = r.wait === "closed";
    ctx.out(closed ? `review ${p(r.review)}: ${r.fixes.length} fix${r.fixes.length === 1 ? "" : "es"} deposited, never created: closed with the ticket`
      : `review ${p(r.review)}: ${pendingNote(r.fixes.length, r.wait)}`);
    for (const f of r.fixes) ctx.out(`  ${f.fixes === null ? "ticket" : `fix of ${p(f.fixes)}`}: ${p(f.title)}`);
  }
  // A review the host refused stays here with its reason, until it is redeposited or discarded (T-45).
  for (const r of reply.refusedFixes ?? []) {
    ctx.out(`review ${p(r.review)}: REFUSED, nothing was created: ${p(r.reason)} (the Pilot redeposits it or discards it)`);
    for (const f of r.fixes) ctx.out(`  ${f.fixes === null ? "ticket" : `fix of ${p(f.fixes)}`}: ${p(f.title)}`);
  }
  for (const l of stuckLines(reply.problems)) ctx.out(l);
  // The review report (spec T-24): what the human must look at, what was done and verified.
  const stored = reply.reviewReport != null && (t.status === "human-review" || t.status === "pr-review") ? reply.reviewReport.text : null;
  if (stored !== null) {
    ctx.out("");
    for (const l of p(stored).replace(/\n$/, "").split("\n")) ctx.out(l);
  }
  // T-148: what the QA verified, line by line, when the stored review report (which carries it) is not shown.
  if (stored === null && reply.record != null) {
    const t2 = recordLinesText(reply.record);
    if (t2.verified.length > 0 || t2.toReverify.length > 0) {
      ctx.out("");
      ctx.out("What the QA verified:");
      for (const l of t2.verified) ctx.out(`  ${p(l)}`);
      if (t2.toReverify.length > 0) {
        ctx.out("To re-verify, not redone:");
        for (const l of t2.toReverify) ctx.out(`  ${p(l)}`);
      }
    }
  }
  ctx.out("");
  // T-147: a ticket that passed its QA shows the summary the QA wrote in place of the text drawn from its plan.
  for (const l of p(ticketText(t.description, reply.dossier)).replace(/\n$/, "").split("\n")) ctx.out(l);
  // T-156: the walkthrough, in the order of reading, each step with its sensitivity and its files; an agent's text, shown as data.
  const tour = reply.tour ?? null;
  if (tour !== null) {
    ctx.out("");
    ctx.out(`Walkthrough${tour.complete ? "" : " (NOT COMPLETE: forge put together what no step covered)"}${tour.sensitivity === null ? "" : `, sensitivity ${p(tour.sensitivity)}`}:`);
    tour.steps.forEach((s, i) => {
      ctx.out(`  ${i + 1}. [${p(s.sensitivity)}] ${p(s.title)}${s.subtasks === undefined ? "" : `  (${s.subtasks.map(p).join(", ")})`}`);
      ctx.out(`     ${p(s.reason)}`);
      for (const f of s.files) ctx.out(`     ${p(f.path)}${f.ranges === undefined ? "" : `:${f.ranges.map((r) => `${r.from}-${r.to}`).join(",")}`}`);
    });
    for (const [id, level] of Object.entries(tour.subtasks)) ctx.out(`  sensitivity of ${p(id)}: ${p(level)}`);
  }
  // T-166: a walkthrough the host could not check, or that the QA did not render, is said with its cause (words of the host's closed list).
  if (reply.tourState !== undefined && reply.tourState !== null) {
    ctx.out("");
    ctx.out(`Walkthrough: ${reply.tourState.state === "none" ? "none" : "NOT CHECKED"} (${p(reply.tourState.cause)}); the sensitivity of the ticket is unknown.`);
  }
  const prep = reply.preparation ?? null;
  if (prep !== null) {
    // A ticket prepared on a screen (lot 4): its phase, who owes the next step, its questions and versions.
    ctx.out("");
    const who = pilotNote(prep) ?? (prep.pilot.state === "working" ? `the Pilot works on the ${prep.pilot.on ?? "ticket"}` : "waits for you");
    ctx.out(`Preparation: ${p(prep.phase)} (${prep.phase === "launched" ? "launched" : who})`);
    for (const q of prep.questions) {
      ctx.out(`  question ${p(q.id)}${q.type ? ` [${q.type}]` : ""} (revision ${q.revision}): ${p(q.text.split("\n", 1)[0] ?? "")}`);
      ctx.out(q.answer === null
        ? `    proposed: ${p(q.recommended ?? "")}  (answer it: open the ticket in forge)`
        : `    answer: ${p(q.answer.split("\n", 1)[0] ?? "")}`);
    }
    // T-152: forge's own note, never the Pilot's: no question was asked and the human did not ask for the spec.
    if (prep.spec.withoutQuestion === true) ctx.out(`  spec: ${p(prep.spec.notice ?? "written without any question and without your request")}`);
    for (const file of ["spec", "split"] as const) {
      for (const v of prep[file].revisions) {
        const unapproved = v.approvedAt === null ? `, not approved${file === "spec" ? `: forge ticket ${t.id} --spec shows it` : ""}` : "";
        ctx.out(`  ${file} revision ${v.revision}${v.approvedAt === null ? "" : " (approved)"}: ${p(v.note)}${unapproved ? `  (${unapproved.slice(2)})` : ""}`);
        // How it was approved (T-133): a gesture, who and when; an option, the reserved name and who ticked it: a text no person read.
        if (v.depositedInReview === true) ctx.out("    deposited by the Pilot during the review (a note of forge says so), not as an answer to a gesture");
        const a = v.approval;
        if (a?.kind === "gesture") ctx.out(`    approved by ${p(a.by ?? "the human")} at ${p(a.at)}`);
        if (a?.kind === "automatic") ctx.out(`    approved automatically (${p(a.by)}) by an option ticked by ${p(a.optionBy ?? "the human")} at ${p(a.at)}: an agent's text that no person read`);
      }
    }
  }
  // T-164: the version of the plan waiting for approval on a ticket that has started and changes: each item with its
  // sub-task and its fate, then what approving does. Without the fates (an older host), nothing here, as before.
  const pending = (reply.actions ?? []).find((a) => a.verb === "ticket.approve" && a.params.file === "split");
  const last = prep?.split.revisions.at(-1);
  if (pending !== undefined && last !== undefined && last.revision === pending.params.revision && prep?.split.items != null) {
    const view = planView(reply, prep.split.items, true);
    if (view.fates && view.summary !== null) {
      ctx.out("");
      ctx.out(`Plan waiting for your approval (version ${last.revision}):`);
      for (const [i, it] of prep.split.items.entries()) ctx.out(`  ${i + 1}. ${itemFateLine("ticket", it, view.changeOpen) ?? "-"}  ${p(it.title)}`);
      for (const l of summaryLines("ticket", view.summary)) ctx.out(`  ${l}`);
    }
  }
  if (reply.briefs.length > 0) {
    ctx.out("");
    ctx.out("Briefs:");
    for (const b of reply.briefs) ctx.out(`  ${p(b.path)}${b.version === undefined ? "" : `  (from version ${b.version})`}${b.present ? "" : "  (gone from the store)"}`);
  }
  ctx.out("");
  ctx.out("Sub-tasks:");
  const { waits, replacement } = replacementOf(t.status, reply.subtasks);
  const replacing = replacementLine(replacement);
  // T-199 : un ticket livré replacé après un conflit avec main le dit ; et, de retour à l'humain, « à relivrer » (même raison d'état `review`).
  if (replacing !== null) ctx.out(`  ${p(replacing)}${shippedOnce(reply.comments) ? ` · ${REPLACING_LINE}` : ""}`);
  if (t.status === "human-review" && replacedAfterShip(reply.comments)) ctx.out(`  ${RESHIP_LINE(t.id)}`);
  if (reply.subtasks.length === 0) ctx.out("  none yet");
  for (const s of [...reply.subtasks].sort((a, b) => a.rank - b.rank)) {
    const kind = s.kind === "fix" ? `fix of ${s.fixes ?? "?"}` : s.kind;
    // Its title (lot 3), else the first line of its text (a host from before).
    const title = s.title ?? s.text.split("\n", 1)[0] ?? "";
    ctx.out(`  ${s.id}  ${s.status}  ${kind}  ${s.branch ?? "-"}  ${p(title)}`);
    // What it waits for while the ticket is replaced on its base: a ready sub-task is not always work to do.
    const w = waits.get(s.id);
    if (w !== undefined) ctx.out(`      ${waitsLine(w, p([...(s.runs ?? [])].reverse().find((r) => r.endedAt === null)?.executor ?? "") || undefined)}`);
    if (s.resolves != null) ctx.out(`      resolution of the replacement of ${p(s.resolves)}${s.status === "cancelled" ? " (no commit on top: nothing to ship, its report is kept)" : ""}`);
    if (s.repairsMerged !== undefined) ctx.out(`      repairs ${p(s.repairsMerged.repairs)}, whose pull request is merged: placed on ${p(s.repairsMerged.branch)}`);
    if (s.pr !== null) ctx.out(`      ${p(s.pr)}`);
  }
  if ((reply.prProposals ?? []).length > 0) {
    ctx.out("");
    ctx.out("Proposed pull requests (shown, and editable, by forge ship):");
    for (const pr of reply.prProposals ?? []) {
      ctx.out(`  ${pr.subtask}: ${p(pr.title)}`);
      for (const l of p(pr.body).replace(/\n$/, "").split("\n")) if (l !== "") ctx.out(`      ${l}`);
    }
  }
  const open = reply.requests.filter((r) => r.answer === null);
  if (open.length > 0) {
    ctx.out("");
    ctx.out("Waiting for you:");
    for (const r of open) {
      ctx.out(`  request ${p(r.id)} on ${p(r.subtask)}${r.type ? ` [${r.type}]` : ""}:`);
      for (const l of p(r.text).replace(/\n$/, "").split("\n")) ctx.out(`    ${l}`);
      if (r.recommended !== null) ctx.out(`    recommended: ${p(r.recommended)}`);
      ctx.out("    answer it: open the ticket in forge");
    }
  }
  // What became of the stack when its base moved (T-42): replayed by the program, or sent to an agent.
  const replacements = replacementsOf(reply.comments);
  if (replacements.length > 0) {
    ctx.out("");
    ctx.out("Replacement (the stack put back on its base):");
    for (const r of replacements) ctx.out(`  ${r.subtask ?? "-"}  ${r.by === "program" ? "by the program" : "by an agent"}  ${p(r.line)}`);
  }
  if (reply.comments.length > 0) {
    ctx.out("");
    ctx.out("Comments:");
    for (const c of reply.comments) {
      // The name a screen gave (`--by`, lot 4), after the author.
      const by = c.by === undefined || c.by === null ? "" : `, by ${c.by}`;
      ctx.out(`  ${c.at.slice(0, 16).replace("T", " ")}  ${p(c.author)} (${p(c.kind + by)})`);
      for (const l of p(c.text).replace(/\n$/, "").split("\n")) ctx.out(`    ${l}`);
    }
  }
  const files = (["spec", "answers", "split"] as const).filter((k) => reply.mission[k] !== null);
  ctx.out("");
  ctx.out(files.length === 0 ? "mission files: none yet" : `mission files: ${files.map((k) => `${k} (forge ticket ${t.id} --${k})`).join(", ")}`);
}
