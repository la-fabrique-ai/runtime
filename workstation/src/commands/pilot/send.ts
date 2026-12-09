// forge pilot send: the operator's chat text from stdin to the Pilot (pilot.send, within its budget).
import type { Context } from "../../../../shared/src/system/context.ts";
import { selectHost } from "../../services/host/state.ts";
import { checkPilotMessage, PilotRefusal } from "../../../../shared/src/workstation-api/pilot-checks.ts";
import { exitOf, UNKNOWN_OUTCOMES } from "../../services/host/answered.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { isConversationId } from "../../../../shared/src/workstation-api/pilot-conversation.ts";

// The operator's chat draft goes to pilot.send on stdin (the protocol, within its budget); the
// transcript projects only ordinary prompts, with up to 4096 code points of text per message. The
// input is checked here first, as the handler checks it again.
export async function cmdPilotSend(ctx: Context, alias?: string, input?: string, conversation?: string): Promise<number> {
  if (conversation !== undefined && !isConversationId(conversation)) throw new PilotRefusal("pilot_conversation_invalid");
  if (input === undefined) {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 4096 * 4) throw new PilotRefusal("pilot_message_too_long");
      chunks.push(chunk);
    }
    input = Buffer.concat(chunks).toString("utf8");
  }
  checkPilotMessage(input);
  const host = await selectHost(ctx, alias);
  const a = await callHost(ctx, host, "pilot.send", { text: input, ...(conversation === undefined ? {} : { conversation }) });
  if (a.ok) {
    for (const w of a.data.warnings ?? []) ctx.err(`warning: ${printableText(w.message)}`);
    ctx.out("The message was sent to the Pilot.");
    return 0;
  }
  ctx.err(sendOutcome(a.error.code, a.error.message));
  return exitOf(a);
}

// A refusal of pilot.send in one sentence: at the limit, whether the message left, did not, or is unknown.
export function sendOutcome(code: string, message: string): string {
  if (code === "pilot-send-timeout") return "The message was not sent: the Pilot did not take it in time. You can send it again.";
  if (UNKNOWN_OUTCOMES.includes(code)) {
    return "Whether the message reached the Pilot is unknown: read the conversation (forge pilot messages) before sending it again.";
  }
  return `${code.replaceAll("-", "_")}: ${printableText(message)}`;
}
