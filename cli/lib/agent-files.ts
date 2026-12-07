// Ce que forge pose dans un container de projet (le contrôle ou un exécuteur)
// et qu'une mise à jour de forge ou du kit change : les instructions
// (container/CLAUDE.md, plus le prompt du rôle), le .env, le lanceur, le canal
// d'API et forge-team, les réglages, le kit et les plugins.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "./context.ts";
import { ForgeError, mustSucceed } from "./context.ts";
import { execAsAgentArgv, incus, pullText, pushText } from "./incus.ts";
import { pushFile } from "./commands/provision.ts";
import { repoRoot } from "./paths.ts";
import { CONTAINER_ENV_PATH, readEnvFile } from "./dotenv.ts";
import { ensureApiAccess, type SocketOwner } from "./api/access.ts";
import { installReferenceKit, type ReferenceKit } from "./reference-kit.ts";
import { AGENT_KIND_PATH, type AgentKind } from "./agent.ts";
import { CODEX_HOME } from "./commands/provision.ts";

const CLAUDE_MD = "/home/aiuser/.claude/CLAUDE.md";
// Codex lit ses instructions globales dans ~/.codex/AGENTS.md et ses réglages
// dans ~/.codex/config.toml.
const CODEX_AGENTS_MD = `${CODEX_HOME}/AGENTS.md`;
export const CODEX_CONFIG = `${CODEX_HOME}/config.toml`;
const OLD_HOOKS_DIR = "/home/aiuser/.claude/hooks";
const OLD_HOOK = `${OLD_HOOKS_DIR}/pre-bash.sh`;
// Le seul marché de plugins que forge sait ajouter ; un plugin `nom@autre` est
// refusé avant toute création.
const MARKETPLACES: Record<string, string> = {
  "claude-plugins-official": "https://github.com/anthropics/claude-plugins-official.git",
};

// Un container de projet, vu par ces aides : son nom, son mode de sortie, ses
// plugins, le prompt de son rôle, son .env (un chemin de l'hôte, `~/` résolu)
// et son kit de référence.
export type AgentFiles = {
  name: string; strict: boolean; plugins: string[];
  prompt: string | null; env: string | null; reference: ReferenceKit | null;
  agent: AgentKind;
};

// Rend vrai quand les instructions, le .env, le kit ou l'agent ont changé : une
// session déjà lancée ne les relit pas. `owner` : le propriétaire de la socket de
// l'API dans le container (aiuser dans un exécuteur, forge-orch dans le
// contrôle). `trusted` : les dossiers où une session démarre (Codex les lit
// comme projets de confiance dans config.toml).
export async function installAgentFiles(ctx: Context, m: AgentFiles, owner: SocketOwner, trusted: string[] = []): Promise<{ instructionsChanged: boolean }> {
  const codex = m.agent === "codex";
  ctx.out(`Installing ${codex ? "Codex" : "Claude"} instructions...`);
  const rolePrompt = m.prompt === null ? "" : readPrompt(m);
  const instructions = readFileSync(join(repoRoot(), "container", "CLAUDE.md"), "utf8");
  const text = [instructions, ...(codex ? [CODEX_NOTE] : []), rolePrompt].filter((p) => p !== "").join("\n");
  // Le .env, lu et vérifié avant que quoi que ce soit soit poussé.
  const env = m.env === null ? null : readEnvFile(m.env);
  if (codex) {
    await mustSucceed("create .codex directory", execAsAgentArgv(ctx, m.name, ["mkdir", "-p", "-m", "700", CODEX_HOME]));
  }
  const instructionsPath = codex ? CODEX_AGENTS_MD : CLAUDE_MD;
  const before = await pullText(ctx, m.name, instructionsPath);
  await mustSucceed(`push ${instructionsPath}`, pushText(ctx, m.name, instructionsPath, text, { uid: 1001, gid: 1001, mode: "644" }));
  const envChanged = await installEnv(ctx, m, env);
  await pushFile(ctx, "push forge-agent", join(repoRoot(), "container", "forge-agent"),
    m.name, "/usr/local/bin/forge-agent", 0, "755");
  // Le programme que forge-agent lance, à root : l'agent ne peut pas le changer.
  const agentBefore = await pullText(ctx, m.name, AGENT_KIND_PATH);
  await mustSucceed("record the agent", pushText(ctx, m.name, AGENT_KIND_PATH, `${m.agent}\n`, { uid: 0, gid: 0, mode: "644" }));
  const agentChanged = (agentBefore ?? "claude\n") !== `${m.agent}\n`;
  await ensureApiAccess(ctx, m.name, owner);

  let configChanged = false;
  if (codex) {
    // À aiuser : Codex peut y écrire (une confiance accordée en séance), forge
    // la réécrit à chaque converge.
    ctx.out("Installing Codex settings...");
    const config = codexConfig(trusted);
    configChanged = (await pullText(ctx, m.name, CODEX_CONFIG)) !== config;
    await mustSucceed("push Codex settings", pushText(ctx, m.name, CODEX_CONFIG, config, { uid: 1001, gid: 1001, mode: "600" }));
  } else {
    // Les réglages appartiennent à root : l'agent ne peut pas les réécrire en place.
    ctx.out("Installing Claude settings...");
    await mustSucceed("push Claude settings",
      pushText(ctx, m.name, "/home/aiuser/.claude/settings.json", settingsFor(m), { uid: 0, gid: 0, mode: "644" }));
  }
  // Plus de hook dans un container (une session en bypassPermissions pourrait
  // le retirer) : celui qu'un converge d'avant y a posé part, avec son dossier
  // s'il est vide. En root, comme le reste de ces fichiers (#196).
  await mustSucceed("remove the old security hook",
    ctx.exec(incus("exec", m.name, "--", "rm", "-f", OLD_HOOK)));
  await ctx.exec(incus("exec", m.name, "--", "rmdir", "--ignore-fail-on-non-empty", OLD_HOOKS_DIR));
  const kitChanged = await installReferenceKit(ctx, m);
  return { instructionsChanged: before !== text || envChanged || kitChanged || agentChanged || configChanged };
}

// Ce que Codex doit savoir de plus que Claude Code en lisant container/CLAUDE.md.
const CODEX_NOTE = `## Running as Codex

You are OpenAI's Codex CLI, not Claude Code. These instructions were written for
Claude Code: read "CLAUDE.md" as "AGENTS.md". Skills named here are in
~/.codex/skills/<name>/SKILL.md: read the one a step names and follow it.
Sub-agents (such as spec-reader) do not exist in Codex: where these instructions
tell you to ask one, read their description in ~/.codex/forge-agents/<name>.md
and do that work yourself. Run forge-team as these instructions say.
`;

const tomlString = (s: string) => JSON.stringify(s);

// ~/.codex/config.toml : pas de vérification de mise à jour (le binaire est à
// root, dans l'image), le serveur MCP de Chrome comme pour Claude Code
// (container/claude.json), et la confiance de chaque dossier où une session
// démarre (sans elle, Codex le demande à son écran).
export function codexConfig(trusted: string[]): string {
  const lines = [
    "# Written by forge (cli/lib/agent-files.ts) at each converge.",
    "check_for_update_on_startup = false",
    "",
    "[notice]",
    "hide_full_access_warning = true",
    "",
    "[mcp_servers.chrome-devtools]",
    'command = "chrome-devtools-mcp"',
    'args = ["--headless", "--executablePath=/usr/bin/google-chrome-stable", "--isolated", "--no-usage-statistics"]',
  ];
  for (const dir of [...new Set(trusted)]) {
    lines.push("", `[projects.${tomlString(dir)}]`, 'trust_level = "trusted"');
  }
  return `${lines.join("\n")}\n`;
}

// Le .env : poussé (uid 1001, mode 600) quand le container en a un, retiré
// sinon, pour qu'une config qui perd son `env` perde ses variables au `converge`
// suivant. Rend vrai quand le fichier a changé : une session lancée ne le relit pas.
async function installEnv(ctx: Context, m: AgentFiles, env: string | null): Promise<boolean> {
  const before = await pullText(ctx, m.name, CONTAINER_ENV_PATH);
  if (env === null) {
    if (before === null) return false;
    await mustSucceed("remove the .env", execAsAgentArgv(ctx, m.name, ["rm", "-f", CONTAINER_ENV_PATH]));
    return true;
  }
  await mustSucceed("push the .env", pushText(ctx, m.name, CONTAINER_ENV_PATH, env, { uid: 1001, gid: 1001, mode: "600" }));
  return before !== env;
}

// container/settings.json, plus `enabledPlugins` quand il y a des plugins.
function settingsFor(m: AgentFiles): string {
  const base = JSON.parse(readFileSync(join(repoRoot(), "container", "settings.json"), "utf8")) as Record<string, unknown>;
  if (m.plugins.length > 0) base.enabledPlugins = Object.fromEntries(m.plugins.map((p) => [p, true]));
  // Un kit sans mémoire (l'exécuteur) : chaque mission part d'une session neuve.
  if (m.reference?.memory === false) base.autoMemoryEnabled = false;
  return `${JSON.stringify(base, null, 2)}\n`;
}

function marketplaceOf(plugin: string): string {
  return plugin.slice(plugin.indexOf("@") + 1);
}

export function requirePlugins(m: AgentFiles): void {
  if (m.agent === "codex" && m.plugins.length > 0) {
    throw new ForgeError(`${m.name}: plugins are Claude Code's, and ${m.name} runs Codex.`);
  }
  for (const plugin of m.plugins) {
    if (!plugin.includes("@") || !(marketplaceOf(plugin) in MARKETPLACES)) {
      throw new ForgeError(
        `${m.name}: plugin ${plugin} is not <name>@<marketplace> with a marketplace forge knows (${Object.keys(MARKETPLACES).join(", ")}).`);
    }
  }
}

function readPrompt(m: AgentFiles): string {
  try {
    return readFileSync(m.prompt!, "utf8");
  } catch (e) {
    throw new ForgeError(`${m.name}: cannot read the prompt file ${m.prompt}: ${(e as Error).message}`);
  }
}

// En strict, un échec est un avertissement (GitHub n'est peut-être pas dans la
// liste blanche).
export async function installPlugins(ctx: Context, m: AgentFiles): Promise<void> {
  if (m.plugins.length === 0 || m.agent === "codex") return;
  ctx.out("Installing Claude plugins...");
  for (const market of new Set(m.plugins.map(marketplaceOf))) {
    const added = await execAsAgentArgv(ctx, m.name, ["claude", "plugin", "marketplace", "add", MARKETPLACES[market]]);
    if (added.code !== 0) return pluginFailure(ctx, m, added.stderr, added.code);
  }
  for (const plugin of m.plugins) {
    const r = await execAsAgentArgv(ctx, m.name, ["claude", "plugin", "install", plugin]);
    if (r.code !== 0) return pluginFailure(ctx, m, r.stderr, r.code);
  }
}

function pluginFailure(ctx: Context, m: AgentFiles, stderr: string, code: number): void {
  const why = stderr.trim() || `exit code ${code}`;
  if (!m.strict) throw new ForgeError(`install Claude plugins in ${m.name} failed: ${why}`);
  ctx.err(`WARNING: installing the plugins of ${m.name} failed (strict mode: ${why}). Allow the GitHub group in the egress allowlist, run forge setup, then install them inside the container.`);
}
