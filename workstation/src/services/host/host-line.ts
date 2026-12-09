// Une commande de forge team sur l'hôte, lue par un guide de la machine de dev
// (forge project, forge connect studio).
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { VersionMismatch } from "../../ui/diagnostic.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { answered, remoteExec, remoteExecForwarding } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Une commande de forge team sur l'hôte, sa dernière ligne JSON, version 1.
// `forward` : l'agent transmis, pour un dépôt que l'hôte lit par lui.
export async function hostLine(ctx: Context, host: LaptopHost, argv: string[], input?: string, forward = false): Promise<{ raw: string; value: Record<string, unknown> }> {
  const full = ["forge-host", "team", ...argv];
  const r = answered(host, forward ? await remoteExecForwarding(ctx, host, full) : await remoteExec(ctx, host, full, input));
  if (r.code !== 0) throw new ForgeError(`${host.name}: ${printableText(r.stderr.trim()) || `forge team ${argv[0]} exited with ${r.code}`}`);
  const raw = r.stdout.trim().split("\n").at(-1) ?? "";
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new ForgeError(`${host.name} answered something that is not forge team ${argv[0]}'s line`); }
  if (!isObj(value)) throw new ForgeError(`${host.name} answers another version of forge team ${argv[0]}: update forge on this machine or on ${host.name}`);
  if (value.version !== 1) throw new VersionMismatch(`${host.name} answers another version of forge team ${argv[0]}: update forge on this machine or on ${host.name}`, 1, value.version ?? null);
  return { raw, value };
}

