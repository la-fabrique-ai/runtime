// Règle 1 (une frontière de sécurité) : ce que forge signe, et ce qu'il fait confiance. Les vrais ssh-keygen et
// ssh-agent, un agent logiciel, une autorité ed25519 puis une RSA : aucun type de clé n'est supposé.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../shared/src/system/context.ts";
import {
  authorityKey, certificateServes, ensureHostCertificate, trustAuthority,
  distrustAuthority, writeCertificateVars, certificateVarsPath,
} from "../src/services/install/host-cert.ts";
import { forgeKeyPath, knownHostsPath, type LaptopHost } from "../src/services/host/state.ts";

const NOW = new Date("2026-12-17T10:00:00Z");

type Rig = { dir: string; agent: string; stop: () => void };
// A private home for forge's state, an agent of its own holding `types`' keys; the first is the login key.
function rig(types: string[] = ["ed25519"]): Rig {
  const dir = mkdtempSync(join(tmpdir(), "forge-hc-"));
  process.env.XDG_CONFIG_HOME = join(dir, "config");
  const out = execFileSync("ssh-agent", ["-s", "-a", join(dir, "agent.sock")]).toString();
  const pid = /SSH_AGENT_PID=(\d+)/.exec(out)![1];
  for (const t of types) {
    execFileSync("ssh-keygen", ["-q", "-t", t, ...(t === "rsa" ? ["-b", "2048"] : []), "-N", "", "-f", join(dir, `login-${t}`)]);
    execFileSync("ssh-add", [join(dir, `login-${t}`)], { env: { ...process.env, SSH_AUTH_SOCK: join(dir, "agent.sock") }, stdio: "ignore" });
  }
  return { dir, agent: join(dir, "agent.sock"), stop: () => process.kill(Number(pid)) };
}

function hostOf(r: Rig, login: string, over: Partial<LaptopHost> = {}): LaptopHost {
  const host: LaptopHost = { name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, user: "forge", admin: "ubuntu",
    adminKey: "/k", exposure: "public", identityAgent: r.agent, done: [], ...over };
  mkdirSync(join(forgeKeyPath(host.name), ".."), { recursive: true });
  writeFileSync(forgeKeyPath(host.name), readFileSync(join(r.dir, `${login}.pub`)));
  return host;
}

function pinHostKey(r: Rig, host: LaptopHost): string {
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(r.dir, `hostkey-${host.address.replace(/\W/g, "")}`)]);
  const pub = readFileSync(join(r.dir, `hostkey-${host.address.replace(/\W/g, "")}.pub`), "utf8").trim().split(" ").slice(0, 2).join(" ");
  mkdirSync(join(knownHostsPath(), ".."), { recursive: true });
  writeFileSync(knownHostsPath(), `${host.address} ${pub}\n`, { flag: "a" });
  return pub;
}

const describe = (cert: string, r: Rig): string => {
  const f = join(r.dir, "cert.pub");
  writeFileSync(f, `${cert}\n`);
  return execFileSync("ssh-keygen", ["-L", "-f", f], { env: { ...process.env, TZ: "UTC" } }).toString();
};

for (const type of ["ed25519", "rsa"]) {
  test(`a host certificate from a ${type} login key: this host's names, type host, 52 weeks, over the pinned key`, async () => {
    const r = rig([type]);
    try {
      const host = hostOf(r, `login-${type}`);
      const pinned = pinHostKey(r, host);
      const res = await ensureHostCertificate(createContext(), host, NOW);
      assert.equal(res.status, "signed");
      const text = describe((res as { certificate: string }).certificate, r);
      assert.match(text, /host certificate/);
      assert.match(text, /Public key: ED25519-CERT/);
      assert.match(text, /203\.0\.113\.10\s+forge-acme/);
      assert.match(text, /from 2026-12-17T09:00:00 to 2027-12-16T10:00:00/);
      assert.equal((res as { certificate: string }).certificate.split(" ").slice(0, 1)[0], "ssh-ed25519-cert-v01@openssh.com");
      assert.ok(pinned);
    } finally { r.stop(); }
  });
}

test("with several keys in the agent, the certificate is signed by the login key, not the first one", async () => {
  const r = rig(["ed25519", "rsa"]);
  try {
    const host = hostOf(r, "login-rsa");
    pinHostKey(r, host);
    const res = await ensureHostCertificate(createContext(), host, NOW);
    assert.equal(res.status, "signed");
    const fp = execFileSync("ssh-keygen", ["-l", "-f", join(r.dir, "login-rsa.pub")]).toString().split(" ")[1];
    assert.ok(describe((res as { certificate: string }).certificate, r).includes(`Signing CA: RSA ${fp}`));
  } finally { r.stop(); }
});

test("nothing is signed when no key is pinned, or the agent does not hold the login key", async () => {
  const r = rig(["ed25519"]);
  try {
    const host = hostOf(r, "login-ed25519");
    assert.equal((await ensureHostCertificate(createContext(), host, NOW)).status, "skipped");
    pinHostKey(r, host);
    // a key the agent never saw
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(r.dir, "stranger")]);
    writeFileSync(forgeKeyPath(host.name), readFileSync(join(r.dir, "stranger.pub")));
    assert.equal((await ensureHostCertificate(createContext(), host, NOW)).status, "skipped");
  } finally { r.stop(); }
});

test("a Lima VM is never certified", async () => {
  const { takesCertificate } = await import("../src/services/install/host-cert.ts");
  assert.equal(takesCertificate({ kind: "lima" } as LaptopHost), false);
});

test("the certificate in hand is kept until 90 days remain, and replaced when the key, authority or names change", async () => {
  const r = rig();
  try {
    const host = hostOf(r, "login-ed25519");
    pinHostKey(r, host);
    const ctx = createContext();
    const first = await ensureHostCertificate(ctx, host, NOW);
    assert.equal(first.status, "signed");
    assert.equal((await ensureHostCertificate(ctx, host, new Date(NOW.getTime() + 200 * 86_400_000))).status, "kept");
    assert.equal((await ensureHostCertificate(ctx, host, new Date(NOW.getTime() + 300 * 86_400_000))).status, "signed");
    // the address changed: new names
    const moved = { ...host, address: "203.0.113.99" };
    pinHostKey(r, moved);
    assert.equal((await ensureHostCertificate(ctx, moved, NOW)).status, "signed");
  } finally { r.stop(); }
});

test("certificateServes refuses another key, another authority, other names, a near expiry", () => {
  const want = { hostKey: "k", authority: "a", principals: ["x", "y"] };
  const meta = { ...want, validTo: "2027-12-16T10:00:00.000Z" };
  assert.equal(certificateServes(meta, want, NOW), true);
  assert.equal(certificateServes(null, want, NOW), false);
  assert.equal(certificateServes(meta, { ...want, hostKey: "k2" }, NOW), false);
  assert.equal(certificateServes(meta, { ...want, authority: "a2" }, NOW), false);
  assert.equal(certificateServes(meta, { ...want, principals: ["x"] }, NOW), false);
  assert.equal(certificateServes({ ...meta, validTo: "2027-03-01T00:00:00.000Z" }, want, NOW), false);
});

test("the authority is trusted for this host only, once, and the plain pinned key stays", async () => {
  const r = rig();
  try {
    const host = hostOf(r, "login-ed25519", { port: 2222 });
    const pinned = pinHostKey(r, host);
    writeFileSync(knownHostsPath(), "other.example ssh-ed25519 AAAAother\n", { flag: "a" });
    assert.equal(trustAuthority(host), "written");
    assert.equal(trustAuthority(host), "unchanged");
    const lines = readFileSync(knownHostsPath(), "utf8").split("\n").filter(Boolean);
    const ca = lines.filter((l) => l.startsWith("@cert-authority"));
    assert.equal(ca.length, 1);
    assert.ok(ca[0].startsWith("@cert-authority 203.0.113.10,[203.0.113.10]:2222 "));
    assert.ok(!/ \* |^@cert-authority \*/.test(ca[0]));
    assert.ok(ca[0].includes(authorityKey(host)!));
    assert.ok(lines.includes(`203.0.113.10 ${pinned}`));
    assert.ok(lines.includes("other.example ssh-ed25519 AAAAother"));
    // a new login key replaces the line
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(r.dir, "new")]);
    writeFileSync(forgeKeyPath(host.name), readFileSync(join(r.dir, "new.pub")));
    trustAuthority(host);
    assert.equal(readFileSync(knownHostsPath(), "utf8").split("\n").filter((l) => l.startsWith("@cert-authority")).length, 1);
    distrustAuthority(host.name);
    assert.ok(!readFileSync(knownHostsPath(), "utf8").includes("@cert-authority"));
    assert.ok(readFileSync(knownHostsPath(), "utf8").includes(pinned));
  } finally { r.stop(); }
});

test("an address that ssh would read as a pattern or a list is never signed nor trusted", async () => {
  const r = rig();
  try {
    for (const address of ["*", "a.example,*", "a b", "a\n@cert-authority * x", "!a.example"]) {
      const host = hostOf(r, "login-ed25519", { address });
      assert.equal((await ensureHostCertificate(createContext(), host, NOW)).status, "skipped");
      assert.equal(trustAuthority(host), "no key");
    }
  } finally { r.stop(); }
});

// Règle 6 (un bug qui est arrivé, T-73) : ssh-keygen écrit en commentaire le chemin du fichier qu'il signe ; sur
// macOS ce chemin est celui d'un dossier temporaire à barres obliques, et la règle d'Ansible refusait la ligne.
// Le chemin réel : un vrai ssh-keygen signe, `writeCertificateVars` écrit le fichier que `-e @` lit, et un vrai
// ansible-playbook passe la valeur à la règle du rôle forge_users (lue dans host_certificate.yml, non copiée).
function ansibleAccepts(varsFile: string, dir: string): { code: number; out: string } {
  const tasks = readFileSync(new URL("../../host/ansible/roles/forge_users/tasks/host_certificate.yml", import.meta.url), "utf8");
  const rule = /^\s+- (forge_host_certificate is match\(.*\))$/m.exec(tasks)?.[1];
  assert.ok(rule, "the certificate rule is in host_certificate.yml");
  const pb = join(dir, "rule.yml");
  writeFileSync(pb, JSON.stringify([{ hosts: "localhost", connection: "local", gather_facts: false,
    tasks: [{ name: "rule", "ansible.builtin.assert": { that: [rule] } }] }]));
  try {
    const out = execFileSync("ansible-playbook", ["-i", "localhost,", pb, "-e", `@${varsFile}`], { env: { ...process.env, ANSIBLE_LOCALHOST_WARNING: "False" }, stdio: "pipe" });
    return { code: 0, out: out.toString() };
  } catch (e) {
    const x = e as { status: number; stdout: Buffer };
    return { code: x.status, out: x.stdout.toString() };
  }
}

for (const route of ["signed", "kept"] as const) {
  test(`a certificate whose comment is a path (${route}) reaches forge_host_certificate as type and blob only, and the host's rule accepts it`, async () => {
    const r = rig();
    try {
      const host = hostOf(r, "login-ed25519");
      pinHostKey(r, host);
      const ctx = createContext();
      // The workstation's temporary directory, as on macOS: a path with slashes.
      const first = await ensureHostCertificate(ctx, host, NOW);
      assert.equal(first.status, "signed");
      assert.match((first as { certificate: string }).certificate, / \/\S+$/, "ssh-keygen commented the certificate with a path");
      const res = route === "signed" ? first : await ensureHostCertificate(ctx, host, NOW);
      assert.equal(res.status, route);
      const vars = JSON.parse(readFileSync(writeCertificateVars(host.name, (res as { certificate: string }).certificate), "utf8"));
      assert.match(vars.forge_host_certificate, /^ssh-ed25519-cert-v01@openssh\.com [A-Za-z0-9+/=]+$/);
      assert.equal(ansibleAccepts(certificateVarsPath(host.name), r.dir).code, 0);
    } finally { r.stop(); }
  });
}

test("the host's rule still refuses a certificate carrying a path comment", () => {
  const d = mkdtempSync(join(tmpdir(), "forge-hc-"));
  const vars = join(d, "v.json");
  writeFileSync(vars, JSON.stringify({ forge_host_certificate: "ssh-ed25519-cert-v01@openssh.com AAAA /tmp/x/key.pub" }));
  assert.notEqual(ansibleAccepts(vars, d).code, 0);
});
