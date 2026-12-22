import { answerText, ForgeError } from "../../../../shared/src/system/context.ts";

// What ssh says when the SSH agent was reached and refused to sign.
// The agent was reached and said no: ssh prints "sign_and_send_pubkey: signing failed … agent refused
// operation" and exits 255, like a host that never answered. It is the key that refused (a PIN not
// entered, a touch missed), not the host: told apart so that nobody goes looking at the network.
export const agentRefused = (stderr: string): boolean => /agent refused operation/i.test(stderr);

// ssh's last word when authentication ended without a key being accepted. It comes after "agent refused
// operation" (a signature not given), but also alone: an agent that gave up waiting, or a key the host
// does not accept. Seen alone it cannot tell the two apart; either way the host answered.
export const permissionDenied = (stderr: string): boolean => /Permission denied \(/i.test(stderr);

// The authentication of a connection to the host failed: a signature was asked and not given, or the host
// refuses the key. Never "the host does not answer": it did.
export class SignatureMissed extends ForgeError {}

// The methods list comes from the host: text from a stranger, bounded and made printable.
export const permissionDeniedSentence = (name: string, stderr: string): string =>
  `the host ${name} answered and the authentication failed (${answerText(/Permission denied \([^)]*\)/i.exec(stderr)?.[0] ?? "Permission denied")}): `
  + "the SSH agent did not sign (a prompt left unanswered, a PIN not entered, a touch missed) or the host does not accept the key. "
  + "Run forge connection open, answer the agent's prompt, and if it fails again check that the key is the one installed on the host (ssh-add -L).";

export const agentRefusedSentence = (name: string): string =>
  `the SSH agent refused to sign the connection to ${name} (agent refused operation): the host is there, but the PIN `
  + "was not entered or the touch on your hardware key was missed. Run the command again, enter the PIN if one is asked "
  + "and touch the key when it blinks (ssh-add -L shows whether the agent still holds the key).";
