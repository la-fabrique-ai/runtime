// T-198.2 : « ces commits sont les miens » prouvé par leur signature, en dernier recours, quand cette machine n'a ni trace
// de sa livraison ni sommet de l'hôte. Un commit est prouvé quand sa signature est valide ET que sa clé est celle de ce
// poste (celle de `user.signingkey`) ; le nom d'auteur ne prouve rien (un agent l'écrit comme il veut). Tout le reste (non
// signé, autre clé, signature invalide, clé publique introuvable, vérification en échec, muette ou trop longue) ne prouve
// rien, et la raison est dite. Aucune clé privée n'est lue : seule la clé publique (en clair, ou le fichier `.pub`) l'est.
// SSH : `U` n'est jamais une preuve (la clé n'est pas dans le fichier de signataires, qui ne contient que celle du poste).
// gpg : `G`, ou `U` (clé non « de confiance » du trousseau), avec l'empreinte de signature égale à celle de la clé configurée
// ou d'une de ses sous-clés. git est lancé par ctx.exec, arguments en liste, avec un délai et une borne de sortie.
// Fichier critique : ce que cette fonction prouve décide de ce qu'un push peut remplacer.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";

const TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 1_000_000;
const SHA = /^[0-9a-f]{40,64}$/;
const FPR = /^[0-9A-F]{16,64}$/;
const PUBLIC_KEY = /^(ssh-[a-z0-9-]+|sk-ssh-[a-z0-9@.-]+|ecdsa-sha2-[a-z0-9]+|sk-ecdsa-sha2-[a-z0-9@.-]+) [A-Za-z0-9+/]+={0,2}( |$)/;

export type OwnProof =
  | { proved: true; by: string }
  | { proved: false; unproven: string[]; reason: string };

const none = (commits: string[], reason: string): OwnProof => ({ proved: false, unproven: [...commits], reason });
const BY = "a valid signature of this machine's key";

// Whether every one of `commits` carries a valid signature of this machine's own key. All of them, or the refusal of before.
export async function proveOwnCommits(ctx: Context, root: string, commits: string[]): Promise<OwnProof> {
  if (commits.length === 0 || commits.some((c) => !SHA.test(c))) return none(commits, "no commit to check");
  const run: Run = (argv) => ctx.exec(argv, { cwd: root, timeoutMs: TIMEOUT_MS, maxOutputBytes: MAX_OUTPUT });
  const config = async (key: string): Promise<string | null> => {
    const r = await run(["git", "config", "--get", key]);
    return failed(r) || r.stdout.trim() === "" ? null : r.stdout.trim();
  };
  try {
    const format = ((await config("gpg.format")) ?? "openpgp").toLowerCase();
    const key = await config("user.signingkey");
    if (key === null) return none(commits, "this machine has no user.signingkey: its key cannot be compared");
    if (format === "ssh") return await viaSsh(run, commits, key);
    if (format === "openpgp") return await viaGpg(run, commits, key, (await config("gpg.program")) ?? "gpg");
    return none(commits, `signatures of format ${format} are not checked`);
  } catch (e) {
    return none(commits, `the check did not complete: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
  }
}

type Run = (argv: string[]) => ReturnType<Context["exec"]>;
const failed = (r: Awaited<ReturnType<Run>>) => r.code !== 0 || r.timedOut === true || r.tooLarge === true;

// The public key of `user.signingkey`: given as is ("key::ssh-ed25519 AAAA…" or "ssh-ed25519 AAAA…"), or by the path of
// its .pub file, or by the path of the private key, whose .pub neighbour is read (the private file never is).
function publicKeyOf(setting: string): string | null {
  const literal = (setting.startsWith("key::") ? setting.slice(5) : setting).trim();
  if (PUBLIC_KEY.test(literal)) return literal.split(" ").slice(0, 2).join(" ");
  const expanded = setting.startsWith("~/") ? path.join(os.homedir(), setting.slice(2)) : setting;
  const file = expanded.endsWith(".pub") ? expanded : `${expanded}.pub`;
  try {
    if (fs.statSync(file).size > 16_384) return null;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (PUBLIC_KEY.test(line.trim())) return line.trim().split(" ").slice(0, 2).join(" ");
    }
  } catch { /* unreadable: nothing is proved */ }
  return null;
}

async function viaSsh(run: Run, commits: string[], setting: string): Promise<OwnProof> {
  const pub = publicKeyOf(setting);
  if (pub === null) return none(commits, "no public key of this machine's signing key is readable (a private key alone, or the agent, proves nothing)");
  // A new folder (mode 700), the file 600: the signers file holds this machine's one public key, and goes after the check.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-signers-"));
  try {
    const signers = path.join(dir, "allowed_signers");
    fs.writeFileSync(signers, `forge-own@machine ${pub}\n`, { mode: 0o600 });
    const r = await run(["git", "-c", `gpg.ssh.allowedSignersFile=${signers}`, "log", "--no-walk=unsorted", "--format=%H %G?", ...commits]);
    if (failed(r)) return none(commits, "git could not verify the signatures (no answer, or an error)");
    const good = new Set<string>();
    for (const line of r.stdout.split("\n")) {
      const [sha, status] = line.trim().split(" ");
      if (sha !== undefined && status === "G") good.add(sha);
    }
    const unproven = commits.filter((c) => !good.has(c));
    return unproven.length === 0 ? { proved: true, by: BY } : none(unproven, "not signed with this machine's key");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function viaGpg(run: Run, commits: string[], setting: string, program: string): Promise<OwnProof> {
  const keys = await run([program, "--list-keys", "--with-colons", "--", setting]);
  if (failed(keys)) return none(commits, "the configured gpg key cannot be listed");
  const mine = new Set(keys.stdout.split("\n").filter((l) => l.startsWith("fpr:")).map((l) => l.split(":")[9] ?? "").filter((f) => FPR.test(f)));
  if (mine.size === 0) return none(commits, "the configured gpg key has no fingerprint");
  const r = await run(["git", "log", "--no-walk=unsorted", "--format=%H %G? %GF", ...commits]);
  if (failed(r)) return none(commits, "git could not verify the signatures (no answer, or an error)");
  const good = new Set<string>();
  for (const line of r.stdout.split("\n")) {
    const [sha, status, fpr] = line.trim().split(" ");
    if (sha !== undefined && (status === "G" || status === "U") && fpr !== undefined && mine.has(fpr.toUpperCase())) good.add(sha);
  }
  const unproven = commits.filter((c) => !good.has(c));
  return unproven.length === 0 ? { proved: true, by: BY } : none(unproven, "not signed with this machine's key");
}
