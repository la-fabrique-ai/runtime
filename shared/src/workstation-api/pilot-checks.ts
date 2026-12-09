// The Pilot's checks that both sides of SSH run: the host's boot clock that bounds the Pilot's
// startup (the workstation reads it to send a deadline, the host to keep it), and the check of a
// message before it is typed in the Pilot's terminal (checkPilotMessage decides what reaches it: the
// workstation runs it before sending, pilot.send runs it again).
//
// Not in pilot-diagnostics.ts: that file imports nothing, because the console's screen reads it
// through engine/contract.ts and is type-checked with Herdr App's types alone (workstation/console
// tsconfig), where context.ts, process and node:* do not exist. What needs them lives here.
import { ForgeError, type ExecResult } from "../system/context.ts";
import { isConversationId, isConversationText } from "./pilot-conversation.ts";
import { PILOT_HOST_UNREACHABLE, PILOT_SEND_REFUSALS, type PilotSendRefusal } from "./pilot-diagnostics.ts";
import { printableText } from "../safe-text/printable.ts";

export class PilotRefusal extends ForgeError {
  // Le code et la phrase, séparés pour le protocole d'un écran (host/src/workstation-api/pilot.ts).
  readonly code: PilotSendRefusal;
  readonly detail: string;
  constructor(code: PilotSendRefusal, message: string = PILOT_SEND_REFUSALS[code]) {
    super(`${code}: ${message}`);
    this.code = code;
    this.detail = message;
  }
}

// Le texte d'un message au Pilote, vérifié avant que rien ne parte. Le transcript ne
// projette que des invites ordinaires, de 4096 points de code au plus.
export function checkPilotMessage(input: string): void {
  const trimmed = input.trimStart();
  if ([...input].length > 4096) throw new PilotRefusal("pilot_message_too_long");
  if (printableText(input) !== input) throw new PilotRefusal("pilot_message_control");
  if (!trimmed) throw new PilotRefusal("pilot_message_empty");
  if (/^[!/]/u.test(trimmed)) throw new PilotRefusal("pilot_message_command");
  if (trimmed.startsWith("[forge] ")) throw new PilotRefusal("pilot_message_reserved");
  if (!isConversationText(input)) throw new PilotRefusal("pilot_message_markup");
}

// The Pilot's deadline across SSH: the probe, what it answers, and the deadline a console gives.
// Each side throws its own error on a bad clock.
export const PILOT_CLOCK_FAILURE = `${PILOT_HOST_UNREACHABLE}: Cannot read the host clock. Check the connection and the host’s /proc filesystem.`;
export const PILOT_CLOCK = ["cat", "/proc/sys/kernel/random/boot_id", "/proc/uptime"];

// The host's boot and its uptime in ms, or null when the probe failed or answered something else.
export function readHostClock(result: ExecResult): { boot: string; ms: number } | null {
  const [boot, uptime] = result.stdout.trim().split("\n");
  const seconds = /^(\d+(?:\.\d+)?)\s/.exec(uptime ?? "")?.[1];
  const ms = Math.floor(Number(seconds) * 1000);
  if (result.timedOut || result.code !== 0 || !isConversationId(boot) || !Number.isSafeInteger(ms)) return null;
  return { boot, ms };
}

export function pilotDeadlineFromEnv(): number | undefined {
  const value = process.env.FORGE_PILOT_DEADLINE_MS;
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new ForgeError("Invalid Pilot deadline.");
  return Number(value);
}

// The host's own: its boot clock is unreadable. Exits 2, as an unreachable host does on the workstation.
export class PilotClockUnreadable extends ForgeError {}
