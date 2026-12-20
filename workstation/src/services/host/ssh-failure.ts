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
