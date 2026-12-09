// `forge ticket <id>` and `forge ticket <id> revision`, on the human's machine (briefs spec, §6.6):
// read the ticket from the host, never from a session on it. `--json` prints the host's line as it
// is (docs/reading.md); otherwise a readable form, every text from the ticket base passed through
// printableText.
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { guarded, readRevision, readTicketWhole, stuckLines, waitsFor, type ReadingOptions, type TicketLine, type TicketWhole } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";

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
  const version = opts.revision;
  if (version !== undefined) {
    if ((version.file !== "spec" && version.file !== "split") || !/^[1-9][0-9]{0,8}$/.test(version.n)) {
      throw new ForgeError("forge ticket <id> revision takes spec or split and a revision number: forge ticket T-3 revision spec 2");
    }
    return guarded(ctx, opts.json, async () => {
      const { raw, reply: v } = await readRevision(ctx, host, id!, version.file, version.n);
      if (opts.json) {
        ctx.out(raw);
        return 0;
      }
      ctx.out(`${id}, ${v.file} revision ${v.revision}${v.approvedAt === null ? "" : ` (approved${v.approvedBy === null ? "" : ` by ${p(v.approvedBy)}`})`}`);
      ctx.out(`  ${p(v.note)}`);
      ctx.out("");
      if (v.text !== null) for (const l of p(v.text).replace(/\n$/, "").split("\n")) ctx.out(l);
      for (const [i, it] of (v.items ?? []).entries()) {
        ctx.out(`${i + 1}. ${p(it.title)} (${p(it.repository)})`);
        for (const c of it.covers) ctx.out(`   covers: ${p(c)}`);
        for (const l of p(it.text).replace(/\n$/, "").split("\n")) ctx.out(`   ${l}`);
      }
      return 0;
    });
  }
  return guarded(ctx, opts.json, async () => {
    const { raw, reply } = await readTicketWhole(ctx, host, id);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    if (opts.file !== undefined) {
      const text = reply.mission[opts.file];
      if (text === null) throw new ForgeError(`${id} has no ${opts.file} file`);
      for (const l of p(text).replace(/\n$/, "").split("\n")) ctx.out(l);
      return 0;
    }
    printTicket(ctx, reply);
    return 0;
  });
}

// What `forge ticket <id>` prints of a ticket read whole; the loop of forge prints it the same way.
export function printTicket(ctx: Context, reply: TicketWhole): void {
  const t = reply.ticket;
  const line: TicketLine = {
    id: t.id, title: t.title, status: t.status, priority: t.priority, held: reply.held, lastQa: reply.lastQa, prs: [], awaits: reply.awaits ?? null,
    waiting: reply.requests.filter((r) => r.answer === null).length, subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 },
  };
  const w = waitsFor(line);
  ctx.out(`${t.id} [${t.status}] P${t.priority} ${p(t.title)}${w === null ? "" : `  (${w})`}`);
  if (typeof t.createdBy === "string") ctx.out(`created on a screen by ${p(t.createdBy)}`);
  for (const l of stuckLines(reply.problems)) ctx.out(l);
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
        ? `    proposed: ${p(q.recommended ?? "")}  (forge answer ${t.id} ${p(q.id)} --accept --revision ${q.revision})`
        : `    answer: ${p(q.answer.split("\n", 1)[0] ?? "")}`);
    }
    for (const file of ["spec", "split"] as const) {
      for (const v of prep[file].revisions) {
        ctx.out(`  ${file} revision ${v.revision}${v.approvedAt === null ? "" : " (approved)"}: ${p(v.note)}  (forge ticket ${t.id} revision ${file} ${v.revision})`);
      }
    }
  }
  if (reply.briefs.length > 0) {
    ctx.out("");
    ctx.out("Briefs:");
    for (const b of reply.briefs) ctx.out(`  ${p(b.path)}${b.present ? "" : "  (gone from the store)"}`);
  }
  ctx.out("");
  ctx.out("Sub-tasks:");
  if (reply.subtasks.length === 0) ctx.out("  none yet");
  for (const s of [...reply.subtasks].sort((a, b) => a.rank - b.rank)) {
    const kind = s.kind === "fix" ? `fix of ${s.fixes ?? "?"}` : s.kind;
    // Its title (lot 3), else the first line of its text (a host from before).
    const title = s.title ?? s.text.split("\n", 1)[0] ?? "";
    ctx.out(`  ${s.id}  ${s.status}  ${kind}  ${s.branch ?? "-"}  ${p(title)}`);
    if (s.pr !== null) ctx.out(`      ${p(s.pr)}`);
  }
  const open = reply.requests.filter((r) => r.answer === null);
  if (open.length > 0) {
    ctx.out("");
    ctx.out("Waiting for you:");
    for (const r of open) {
      ctx.out(`  request ${p(r.id)} on ${p(r.subtask)}:`);
      for (const l of p(r.text).replace(/\n$/, "").split("\n")) ctx.out(`    ${l}`);
      if (r.recommended !== null) ctx.out(`    recommended: ${p(r.recommended)}`);
      ctx.out(`    answer it: forge answer ${t.id} ${p(r.id)}`);
    }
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
