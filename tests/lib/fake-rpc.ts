// The host's side of the protocol for the laptop's tests: one rule per verb, matched on the
// request `forge rpc` reads on stdin (docs/superpowers/specs/2026-12-06-host-rpc-design.md, §3).
import type { ExecRule, FakeContext } from "./fake-context.ts";

export const RPC = "'forge-host' 'rpc'";
const of = (verb: string) => `"verb":"${verb}"`;

// The host answers `data`.
export const rpcAnswers = (verb: string, data: unknown): ExecRule =>
  ({ match: RPC, input: of(verb), stdout: `${JSON.stringify({ v: 1, ok: true, data })}\n` });
// The host refuses, with its code and message (and `current` for stale).
export const rpcRefuses = (verb: string, code: string, message: string, more: object = {}): ExecRule =>
  ({ match: RPC, input: of(verb), stdout: `${JSON.stringify({ v: 1, ok: false, error: { code, message, ...more } })}\n` });
// No answer line: ssh's exit code and stderr.
export const rpcFails = (verb: string, code: number, stderr = ""): ExecRule => ({ match: RPC, input: of(verb), code, stderr });

// The requests the host received, in order.
export const requests = (ctx: FakeContext): { v: number; verb: string; params: Record<string, unknown>; by?: string }[] =>
  ctx.calls.flatMap((c, i) => c.join(" ").includes(RPC) ? [JSON.parse(ctx.execOptions[i]?.input ?? "{}")] : []);
