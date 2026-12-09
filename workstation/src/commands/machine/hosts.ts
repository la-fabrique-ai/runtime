// `forge hosts [--json]`, on the human's machine (#240, lot 2): the forge hosts
// this machine installed, and their project, read in hosts.json alone. It
// never connects: a console lists the hosts without probing each in turn.
// A project has no name of its own: `projectName` is its first repository, as
// forge project last read or wrote it, null before forge project ran here.
import type { Context } from "../../../../shared/src/system/context.ts";
import { loadHosts } from "../../services/host/state.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";

export async function cmdHosts(ctx: Context, opts: { json?: boolean } = {}): Promise<number> {
  const hosts = loadHosts().map((h) => {
    const repositories = h.project?.repositories ?? [];
    return { host: h.name, projectName: repositories[0] ?? null, repositories };
  });
  if (opts.json) {
    ctx.out(JSON.stringify({ version: 1, hosts }));
    return 0;
  }
  if (hosts.length === 0) {
    ctx.out("no forge host on this machine: forge init");
    return 0;
  }
  // Names checked by hosts.json's own validation: a host name and repository names, nothing to escape.
  const rows = [["HOST", "PROJECT"], ...hosts.map((h) => [h.host, h.repositories.length === 0 ? "(forge project has not run here)" : h.repositories.join(", ")])];
  const widths = columnWidths(rows);
  for (const r of rows) ctx.out(formatRow(r, widths));
  return 0;
}
