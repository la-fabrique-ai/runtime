// Ce qu'une commande de la machine de dev fait d'une réponse du protocole (le design,
// docs/superpowers/specs/2026-12-06-host-rpc-design.md, §3) : sa ligne, que `--json`
// imprime comme `forge call`, et le code de sortie de `forge call`.
import { ForgeError, type Context } from "../context.ts";
import { PROTOCOL } from "../protocol/envelope.ts";
import type { VerbName } from "../protocol/verbs.ts";
import type { Called } from "./rpc-client.ts";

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
