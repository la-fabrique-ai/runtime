// The 509182f workstation remembers any "told" across batches of this size.
export const PEER_COMMENT_BATCH = 100;
export type PilotDelivery = "told" | "not running" | "not told" | "unconfirmed";
type Receipt = { pilot?: unknown; pilotDelivery?: unknown };

export function noticeReceipt(result: PilotDelivery | "blocked", final = true) {
  const pilotDelivery = result === "blocked" ? "not told" : result;
  return { pilot: pilotDelivery === "told" && final ? "told" : "not running", pilotDelivery };
}

// The earlier host acknowledged hc's terminal, without verifying the Claude conversation.
export function noticeProblem(receipt: Receipt): string | undefined {
  switch (receipt.pilotDelivery ?? receipt.pilot) {
    case "told": return receipt.pilotDelivery === "told" ? undefined : "The host confirmed delivery to the terminal. Check the Pilot conversation.";
    case "not running": return "The host reports that the Pilot's session is not running.";
    case "not told": return "The Pilot was not notified.";
    default: return "Delivery is unconfirmed. Check the Pilot conversation.";
  }
}
