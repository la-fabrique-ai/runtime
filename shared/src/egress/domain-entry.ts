// A domain entry of an egress list ("example.com", or ".example.com" for the domain and its subdomains),
// checked the same way for the host's file and for the project's settings: a line squid would read
// differently from what the human meant (an uppercase name, a port, a wildcard) is refused, never ignored.
const FORM = "expected example.com or .example.com, lowercase";

// Why `entry` (trimmed, non-empty) is not a valid domain entry, or null.
export function domainEntryProblem(entry: string): string | null {
  if (entry.includes("://")) return `no scheme (${FORM})`;
  if (entry.includes("/")) return `no path (${FORM})`;
  if (entry.startsWith("[") || /^[0-9.]+$/.test(entry)) return `an IP address is not a domain (${FORM})`;
  if (entry.includes(":")) return `no port (${FORM})`;
  if (entry.includes("*")) return `no "*" wildcard, use a leading dot for subdomains (${FORM})`;
  if (/[^\x20-\x7e]/.test(entry)) return `non-ASCII characters, use punycode (xn--...) (${FORM})`;
  if (/[A-Z]/.test(entry)) return `must be lowercase (${FORM})`;
  if (entry.endsWith(".")) return `no trailing dot (${FORM})`;
  const labels = (entry.startsWith(".") ? entry.slice(1) : entry).split(".");
  for (const label of labels) {
    if (label === "") return `empty label (${FORM})`;
    if (label.startsWith("-") || label.endsWith("-")) return `a label cannot start or end with a hyphen (${FORM})`;
    if (!/^[a-z0-9-]+$/.test(label)) return `only lowercase letters, digits and hyphens (${FORM})`;
  }
  if (labels.length < 2) return `needs at least two labels (${FORM})`;
  return null;
}

// Entry `a` covers `b` when a is ".d" and b is "d" or ends with ".d".
export const domainCovers = (a: string, b: string) => a.startsWith(".") && (b === a.slice(1) || b.endsWith(a));
