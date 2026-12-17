// Stable stderr prefixes for Pilot commands, and the sentences of pilot.send's refusals.
export const PILOT_HOST_UNREACHABLE = "pilot_host_unreachable";

export const PILOT_SEND_REFUSALS = {
  pilot_message_empty: "Write a message to the Pilot.",
  pilot_message_too_long: "A Pilot message can contain up to 4096 characters.",
  pilot_message_control: "Remove control characters from the Pilot message.",
  pilot_message_command: "Use the Pilot terminal for commands starting with / or !.",
  pilot_message_reserved: "The [forge] prefix is reserved for forge notices.",
  pilot_message_markup: "Part of the message looks like a markup tag. Put spaces around comparison signs, or use the Pilot terminal for markup.",
  pilot_conversation_changed: "The Pilot conversation has changed. Read it again before sending.",
  pilot_conversation_invalid: "The Pilot conversation condition must be a session UUID.",
  pilot_conversation_unavailable: "Update forge on the machine and host to send to a specific Pilot conversation.",
  pilot_deadline_unavailable: "Update forge on the workstation and host to enforce the Pilot deadline.",
  pilot_busy: "The Pilot is busy. Try again in a moment. If it stays busy, check the PID in agent-forge/api/pilot.lock/owner under XDG_DATA_HOME on the host (default: ~/.local/share).",
  pilot_lock_error: "Check the owner and permissions of agent-forge/api/pilot.lock under XDG_DATA_HOME on the host (default: ~/.local/share).",
  pilot_send_timeout: "The request timed out before the Pilot received the message. Try again in a moment.",
  pilot_session_absent: "The Pilot session is absent or has ended. Open it before sending.",
  pilot_session_blocked: "The Pilot is waiting for a response in its terminal.",
  pilot_session_unavailable: "The Pilot session cannot receive this message. Check its terminal.",
} as const;

export type PilotSendRefusal = keyof typeof PILOT_SEND_REFUSALS;

// The receipt of a notice typed in the Pilot's terminal (forge comments, forge briefs): the host writes
// it (pilot-notice.ts), the workstation reads it.
// The 509182f workstation remembers any "told" across batches of this size.
export const PEER_COMMENT_BATCH = 100;
export type PilotDelivery = "told" | "not running" | "not told" | "unconfirmed";
type Receipt = { pilot?: unknown; pilotDelivery?: unknown };

// The earlier host acknowledged hc's terminal, without verifying the Claude conversation.
export function noticeProblem(receipt: Receipt): string | undefined {
  switch (receipt.pilotDelivery ?? receipt.pilot) {
    case "told": return receipt.pilotDelivery === "told" ? undefined : "The host confirmed delivery to the terminal. Check the Pilot conversation.";
    case "not running": return "The host reports that the Pilot's session is not running.";
    case "not told": return "The Pilot was not notified.";
    default: return "Delivery is unconfirmed. Check the Pilot conversation.";
  }
}

// The exit code of the host's forge pilot without a ticket when a session already runs: the
// workstation then offers the tickets.
export const PILOT_RUNNING = 3;
// The exit code of the host's forge pilot --fresh when the Pilot is working: nothing was done, the command said
// what a new session would cut, and the workstation asks. --yes answers yes.
export const PILOT_WORKING = 4;
