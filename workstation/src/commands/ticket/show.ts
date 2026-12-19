// `forge ticket <id>`, on the human's machine (briefs spec, §6.6):
// read the ticket from the host, never from a session on it. `--json` prints the host's line as it
// is (docs/reading.md); otherwise a readable form, every text from the ticket base passed through
// printableText.
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { followUpLines } from "../../../../shared/src/ticket/follow-up.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { dependsNote, guarded, pendingNote, readRevision, readTicketWhole, readTickets, stuckLines, waitsFor, type ReadingOptions, type TicketLine, type TicketWhole } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import { effectiveNote, shownEffective, type EffectivePriority } from "../../../../shared/src/ticket/effective-priority.ts";
import { proofsLeft } from "../../../../shared/src/ticket/required-checks.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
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
  const proofs = proofsLeft(reply.comments);
  const line: TicketLine = {
    id: t.id, title: t.title, status: t.status, priority: t.priority, held: reply.held, lastQa: reply.lastQa, prs: [], awaits: reply.awaits ?? null,
    proofsLeft: proofs.length, waiting: reply.requests.filter((r) => r.answer === null).length, subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 },
  };
  const w = waitsFor(line);
  ctx.out(`${t.id} [${t.status}] P${t.priority}${effective === undefined ? "" : ` (${effectiveNote(effective)})`} ${p(t.title)}${w === null ? "" : `  (${w})`}`);
  if (typeof t.createdBy === "string") ctx.out(`created on a screen by ${p(t.createdBy)}`);
  const dep = dependsNote(reply, true);
  if (dep !== null) ctx.out(`${dep}  (forge ticket ${t.id} undepend <ticket> removes one)`);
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
  // The review report first (spec T-24): the proofs only the human can make at its head (#380), then what
  // the human must look at, what was done and verified. Without a report, the proofs alone, one a line.
  const stored = reply.reviewReport != null && (t.status === "human-review" || t.status === "pr-review") ? reply.reviewReport.text : null;
  // The report was written once, at entry: its proofs section lists what was left then. What is left now
  // (the Pilot notes some done) is read from the comments, so the stored section is replaced, or dropped.
  const report = stored === null ? null : withProofs(stored, proofs);
  if (report !== null) {
    ctx.out("");
    for (const l of p(report).replace(/\n$/, "").split("\n")) ctx.out(l);
  } else if (proofs.length > 0) {
    ctx.out("");
    ctx.out(`Proofs left for you (${proofs.length}):`);
    for (const l of proofs) ctx.out(`  ${p(l)}`);
  }
  // The QA's follow-up proposal (T-52): written by an agent, shown as text; nothing is created until you accept.
  if (reply.followUp != null) {
    const f = reply.followUp;
    ctx.out("");
    // Les lignes de la proposition, chaque texte d'agent sur une ligne (shared/src/ticket/follow-up.ts).
    const [head, where, ...points] = followUpLines(f, false);
    ctx.out(`Follow-up proposed by the QA: ${p(head!)}  (${f.state === "pending" ? `not decided: forge ticket ${t.id} follow-up accept|refuse; proposal ${p(f.comment)}` : f.state === "refused" ? "refused, nothing was created" : f.state === "withdrawn" ? "withdrawn by the QA, nothing was created" : `accepted: ${p(f.ticket ?? "?")}`})`);
    ctx.out(`  ${p(where!)}`);
    for (const l of points) ctx.out(`  ${p(l)}`);
  }
  ctx.out("");
  for (const l of p(t.description).replace(/\n$/, "").split("\n")) ctx.out(l);
  const prep = reply.preparation ?? null;
  if (prep !== null) {
    // A ticket prepared on a screen (lot 4): its phase, who owes the next step, its questions and versions.
    ctx.out("");
    const who = prep.pilot.state === "working" ? `the Pilot works on the ${prep.pilot.on ?? "ticket"}` : "waits for you";
    ctx.out(`Preparation: ${p(prep.phase)} (${prep.phase === "launched" ? "launched" : who})`);
    for (const q of prep.questions) {
      ctx.out(`  question ${p(q.id)} (revision ${q.revision}): ${p(q.text.split("\n", 1)[0] ?? "")}`);
      ctx.out(q.answer === null
        ? `    proposed: ${p(q.recommended ?? "")}  (answer it: open the ticket in forge)`
        : `    answer: ${p(q.answer.split("\n", 1)[0] ?? "")}`);
    }
    for (const file of ["spec", "split"] as const) {
      for (const v of prep[file].revisions) {
        const unapproved = v.approvedAt === null ? `, not approved${file === "spec" ? `: forge ticket ${t.id} --spec shows it` : ""}` : "";
        ctx.out(`  ${file} revision ${v.revision}${v.approvedAt === null ? "" : " (approved)"}: ${p(v.note)}${unapproved ? `  (${unapproved.slice(2)})` : ""}`);
      }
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
  if (replacing !== null) ctx.out(`  ${p(replacing)}`);
  if (reply.subtasks.length === 0) ctx.out("  none yet");
  for (const s of [...reply.subtasks].sort((a, b) => a.rank - b.rank)) {
    const kind = s.kind === "fix" ? `fix of ${s.fixes ?? "?"}` : s.kind;
    // Its title (lot 3), else the first line of its text (a host from before).
    const title = s.title ?? s.text.split("\n", 1)[0] ?? "";
    ctx.out(`  ${s.id}  ${s.status}  ${kind}  ${s.branch ?? "-"}  ${p(title)}`);
    // What it waits for while the ticket is replaced on its base: a ready sub-task is not always work to do.
    const w = waits.get(s.id);
    if (w !== undefined) ctx.out(`      ${waitsLine(w, p([...(s.runs ?? [])].reverse().find((r) => r.endedAt === null)?.executor ?? "") || undefined)}`);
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
      ctx.out(`  request ${p(r.id)} on ${p(r.subtask)}:`);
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

// The report with its "## Proofs left for you (n)" section replaced by the proofs left now (none: dropped).
export function withProofs(report: string, proofs: string[]): string {
  const lines = report.split("\n");
  const at = lines.findIndex((l) => /^## Proofs left for you \(/.test(l));
  if (at < 0) return report;
  let end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  if (end < 0) end = lines.length;
  const fresh = proofs.length === 0 ? [] : [`## Proofs left for you (${proofs.length})`, "", ...proofs.map((l) => `- ${l}`), ""];
  return [...lines.slice(0, at), ...fresh, ...lines.slice(end)].join("\n");
}
