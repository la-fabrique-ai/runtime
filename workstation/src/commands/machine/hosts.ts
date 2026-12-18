// `forge hosts [--json]`, on the human's machine (#240, lot 2): the forge hosts
// this machine installed, and their project, read in hosts.json alone. It
// never connects: a console lists the hosts without probing each in turn.
// A project has no name of its own: `projectName` is its first repository, as
// forge project last read or wrote it, null before forge project ran here.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { pinnedFingerprints } from "../../services/install/host-key.ts";
import { loadHosts } from "../../services/host/state.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";

export async function cmdHosts(ctx: Context, opts: { json?: boolean; fingerprint?: boolean; name?: string } = {}): Promise<number> {
  // forge hosts --fingerprint <name> (T-40.2): what this machine pinned for a host, for the human who attaches
  // another machine to compare with the fingerprint that machine shows. Reads known_hosts, never connects.
  if (opts.fingerprint) {
    const host = loadHosts().find((h) => h.name === opts.name);
    if (host === undefined) throw new ForgeError(`forge hosts --fingerprint takes the name of a host of this machine: ${loadHosts().map((h) => h.name).join(", ") || "none"}`);
    const prints = await pinnedFingerprints(ctx, host);
    if (prints.length === 0) {
      ctx.err(`${host.name}: no key pinned in forge's known_hosts (a host attached through its certificate has none: its key is checked by the certificate of your key, so there is no fingerprint to compare. Attach the other machine the same way).`);
      return 1;
    }
    for (const p of prints) ctx.out(`${host.name} ${p}`);
    return 0;
  }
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
