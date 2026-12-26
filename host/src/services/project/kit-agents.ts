// Les sous-agents du kit de référence : une source par sous-agent
// (containers/common/agents/<nom>.md), un rendu par outil, dans la forme que l'outil lit.
//
// La source est un fichier Markdown à en-tête, lu par forge (pas par un outil) :
//   name         le nom, celui du fichier
//   description  une chaîne JSON (une ligne)
//   size         small | session : la taille de son modèle (le choix du nom du petit modèle
//                n'est pas ici : un modèle ne vaut que pour un fournisseur)
//   shell        true | false : peut-il lancer des commandes ?
//   write        true | false : peut-il écrire des fichiers ?
//   required     none, ou parmi shell, write (séparés par des virgules) : les bornes EXIGÉES.
//                Une borne exigée protège : l'outil qui ne sait pas la tenir ne reçoit pas le
//                sous-agent. Une borne non exigée est souhaitée : le sous-agent est posé quand même.
// Le corps (après l'en-tête) est le texte du sous-agent, le même pour les trois outils.
import { ForgeError } from "../../../../shared/src/system/context.ts";

export type KitTool = "claude" | "codex" | "opencode";
export type Bound = "shell" | "write";

export type AgentSource = {
  name: string; description: string; size: "small" | "session";
  shell: boolean; write: boolean; required: Bound[]; body: string;
};

// Ce que chaque outil sait tenir, d'après sa version dans l'image (Claude Code 2.1.x,
// Codex 0.174.0, OpenCode 1.19.6) : la borne est tenue par l'outil, pas par le texte.
// - Claude Code : `tools` est une liste blanche d'outils.
// - OpenCode : `permission: { bash: deny, edit: deny }` ; `edit` couvre edit, write et
//   apply_patch (vu avec `opencode agent list` sur un fichier d'essai).
// - Codex : le fichier de rôle (~/.codex/agents/<nom>.toml) est lu (vu avec
//   `codex debug prompt-input`). `features.shell_tool = false` retire exec_command et
//   write_stdin d'une session, mais pas apply_patch : l'écriture ne se retire pas. Que le
//   rôle applique lui-même ce réglage n'a pu être essayé sans identifiant de modèle : la borne
//   du shell n'y compte donc pas comme tenue (le réglage est écrit quand même).
const HOLDS: Record<KitTool, Record<Bound, boolean>> = {
  claude: { shell: true, write: true },
  opencode: { shell: true, write: true },
  codex: { shell: false, write: false },
};

export const holds = (tool: KitTool, bound: Bound): boolean => HOLDS[tool][bound];

const NAME = /^[a-z][a-z0-9-]*$/;
const KEYS = new Set(["name", "description", "size", "shell", "write", "required"]);

function bool(file: string, key: string, v: string | undefined): boolean {
  if (v === "true") return true;
  if (v === "false") return false;
  throw new ForgeError(`${file}: "${key}" must be true or false`);
}

export function parseAgentSource(file: string, content: string): AgentSource {
  const m = /^---\n([^]*?)\n---\n?/.exec(content);
  if (!m) throw new ForgeError(`${file}: a sub-agent source starts with a header between --- lines`);
  const fields = new Map<string, string>();
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    const key = i < 0 ? "" : line.slice(0, i).trim();
    if (!KEYS.has(key) || fields.has(key)) throw new ForgeError(`${file}: unknown or repeated header field in "${line}"`);
    fields.set(key, line.slice(i + 1).trim());
  }
  const name = fields.get("name") ?? "";
  if (!NAME.test(name)) throw new ForgeError(`${file}: "name" must be lowercase letters, digits and dashes`);
  let description: unknown;
  try { description = JSON.parse(fields.get("description") ?? ""); } catch { description = undefined; }
  if (typeof description !== "string" || description.trim() === "") throw new ForgeError(`${file}: "description" must be a non-empty JSON string`);
  const size = fields.get("size");
  if (size !== "small" && size !== "session") throw new ForgeError(`${file}: "size" must be small or session`);
  const reqText = fields.get("required");
  if (reqText === undefined) throw new ForgeError(`${file}: "required" is missing (none, or shell, write)`);
  const required = reqText === "none" ? [] : reqText.split(",").map((s) => s.trim());
  for (const r of required) if (r !== "shell" && r !== "write") throw new ForgeError(`${file}: "required" names ${JSON.stringify(r)}, not shell or write`);
  return {
    name, description, size, shell: bool(file, "shell", fields.get("shell")), write: bool(file, "write", fields.get("write")),
    required: required as Bound[], body: content.slice(m[0].length),
  };
}

// Les bornes que la source impose (un outil qu'on lui refuse : shell ou écriture à false).
const imposed = (a: AgentSource): Bound[] => (["shell", "write"] as const).filter((b) => !a[b]);

// Vrai quand l'outil ne sait pas tenir une borne que la source EXIGE : le sous-agent n'est pas posé.
export function notPosed(tool: KitTool, a: AgentSource): Bound[] {
  return imposed(a).filter((b) => a.required.includes(b) && !holds(tool, b));
}

// Les bornes souhaitées que l'outil ne tient pas (dites dans docs/project.md).
export function unheldWishes(tool: KitTool, a: AgentSource): Bound[] {
  return imposed(a).filter((b) => !a.required.includes(b) && !holds(tool, b));
}

// Le chemin du fichier d'un sous-agent chez l'outil, sous le dossier de ses sous-agents.
export const agentFileName = (tool: KitTool, name: string): string => (tool === "codex" ? `${name}.toml` : `${name}.md`);

// La ligne qui marque, dans le fichier d'un sous-agent « petit », où va son modèle : forge-agent
// (containers/common/forge-agent) la retrouve au départ de chaque session et écrit juste après elle le
// petit modèle du profil (ou rien : le modèle de la session). Le fichier posé au converge porte la valeur
// par défaut (haiku sous Claude Code, rien ailleurs) ; un réglage change vaut donc sans converge.
export const SMALL_MODEL_MARK = "# forge:small-model";

const CLAUDE_READ = ["Read", "Grep", "Glob"];
const CLAUDE_WRITE = ["Edit", "Write", "NotebookEdit"];

// Le fichier de l'outil, ou null quand l'outil ne tient pas une borne exigée.
export function renderAgent(tool: KitTool, a: AgentSource): string | null {
  if (notPosed(tool, a).length > 0) return null;
  const description = JSON.stringify(a.description);
  if (tool === "claude") {
    // Le petit modèle de Claude Code, sans réglage, est haiku (la taille « session » : pas de champ model).
    const tools = [...CLAUDE_READ, ...(a.shell ? ["Bash"] : []), ...(a.write ? CLAUDE_WRITE : [])];
    return ["---", `name: ${a.name}`, `description: ${description}`, `tools: ${tools.join(", ")}`,
      ...(a.size === "small" ? [SMALL_MODEL_MARK, "model: haiku"] : []), "---", a.body].join("\n");
  }
  if (tool === "opencode") {
    const permission = [...(a.shell ? [] : ["  bash: deny"]), ...(a.write ? [] : ["  edit: deny"])];
    return ["---", `description: ${description}`, "mode: subagent", ...(permission.length > 0 ? ["permission:", ...permission] : []),
      ...(a.size === "small" ? [SMALL_MODEL_MARK] : []), "---", a.body].join("\n");
  }
  // Codex : un rôle TOML. developer_instructions est le texte ; le shell est retiré par la
  // fonction de Codex quand la source le refuse.
  return [`name = ${JSON.stringify(a.name)}`, `description = ${description}`, `developer_instructions = ${JSON.stringify(a.body.trim())}`,
    ...(a.size === "small" ? [SMALL_MODEL_MARK] : []),
    ...(a.shell ? [] : ["", "[features]", "shell_tool = false"]), ""].join("\n");
}
