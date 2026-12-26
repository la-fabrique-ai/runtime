// Is the host there? One connection that never authenticates (T-130): a background process that finds the
// shared connection down after the host did not answer asks first whether it answers at all, and only then
// opens it, once, with a signature. The probe signs nothing and reaches no agent (IdentityAgent=none), and
// sends nothing the alias does not already send: ssh goes as far as the authentication, is told which methods
// the host accepts ("Permission denied (publickey…)") and leaves. The host's logs count it as a connection
// that did not authenticate, like the host-key check of services/install/host-key.ts, which reads the same text.
import type { Context } from "../../../../shared/src/system/context.ts";
import { permissionDenied } from "./agent-refused.ts";

export type Probe = { answers: boolean; stderr: string; code: number };

const PROBE_TIMEOUT_MS = 30_000;

export async function probeHost(ctx: Context, host: { name: string }): Promise<Probe> {
  const r = await ctx.exec(["ssh", "-o", "BatchMode=yes", "-o", "ControlPath=none", "-o", "ControlMaster=no", "-o", "ForwardAgent=no",
    "-o", "IdentityAgent=none", "-o", "PreferredAuthentications=none", "-o", "ConnectTimeout=10", host.name, "--", "true"], { timeoutMs: PROBE_TIMEOUT_MS });
  // Positive evidence only: it got as far as the authentication. A timeout, a refusal to connect, a host key
  // that does not match: the host does not answer (or not as the alias says).
  const answers = !r.timedOut && (r.code === 0 || (r.code === 255 && permissionDenied(r.stderr)));
  return { answers, stderr: r.stderr, code: r.code };
}
