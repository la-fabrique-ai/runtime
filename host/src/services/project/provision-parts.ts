// Les pièces du provisioning d'un container de projet (project-provision.ts,
// agent-files.ts) : les préconditions (token, identité git, runtime), la
// poussée du token, la sonde du hook, la mise à jour de Claude Code, et la
// défausse d'un provisioning interrompu. Un seul mode : supervised —
// aucun credential GitHub, aucune clé de signature, aucun compte bot dans le
// container. Les chemins hôte restent surchargeables par variable
// d'environnement (paths.ts) pour que les tests ne touchent jamais un vrai home.
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Context, ExecResult } from "../../../../shared/src/system/context.ts";
import { answerText, ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { BASE_IMAGE, provisioningMarker } from "../incus/containers.ts";
import { AIUSER, configGet, configSet, deleteInstance, execAsAgent, execAsAgentArgv, forgeProject, imageExists, incus, INSTANCE_LONG_MS, instanceCall, listObjects, writeForUser } from "../incus/incus.ts";
import { HOST_GIT_CWD } from "../git/mirror.ts";
import { CLAUDE_TOKEN_FILE, CODEX_AUTH_FILE, OPENCODE_AUTH_FILE } from "../../../../shared/src/config/agent.ts";
import type { AgentKind } from "../../../../shared/src/config/agent.ts";
import { PROFILE } from "../incus/objects.ts";
import { forgeHome, workspacesDir } from "../config/paths.ts";

// Le token Claude dans le container (DX 5, décision 20) : un fichier mode 600
// dans un répertoire 700. Le lanceur forge-agent le lit et l'exporte pour le
// seul processus de l'agent.
export const CONTAINER_TOKEN_DIR = "/home/aiuser/.config/forge";
export const CONTAINER_TOKEN_PATH = `${CONTAINER_TOKEN_DIR}/claude-token`;
// Le miroir ne contient aucun objet LFS (mirror.ts clone déjà avec
// GIT_LFS_SKIP_SMUDGE=1) : les fichiers LFS restent des pointeurs dans le
// container. Sans ce drapeau, `git worktree add` (et tout checkout) tente de
// télécharger ces objets et échoue, ce qui bloque le provisioning. Exportées
// pour le test de contrat qui les rejoue avec un vrai git-lfs.
export const LFS_FILTERS_INSTALL = "git lfs install --skip-repo --skip-smudge";
export const LFS_HOOKS_INSTALL = "git lfs install --skip-smudge";
// Un rôle `lfs` lit le contenu dans le miroir : les filtres gardent leur
// smudge (un `smudge --skip` dans ~/.gitconfig l'emporterait sur celui de
// /etc/gitconfig et laisserait des pointeurs).
export const LFS_FILTERS_READ = "git lfs install --skip-repo";
export const LFS_HOOKS_READ = "git lfs install";

// Défait un provisioning interrompu. Règle : rien de ce qui existait avant la
// tentative échouée n'est supprimé. Le workspace marqué "kept" peut porter la
// seule copie d'un travail non récupéré ; le miroir n'est jamais touché. Le
// marqueur se lit avant la suppression de l'instance, qui l'emporte avec elle.
// Retourne ce qu'il est advenu du workspace : "emptied" (créé par la tentative
// échouée, donc vidé) ou "kept" (préexistant, ou dans le doute).
export async function discardHalfProvisioned(ctx: Context, container: string): Promise<"emptied" | "kept"> {
  const marker = await provisioningMarker(ctx, container);
  await mustSucceed("incus delete", deleteInstance(ctx, container));
  if (marker?.workspace !== "new") return "kept";
  const workspaceDir = join(workspacesDir(), container);
  if (!existsSync(workspaceDir)) return "emptied";
  // Le contenu seulement : le répertoire est reconstruit par le prochain launch.
  for (const entry of readdirSync(workspaceDir)) {
    rmSync(join(workspaceDir, entry), { recursive: true, force: true });
  }
  return "emptied";
}

// Le token Claude de l'hôte : exigé avant de créer quoi que ce soit.
export function requireClaudeToken(): string {
  const tokenFile = join(forgeHome(), CLAUDE_TOKEN_FILE);
  if (!existsSync(tokenFile) || statSync(tokenFile).size === 0) {
    throw new ForgeError(`${tokenFile} not found or empty. Run 'forge add claude' from your machine to store a Claude token.`);
  }
  return tokenFile;
}

// La connexion Codex de l'hôte (le auth.json de `codex login`, forge connect
// codex) : exigée avant de créer un container qui fait tourner Codex.
export function requireCodexAuth(): string {
  const authFile = join(forgeHome(), CODEX_AUTH_FILE);
  if (!existsSync(authFile) || statSync(authFile).size === 0) {
    throw new ForgeError(`${authFile} not found or empty. Run 'forge add codex' from your machine to store your Codex login.`);
  }
  return authFile;
}

// La connexion OpenCode de l'hôte (son auth.json, les fournisseurs de
// `opencode auth login`, forge add opencode), quand on la lit : facultative.
export function requireOpencodeAuth(): string {
  const authFile = join(forgeHome(), OPENCODE_AUTH_FILE);
  if (!existsSync(authFile) || statSync(authFile).size === 0) {
    throw new ForgeError(`${authFile} not found or empty. Run 'forge add opencode' from your machine to store your OpenCode login.`);
  }
  return authFile;
}

const CREDENTIAL_FILE: Record<AgentKind, string> = { claude: CLAUDE_TOKEN_FILE, codex: CODEX_AUTH_FILE, opencode: OPENCODE_AUTH_FILE };
const present = (file: string) => existsSync(file) && statSync(file).size > 0;
export const hostHasCredential = (kind: AgentKind): boolean => present(join(forgeHome(), CREDENTIAL_FILE[kind]));

// Avant de créer un container : au moins une connexion, Claude, Codex ou
// OpenCode. Un container reçoit celles que l'hôte a ; une session d'un autre
// outil s'arrête en le disant (forge-agent), et l'API refuse avant de la lancer.
export function requireSomeAgentCredential(): void {
  if (hostHasCredential("claude") || hostHasCredential("codex") || hostHasCredential("opencode")) return;
  throw new ForgeError(`none of ${Object.values(CREDENTIAL_FILE).map((f) => join(forgeHome(), f)).join(", ")} is there: ` +
    "run 'forge add claude', 'forge add codex' or 'forge add opencode' from your machine.");
}

// OpenCode n'exige rien : sans connexion, il a ses modèles gratuits
// (opencode/big-pickle, opencode/…-free) ; un autre modèle sans connexion
// s'arrête dans sa session en le disant.
export function requireAgentCredential(kind: AgentKind): void {
  if (kind === "codex") requireCodexAuth();
  else if (kind === "claude") requireClaudeToken();
}

// Le auth.json de Codex dans le container, à aiuser, mode 600 : Codex y
// réécrit ses jetons quand il les rafraîchit, et la copie de l'hôte, plus
// ancienne, ne doit jamais les remplacer. Le container garde l'empreinte du
// login de l'hôte qu'il a reçu (CODEX_AUTH_KEY) : le fichier n'est poussé que
// s'il manque, ou si l'hôte en a un autre (un nouveau forge add codex).
export const CODEX_HOME = "/home/aiuser/.codex";
export const CONTAINER_CODEX_AUTH = `${CODEX_HOME}/auth.json`;
export const CODEX_AUTH_KEY = "user.forge.codex_auth";
export async function pushCodexAuth(ctx: Context, container: string): Promise<void> {
  await pushToolLogin(ctx, container, { label: "Codex", source: requireCodexAuth(), dir: CODEX_HOME, file: CONTAINER_CODEX_AUTH, key: CODEX_AUTH_KEY });
}

// Le auth.json d'OpenCode, de même : OpenCode y réécrit les jetons OAuth d'un
// fournisseur quand il les rafraîchit. Son dossier de données, celui de sa base
// de sessions (pilot-transcript.ts), est ~/.local/share/opencode.
export const OPENCODE_DATA = "/home/aiuser/.local/share/opencode";
export const CONTAINER_OPENCODE_AUTH = `${OPENCODE_DATA}/auth.json`;
export const OPENCODE_AUTH_KEY = "user.forge.opencode_auth";
export async function pushOpencodeAuth(ctx: Context, container: string): Promise<void> {
  await pushToolLogin(ctx, container, { label: "OpenCode", source: requireOpencodeAuth(), dir: OPENCODE_DATA, file: CONTAINER_OPENCODE_AUTH, key: OPENCODE_AUTH_KEY });
}

// L'empreinte d'un login de l'hôte, sans que son contenu entre dans la mémoire
// de forge-host : `sha256sum` lit le fichier sur son entrée, seul le condensé
// revient (docs/security-principles.md, règle 7).
async function fingerprint(ctx: Context, source: string): Promise<string> {
  const r = await ctx.exec(["sha256sum"], { inputFile: source });
  const sum = r.stdout.trim().split(/\s+/)[0] ?? "";
  if (r.code !== 0 || !/^[0-9a-f]{64}$/.test(sum)) throw new ForgeError(`cannot fingerprint ${source}: ${r.stderr.trim() || "no digest"}`);
  return sum;
}

async function pushToolLogin(ctx: Context, container: string, t: { label: string; source: string; dir: string; file: string; key: string }): Promise<void> {
  const sum = await fingerprint(ctx, t.source);
  const present = (await execAsAgentArgv(ctx, container, ["test", "-s", t.file])).code === 0;
  const pushed = present ? await configGet(ctx, container, t.key) : "";
  if (present && pushed === sum) return;
  // Un container d'avant cette empreinte : son login vient de cette copie et
  // l'outil l'a peut-être rafraîchi depuis ; il est gardé, l'empreinte notée.
  if (present && pushed === "") {
    await mustSucceed(`record the ${t.label} login pushed`, configSet(ctx, container, t.key, sum));
    return;
  }
  ctx.out(present ? `Replacing the ${t.label} login (a new one on the host)...` : `Pushing the ${t.label} login...`);
  await mustSucceed(`create ${t.dir}`, execAsAgentArgv(ctx, container, ["mkdir", "-p", "-m", "700", t.dir]));
  await mustSucceed(`push ${t.label} login`, writeForUser(ctx, container, AIUSER, t.file, { file: t.source }, { mode: "600" }));
  await mustSucceed(`record the ${t.label} login pushed`, configSet(ctx, container, t.key, sum));
}

// Le token est écrit par aiuser (T-114), le fichier de l'hôte branché sur l'entrée de la commande :
// jamais dans un argv, un journal ou la mémoire de forge. Crée aussi ~/.claude.
export async function pushClaudeToken(ctx: Context, container: string): Promise<void> {
  ctx.out("Pushing the Claude token...");
  await mustSucceed("create .claude directory", execAsAgent(ctx, container, "mkdir -p /home/aiuser/.claude"));
  await mustSucceed("create token directory",
    execAsAgentArgv(ctx, container, ["mkdir", "-p", "-m", "700", CONTAINER_TOKEN_DIR]));
  await mustSucceed("push Claude token", writeForUser(ctx, container, AIUSER, CONTAINER_TOKEN_PATH, { file: requireClaudeToken() }, { mode: "600" }));
}

// Sondes : un code non nul veut dire « pas réglé ». Depuis HOST_GIT_CWD : lancé
// dans ~/workspaces/<c>, git y découvrirait le dépôt de l'agent (les includeIf
// de la config globale s'évaluent contre lui).
export async function hostGitIdentity(ctx: Context): Promise<{ name: string; email: string }> {
  const opts = { cwd: HOST_GIT_CWD };
  const name = (await ctx.exec(["git", "config", "--global", "--includes", "user.name"], opts)).stdout.trim();
  const email = (await ctx.exec(["git", "config", "--global", "--includes", "user.email"], opts)).stdout.trim();
  if (!name || !email) {
    throw new ForgeError(
      "the agent commits under your git identity, which is not set on this host. Run:\n" +
      '  git config --global user.name "Your Name"\n' +
      "  git config --global user.email you@example.com\n" +
      "then run the command again.");
  }
  return { name, email };
}

// Le provisioning vérifie, avant de rien créer, que `forge setup` et
// `forge image build` sont passés.
export async function requireRuntime(ctx: Context): Promise<void> {
  if (!(await listObjects(ctx, "profile")).some((p) => p.name === PROFILE)) {
    throw new ForgeError(`profile ${PROFILE} not found in Incus project ${forgeProject()}. Run 'forge setup' first.`);
  }
  if (!(await imageExists(ctx, BASE_IMAGE))) {
    throw new ForgeError(`image ${BASE_IMAGE} not found. Run 'forge image build' first.`);
  }
}

// Un rôle `lfs` fait récupérer par l'hôte les objets LFS du miroir : sans le
// paquet, le container ne lirait que des pointeurs. Refusé avant de rien créer.
export async function requireHostLfs(ctx: Context): Promise<void> {
  const r = await ctx.exec(["git", "lfs", "version"], { cwd: HOST_GIT_CWD });
  if (r.code !== 0) {
    throw new ForgeError("git-lfs is not installed on this host, and a role asks for LFS (\"lfs\": true). " +
      "Install the package (the base role of host/ansible/site.yml does: run the playbook again, see host/ansible/README.md).");
  }
}

// La version de l'image fonctionne : un échec ici (réseau, dépôt) est un
// avertissement, pas une raison d'abandonner le provisioning.
// En strict, apt ne lit que la source d'Anthropic (les dépôts Ubuntu ne sont
// pas dans la liste blanche), sans purger les listes des autres.
export async function refreshClaude(ctx: Context, container: string, strict: boolean): Promise<void> {
  ctx.out("Updating Claude Code...");
  const apt = (...args: string[]) =>
    instanceCall(ctx, container, ["exec", container, "--env", "DEBIAN_FRONTEND=noninteractive", "--", "apt-get", ...args],
      { timeoutMs: INSTANCE_LONG_MS });
  let r = await apt("update", ...(strict ? [
    "-o", "Dir::Etc::sourcelist=/etc/apt/sources.list.d/claude-code.sources",
    "-o", "Dir::Etc::sourceparts=-", "-o", "APT::Get::List-Cleanup=0",
  ] : []));
  if (r.code === 0) r = await apt("install", "--only-upgrade", "-y", "claude-code");
  if (r.code !== 0) {
    ctx.err(`WARNING: updating Claude Code failed, the image's version stays: ${answerText(r.stderr) || `exit code ${r.code}`}`);
  }
}

// `forge delete` ne supprime QUE le container : ~/workspaces/<container> et le
// miroir survivent délibérément (delete.ts). On tranche ici, avant de rien
// créer, sans jamais lancer git dans le workspace :
//   - vide ou absent       -> on clone dedans ;
//   - non vide, miroir du même repo -> on le réutilise (le travail supervised
//     non récupéré est la seule copie qui existe : on n'efface rien) ;
//   - autre chose non vide -> on s'arrête sans y toucher.
export function workspaceIsReusable(workspaceDir: string, mirror: string, ownerRepo: string, existing: string | null): boolean {
  if (!existsSync(workspaceDir) || readdirSync(workspaceDir).length === 0) return false;
  if (existing !== ownerRepo.toLowerCase()) {
    throw new ForgeError(
      `${workspaceDir} already exists and is not empty, and no mirror of ${ownerRepo} vouches for it (${mirror}). ` +
      "It is the only copy of whatever it contains, so provisioning stops rather than overwrite it: " +
      "move it aside (or remove it) and run the command again.");
  }
  return true;
}
