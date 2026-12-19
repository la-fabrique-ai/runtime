// Le Node embarqué du checkout : node/bin/node à la racine du dépôt, posé par
// forge init (après un oui). Le lanceur (shared/launcher.sh) le préfère au node du PATH, donc
// forge tourne même avec un PATH restreint (hc, ssh vers la VM Lima, qui ne voit pas le nvm de
// la machine). node/ est git-ignoré : git archive ne le porte pas dans une release.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { repoRoot } from "./paths.ts";

// La version et les sha256 du Node embarqué sont épinglés dans le dépôt (embedded-node.yml, à
// côté de ce module) : le contrôle prouve l'origine du binaire, pas seulement l'intégrité du
// transfert. Le chemin est dérivé de ce module (pas de repoRoot(), que les tests déplacent).
export type EmbeddedNodePin = { version: string; sha256: Record<string, string> };

export function readEmbeddedNodePin(): EmbeddedNodePin {
  const file = join(dirname(fileURLToPath(import.meta.url)), "embedded-node.yml");
  const text = readFileSync(file, "utf8");
  const version = /^version:\s*"(\d+\.\d+\.\d+)"/m.exec(text)?.[1];
  if (version === undefined) throw new Error(`no version in ${file}`);
  const sha256: Record<string, string> = {};
  for (const m of text.matchAll(/^[ ]{2}([a-z]+-[a-z0-9]+):\s*"([0-9a-f]{64})"$/gm)) sha256[m[1]] = m[2];
  return { version, sha256 };
}

const PIN = readEmbeddedNodePin();
export const EMBEDDED_NODE_VERSION = PIN.version;

export type EmbeddedNodeState = { state: "present" | "missing" | "old"; found: string | null };

export function embeddedNodeBin(): string {
  return join(repoRoot(), "node", "bin", "node");
}

// L'état du Node embarqué : présent quand node/bin/node existe et fait 24+.
// L'état du Node embarqué : présent seulement quand node/bin/node tourne et fait
// exactement la version épinglée — un correctif de sécurité de Node (24.x suivant)
// se pose donc aussi sur un poste déjà installé.
export async function embeddedNodeState(ctx: Context): Promise<EmbeddedNodeState> {
  const bin = embeddedNodeBin();
  if (!existsSync(bin)) return { state: "missing", found: null };
  const r = await ctx.exec([bin, "-v"]);
  const found = r.code === 0 ? r.stdout.trim() : null;
  if (found === `v${PIN.version}`) return { state: "present", found };
  return { state: "old", found };
}

function nodeTarget(platform: NodeJS.Platform, arch: string): string {
  const os = platform === "darwin" || platform === "linux" ? platform : null;
  const cpu = arch === "x64" || arch === "arm64" ? arch : null;
  if (os === null || cpu === null) throw new ForgeError(`no embedded Node for ${platform}-${arch}`);
  return `${os}-${cpu}`;
}

// Le téléchargement a une borne de taille et un délai : une archive Node fait ~56 MiB ; au-delà
// on refuse plutôt que de charger sans fin, et on n'attend pas indéfiniment.
export const MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024;
const TIMEOUT_MS = 120_000;

async function download(url: string): Promise<Buffer> {
  let r: Response;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    // Hors ligne, DNS bloqué, délai dépassé : on le dit, avec quoi faire.
    throw new ForgeError(`download of ${url} failed (offline, or slower than ${TIMEOUT_MS / 1000}s): ${e instanceof Error ? e.message : String(e)}. Run forge init again when this machine reaches nodejs.org, or install Node.js v${PIN.version} yourself.`);
  }
  if (!r.ok) throw new ForgeError(`download of ${url} failed: HTTP ${r.status}`);
  const declared = Number(r.headers.get("content-length") ?? 0);
  if (declared > MAX_DOWNLOAD_BYTES) throw new ForgeError(`download of ${url} announces ${declared} bytes, over the limit of ${MAX_DOWNLOAD_BYTES}`);
  if (r.body === null) throw new ForgeError(`download of ${url} returned no body`);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel();
      throw new ForgeError(`download of ${url} exceeded the limit of ${MAX_DOWNLOAD_BYTES} bytes`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

// Pose le Node embarqué dans le checkout, vérifié contre le sha256 épinglé dans le dépôt
// (embedded-node.yml) ; retourne la version posée.
export async function ensureEmbeddedNode(ctx: Context, pin: EmbeddedNodePin = PIN): Promise<string> {
  const state = await embeddedNodeState(ctx);
  if (state.state === "present") return state.found!;
  const target = nodeTarget(process.platform, process.arch);
  const tarball = `node-v${pin.version}-${target}.tar.gz`;
  const expected = pin.sha256[target];
  if (expected === undefined) throw new ForgeError(`no sha256 pinned for ${target} in embedded-node.yml`);
  const archive = await download(`https://nodejs.org/dist/v${pin.version}/${tarball}`);
  const sha = createHash("sha256").update(archive).digest("hex");
  if (sha !== expected) throw new ForgeError(`sha256 mismatch for ${tarball}: got ${sha}, expected ${expected} (pinned in embedded-node.yml)`);
  // Déballage à côté, puis renommage : node/ n'est remplacé qu'une fois le nouveau complet, un
  // déballage interrompu ne laisse pas un node/ à moitié posé (forge ne démarrerait plus). On ne
  // garde que bin/node et LICENSE : le poste n'a pas besoin de npm, npx ni des en-têtes.
  const root = repoRoot();
  const tree = join(root, "node");
  // Les répertoires de déballage d'une pose interrompue ne restent pas.
  for (const leftover of readdirSync(root)) {
    if (/^\.node-(unpack|new|old)-/.test(leftover)) rmSync(join(root, leftover), { recursive: true, force: true });
  }
  const staging = mkdtempSync(join(root, ".node-unpack-"));
  try {
    const file = join(staging, tarball);
    writeFileSync(file, archive);
    const r = await ctx.exec(["tar", "-xzf", file, "-C", staging, "--strip-components=1"]);
    if (r.code !== 0) throw new ForgeError(`unpacking ${tarball} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
    const next = mkdtempSync(join(root, ".node-new-"));
    try {
      mkdirSync(join(next, "bin"));
      renameSync(join(staging, "bin", "node"), join(next, "bin", "node"));
      renameSync(join(staging, "LICENSE"), join(next, "LICENSE"));
      chmodSync(join(next, "bin", "node"), 0o755);
      // Même système de fichiers : les renommages sont atomiques. Entre les deux, node/ n'existe
      // pas une fraction de seconde : un lanceur qui démarre là prend le node du PATH (il le dit
      // quand node/ existe sans binaire exécutable, mais pas pendant cette fenêtre).
      const old = join(root, `.node-old-${process.pid}`);
      if (existsSync(old)) rmSync(old, { recursive: true, force: true });
      if (existsSync(tree)) renameSync(tree, old);
      renameSync(next, tree);
      if (existsSync(old)) rmSync(old, { recursive: true, force: true });
    } finally {
      rmSync(next, { recursive: true, force: true });
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return `v${pin.version}`;
}
