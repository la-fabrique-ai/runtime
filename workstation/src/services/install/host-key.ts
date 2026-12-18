// How forge attach comes to trust a host's key (T-40.2), in the order the spec gives:
//   1. a host certificate: the host's key is signed by the human's own login key (the authority). forge reads
//      the certificate the host shows (`ssh-keyscan -c`, then `ssh-keygen -L`) and decides on the certificate
//      itself: the signing authority's fingerprint is the human's key's, the type is host, the address is a
//      principal, the dates hold now. No decision rests on a line of ssh's log or on text the peer sends.
//   2. the fingerprint, as the last resort: forge shows it, says how to read it on the first workstation
//      (`forge hosts --fingerprint <name>`), and pins the key after a yes. A no writes nothing.
// A third choice, a signature forge verifies (`verifyHostKeySignature`, host-cert.ts), is wired by the pinning
// side (T-40.1); attach reads no signature from the host.
//
// This file is critical (host key, trust). Everything here is read-only on this machine until the caller
// pins: the probe works on a scratch known_hosts, never on forge's own.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { authorityLine, plainAddress, writePrivate } from "./host-cert.ts";
import { knownHostsPath, type LaptopHost } from "../host/state.ts";

const KEY_TYPE = "ssh-ed25519";
const CERT_TYPE = "ssh-ed25519-cert-v01@openssh.com";

// The host's name in a known_hosts line: its address, or `[address]:port`.
export const hostPattern = (host: { address: string; port: number }): string =>
  host.port === 22 ? host.address : `[${host.address}]:${host.port}`;

// "expired": the host shows a certificate this authority signed for this address, whose time is over (a refusal of
// its own, never a reason to ask for the fingerprint).
export type CertificateProbe = "holds" | "expired" | "refused" | "unreachable";

// The certificates the host shows, read once for all the keys asked: a public host's fail2ban counts connections.
type ShownCerts = { lines?: string[] };

type Verdict = "holds" | "expired" | "no";

// What ssh-keygen -L says of one certificate, judged against the authority, the address and now.
// ssh-keygen prints the Key ID unescaped, so the peer may put lines of its own in it. The fields that matter
// are read where the peer's text cannot be: Type and Signing CA come before Key ID (the first match is ssh's own),
// Valid and Principals after it (the last match is ssh's own), and the CA's signature is checked by ssh-keygen
// while parsing: a certificate of another authority is refused at the Signing CA, whatever else it carries.
export function judgeCertificate(listing: string, wantFingerprint: string, address: string, now: Date): Verdict {
  const type = /^\s*Type: \S+ (\S+) certificate\s*$/m.exec(listing)?.[1];
  const ca = /^\s*Signing CA: \S+ (SHA256:\S+)/m.exec(listing)?.[1];
  if (type !== "host" || ca !== wantFingerprint) return "no";
  // Everything the peer can write sits between "Key ID:" and "Serial:": read after the last Serial line.
  const serial = [...listing.matchAll(/^\s*Serial: /gm)].pop();
  const afterId = serial === undefined ? "" : listing.slice(serial.index);
  const principals = /^\s*Principals:\s*\n((?:\s{9,}\S[^\n]*\n)+)/m.exec(afterId)?.[1] ?? "";
  if (!principals.split("\n").some((l) => l.trim() === address)) return "no";
  const valid = [...afterId.matchAll(/^\s*Valid: (forever|from (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d) to (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d))\s*$/gm)].pop();
  if (valid === undefined) return "no";
  if (valid[1] === "forever") return "holds";
  // ssh-keygen prints local time.
  if (Date.parse(valid[2]) > now.getTime()) return "no";
  return Date.parse(valid[3]) < now.getTime() ? "expired" : "holds";
}

// Would OpenSSH accept this host on the strength of a certificate signed by `authority`?
// 1. ssh-keyscan -c reads the certificate the host shows before any authentication; ssh-keygen -L reads it, and
//    judgeCertificate decides.
// 2. ssh-keyscan does not check that the host holds the certified key (certificates are public: anyone can show
//    one). So a certificate that holds is then offered to ssh itself, on a scratch known_hosts that holds the
//    `@cert-authority` line and nothing else, no key offered: ssh's own refusal, "Host key verification failed",
//    printed before the peer can send any text, turns it into "refused"; it holds only when ssh got past the host key
//    to authentication ("Permission denied (…)", exit 255). Anything else is "unreachable", never "holds".
export async function probeCertificate(ctx: Context, host: LaptopHost, authority: string, now: Date = new Date(), certs?: ShownCerts): Promise<CertificateProbe> {
  const line = authorityLine(host, authority);
  if (line === null || !plainAddress(host.address)) return "refused";
  const want = await fingerprintOf(ctx, authority);
  if (want === null) return "refused";
  const shown = certs ?? {};
  if (shown.lines === undefined) {
    const scan = await ctx.exec(["ssh-keyscan", "-c", "-t", "ed25519", "-T", "10", "-p", String(host.port), host.address], { timeoutMs: 30_000 });
    shown.lines = scan.stdout.split("\n");
  }
  let verdict: Verdict = "no";
  const dir = mkdtempSync(join(tmpdir(), "forge-cert-"));
  try {
    for (const l of shown.lines) {
      // OpenSSH 10 prints the certificate line without a host column ("<type> <blob>"); older ones print "<host> <type> <blob>".
      const f = l.trim().split(/\s+/);
      const [type, blob] = f[0] === CERT_TYPE ? f : f.slice(1);
      if (type !== CERT_TYPE || !blob || !/^[A-Za-z0-9+/=]+$/.test(blob)) continue;
      const file = join(dir, "cert.pub");
      writeFileSync(file, `${type} ${blob}\n`);
      const r = await ctx.exec(["ssh-keygen", "-L", "-f", file]);
      if (r.code !== 0) continue;
      const v = judgeCertificate(r.stdout, want, host.address, now);
      if (v === "holds") { verdict = "holds"; break; }
      if (v === "expired") verdict = "expired";
    }
    if (verdict === "no") return shown.lines.some((l) => l.trim() !== "") ? "refused" : "unreachable";
    if (verdict === "expired") return "expired";
    const known = join(dir, "known_hosts");
    writeFileSync(known, `${line}\n`, { mode: 0o600 });
    const r = await ctx.exec([
      "ssh", "-F", "/dev/null", "-o", `UserKnownHostsFile=${known}`, "-o", "GlobalKnownHostsFile=/dev/null",
      "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes", "-o", "PreferredAuthentications=none",
      "-o", "ConnectTimeout=10", "-p", String(host.port), "-l", host.user, host.address, "--", "true",
    ], { timeoutMs: 30_000 });
    if (r.timedOut) return "unreachable";
    // Positive evidence only: ssh got past the host key (it reached authentication and was turned down for want of a key)
    // or it refused the host key itself. A dropped connection, a missing ssh, any other failure is neither.
    // The peer sends no text before the host key is verified, so a replayed certificate cannot reach the first.
    if (/Host key verification failed/.test(r.stderr)) return "refused";
    return r.code === 255 && /Permission denied \(/.test(r.stderr) ? "holds" : "unreachable";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// One rule for attach and install: every key the agent holds is asked, because the human may sign with any of them.
// The first whose certificate the host shows (valid, or expired) is the answer; none is null.
export async function certifyingKey(
  ctx: Context, host: LaptopHost, keys: string[],
): Promise<{ key: string; state: "holds" | "expired" } | null> {
  const shown: ShownCerts = {};
  for (const key of keys) {
    const state = await probeCertificate(ctx, host, key.trim().split(/\s+/).slice(0, 2).join(" "), new Date(), shown);
    if (state === "holds" || state === "expired") return { key, state };
  }
  return null;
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
