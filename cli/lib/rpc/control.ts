// Atteindre le contrôle depuis l'hôte, pour le protocole d'un écran : chaque échec
// est une RpcError, son code dit ce qui s'est passé.
import type { Context } from "../context.ts";
import { execAsAgentArgv, listInstances } from "../incus.ts";
import { printableText } from "../printable.ts";
import { CONTROL } from "../project.ts";
import { ERROR_CODES, RpcError, type ErrorCode } from "../protocol/envelope.ts";

// Le contrôle répond en 15 s, ou c'est control-unreachable.
export const CONTROL_MS = 15_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Le code d'un refus du canal ; `refused` sans code (un orchestrateur pas encore convergé).
export function refusalCode(reply: Record<string, unknown>): ErrorCode {
  const c = reply.code;
  return typeof c === "string" && (ERROR_CODES as readonly string[]).includes(c) ? (c as ErrorCode) : "refused";
}

// Le canal du Pilote, lu en aiuser dans le contrôle. Lève control-unreachable (arrêté,
// pas de réponse à temps, pas du JSON), ou le code de la ligne de refus que forge-team a
// écrite (refused sans elle).
export async function readControl(ctx: Context, argv: string[], timeoutMs: number = CONTROL_MS): Promise<unknown> {
  const control = (await listInstances(ctx)).find((i) => i.name === CONTROL);
  if (control?.status !== "Running") throw new RpcError("control-unreachable", `${CONTROL} is not running: forge team up`);
  const r = await execAsAgentArgv(ctx, CONTROL, argv, { timeoutMs });
  if (r.timedOut) throw new RpcError("control-unreachable", `${CONTROL} did not answer in ${timeoutMs / 1000} s`);
  if (r.code === 1) {
    // forge-team écrit la ligne de refus sur stdout avec --json ; un forge-team plus
    // ancien n'écrit que sa phrase sur stderr.
    let reply: unknown = null;
    try {
      reply = JSON.parse(r.stdout.split("\n")[0] ?? "");
    } catch {
      // Pas de ligne : la phrase seule.
    }
    if (isObject(reply) && reply.ok === false && typeof reply.error === "string") {
      throw new RpcError(refusalCode(reply), printableText(reply.error), typeof reply.current === "number" ? reply.current : undefined);
    }
    throw new RpcError("refused", printableText(r.stderr.trim().replace(/^forge-team: /, "") || "forge-team exited with code 1"));
  }
  if (r.code !== 0) {
    throw new RpcError("control-unreachable", printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`));
  }
  try {
    return JSON.parse(r.stdout) as unknown;
  } catch {
    throw new RpcError("control-unreachable", `${CONTROL} answered something that is not JSON`);
  }
}
