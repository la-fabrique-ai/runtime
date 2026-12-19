// forge team status: relayed to the host's forge team status; --watch draws it again in place (T-33).
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { answered, HostUnreachable, relayed, remoteExec, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";
import { requireTerminal, watch } from "../../services/host/watch.ts";

const STATUS_TIMEOUT_MS = 30_000;

export async function status(ctx: Context, opts: TeamLaptopOptions): Promise<number> {
  const argv = ["forge-host", "team", "status", ...(opts.json ? ["--json"] : []), ...(opts.quick ? ["--quick"] : [])];
  if (!opts.watch) return relayed(ctx, await remoteExec(ctx, await selectHost(ctx, opts.host), argv));
  if (opts.json) throw new ForgeError("--watch draws the readable form: it does not go with --json");
  requireTerminal(opts);
  const host = await selectHost(ctx, opts.host);
  return watch(ctx, host, {
    stop: opts.stop, tty: opts.tty, unreachable: (e) => e instanceof HostUnreachable,
    read: async () => {
      const r = answered(host, await remoteExec(ctx, host, argv, undefined, STATUS_TIMEOUT_MS));
      if (r.timedOut) throw new HostUnreachable(`${host.name} did not answer in ${STATUS_TIMEOUT_MS / 1000} s`);
      // A host command that failed is shown like a silent host: the watch reads again by itself.
      if (r.code !== 0) throw new HostUnreachable(r.stderr.trim().split("\n").at(-1) || `forge team status failed (exit code ${r.code})`);
      return { lines: r.stdout.replace(/\n$/, "").split("\n") };
    },
  });
}
