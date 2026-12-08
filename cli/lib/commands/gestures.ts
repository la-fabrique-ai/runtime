// The gestures of a screen on a ticket it prepares (lot 4, §6), on the human's
// machine: `forge prepare`, `forge ticket note`, `forge tell`, `forge spec
// request`, `forge request-change`, `forge approve`, and `forge answer` on a
// question of the Pilot. Each builds its request, a text read from
// --body-file, and sends it to the host as one request of the protocol
// (`forge rpc`, docs/superpowers/specs/2026-12-06-host-rpc-design.md), the text
// on stdin, never in an argv. --json prints the answer line, as forge call
// does, a refusal included (its code, and `current` for stale).
//
// `forge ticket new` creates a ticket (decisions 96 and 97): no ticket id in
// the request; the answer names the ticket created.
import { readFileSync } from "node:fs";
import { ForgeError, type Context } from "../context.ts";
import { UsageError } from "../diagnostic.ts";
import { printableText } from "../printable.ts";
import { Answered, HostAnswered, answerLine, exitOf, failure } from "../laptop/answered.ts";
import { callHost } from "../laptop/rpc-client.ts";
import { selectHost, type LaptopHost } from "../laptop/state.ts";
import type { Params, Result, VerbName } from "../protocol/verbs.ts";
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

type Request = { [V in VerbName]: { verb: V; params: Params<V> } }[VerbName];

function requestOf(kind: GestureKind, args: string[], opts: GestureOptions): Request {
  const usage = USAGES[kind];
  if (kind === "new") {
    if (args.length > 0) throw new UsageError(usage);
    if (opts.repository !== undefined && !isRepoName(opts.repository)) throw new UsageError(`--repository takes a repository name: ${usage}`);
    if (opts.base !== undefined && (!isBranchBase(opts.base) || opts.base.startsWith("stack:"))) throw new UsageError(`--base takes a branch name: ${usage}`);
    return { verb: "ticket.new", params: {
      title: titleOf(opts.title, usage), text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage),
      ...(opts.repository === undefined ? {} : { repository: opts.repository }), ...(opts.base === undefined ? {} : { base: opts.base }),
    } };
  }
  const twoArgs = kind === "request-change" || kind === "approve";
  const [id, file, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0 || (twoArgs ? file !== "spec" && file !== "split" : file !== undefined)) throw new UsageError(usage);
  switch (kind) {
    case "prepare":
      return { verb: "ticket.prepare", params: { id } };
    case "spec-request":
      return { verb: "ticket.spec-request", params: { id } };
    case "note":
      return { verb: "ticket.note", params: { id, text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage) } };
    case "tell":
      return { verb: "ticket.tell", params: { id, text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage) } };
    case "request-change":
      return { verb: "ticket.request-change", params: {
        id, file: file as "spec" | "split", revision: revisionOf(opts.revision, usage, 1), text: bodyOf(opts.bodyFile, usage), gesture: gestureOf(opts.gesture, usage),
      } };
    case "approve":
      return { verb: "ticket.approve", params: { id, file: file as "spec" | "split", revision: revisionOf(opts.revision, usage, 1) } };
  }
}

// What the answer says, in one sentence.
export function said(verb: VerbName, r: Record<string, unknown>): string {
  const again = r.already === true;
  if (verb === "ticket.new") return `${r.ticket}: ${again ? "already created by this gesture" : "created, todo"}.`;
  if (verb === "ticket.cancel") return `${r.ticket}: ${again ? "already cancelled" : "cancelled"}.`;
  if (verb === "ticket.retry") return `${r.ticket}: ${again ? "nothing was waiting" : "the orchestrator tries again at its next turn"}.`;
  const pilot = r.pilot === "told" ? "; the Pilot was told" : r.pilot === "started" ? "; the Pilot's session was started and told" : "";
  return `${r.ticket}: ${again ? "already done" : "done"}, phase ${typeof r.phase === "string" ? r.phase : "none"}${pilot}.`;
}

// One request: its data; with --json, null once its answer line is printed, as forge call (and its
// exit code for a refusal or an unknown outcome). A refusal is the host's message (exit 1), an
// unknown outcome too (exit 2).
export async function request<V extends VerbName>(
  ctx: Context, host: string | LaptopHost | undefined, verb: V, params: Params<V>, opts: { by?: string; json?: boolean } = {},
): Promise<Result<V> | null> {
  const h = typeof host === "object" ? host : await selectHost(ctx, host);
  const a = await callHost(ctx, h, verb, params, opts.by === undefined ? {} : { by: opts.by });
  if (opts.json === true) {
    ctx.out(answerLine(a));
    if (a.ok) return null;
    throw new Answered(exitOf(a));
  }
  if (!a.ok) throw failure(a);
  return a.data;
}

// One request whose answer is said in one sentence (`say`), each warning on stderr.
export async function sendRequest<V extends VerbName>(
  ctx: Context, host: string | LaptopHost | undefined, verb: V, params: Params<V>,
  opts: { by?: string; json?: boolean }, say: (data: Result<V>) => string,
): Promise<number> {
  const data = await request(ctx, host, verb, params, opts);
  if (data === null) return 0;
  const warnings = (data as { warnings?: { message: string }[] }).warnings ?? [];
  for (const w of warnings) ctx.err(`warning: ${printableText(w.message)}`);
  ctx.out(printableText(say(data)));
  return 0;
}

export async function cmdGesture(ctx: Context, kind: GestureKind, args: string[], opts: GestureOptions = {}): Promise<number> {
  const { verb, params } = requestOf(kind, args, opts);
  const by = byOf(opts.by);
  try {
    return await sendRequest(ctx, opts.host, verb, params as never, { ...by, json: opts.json }, (d) => said(verb, d as Record<string, unknown>));
  } catch (e) {
    // At the terminal, the host's "repository parameter" is the --repository option (the line of --json stays the host's).
    if (kind === "new" && opts.repository === undefined && e instanceof HostAnswered && e.message.includes("the repository parameter")) {
      throw new HostAnswered(e.message.replace("the repository parameter", "--repository"), e.line, e.exit);
    }
    throw e;
  }
}
