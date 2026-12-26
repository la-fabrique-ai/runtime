// forge egress log [<owner/repo>]: what the proxy let through or refused, read from its journal (journal.ts).
// The host reads it on request; a container cannot (the file is the proxy's, and no container reaches it).
// The last LINES lines are kept after the container filter, never before: a quiet container is not cut away
// by a busy one.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { requireContainerForRepo } from "../../services/incus/containers.ts";
import { execArgv, listInstances, listLeases } from "../../services/incus/incus.ts";
import { BRIDGE, proxyInstance } from "../../services/incus/objects.ts";
import { parseJournalLine } from "../../services/egress/journal.ts";
import { SQUID_ACCESS_LOG } from "../../services/egress/proxy.ts";
// The log's fields come from the agents' requests.
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { ADDRESS_KEY } from "../../services/egress/strict.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";

const LINES = 200;
// What the host reads of the journal: the end of the file, under the 4 MiB an instance call returns. The first
// line may be cut in two and is then not read (it has not six fields); the container filter runs on all the rest.
const READ_BYTES = 3 * 1024 * 1024;

export async function cmdLog(ctx: Context, repo: string | undefined): Promise<number> {
  let only: string | null = null;
  if (repo) {
    validateRepo(repo);
    only = await requireContainerForRepo(ctx, repo);
  }
  const r = await execArgv(ctx, proxyInstance(), ["tail", "-c", String(READ_BYTES), SQUID_ACCESS_LOG]);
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
    const e = parseJournalLine(line);
    if (!e) continue;
    const container = holders.get(e.client) ?? e.client;
    if (only && container !== only) continue;
    rows.push([e.time, container, e.result, e.host, e.port, e.bytes].map(printable));
  }
  const header = ["TIME", "CONTAINER", "RESULT", "HOST", "PORT", "BYTES"];
  const shown = rows.slice(-LINES);
  const widths = columnWidths([header, ...shown]);
  ctx.out(formatRow(header, widths));
  for (const row of shown) ctx.out(formatRow(row, widths));
  return 0;
}
