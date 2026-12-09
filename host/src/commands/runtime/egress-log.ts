// forge egress log [<owner/repo>]: what the proxy let through or refused, read from squid's log.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { requireContainerForRepo } from "../../services/incus/containers.ts";
import { execArgv, listInstances, listLeases } from "../../services/incus/incus.ts";
import { BRIDGE, proxyInstance } from "../../services/incus/objects.ts";
import { SQUID_ACCESS_LOG } from "../../services/egress/proxy.ts";
// The log's fields come from the agents' requests.
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { ADDRESS_KEY } from "../../services/egress/strict.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";

export type LogEntry = {
  time: string; client: string; result: "allowed" | "denied" | "error"; method: string; host: string;
};

// squid's action: TCP_DENIED* is the proxy's refusal; NONE* is a request squid
// could not serve at all (an invalid request, a squid-side error); anything
// else reached the destination (an origin's own 403 included).
function resultOf(action: string): LogEntry["result"] {
  if (action.startsWith("TCP_DENIED")) return "denied";
  if (action.startsWith("NONE")) return "error";
  return "allowed";
}

// One line of squid's native access.log:
// time elapsed client action/code size method url ident hierarchy type
export function parseSquidLine(line: string): LogEntry | null {
  const f = line.trim().split(/\s+/);
  if (f.length < 7 || !/^\d+(\.\d+)?$/.test(f[0])) return null;
  const [action, code] = f[3].split("/");
  if (!action || !code) return null;
  const [client, method, target] = [f[2], f[5], f[6]];
  let host = target;
  if (method !== "CONNECT") {
    try {
      // A URL without a host (squid's "error:invalid-request") keeps the field.
      host = new URL(target).host || target;
    } catch {
      // Not a URL: keep the field as is.
    }
  }
  return {
    time: new Date(Number(f[0]) * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
    client,
    result: resultOf(action),
    method,
    host,
  };
}

export async function cmdLog(ctx: Context, repo: string | undefined): Promise<number> {
  let only: string | null = null;
  if (repo) {
    validateRepo(repo);
    only = await requireContainerForRepo(ctx, repo);
  }
  const r = await execArgv(ctx, proxyInstance(), ["tail", "-n", "200", SQUID_ACCESS_LOG]);
  if (r.code !== 0) {
    throw new ForgeError(`${proxyInstance()} is not reachable; run 'forge setup' (${r.stderr.trim() || `exit code ${r.code}`})`);
  }
  // The holder of each address: the DHCP leases first, then the address forge
  // recorded when each instance last started (Incus 7.0.2 drops a stopped
  // instance's lease, and `incus list` shows it no address), then the current
  // addresses, which win. An address nobody holds is shown as is, and so is
  // one whose lease names no host ("*" is dnsmasq's placeholder).
  const holders = new Map<string, string>();
  for (const l of await listLeases(ctx, BRIDGE)) {
    if (l.hostname !== "" && l.hostname !== "*") holders.set(l.address, l.hostname);
  }
  const instances = await listInstances(ctx);
  for (const i of instances) {
    for (const a of (i.config[ADDRESS_KEY] ?? "").split(",")) if (a !== "") holders.set(a, i.name);
  }
  for (const i of instances) for (const a of i.ipv4) holders.set(a, i.name);

  const rows: string[][] = [];
  for (const line of r.stdout.split("\n")) {
    const e = parseSquidLine(line);
    if (!e) continue;
    const container = holders.get(e.client) ?? e.client;
    if (only && container !== only) continue;
    rows.push([e.time, container, e.result, e.method, e.host].map(printable));
  }
  const header = ["TIME", "CONTAINER", "RESULT", "METHOD", "HOST"];
  const widths = columnWidths([header, ...rows]);
  ctx.out(formatRow(header, widths));
  for (const row of rows) ctx.out(formatRow(row, widths));
  return 0;
}
