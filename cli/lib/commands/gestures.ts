// The gestures of a screen on a ticket it prepares (lot 4, §6), on the human's
// machine: `forge prepare`, `forge ticket note`, `forge tell`, `forge spec
// request`, `forge request-change`, `forge approve`, and `forge answer` on a
// question of the Pilot. Each builds its request, a text read from
// --body-file, and sends it to `forge team gesture` on the host on stdin,
// never in an argv. The host answers one JSON line (--json prints it as it
// is); a refusal by phase or by a stale version carries its code to the
// diagnostic (decision 89).
//
// `forge ticket new` creates a ticket (decisions 96 and 97): no ticket id in
// the request; the host's line names the ticket created.
import { readFileSync } from "node:fs";
import { ForgeError, type Context } from "../context.ts";
import { GestureRefused, isDiagnostic, UsageError } from "../diagnostic.ts";
import { printableText } from "../printable.ts";
import { remoteExec } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { isBranchBase, isGesture, isLabel, isRepoName, isTicketId } from "../tickets/model.ts";

export type GestureKind = "prepare" | "note" | "tell" | "spec-request" | "request-change" | "approve" | "new";
export type GestureOptions = {
  host?: string; json?: boolean; by?: string; gesture?: string; revision?: string; bodyFile?: string; accept?: boolean;
  // forge ticket new.
  title?: string; repository?: string; base?: string;
};

const USAGES: Record<GestureKind, string> = {
  prepare: "forge prepare <ticket> [--by <name>] [--json]",
  note: "forge ticket note <ticket> --body-file <file> --gesture <id> [--by <name>] [--json]",
  tell: "forge tell <ticket> --body-file <file> --gesture <id> [--by <name>] [--json]",
  "spec-request": "forge spec request <ticket> [--by <name>] [--json]",
  "request-change": "forge request-change <ticket> <spec|split> --revision <r> --body-file <file> --gesture <id> [--by <name>] [--json]",
  approve: "forge approve <ticket> <spec|split> --revision <r> [--by <name>] [--json]",
  new: "forge ticket new --title <title> --body-file <file> --gesture <id> [--repository <name>] [--base <branch>] [--by <name>] [--json]",
};

// A title, one line (the channel bounds its length).
function titleOf(v: string | undefined, usage: string): string {
  if (v === undefined || v.trim() === "" || /[\r\n]/.test(v)) throw new UsageError(`--title takes one line: ${usage}`);
  return v;
}

// A text of the human, read whole from its file.
export function bodyOf(file: string | undefined, usage: string): string {
  if (file === undefined) throw new UsageError(`--body-file is required: ${usage}`);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    throw new ForgeError(`cannot read ${file}: ${(e as NodeJS.ErrnoException).code ?? String(e)}`);
  }
  if (text.trim() === "") throw new ForgeError(`${file} is empty: nothing was sent`);
  return text;
}

export function revisionOf(v: string | undefined, usage: string, min: number): number {
  if (v === undefined || !/^(0|[1-9][0-9]{0,8})$/.test(v) || Number(v) < min) throw new UsageError(`--revision takes a number from ${min}: ${usage}`);
  return Number(v);
}

export function byOf(v: string | undefined): { by?: string } {
  if (v === undefined) return {};
  if (!isLabel(v)) throw new UsageError("--by takes a name of one line, at most 64 bytes, without control characters");
  return { by: v };
}

function gestureOf(v: string | undefined, usage: string): string {
  if (!isGesture(v)) throw new UsageError(`--gesture takes 1 to 64 characters of A-Z, a-z, 0-9, ., _ and -: ${usage}`);
  return v;
}

function requestOf(kind: GestureKind, args: string[], opts: GestureOptions): Record<string, unknown> {
  const usage = USAGES[kind];
  if (kind === "new") {
    if (args.length > 0) throw new UsageError(usage);
    if (opts.repository !== undefined && !isRepoName(opts.repository)) throw new UsageError(`--repository takes a repository name: ${usage}`);
    if (opts.base !== undefined && (!isBranchBase(opts.base) || opts.base.startsWith("stack:"))) throw new UsageError(`--base takes a branch name: ${usage}`);
    return {
      op: "new", title: titleOf(opts.title, usage), text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage),
      ...(opts.repository === undefined ? {} : { repository: opts.repository }), ...(opts.base === undefined ? {} : { base: opts.base }), ...byOf(opts.by),
    };
  }
  const twoArgs = kind === "request-change" || kind === "approve";
  const [id, file, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0 || (twoArgs ? file !== "spec" && file !== "split" : file !== undefined)) throw new UsageError(usage);
  const by = byOf(opts.by);
  switch (kind) {
    case "prepare":
    case "spec-request":
      return { op: kind, id, ...by };
    case "note":
    case "tell":
      return { op: kind, id, text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage), ...by };
    case "request-change":
      return { op: kind, id, file, revision: revisionOf(opts.revision, usage, 1), text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage), ...by };
    case "approve":
      return { op: kind, id, file, revision: revisionOf(opts.revision, usage, 1), ...by };
  }
}

// What the host's line says, in one sentence.
function said(op: unknown, r: Record<string, unknown>): string {
  const again = r.already === true;
  if (op === "new") return `${r.ticket}: ${again ? "already created by this gesture" : "created, todo"}.`;
  if (op === "cancel") return `${r.ticket}: ${again ? "already cancelled" : "cancelled"}.`;
  if (op === "retry") return `${r.ticket}: ${again ? "nothing was waiting" : "the orchestrator tries again at its next turn"}.`;
  const pilot = r.pilot === "told" ? "; the Pilot was told" : r.pilot === "started" ? "; the Pilot's session was started and told" : "";
  return `${r.ticket}: ${r.already === true ? "already done" : "done"}, phase ${typeof r.phase === "string" ? r.phase : "none"}${pilot}.`;
}

// Sends a request to `forge team gesture` and prints its answer.
export async function sendGesture(ctx: Context, hostName: string | undefined, req: Record<string, unknown>, json: boolean): Promise<number> {
  const host = await selectHost(ctx, hostName);
  const r = await remoteExec(ctx, host, ["forge", "team", "gesture"], JSON.stringify(req));
  if (r.code === 1) {
    const lines = r.stderr.trim().split("\n");
    const last = lines.at(-1) ?? "";
    if (isDiagnostic(last)) {
      const d = JSON.parse(last) as { error: { code: string; message: string; current?: number } };
      if (d.error.code === "phase" || d.error.code === "stale") throw new GestureRefused(printableText(d.error.message), d.error.code, d.error.current);
    }
    // Un refus que forge team gesture lève lui-même sort sur l'hôte en `Error: …` :
    // ce préfixe est celui de l'hôte ; celui de la machine de dev vient de runWithDiagnostic.
    throw new ForgeError(printableText(r.stderr.trim().replace(/^Error: /m, "")) || `${host.name} refused the gesture`);
  }
  if (r.code !== 0) {
    ctx.err(printableText(r.stderr.trim()) || `${host.name} does not answer (exit code ${r.code})`);
    return 2;
  }
  const raw = r.stdout.trim().split("\n").at(-1) ?? "";
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new ForgeError(`${host.name} answered something that is not a gesture's answer`);
  }
  const ticketOk = req.op === "new" ? isTicketId(v.ticket) : v.ticket === req.id;
  if (v.version !== 1 || !ticketOk || typeof v.already !== "boolean") throw new ForgeError(`${host.name} answered something that is not a gesture's answer`);
  ctx.out(json ? raw : printableText(said(req.op, v)));
  return 0;
}

export async function cmdGesture(ctx: Context, kind: GestureKind, args: string[], opts: GestureOptions = {}): Promise<number> {
  return sendGesture(ctx, opts.host, requestOf(kind, args, opts), opts.json === true);
}
