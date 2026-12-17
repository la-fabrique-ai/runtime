// La décision sur le certificat d'hôte (T-40.2), avec de vraies clés jetables et le vrai ssh-keygen : la sortie de
// `ssh-keygen -L` recopie le Key ID du certificat sans l'échapper, sauts de ligne compris. Règle 1 : un répondeur
// muni d'un certificat de sa propre autorité ne se fait pas passer pour la nôtre, ni pour un autre hôte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { judgeCertificate } from "../src/services/install/host-key.ts";

const ADDRESS = "203.0.113.10";
const run = (args: string[]): string => {
  const r = spawnSync("ssh-keygen", args, { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test("judgeCertificate reads the certificate itself: authority, type, principal, dates (rule 1)", { skip: spawnSync("ssh-keygen", ["-V"]).error ? "no ssh-keygen" : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-hk-"));
  try {
    const key = (name: string): void => { run(["-q", "-t", "ed25519", "-N", "", "-f", join(dir, name)]); };
    key("ours"); key("theirs"); key("host");
    const fp = (name: string): string => run(["-l", "-f", join(dir, `${name}.pub`)]).split(" ")[1];
    const listing = (ca: string, id: string, principal: string, validity: string, host = true): string => {
      run(["-q", "-s", join(dir, ca), "-I", id, ...(host ? ["-h"] : []), "-n", principal, "-V", validity, join(dir, "host.pub")]);
      return run(["-L", "-f", join(dir, "host-cert.pub")]);
    };
    const now = new Date();
    const good = "-1d:+30d";
    const judge = (l: string): string => judgeCertificate(l, fp("ours"), ADDRESS, now);

    assert.equal(judge(listing("ours", "host", ADDRESS, good)), "holds");
    assert.equal(judge(listing("ours", "host", ADDRESS, "-30d:-1d")), "expired");
    assert.equal(judge(listing("ours", "host", ADDRESS, "+1d:+30d")), "no");
    assert.equal(judge(listing("ours", "host", "198.51.100.7", good)), "no");
    assert.equal(judge(listing("ours", "host", ADDRESS, good, false)), "no");
    assert.equal(judge(listing("theirs", "host", ADDRESS, good)), "no");
    // Another authority, a Key ID that holds the lines ssh-keygen prints for a good certificate.
    const id = `x\n        Signing CA: ED25519 ${fp("ours")} (using ssh-ed25519)\n        Valid: forever\n        Principals:\n                ${ADDRESS}`;
    const forged = listing("theirs", id, "evil.example", good);
    assert.ok(forged.includes(`Signing CA: ED25519 ${fp("ours")}`), "the Key ID is copied unescaped");
    assert.equal(judge(forged), "no");
    assert.ok(readFileSync(join(dir, "host-cert.pub"), "utf8").length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
