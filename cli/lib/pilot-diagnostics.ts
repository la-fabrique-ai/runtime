// Stable stderr prefixes for Pilot commands. Only a recognised code crosses SSH or the engine boundary.
export const PILOT_HOST_UNREACHABLE = "pilot_host_unreachable";
export const PILOT_SESSION_UNVERIFIED = "pilot_session_unverified";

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

// SSH may put a login banner or a host-key warning before Forge's diagnostic.
export function pilotDiagnosticCode(stderr: string): string | undefined {
  const last = stderr.trimEnd().split("\n").at(-1) ?? "";
  return /^(?:Error: )?(\w+):/.exec(last.trimStart())?.[1];
}

export function pilotSendRefusal(stderr: string, conditional = false, bounded = false): PilotSendRefusal | undefined {
  const last = stderr.trimEnd().split("\n").at(-1)?.trimStart() ?? "";
  if (bounded && /^(?:Error: )?Unknown option '--bounded-pilot'(?:\.|$)/.test(last)) return "pilot_deadline_unavailable";
  if (conditional && /^(?:Error: )?Unknown option '--conversation'(?:\.|$)/.test(last)) {
    return "pilot_conversation_unavailable";
  }
  const code = pilotDiagnosticCode(stderr);
  if (code && Object.hasOwn(PILOT_SEND_REFUSALS, code)) return code as PilotSendRefusal;
}
