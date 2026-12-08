// `forge tickets` and `forge ticket <id>`, on the human's machine (briefs
// spec, §6.6): read the tickets from the host, never from a session on it.
// `--json` prints the host's line as it is (docs/reading.md); otherwise a
// readable form, every text from the ticket base passed through printableText.
import { pickTicketOr2 } from "../laptop/pick-ticket.ts";
import { ForgeError, type Context } from "../context.ts";
import { printableText } from "../printable.ts";
import { onProtocol } from "../laptop/answered.ts";
import { readRevision, readTicketWhole, readTickets, Unreachable, type Stuck, type TicketLine } from "../laptop/reading.ts";
import { selectHost } from "../laptop/state.ts";
import { isTicketId, TICKET_STATUSES } from "../tickets/model.ts";

export type ReadingOptions = { host?: string; json?: boolean; file?: "spec" | "answers" | "split"; revision?: { file: string; n: string } };

const p = (s: string) => printableText(s);

// What a prepared ticket waits for (lot 4), in words.
const PREPARATION_WAITS: Record<string, string> = {
  question: "waits for your answers to the Pilot's questions", "spec-request": "waits for you to ask for the spec",
  "spec-approval": "waits for your approval of the spec", "split-approval": "waits for your approval of the split",
};
const KNOWN_AWAITS = ["answer", "review", "merge"];

// What waits for the human, by order of precedence; null: nothing.
export function waitsFor(t: TicketLine): string | null {
  if (t.held) return "waits for you after two failed QAs";
  if (typeof t.awaits === "string" && Object.hasOwn(PREPARATION_WAITS, t.awaits)) return PREPARATION_WAITS[t.awaits]!;
  // A value of a newer host: shown as it is, never dropped.
  if (typeof t.awaits === "string" && !KNOWN_AWAITS.includes(t.awaits)) return `waits for you (${p(t.awaits)})`;
  if (t.waiting > 0) return `waits for ${t.waiting} ${t.waiting === 1 ? "answer" : "answers"}`;
  if (t.status === "human-review") return "waits for your review";
  if (t.status === "pr-review") return "waits for the merge";
  return null;
}

// Where the ticket stands against its base (conflicts and sync, §5.5); null: on its tip, or nothing to say.
export function baseNote(t: TicketLine): string | null {
  const b = t.baseBranch ?? "its base";
  if (t.base === "behind") return `behind ${p(b)}`;
  if (t.base === "rebasing") return `rebasing on ${p(b)}`;
  return null;
}

// What keeps a ticket from moving, one line each, indented under it: the
// orchestrator's text and, when it waits, the minutes to its next try.
export function stuckLines(problems: Stuck[] | undefined, now: number = Date.now()): string[] {
  return (problems ?? []).map((x) => {
    const at = x.retryAt === null ? NaN : Date.parse(x.retryAt);
    const wait = Number.isFinite(at) && at > now ? ` (next try in ${Math.ceil((at - now) / 60_000)} min)` : "";
    return `    stuck: ${p(x.text)}${wait}`;
  });
}

// A host or a control container that does not answer: exit 2, nothing on stdout. With --json,
// the host's answer line instead, as forge call prints it.
async function guarded(ctx: Context, json: boolean | undefined, run: () => Promise<number>): Promise<number> {
  try {
    return await onProtocol(ctx, json, run);
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}

export async function cmdTickets(ctx: Context, statuses: string[], opts: ReadingOptions = {}): Promise<number> {
  for (const s of statuses) {
    if (!(TICKET_STATUSES as readonly string[]).includes(s)) throw new ForgeError(`${p(s)} is not a ticket status (${TICKET_STATUSES.join(", ")})`);
  }
  const host = await selectHost(ctx, opts.host);
  return guarded(ctx, opts.json, async () => {
    const { raw, reply } = await readTickets(ctx, host, statuses);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    if (reply.tickets.length === 0) ctx.out("no ticket under way");
    for (const t of reply.tickets) {
      const w = waitsFor(t);
      const b = baseNote(t);
      ctx.out(`${t.id}  ${t.status}  ${p(t.title)}${w === null ? "" : `  (${w})`}${b === null ? "" : `  (${b})`}`);
      for (const l of stuckLines(t.problems)) ctx.out(l);
    }
    const shown = new Set(reply.tickets.flatMap((t) => (t.problems ?? []).map((x) => x.text)));
    const waiting = reply.tickets.filter((t) => waitsFor(t) !== null).length;
    if (waiting > 0) ctx.out(`${waiting} ${waiting === 1 ? "ticket waits" : "tickets wait"} for you.`);
    for (const pr of reply.problems) if (!shown.has(pr)) ctx.out(`problem: ${p(pr)}`);
    return 0;
  });
}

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
    return 0;
  });
}
