// forge hc-via <alias> <container> <line>   (on the Mac)
//
// What Herdr App's machine runs (`hc machine add --via`): hc hands it a shell
// line to run on the machine as its last argument, and the bytes go both ways
// untouched through ssh to `forge hc-exec` on the host. No secret passes here:
// the agent is not forwarded, and nothing is asked (BatchMode).
//
// Herdr App restarts its machines at its own pace, several at once when the shared connection drops:
// each passes the door (services/host/gate.ts) before its ssh, so that one of them reopens the
// connection, the others wait and reuse it, and after a failure all follow the ladder shared between
// processes. A machine has no keyboard: it never asks for a touch (T-10).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { passGate } from "../../services/host/gate.ts";
import { banHint, remoteCommand } from "../../services/host/remote.ts";
import { loadHosts } from "../../services/host/state.ts";
import { validateContainerName } from "../../../../shared/src/safe-text/validate.ts";

// An ssh alias, not an option: it never starts with a dash.
const ALIAS = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export async function cmdHcVia(ctx: Context, alias: string | undefined, container: string | undefined, line: string | undefined): Promise<number> {
  if (alias === undefined || !ALIAS.test(alias)) throw new ForgeError("Usage: forge hc-via <host alias> <container> <line>");
  validateContainerName(container ?? "");
  if (line === undefined || line === "") throw new ForgeError("Usage: forge hc-via <host alias> <container> <line>");
  // An alias forge does not know (not installed from here) has no connection of ours to guard.
  const host = loadHosts().find((h) => h.name === alias);
  if (host !== undefined) {
    const shut = await passGate(ctx, host, { interactive: false });
    if (shut !== null) {
      ctx.err(`${shut.stderr.trimEnd()}${banHint(host, shut.stderr)}`);
      return shut.code;
    }
  }
  return ctx.attach(["ssh", "-T", "-o", "BatchMode=yes", "-o", "ForwardAgent=no", alias, "--",
    remoteCommand(["forge-host", "hc-exec", container as string, line])]);
}
