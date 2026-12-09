// forge team summary --json: what the forge bar of Herdr App reads, every installed host.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { loadHosts } from "../../services/host/state.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { ProjectStatus } from "../../../../shared/src/workstation-api/results.ts";
import { STATUS } from "./up.ts";

// What the forge bar of Herdr App reads: per installed host, its executors at
// work, idle (a session that waits) and free, the orchestrator's state, or the
// reason the host did not answer.
export type Summary = {
  hosts: {
    host: string; executors: { working: number; idle: number; free: number }; orchestrator: string | null; error: string | null;
  }[];
};

const SUMMARY_TIMEOUT_MS = 20000;

// One host after the other, each with a timeout: the bar polls this, and a slow
// host must not stack SSH sessions. An unreachable host is an entry with
// `error`, never a failed command.
export async function summary(ctx: Context, opts: TeamLaptopOptions): Promise<number> {
  if (!opts.json) throw new ForgeError(`forge team summary only has a JSON form: forge team summary --json\n${TEAM_USAGE}`);
  // Il couvre chaque hôte installé : un --host le laisserait croire limité à un seul.
  if (opts.host !== undefined) throw new ForgeError(`forge team summary covers every installed host: it takes no --host\n${TEAM_USAGE}`);
  const report: Summary = { hosts: [] };
  for (const host of loadHosts().filter((h) => h.done.includes("setup"))) {
    try {
      const r = await remoteExec(ctx, host, STATUS, undefined, SUMMARY_TIMEOUT_MS);
      if (r.timedOut) throw new Error(`no answer in ${SUMMARY_TIMEOUT_MS / 1000} s`);
      if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `exit code ${r.code}`);
      const status = JSON.parse(r.stdout) as Partial<ProjectStatus>;
      if (!Array.isArray(status.members) || status.members.some((m) => typeof m?.kind !== "string")) {
        throw new Error("an older forge replied: update the host");
      }
      const executors = status.members.filter((m) => m.kind === "executor" && m.present);
      const control = status.members.find((m) => m.kind === "control");
      report.hosts.push({
        host: host.name,
        executors: {
          working: executors.filter((m) => m.session === "working").length,
          idle: executors.filter((m) => m.mission !== null && (m.session === "idle" || m.session === "done")).length,
          free: executors.filter((m) => m.mission === null).length,
        },
        orchestrator: typeof control?.orchestrator === "string" ? printableText(control.orchestrator) : null,
        error: null,
      });
    } catch (e) {
      const why = e instanceof SyntaxError ? "unreadable answer" : e instanceof Error ? e.message : String(e);
      report.hosts.push({ host: host.name, executors: { working: 0, idle: 0, free: 0 }, orchestrator: null, error: printableText(why) });
    }
  }
  ctx.out(JSON.stringify(report));
  return 0;
}
