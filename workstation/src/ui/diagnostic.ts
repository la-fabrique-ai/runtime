// With --json, a failure ends standard error with one line a console reads
// (#240, lot 3): {"version": 1, "error": {"code", "message"}}, plus `expected`
// and `received` for a version mismatch. The exit codes do not change: 2 when
// a host does not answer, 1 for anything else. Without --json, nothing changes.
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { HostUnreachable } from "../services/host/remote.ts";
import { Answered, HostAnswered } from "../services/host/answered.ts";
import { PilotClockUnreadable } from "../../../shared/src/workstation-api/pilot-checks.ts";
import { diagnosticLine, readDiagnostic, UsageError, type FailureCode } from "../../../shared/src/workstation-api/envelope.ts";
export { Answered };

// Read as a host that does not answer: HostUnreachable on the workstation, PilotClockUnreadable on the
// host (forge pilot, its boot clock unreadable). Both exit 2.
const unreachable = (e: unknown): boolean => e instanceof HostUnreachable || e instanceof PilotClockUnreadable;

// A reply of another version than the one this forge reads.
export class VersionMismatch extends ForgeError {
  readonly expected: number;
  readonly received: unknown;
  constructor(message: string, expected: number, received: unknown) {
    super(message);
    this.expected = expected;
    this.received = received;
  }
}

function failureOf(e: unknown): { code: FailureCode; message: string; expected?: number; received?: unknown } {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof VersionMismatch) return { code: "version-mismatch", message, expected: e.expected, received: e.received };
  if (e instanceof UsageError) return { code: "usage", message };
  if (unreachable(e)) return { code: "unreachable", message };
  if (e instanceof HostAnswered) return { code: e.exit === 2 ? "unreachable" : "failed", message };
  // Not a ForgeError: forge did not expect it, a bug.
  if (!(e instanceof ForgeError)) return { code: "internal", message };
  return { code: "failed", message };
}

// `protocol`: a command on the protocol with --json; what fails before any request is a line of the
// protocol on stdout, as forge call prints it (usage, unreachable, refused, internal), nothing on stderr.
function protocolFailure(e: unknown): { line: string; exit: number } {
  const message = e instanceof Error ? e.message : String(e);
  const code = e instanceof UsageError ? "usage" : unreachable(e) ? "unreachable" : e instanceof ForgeError ? "refused" : "internal";
  return { line: JSON.stringify({ v: 1, ok: false, error: { code, message } }), exit: code === "unreachable" || code === "internal" ? 2 : 1 };
}

// protocol: whether the command is on the protocol, asked once it has run (the command line parsed by then).
export async function runWithDiagnostic(ctx: Context, json: boolean, run: (ctx: Context) => Promise<number>, protocol: boolean | (() => boolean) = false): Promise<number> {
  const isProtocol = () => typeof protocol === "function" ? protocol() : protocol;
  let lastErr: string | null = null;
  // The last line, not the last block: a relayed stderr comes as one block.
  const tracked: Context = { ...ctx, err: (l: string) => { lastErr = l.replace(/\n+$/, "").split("\n").at(-1) ?? l; ctx.err(l); } };
  try {
    const code = await run(json ? tracked : ctx);
    // A command that said why on stderr and returned its code: that last line.
    if (json && !isProtocol() && code !== 0 && !(lastErr !== null && readDiagnostic(lastErr))) {
      ctx.err(diagnosticLine({ code: code === 2 ? "unreachable" : "failed", message: lastErr ?? `exit code ${code}` }));
    }
    return code;
  } catch (e) {
    if (e instanceof Answered) return e.code;
    if (isProtocol()) {
      const f = protocolFailure(e);
      ctx.out(f.line);
      return f.exit;
    }
    // The "Error: " prefix is added here, once: a ForgeError carries its message alone.
    if (json) ctx.err(diagnosticLine(failureOf(e)));
    else ctx.err(`Error: ${e instanceof Error ? e.message : String(e)}`);
    // A host that does not answer: 2, as forge tickets.
    return unreachable(e) ? 2 : e instanceof HostAnswered ? e.exit : 1;
  }
}
