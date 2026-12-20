// What ssh says when the SSH agent was reached and refused to sign.
// The agent was reached and said no: ssh prints "sign_and_send_pubkey: signing failed … agent refused
// operation" and exits 255, like a host that never answered. It is the key that refused (a PIN not
// entered, a touch missed), not the host: told apart so that nobody goes looking at the network.
export const agentRefused = (stderr: string): boolean => /agent refused operation/i.test(stderr);

export const agentRefusedSentence = (name: string): string =>
  `the SSH agent refused to sign the connection to ${name} (agent refused operation): the host is there, but the PIN `
  + "was not entered or the touch on your hardware key was missed. Run the command again, enter the PIN if one is asked "
  + "and touch the key when it blinks (ssh-add -L shows whether the agent still holds the key).";
