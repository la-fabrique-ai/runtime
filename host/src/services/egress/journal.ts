// The proxy's journal: one line per connection, in the format JOURNAL_FORMAT (proxy.ts) writes:
//   <epoch seconds.millis> <client address> <name asked> <port> <action>/<status> <bytes>
// Six fields, space separated, and nothing else: no path, no parameter, no header. A line with any other
// number of fields is not read (it would be a format this reader does not know, never a place to put more).
export type JournalEntry = {
  time: string; client: string; result: "allowed" | "denied" | "error"; host: string; port: string; bytes: string;
};

// squid's action: TCP_DENIED* is the proxy's refusal; NONE* is a request squid could not serve at all
// (an invalid request, a squid-side error); anything else reached the destination (an origin's own 403 included).
function resultOf(action: string): JournalEntry["result"] {
  if (action.startsWith("TCP_DENIED")) return "denied";
  if (action.startsWith("NONE")) return "error";
  return "allowed";
}

export function parseJournalLine(line: string): JournalEntry | null {
  const f = line.trim().split(/\s+/);
  if (f.length !== 6 || !/^\d+(\.\d+)?$/.test(f[0]) || !/^[^/?#@]+$/.test(f[2]) || !/^\d+$|^-$/.test(f[3]) || !/^\d+$|^-$/.test(f[5])) return null;
  const [action, code] = f[4].split("/");
  if (!action || !code) return null;
  return {
    time: new Date(Number(f[0]) * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
    client: f[1], result: resultOf(action), host: f[2], port: f[3], bytes: f[5],
  };
}
