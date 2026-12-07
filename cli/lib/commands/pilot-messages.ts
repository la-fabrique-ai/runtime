import { ForgeError, type Context } from "../context.ts";
import { readDiagnostic, VersionMismatch } from "../diagnostic.ts";
import { remoteExec } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { lacksPilotMessages, legacyPilotConversation, PILOT_MESSAGES_UNAVAILABLE } from "../pilot-conversation.ts";
import { pilotDiagnosticCode, PILOT_SESSION_UNVERIFIED } from "../pilot-diagnostics.ts";
import { pilotConversation } from "../pilot-reading.ts";
import { printableText } from "../printable.ts";
import { RpcError } from "../protocol/envelope.ts";
import { readPilotMessages } from "../rpc/pilot.ts";

const HOST_READ_MS = 25_000; // two session lookups and one transcript read, plus the Incus and SSH round trips

function display(ctx: Context, value: unknown, json: boolean): number {
  if (value !== null && typeof value === "object") {
    const version = "version" in value ? value.version : null;
    if (version !== 1) throw new VersionMismatch("unsupported Pilot conversation version: update forge on the machine and host", 1, version);
  }
  const reply = pilotConversation(value);
  if (!reply) throw new ForgeError("unreadable Pilot conversation or unsupported version: update forge on the machine and host");
  if (json) ctx.out(JSON.stringify(reply));
  else {
    ctx.out(`Pilot: ${reply.session}`);
    for (const m of reply.messages) ctx.out(`${m.at}  ${m.who}: ${printableText(m.text)}`);
  }
  return 0;
}

// readPilotMessages (cli/lib/rpc/pilot.ts), affichée comme aujourd'hui : un contrôle
// arrêté ou une session illisible sortent en 2.
export async function hostPilotMessages(ctx: Context, json: boolean): Promise<number> {
  let value;
  try {
    value = await readPilotMessages(ctx);
  } catch (e) {
    if (!(e instanceof RpcError)) throw e;
    ctx.err(e.code === "pilot-session-unverified" ? `${PILOT_SESSION_UNVERIFIED}: ${e.message}` : e.message);
    return 2;
  }
  return display(ctx, value, json);
}

export async function laptopPilotMessages(ctx: Context, alias: string | undefined, json: boolean): Promise<number> {
  const host = await selectHost(ctx, alias);
  const result = await remoteExec(ctx, host, ["forge", "pilot", "messages", "--typed-only", "--checked-send", "--json"], undefined, HOST_READ_MS);
  if (result.code !== 0) {
    const lastLine = result.stderr.trimEnd().split("\n").at(-1) ?? "";
    const diagnostic = readDiagnostic(lastLine);
    const message = diagnostic?.message ?? result.stderr.trim();
    if (result.code === 1 && lacksPilotMessages(message)) ctx.err(`${PILOT_MESSAGES_UNAVAILABLE}: update forge on ${host.name}`);
    else if (result.code === 2 && pilotDiagnosticCode(message) === PILOT_SESSION_UNVERIFIED) {
      ctx.err(`${PILOT_SESSION_UNVERIFIED}: could not verify the Pilot session on ${host.name}`);
    } else if (result.code !== 1 && result.code !== 2) ctx.err(`${host.name}: could not read the Pilot conversation (exit ${result.code})`);
    else ctx.err(printableText(json && diagnostic ? lastLine : message) || `${host.name}: could not read the Pilot conversation`);
    return result.code === 1 ? 1 : 2;
  }
  let value: unknown;
  try { value = JSON.parse(result.stdout); } catch { throw new ForgeError("unreadable Pilot conversation"); }
  if (legacyPilotConversation(value)) { ctx.err(`${PILOT_MESSAGES_UNAVAILABLE}: update forge on ${host.name}`); return 1; }
  return display(ctx, value, json);
}
