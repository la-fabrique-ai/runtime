// The Herdr side of the page « Pilote »: what `terminals()` and `agents()` say now of the Pilot's terminal (both live, no subscription), as a plain value for the model.
import { agents, terminals } from "herdr";
import { NO_LIVE, type LiveState } from "../pilot/page-model.ts";
import { pilotTerminalAddress, pilotTerminalFinished } from "../pilot/terminal-address.ts";

/** The address of the live terminal of the Pilot's session on `host`, or null. */
export const pilotAddressOf = (host: string | null): string | null => pilotTerminalAddress(terminals(), host);

export function liveStateOf(host: string | null): LiveState {
  if (host === null) return NO_LIVE;
  const list = terminals();
  const address = pilotTerminalAddress(list, host);
  if (address === null) return pilotTerminalFinished(list, host) ? { terminal: "finished", agent: null } : NO_LIVE;
  const status = agents().find((a) => a.address === address)?.status;
  return { terminal: "live", agent: status === "working" || status === "blocked" || status === "done" || status === "idle" ? status : null };
}
