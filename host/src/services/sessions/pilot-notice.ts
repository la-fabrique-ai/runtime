// The receipt the host gives a workstation for a notice typed in the Pilot's terminal; the workstation
// reads it with noticeProblem (pilot-diagnostics.ts).
import type { PilotDelivery } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";

export function noticeReceipt(result: PilotDelivery | "blocked", final = true) {
  const pilotDelivery = result === "blocked" ? "not told" : result;
  return { pilot: pilotDelivery === "told" && final ? "told" : "not running", pilotDelivery };
}
