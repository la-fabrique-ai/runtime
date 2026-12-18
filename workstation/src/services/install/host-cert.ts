// The host's SSH certificate (T-40.1).
//
// The authority is the human's own login key: the one forge's alias offers (forgeKeyPath),
// carried by their SSH agent, which the host already accepts for the forge user. forge signs the
// host key that ssh pinned at the first connection, through the agent (`ssh-keygen -U`: with a
// hardware key, one touch per certificate), and hands only the public result to Ansible. The
// authority's private half never leaves the agent, and the host never holds it: a container
// or an agent cannot write /etc/ssh (root's), and could not sign anyway.
//
// A workstation then needs one line in forge's known_hosts, `@cert-authority <this host>
// <authority key>`, derived from the same public key: no file travels between workstations.
// OpenSSH does the checking at each connection (authority, principal, type host, validity,
// the certified key being the one the host offers); forge's part is to sign only what was
// pinned, for this host's names only, for a finite time, and to trust the authority for that
// host alone.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { forgeKeyPath, hostDir, knownHostsPath, type LaptopHost } from "../host/state.ts";

const WEEK_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;
// What the human decided: 52 weeks, signed again when fewer than 90 days remain.
export const CERTIFICATE_WEEKS = 52;
export const RENEW_BEFORE_DAYS = 90;
// A touch of the hardware key is waited for; an agent that never answers is not.
const SIGN_TIMEOUT_MS = 120_000;
// The start is a little in the past: the host's clock may run behind this one's.
const SKEW_MS = 3_600_000;

const HOST_KEY_TYPE = "ssh-ed25519";

export function certificatePath(name: string): string {
  return join(hostDir(name), "host-cert.pub");
}
function metaPath(name: string): string {
  return join(hostDir(name), "host-cert.json");
}
// The public variable Ansible reads (`-e @file`).
export function certificateVarsPath(name: string): string {
  return join(hostDir(name), "host-cert-vars.json");
}

// Only a host reached over the network gets one: a Lima VM's address and key change with the VM,
// and it exists on its own machine only.
// A host name or an address, and nothing ssh would read as a pattern, a list or a second line:
// the address goes into a principal list and into a known_hosts line.
export const plainAddress = (a: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(a);

export const takesCertificate = (host: LaptopHost): boolean => host.kind !== "lima";

type Meta = { hostKey: string; authority: string; principals: string[]; validTo: string };

// `<type> <base64>`, the first two words of a public key line.
const keyOf = (line: string): string => line.trim().split(/\s+/).slice(0, 2).join(" ");

// The names a certificate is good for: the address and the alias, nothing else.
export function principalsOf(host: LaptopHost): string[] {
  return [...new Set([host.address, host.name])];
}

// The authority: the public key forge's alias offers for this host. Null when there is none.
export function authorityKey(host: LaptopHost): string | null {
  try {
    const key = keyOf(readFileSync(forgeKeyPath(host.name), "utf8").split("\n")[0] ?? "");
    return /^[a-z0-9@.-]+ [A-Za-z0-9+/=]+$/.test(key) ? key : null;
  } catch {
    return null;
  }
}

// The ed25519 key ssh pinned for this host at its first connection (`ssh-keygen -F` prints a
// comment, then each matching line; a marked line is no host's key).
export async function pinnedHostKey(ctx: Context, host: LaptopHost): Promise<string | null> {
  if (!existsSync(knownHostsPath())) return null;
  for (const pattern of [host.address, `[${host.address}]:${host.port}`]) {
    const r = await ctx.exec(["ssh-keygen", "-F", pattern, "-f", knownHostsPath()]);
    if (r.code !== 0) continue;
    for (const line of r.stdout.split("\n")) {
      const [field, type, blob] = line.trim().split(/\s+/);
      if (field && !field.startsWith("#") && !field.startsWith("@") && type === HOST_KEY_TYPE && blob) return `${type} ${blob}`;
    }
  }
  return null;
}

function readMeta(name: string): Meta | null {
  try {
    const m = JSON.parse(readFileSync(metaPath(name), "utf8")) as Meta;
    return typeof m.hostKey === "string" && typeof m.authority === "string" && Array.isArray(m.principals) && typeof m.validTo === "string"
      ? m : null;
  } catch {
    return null;
  }
}

// Does the certificate in hand still serve: the same key, authority and names, with enough time left?
export function certificateServes(
  meta: Meta | null, want: { hostKey: string; authority: string; principals: string[] }, now: Date,
): boolean {
  if (meta === null || meta.hostKey !== want.hostKey || meta.authority !== want.authority) return false;
  if (meta.principals.join(",") !== want.principals.join(",")) return false;
  const end = Date.parse(meta.validTo);
  return Number.isFinite(end) && end - now.getTime() > RENEW_BEFORE_DAYS * DAY_MS;
}

// ssh-keygen's -V time, in UTC: YYYYMMDDHHMMSSZ.
const stamp = (d: Date): string => `${d.toISOString().slice(0, 19).replace(/[-:T]/g, "")}Z`;

export function writePrivate(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.forge-tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

// The agent that carries the key: the host's own IdentityAgent, else the default one.
const agentEnv = (host: LaptopHost): { env: Record<string, string> } | undefined =>
  host.identityAgent ? { env: { SSH_AUTH_SOCK: host.identityAgent } } : undefined;

export type CertificateResult =
  | { status: "kept" | "signed"; certificate: string }
  | { status: "skipped"; reason: string };

// The certificate for this host: the one in hand while it serves, else a new one, signed
// through the agent over the key ssh pinned. Never throws for a signing that did not
// happen (no agent, a refused touch, a key the agent does not hold): the host then stays as it
// was, with its plain key, and the reason is said.
export async function ensureHostCertificate(ctx: Context, host: LaptopHost, now: Date): Promise<CertificateResult> {
  if (!plainAddress(host.address)) return { status: "skipped", reason: `${host.address} is not a plain host name or address` };
  const authority = authorityKey(host);
  if (authority === null) return { status: "skipped", reason: `${forgeKeyPath(host.name)} holds no public key` };
  const hostKey = await pinnedHostKey(ctx, host);
  if (hostKey === null) return { status: "skipped", reason: `forge's known_hosts holds no ssh-ed25519 key for ${host.address}` };
  const principals = principalsOf(host);
  const want = { hostKey, authority, principals };
  if (certificateServes(readMeta(host.name), want, now)) {
    try { return { status: "kept", certificate: readFileSync(certificatePath(host.name), "utf8").trim() }; } catch { /* signed again */ }
  }
  const dir = mkdtempSync(join(tmpdir(), "forge-hostcert-"));
  try {
    const pub = join(dir, "authority.pub");
    const hostPub = join(dir, "ssh_host_ed25519_key.pub");
    writeFileSync(pub, `${authority}\n`);
    writeFileSync(hostPub, `${hostKey}\n`);
    const end = new Date(now.getTime() + CERTIFICATE_WEEKS * WEEK_MS);
    const argv = [
      "ssh-keygen", "-U", "-s", pub, "-I", `forge-host-${host.name}`, "-h", "-n", principals.join(","),
      "-V", `${stamp(new Date(now.getTime() - SKEW_MS))}:${stamp(end)}`,
      // An RSA authority signs with SHA-2: ssh-rsa (SHA-1) signatures are refused by current clients.
      ...(authority.startsWith("ssh-rsa ") ? ["-t", "rsa-sha2-512"] : []), hostPub,
    ];
    const r = await ctx.exec(argv, { ...agentEnv(host), timeoutMs: SIGN_TIMEOUT_MS });
    if (r.code !== 0) {
      const why = r.timedOut ? "the agent did not answer in time" : (r.stderr.trim() || `ssh-keygen exited ${r.code}`);
      return { status: "skipped", reason: why };
    }
    const certificate = readFileSync(join(dir, "ssh_host_ed25519_key-cert.pub"), "utf8").trim();
    if (!certificate.startsWith(`${HOST_KEY_TYPE}-cert-v01@openssh.com `)) return { status: "skipped", reason: "ssh-keygen wrote no host certificate" };
    writePrivate(certificatePath(host.name), `${certificate}\n`);
    writePrivate(metaPath(host.name), JSON.stringify({ hostKey, authority, principals, validTo: end.toISOString() }, null, 2) + "\n");
    return { status: "signed", certificate };
  } catch (e) {
    return { status: "skipped", reason: e instanceof Error ? e.message : String(e) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The Ansible variables of a certificate, all of it public. Returns the file `-e @` reads.
// Only the type and the blob leave the workstation, for a certificate just signed as for one kept:
// ssh-keygen writes the path of the file it signed as the comment (a temporary directory, slashes
// included), and what it puts there is no business of the host's, whose rule stays strict (T-73).
export function writeCertificateVars(name: string, certificate: string): string {
  const path = certificateVarsPath(name);
  writePrivate(path, JSON.stringify({ forge_host_certificate: keyOf(certificate) }) + "\n");
  return path;
}

// The marker that tells forge's line from any other in known_hosts.
const marker = (name: string): string => `forge-host-authority:${name}`;

// The lines `@cert-authority` forge wrote for this host's name are replaced by one for its
// current address and authority; every other line stays exactly as it is, the host's plain
// key included (a certificate that expires leaves the pin working). The patterns name this
// host only: `@cert-authority *` would let the authority vouch for any machine.
// The `@cert-authority` line for this host: its address (and `[address]:port`) only, the authority's public key,
// forge's marker. Null for an address that is no plain host name.
export function authorityLine(host: LaptopHost, authority: string): string | null {
  if (!plainAddress(host.address)) return null;
  const patterns = [host.address, ...(host.port === 22 ? [] : [`[${host.address}]:${host.port}`])];
  return `@cert-authority ${patterns.join(",")} ${authority} ${marker(host.name)}`;
}

export function trustAuthority(host: LaptopHost): "written" | "unchanged" | "no key" {
  const authority = authorityKey(host);
  const line = authority === null ? null : authorityLine(host, authority);
  if (line === null) return "no key";
  const path = knownHostsPath();
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  const kept = current.split("\n").filter((l) => l !== "" && !(l.startsWith("@cert-authority ") && l.endsWith(` ${marker(host.name)}`)));
  const next = [...kept, line].join("\n") + "\n";
  if (next === current) return "unchanged";
  writePrivate(path, next);
  return "written";
}

// forge detach and forge remove: the line goes with the host.
export function distrustAuthority(name: string): void {
  const path = knownHostsPath();
  if (!existsSync(path)) return;
  const current = readFileSync(path, "utf8");
  const next = current.split("\n").filter((l) => !(l.startsWith("@cert-authority ") && l.endsWith(` ${marker(name)}`))).join("\n");
  if (next !== current) writePrivate(path, next);
}
