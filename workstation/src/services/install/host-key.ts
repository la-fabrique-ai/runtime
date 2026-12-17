// How forge attach comes to trust a host's key (T-40.2), in the order the spec gives:
//   1. a host certificate: the host's key is signed by the human's own login key, and forge's known_hosts
//      says that key is the authority for this address. OpenSSH does the verifying; forge only asks it,
//      with no key offered and nothing pinned, whether it would accept the host.
//   2. the fingerprint, as the last resort: forge shows it, says how to read it on the first workstation
//      (`forge hosts --fingerprint <name>`), and pins the key after a yes. A no writes nothing.
// A third choice, a signature forge verifies (`verifyHostKeySignature`, host-cert.ts), waits for a place on
// the host where a workstation deposits it: nothing deposits one yet, so attach has nothing to read.
//
// Everything here is read-only on this machine until the caller pins: the probe works on a scratch
// known_hosts, never on forge's own.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { authorityLine, plainAddress, writePrivate } from "./host-cert.ts";
import { knownHostsPath, type LaptopHost } from "../host/state.ts";

const KEY_TYPE = "ssh-ed25519";

// The host's name in a known_hosts line: its address, or `[address]:port`.
export const hostPattern = (host: { address: string; port: number }): string =>
  host.port === 22 ? host.address : `[${host.address}]:${host.port}`;

export type CertificateProbe = "holds" | "refused" | "unreachable";

// Would OpenSSH accept this host on the strength of a certificate signed by `authority`? Asked on a
// scratch known_hosts that holds the `@cert-authority` line and nothing else (no pinned key: a host
// without a valid certificate is refused, not accepted). No key is offered (PreferredAuthentications=none),
// so a host that is not what it says learns nothing and the agent is never touched: the host key is
// checked first, and what comes after is "Permission denied" for a host that passed.
export async function probeCertificate(ctx: Context, host: LaptopHost, authority: string): Promise<CertificateProbe> {
  const line = authorityLine(host, authority);
  if (line === null) return "refused";
  const dir = mkdtempSync(join(tmpdir(), "forge-probe-"));
  try {
    const known = join(dir, "known_hosts");
    writeFileSync(known, `${line}\n`, { mode: 0o600 });
    const r = await ctx.exec([
      "ssh", "-F", "/dev/null", "-o", `UserKnownHostsFile=${known}`, "-o", "GlobalKnownHostsFile=/dev/null",
      "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes", "-o", "PreferredAuthentications=none",
      "-o", "ConnectTimeout=10", "-p", String(host.port), "-l", host.user, host.address, "--", "true",
    ], { timeoutMs: 30_000 });
    // Past the host-key check ssh asks for authentication, and gets none to offer.
    if (/permission denied/i.test(r.stderr)) return "holds";
    if (/host key verification failed|no ed25519 host key is known|host key for .* has changed/i.test(r.stderr)) return "refused";
    return "unreachable";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The key the host presents, `ssh-ed25519 <base64>`: what ssh-keyscan reads before any authentication.
// One connection (a public host's fail2ban counts the ones closed before authentication).
export async function scanHostKey(ctx: Context, host: LaptopHost): Promise<string | null> {
  if (!plainAddress(host.address)) return null;
  const r = await ctx.exec(["ssh-keyscan", "-t", "ed25519", "-T", "10", "-p", String(host.port), host.address], { timeoutMs: 30_000 });
  for (const l of r.stdout.split("\n")) {
    const [, type, blob] = l.trim().split(/\s+/);
    if (type === KEY_TYPE && blob && /^[A-Za-z0-9+/=]+$/.test(blob)) return `${type} ${blob}`;
  }
  return null;
}

// `256 SHA256:… (ED25519)`, as ssh-keygen -l prints it for a key; null when it cannot.
export async function fingerprintOf(ctx: Context, key: string): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), "forge-fp-"));
  try {
    const file = join(dir, "key.pub");
    writeFileSync(file, `${key}\n`);
    const r = await ctx.exec(["ssh-keygen", "-l", "-f", file]);
    const m = /^\d+\s+(SHA256:\S+)/.exec(r.stdout.trim());
    return r.code === 0 && m ? m[1] : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The fingerprints forge's known_hosts holds for a host, as `forge hosts --fingerprint` shows them.
export async function pinnedFingerprints(ctx: Context, host: { address: string; port: number }): Promise<string[]> {
  if (!existsSync(knownHostsPath())) return [];
  const r = await ctx.exec(["ssh-keygen", "-l", "-F", hostPattern(host), "-f", knownHostsPath()]);
  if (r.code !== 0) return [];
  return r.stdout.split("\n").flatMap((l) => {
    const m = /^(?:\S+\s+)?(?:\d+\s+)?(SHA256:\S+)/.exec(l.trim());
    return l.startsWith("#") || l.trim().startsWith("@") || !m ? [] : [m[1]];
  });
}

// Pins the key the human accepted, as ssh would have recorded it.
export function pinKey(host: LaptopHost, key: string): void {
  const path = knownHostsPath();
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  const line = `${hostPattern(host)} ${key}`;
  if (current.split("\n").includes(line)) return;
  writePrivate(path, `${current === "" || current.endsWith("\n") ? current : `${current}\n`}${line}\n`);
}
