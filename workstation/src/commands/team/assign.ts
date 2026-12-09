// forge team assign <executor> <sub-task>: the human's hand, without the orchestrator; the
// instruction read from stdin, relayed to the host's forge team assign.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { INSTRUCTION_MAX } from "../../../../shared/src/container-api/missions.ts";
import { relayed, remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

async function readStdin(): Promise<string> {
  // Un terminal ne donne pas de consigne : le dire plutôt qu'attendre sans rien afficher.
  if (process.stdin.isTTY) throw new ForgeError("the instruction is read from stdin: forge team assign <executor> <sub-task> < instruction.md");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > INSTRUCTION_MAX) throw new ForgeError(`the instruction is longer than ${INSTRUCTION_MAX} bytes.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function assign(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  const [a, b] = args;
  if (a === undefined || b === undefined) throw new ForgeError(`an executor and a sub-task are required.\n${TEAM_USAGE}`);
  const text = await (opts.stdin ?? readStdin)();
  const host = await selectHost(ctx, opts.host);
  return relayed(ctx, await remoteExec(ctx, host, ["forge-host", "team", "assign", a, b,
    ...(opts.repository !== undefined ? ["--repository", opts.repository] : []),
    ...(opts.base !== undefined ? ["--base", opts.base] : [])], text));
}
