import { ForgeError, type Context } from "../context.ts";
import { VersionMismatch } from "../diagnostic.ts";
import { PILOT_SESSION_UNVERIFIED } from "../pilot-diagnostics.ts";
import { pilotConversation } from "../pilot-reading.ts";
import { printableText } from "../printable.ts";
import { RpcError } from "../protocol/envelope.ts";
import { readPilotMessages } from "../rpc/pilot.ts";
import { request } from "./gestures.ts";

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

// pilot.messages: --json prints the answer line, as forge call; else the conversation, read as the host shows it.
export async function laptopPilotMessages(ctx: Context, alias: string | undefined, json: boolean): Promise<number> {
  const data = await request(ctx, alias, "pilot.messages", {}, { json });
  if (data === null) return 0;
  return display(ctx, { version: 1, ...data }, false);
}
