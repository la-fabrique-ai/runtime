// T-198.2 : un commit est « de ce poste » quand sa signature est valide ET que sa clé est celle du poste. Une frontière de
// sécurité : ce que cette preuve laisse remplacer sur GitHub. De vrais dépôts et de vraies clés d'essai (ssh-keygen ; gpg
// quand il est là, sinon ces cas sautent). Un test par voie de refus.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, type Context } from "../../shared/src/system/context.ts";
import { proveOwnCommits } from "../src/services/git/own-signature.ts";

const can = (cmd: string, arg: string) => { try { execFileSync(cmd, [arg], { stdio: "ignore" }); return true; } catch (e) { return (e as { status?: number }).status !== undefined && cmd === "ssh-keygen"; } };
const hasSsh = can("ssh-keygen", "-?");
const hasGpg = can("gpg", "--version");
const skipSsh = !hasSsh && "ssh-keygen not available";

let root: string;
let repo: string;
let keyA: string;
let keyB: string;
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const keygen = (name: string) => {
  const f = path.join(root, name);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", f]);
  return f;
};
let n = 0;
// A commit on its own branch from the seed, signed with `key` (or not).
function commit(key: string | null, author = "Test"): string {
  git("checkout", "-q", "-b", `b${++n}`, "seed");
  fs.writeFileSync(path.join(repo, `f${n}`), `${n}\n`);
  git("add", `f${n}`);
  const env = { ...process.env, GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: "a@example.com" };
  execFileSync("git", ["-C", repo, ...(key ? ["-c", `user.signingkey=${key}.pub`] : []), "commit", "-q", ...(key ? ["-S"] : []), "-m", `c${n}`], { env });
  return git("rev-parse", "HEAD");
}
const setKey = (key: string) => git("config", "user.signingkey", key);

before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "forge-own-sig-")));
  repo = path.join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"]]) git("config", k, v);
  fs.writeFileSync(path.join(repo, "seed"), "s\n");
  git("add", "seed");
  git("commit", "-q", "-m", "seed");
  git("branch", "seed");
  if (hasSsh) {
    keyA = keygen("a");
    keyB = keygen("b");
    git("config", "gpg.format", "ssh");
    setKey(`${keyA}.pub`);
  }
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const real = createContext();
// The check's own git calls (log) are the ones a test can silence or slow.
const withLog = (f: (argv: string[]) => ReturnType<Context["exec"]> | null): Context =>
  ({ ...real, exec: (argv, o) => (argv.includes("log") ? f(argv) : null) ?? real.exec(argv, o) }) as Context;
const prove = (commits: string[], ctx: Context = real) => proveOwnCommits(ctx, repo, commits);
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("forge-signers-"));

test("a commit signed by this machine's key is proved, and the signers file is gone after", { skip: skipSsh }, async () => {
  const before = leftovers().length;
  assert.deepEqual(await prove([commit(keyA), commit(keyA)]), { proved: true, by: "a valid signature of this machine's key" });
  assert.equal(leftovers().length, before);
});

test("the key may be given as the .pub path, the private path (its .pub neighbour is read), or in clear", { skip: skipSsh }, async () => {
  const c = commit(keyA);
  const clear = fs.readFileSync(`${keyA}.pub`, "utf8").trim();
  for (const v of [`${keyA}.pub`, keyA, `key::${clear}`, clear]) {
    setKey(v);
    assert.equal((await prove([c])).proved, true, v);
  }
  setKey(`${keyA}.pub`);
});

test("an unsigned commit is not proved", { skip: skipSsh }, async () => {
  const c = commit(null);
  assert.deepEqual(await prove([c]), { proved: false, unproven: [c], reason: "not signed with this machine's key" });
});

test("a commit signed by another key is not proved", { skip: skipSsh }, async () => {
  const c = commit(keyB);
  const r = await prove([c]);
  assert.equal(r.proved, false);
});

test("a signature that no longer matches the commit is not proved", { skip: skipSsh }, async () => {
  const c = commit(keyA);
  // The commit's message is changed under the signature, as an agent could.
  const raw = git("cat-file", "commit", c).replace(/\nc\d+$/, "\nchanged");
  const forged = execFileSync("git", ["-C", repo, "hash-object", "-t", "commit", "-w", "--stdin"], { input: raw, encoding: "utf8" }).trim();
  assert.notEqual(forged, c);
  assert.equal((await prove([forged])).proved, false);
});

test("a check that does not answer, or fails, or is cut, proves nothing", { skip: skipSsh }, async () => {
  const c = commit(keyA);
  for (const r of [{ code: 124, stdout: "", stderr: "", timedOut: true }, { code: 125, stdout: `${c} G\n`, stderr: "", tooLarge: true }, { code: 128, stdout: "", stderr: "fatal" }]) {
    const out = await prove([c], withLog(() => Promise.resolve(r)));
    assert.equal(out.proved, false, JSON.stringify(r));
  }
  const before = leftovers().length;
  await prove([c], withLog(() => Promise.reject(new Error("boom"))));
  assert.equal(leftovers().length, before);
});

test("only the author's name is the maintainer's: not a proof", { skip: skipSsh }, async () => {
  assert.equal((await prove([commit(null, "Test")])).proved, false);
});

test("a private key without a readable public key proves nothing, and says why", { skip: skipSsh }, async () => {
  const lonely = path.join(root, "lonely");
  fs.copyFileSync(keyA, lonely);
  const c = commit(keyA);
  for (const v of [lonely, "", "agent-only"]) {
    if (v !== "") setKey(v); else git("config", "--unset", "user.signingkey");
    const r = await prove([c]);
    assert.equal(r.proved, false, v);
  }
  setKey(lonely);
  const r = await prove([c]);
  assert.ok(!r.proved && /public key/.test(r.reason));
  setKey(`${keyA}.pub`);
});

test("one commit without proof among proved ones: the whole is not proved, and it is named", { skip: skipSsh }, async () => {
  const good = commit(keyA), bad = commit(keyB), also = commit(keyA);
  const r = await prove([good, bad, also]);
  assert.ok(!r.proved);
  assert.deepEqual(!r.proved && r.unproven, [bad]);
});

test("SSH: `U` (a key that is not in the signers file) is never a proof", { skip: skipSsh }, async () => {
  const c = commit(keyB);
  // Even if git said U for it, the status is not G.
  const r = await prove([c], withLog(() => Promise.resolve({ code: 0, stdout: `${c} U\n`, stderr: "" })));
  assert.equal(r.proved, false);
});

test("an unknown signature format proves nothing", { skip: skipSsh }, async () => {
  const c = commit(keyA);
  git("config", "gpg.format", "x509");
  try { assert.equal((await prove([c])).proved, false); } finally { git("config", "gpg.format", "ssh"); }
});

// ---- gpg
test("gpg: a commit signed by the configured key or its subkey is proved; another key is not", { skip: !hasGpg && "gpg not available" }, async () => {
  const home = fs.mkdtempSync(path.join(root, "gnupg-"));
  fs.chmodSync(home, 0o700);
  const env = { ...process.env, GNUPGHOME: home };
  const gen = (name: string) => execFileSync("gpg", ["--batch", "--pinentry-mode", "loopback", "--passphrase", "", "--quick-generate-key", `${name} <${name}@example.com>`, "ed25519", "sign", "never"], { env, stdio: "ignore" });
  gen("mine");
  gen("other");
  const fpr = (name: string) => execFileSync("gpg", ["--with-colons", "--list-keys", name], { env, encoding: "utf8" }).split("\n").find((l) => l.startsWith("fpr:"))!.split(":")[9]!;
  const gpgCommit = (name: string) => {
    git("checkout", "-q", "-b", `g${++n}`, "seed");
    fs.writeFileSync(path.join(repo, `g${n}`), "g\n");
    git("add", `g${n}`);
    execFileSync("git", ["-C", repo, "-c", "gpg.format=openpgp", "-c", `user.signingkey=${fpr(name)}`, "commit", "-q", "-S", "-m", `g${n}`], { env });
    return git("rev-parse", "HEAD");
  };
  const mine = gpgCommit("mine"), other = gpgCommit("other");
  const unsigned = commit(null);
  const prevFormat = git("config", "gpg.format");
  git("config", "gpg.format", "openpgp");
  setKey(fpr("mine"));
  const ctx = { ...real, exec: (argv: string[], o?: Parameters<Context["exec"]>[1]) => real.exec(argv, { ...o, env: { ...o?.env, GNUPGHOME: home } }) } as Context;
  try {
    assert.equal((await prove([mine], ctx)).proved, true);
    const r = await prove([mine, other, unsigned], ctx);
    assert.ok(!r.proved);
    assert.deepEqual(!r.proved && r.unproven.sort(), [other, unsigned].sort());
  } finally {
    git("config", "gpg.format", prevFormat);
    setKey(`${keyA}.pub`);
  }
});
