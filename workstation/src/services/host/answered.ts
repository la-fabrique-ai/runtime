// Ce qu'une commande de la machine de dev fait d'une réponse du protocole (le design,
// docs/superpowers/specs/2026-12-06-host-rpc-design.md, §3) : sa ligne, que `--json`
// imprime comme `forge call`, et le code de sortie de `forge call`.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { PROTOCOL } from "../../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result, VerbName } from "../../../../shared/src/workstation-api/verbs.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { callHost, type Called } from "./rpc-client.ts";
import { selectHost, type LaptopHost } from "./state.ts";

// Les issues inconnues (§3) et celles du client : le geste a peut-être eu lieu, ou l'hôte n'a pas répondu.
export const UNKNOWN_OUTCOMES: readonly string[] = ["unreachable", "outcome-unknown", "timeout", "connector", "control-unreachable",
  "internal", "pilot-send-unconfirmed", "pilot-start-unconfirmed", "pilot-open-unconfirmed"];

// 0 quand la réponse est ok ; 2 pour une issue inconnue ; 1 sinon.
export const exitOf = <V extends VerbName>(a: Called<V>): 0 | 1 | 2 => a.ok ? 0 : UNKNOWN_OUTCOMES.includes(a.error.code) ? 2 : 1;

export const answerLine = <V extends VerbName>(a: Called<V>): string => JSON.stringify({ v: PROTOCOL, ...a });

// L'hôte a dit non, ou rien de sûr : son message, sa ligne de réponse (ce que `--json`
// imprime ; absente pour ce qui ne vient pas du protocole) et le code de sortie.
export class HostAnswered extends ForgeError {
  readonly line: string | undefined;
  readonly exit: 1 | 2;
  constructor(message: string, line: string | undefined, exit: 1 | 2) {
    super(message);
    this.line = line;
    this.exit = exit;
  }
}

// Une réponse qui n'est pas ok, en erreur.
export function failure<V extends VerbName>(a: Called<V> & { ok: false }): HostAnswered {
  return new HostAnswered(a.error.message, answerLine(a), exitOf(a) as 1 | 2);
}

// The command printed its protocol answer line (--json of a command on the protocol, as forge call):
// its exit code, and nothing more on standard error (runWithDiagnostic).
export class Answered extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`exit code ${code}`);
    this.code = code;
  }
}

// A command on the protocol: with --json, the host's no is its answer line on standard output, as
// forge call prints it, with forge call's exit code.
export async function onProtocol(ctx: Context, json: boolean | undefined, run: () => Promise<number>): Promise<number> {
  try {
    return await run();
  } catch (e) {
    if (json === true && e instanceof HostAnswered && e.line !== undefined) {
      ctx.out(e.line);
      throw new Answered(e.exit);
    }
    throw e;
  }
}

// Une requête d'une commande de la machine de dev, et ce que sa réponse dit (déplacé de
// commands/gestures.ts, plan des sous-projets, décision 10).
// What the answer says, in one sentence.
export function said(verb: VerbName, r: Record<string, unknown>): string {
  const again = r.already === true;
  if (verb === "ticket.new") return `${r.ticket}: ${again ? "already created by this gesture" : "created, todo"}.`;
  if (verb === "ticket.replace") return `${r.ticket}: ${again ? "already back in QA" : "back in QA: the stack is replaced on its base first"}.`;
  if (verb === "ticket.launch") return `${r.ticket}: ${again ? "already launched" : "launched: its sub-tasks are created and the development starts"}.`;
  if (verb === "ticket.option") return `${r.ticket}: ${again ? "the option was already as asked" : `the option ${typeof r.option === "string" ? r.option : ""} is changed`}${r.autoLaunched === true ? "; the ticket was launched" : ""}.`;
  if (verb === "ticket.cancel") return `${r.ticket}: ${again ? "already cancelled" : "cancelled"}.`;
  if (verb === "ticket.cancel-subtask") return `${r.ticket}: ${again ? "that sub-task was already cancelled" : "sub-task cancelled, its executor released, the ticket goes on"}.`;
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
