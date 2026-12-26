// What ssh's own words say about a connection that did not open, as a value (a leaf: remote.ts and
// connection.ts both read it). ssh's text for a connection that got no answer at all, not a refusal:
// "Connection timed out", "Operation timed out".
export const connectionTimedOut = (stderr: string): boolean => /timed out/i.test(stderr);

export type ConnectionFailureKind = "timeout-public" | "timeout" | "refused-public" | "other";

// timeout-public: on a public host the firewall may drop this address (more than 10 new connections a
// minute, and a minute after the last try); timeout: the connection only expired; refused-public: fail2ban
// may have banned the address.
export function connectionFailureKind(host: { exposure?: string }, stderr: string): ConnectionFailureKind {
  if (connectionTimedOut(stderr)) return host.exposure === "public" ? "timeout-public" : "timeout";
  return host.exposure === "public" && /connection refused/i.test(stderr) ? "refused-public" : "other";
}

// What a host that does not answer the connection may mean, by what ssh said, so that a healthy host
// does not pass for down and nobody keeps retrying into a block. Empty for any other failure.
// - refused, on a public host: fail2ban may have banned this machine's address (docs/troubleshooting.md).
// - timed out: the host's firewall drops, without answering, the new connections of an address beyond
//   10 a minute (public exposure only: the rate is not there otherwise), and keeps dropping them for a
//   minute after the last try. The line says to stop trying; elsewhere it only says the connection expired.
export function banHint(host: { name: string; exposure?: string }, stderr: string): string {
  const kind = connectionFailureKind(host, stderr);
  if (kind === "timeout-public") {
    return `\nThe connection to ${host.name} timed out: its firewall may be blocking this machine's address for too many connections. `
      + "The block lifts a minute after the last try: stop retrying (close the console, for one) and wait. "
      + "(see docs/troubleshooting.md, \"The host does not answer the connection\").";
  }
  if (kind === "timeout") return `\nThe connection to ${host.name} timed out.`;
  if (kind !== "refused-public") return "";
  return `\n${host.name} is public and refused the connection: this machine's address may be banned by fail2ban. `
    + "From another address, as the admin account, run `fail2ban-client status sshd` as root to see the banned addresses, "
    + "then `fail2ban-client unban <address>` (see docs/troubleshooting.md, \"The host refuses the connection\").";
}

