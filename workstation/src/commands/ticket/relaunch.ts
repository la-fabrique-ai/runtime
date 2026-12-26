// `forge ticket <id> relaunch`, sur la machine de l'humain (T-155) : un ticket « à vous » après trois refus de la QA repart avec ce que
// l'humain veut voir essayer, écrit sur stdin. Les correctifs des défauts restants partent avec sa consigne, citée comme sa parole ;
// le compte des refus repart de zéro. Un hôte sans la capacité `ticket.relaunch` répond par une phrase. Le canal de l'humain
// vérifie l'état du ticket : ailleurs qu'après trois refus, il refuse.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { RELAUNCH_MAX } from "../../../../shared/src/ticket/relaunch.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> relaunch [--host <name>]   (the instruction is read on stdin)";

async function stdinText(): Promise<string> {
  if (process.stdin.isTTY) throw new ForgeError(`the instruction is read on stdin: ${USAGE}`);
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function cmdTicketRelaunch(ctx: Context, id: string | undefined, opts: { host?: string; stdin?: () => Promise<string> } = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "ticket.relaunch", "relaunching a ticket held after three refusals");
  const text = ((await (opts.stdin ?? stdinText)()).replace(/\n+$/, ""));
  if (text.trim() === "") throw new ForgeError(`say what you want to see tried: ${USAGE}`);
  if (Buffer.byteLength(text, "utf8") > RELAUNCH_MAX) throw new ForgeError(`the instruction is longer than ${RELAUNCH_MAX} bytes`);
  const r = await remoteExec(ctx, host, ["forge-host", "team", "relaunch-ticket", id], text);
  if (r.code !== 0) throw new ForgeError(printable(r.stderr.trim()) || `forge-host team relaunch-ticket ${id} failed: exit code ${r.code}`);
  let said: { fixes?: unknown };
  try {
    said = JSON.parse(r.stdout.trim()) as typeof said;
  } catch {
    throw new ForgeError("the host answered something that is not a reading of the relaunch of a ticket");
  }
  const n = Array.isArray(said.fixes) ? said.fixes.length : 0;
  ctx.out(`${id} goes back to work with your instruction: ${n} fix${n === 1 ? "" : "es"} created. The refusals count starts again at zero: three tries more.`);
  return 0;
}
