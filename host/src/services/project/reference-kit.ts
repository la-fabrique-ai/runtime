import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { AIUSER, execAsAgentArgv, pullAsUser, writeForUser } from "../incus/incus.ts";
import { repoRoot } from "../config/paths.ts";
import { agentFileName, parseAgentSource, renderAgent, type KitTool } from "./kit-agents.ts";

export const SKILLS_DIR = "/home/aiuser/.claude/skills";
export const AGENTS_DIR = "/home/aiuser/.claude/agents";
// Le manifeste vit dans SKILLS_DIR : il disparaît avec les skills qu'il décrit.
export const KIT_MANIFEST = "/home/aiuser/.claude/skills/.forge-kit";

// Codex lit ses skills dans ~/.codex/skills et ses sous-agents (des rôles TOML) dans ~/.codex/agents.
export const CODEX_SKILLS_DIR = "/home/aiuser/.codex/skills";
export const CODEX_AGENTS_DIR = "/home/aiuser/.codex/agents";
// Où un converge d'avant posait les descriptions des sous-agents, en texte : retiré (T-121).
export const OLD_CODEX_AGENTS_DIR = "/home/aiuser/.codex/forge-agents";

// OpenCode lit lui-même les skills de Claude Code (~/.claude/skills) ; ses
// sous-agents sont les siens, ~/.config/opencode/agents/<nom>.md.
export const OPENCODE_AGENTS_DIR = "/home/aiuser/.config/opencode/agents";

type KitAgent = KitTool;

function kitDirs(agent: KitAgent | undefined): { skills: string | null; agents: string; manifest: string } {
  if (agent === "codex") return { skills: CODEX_SKILLS_DIR, agents: CODEX_AGENTS_DIR, manifest: `${CODEX_SKILLS_DIR}/.forge-kit` };
  if (agent === "opencode") return { skills: null, agents: OPENCODE_AGENTS_DIR, manifest: `${OPENCODE_AGENTS_DIR}/.forge-kit` };
  return { skills: SKILLS_DIR, agents: AGENTS_DIR, manifest: KIT_MANIFEST };
}

// Ce qu'un rôle de référence reçoit en plus de son prompt (containers/common/roles.json).
export type ReferenceKit = { skills: string[]; agents: string[]; memory: boolean };

// Lu à l'appel, pas au chargement : les tests pointent FORGE_REPO_DIR ailleurs.
export function referenceDir(): string {
  return join(repoRoot(), "containers", "common");
}

export function referenceKit(role: string): ReferenceKit {
  const roles = JSON.parse(readFileSync(join(referenceDir(), "roles.json"), "utf8")) as Record<string, ReferenceKit>;
  if (!roles[role]) throw new ForgeError(`no reference kit for role ${role} (known: ${Object.keys(roles).join(", ")})`);
  return roles[role];
}

type KitFile = { rel: string; dest: string; content: string };

function readKitFile(rel: string, dest: string): KitFile {
  const path = join(referenceDir(), rel);
  try {
    return { rel, dest, content: readFileSync(path, "utf8") };
  } catch (e) {
    throw new ForgeError(`cannot read containers/common/${rel}: ${(e as Error).message}`);
  }
}

// Pose les skills et les sous-agents d'un container qui a un kit de référence.
// Rend vrai quand il a poussé (une session lancée ne relit pas ses skills).
export async function installReferenceKit(ctx: Context, m: { name: string; reference: ReferenceKit | null; agent?: KitAgent }): Promise<boolean> {
  if (m.reference === null) return false;
  const tool: KitTool = m.agent ?? "claude";
  const { skills: SKILLS_DIR, agents: AGENTS_DIR, manifest: KIT_MANIFEST } = kitDirs(m.agent);
  // Tout est lu avant le moindre appel : un fichier manquant n'efface rien.
  const skillFiles = SKILLS_DIR === null ? [] : m.reference.skills.map((s) => readKitFile(`skills/${s}/SKILL.md`, `${SKILLS_DIR}/${s}/SKILL.md`));
  const sources = m.reference.agents.map((a) => readKitFile(`agents/${a}.md`, `${AGENTS_DIR}/${agentFileName(tool, a)}`));
  // Le rendu de chaque sous-agent pour cet outil. Un rendu qui échoue (une source mal formée) ne laisse
  // pas l'ancien fichier, peut-être moins borné : les sous-agents de l'outil sont retirés avant l'erreur.
  // Un sous-agent dont l'outil ne tient pas une borne exigée n'est pas posé (renderAgent rend null).
  const agentFiles: KitFile[] = [];
  try {
    for (const s of sources) {
      const source = parseAgentSource(`containers/common/${s.rel}`, s.content);
      const content = renderAgent(tool, source);
      if (content !== null) agentFiles.push({ ...s, content });
    }
  } catch (e) {
    await execAsAgentArgv(ctx, m.name, ["rm", "-rf", AGENTS_DIR, KIT_MANIFEST]);
    throw e;
  }
  const files = [...skillFiles, ...agentFiles];
  const hash = createHash("sha256");
  for (const f of [...files].sort((a, b) => (a.rel < b.rel ? -1 : 1))) hash.update(`${f.rel}\0${f.content}\0`);
  const manifest = `${hash.digest("hex")}\n`;
  if ((await pullAsUser(ctx, m.name, AIUSER, KIT_MANIFEST)) === manifest) return false;

  ctx.out("Installing the reference skills and sub-agents...");
  // Un skill retiré du kit doit disparaître du container, comme le dossier d'avant des sous-agents de Codex.
  await mustSucceed("remove the old skills and sub-agents",
    execAsAgentArgv(ctx, m.name, ["rm", "-rf", ...(SKILLS_DIR === null ? [] : [SKILLS_DIR]), AGENTS_DIR, ...(tool === "codex" ? [OLD_CODEX_AGENTS_DIR] : [])]));
  // Les dossiers d'abord, en aiuser : si Incus les créait en root en poussant, la
  // suppression en aiuser du prochain changement du kit échouerait.
  const dirs = [...new Set([...(SKILLS_DIR === null ? [] : [SKILLS_DIR]), AGENTS_DIR, ...files.map((f) => dirname(f.dest))])];
  await mustSucceed("create the skills and sub-agents directories",
    execAsAgentArgv(ctx, m.name, ["mkdir", "-p", ...dirs]));
  for (const f of files) {
    await mustSucceed(`push ${f.dest}`, writeForUser(ctx, m.name, AIUSER, f.dest, f.content, { mode: "644" }));
  }
  await mustSucceed("push the kit manifest", writeForUser(ctx, m.name, AIUSER, KIT_MANIFEST, manifest, { mode: "644" }));
  return true;
}
