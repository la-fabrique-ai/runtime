import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { VersionMismatch } from "../../ui/diagnostic.ts";
import { pilotConversation } from "../../../../shared/src/workstation-api/pilot-reading.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { request } from "../../services/host/answered.ts";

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

// pilot.messages: --json prints the answer line, as forge call; else the conversation, read as the host shows it.
export async function laptopPilotMessages(ctx: Context, alias: string | undefined, json: boolean): Promise<number> {
  const data = await request(ctx, alias, "pilot.messages", {}, { json });
  if (data === null) return 0;
  return display(ctx, { version: 1, ...data }, false);
}
