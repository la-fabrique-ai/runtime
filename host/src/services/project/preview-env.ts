// Les variables d'environnement de la prévisualisation d'un dépôt (T-46, spec 2026-12-17). Où elles vivent :
// `preview-env.json` dans le dossier de configuration de l'hôte (mode 600, dossier 700), sous le compte de forge ;
// ce dossier n'est jamais monté dans un container (ticketsBase le refuse). Qui les lit : le protocole d'un écran
// (preview-env.read/write, l'humain seul) et ce lancement, qui les pousse dans le container d'aperçu : jamais un
// exécuteur, jamais le contrôle ni le Pilote. Leurs valeurs ne vont ni au terminal ni au journal.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { parsePreviewEnv, type PreviewEnv } from "../../../../shared/src/workstation-api/preview-env.ts";
import { configPath } from "../config/paths.ts";
import { execAsAgentArgv } from "../incus/incus.ts";
import { PREVIEW, PREVIEW_DIR, PREVIEW_ENV_WRITER } from "./provision.ts";

export const previewEnvPath = (): string => join(dirname(configPath()), "preview-env.json");
// Ce que le dernier lancement a vu de git, par dépôt : des chemins et des booléens, aucune valeur.
export const previewEnvChecksPath = (): string => join(dirname(configPath()), "preview-env-checks.json");

export type EnvChecks = Record<string, { commit: string; ignored: Record<string, boolean> }>;

function readJson(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  let v: unknown;
  // Le message ne cite ni le fichier lu ni sa cause : le texte d'une erreur de JSON peut porter un extrait.
  try { v = JSON.parse(readFileSync(path, "utf8")); } catch { throw new ForgeError(`${path}: invalid JSON`); }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ForgeError(`${path}: not an object`);
  return v as Record<string, unknown>;
}

// Un temporaire renommé : un lecteur ne voit jamais un fichier à moitié écrit ; mode 600 dès la création.
function writeJson(path: string, v: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** The variables of one repository; null when it has none. A file that is not valid is an error, never "none". */
export function readPreviewEnv(repository: string, path = previewEnvPath()): PreviewEnv | null {
  const all = readJson(path);
  if (!Object.hasOwn(all, repository)) return null;
  const parsed = parsePreviewEnv(all[repository]);
  if ("error" in parsed) throw new ForgeError(`${path}: ${printableText(repository)}: ${parsed.error}`);
  return parsed.env;
}

/** Replaces one repository's variables (null removes them); the others are kept as they are. */
export function writePreviewEnv(repository: string, env: PreviewEnv | null, path = previewEnvPath()): void {
  const all = readJson(path);
  if (env === null) delete all[repository]; else all[repository] = env;
  if (Object.keys(all).length === 0) return void rmSync(path, { force: true });
  writeJson(path, all);
}

/**
 * The repositories the file keeps variables for, with how many files and variables each holds. Counts only: an entry
 * that cannot be read still counts as 0 and 0, so it can be listed, and forgotten, like any other.
 */
export function storedPreviewEnvs(path = previewEnvPath()): { repository: string; files: number; vars: number }[] {
  return Object.entries(readJson(path)).map(([repository, raw]) => {
    const e = (typeof raw === "object" && raw !== null ? raw : {}) as { files?: unknown; vars?: unknown };
    const files = Array.isArray(e.files) ? e.files.length : 0;
    const vars = (Array.isArray(e.vars) ? e.vars.length : 0) + (Array.isArray(e.files) ? e.files.reduce((n: number, f: { vars?: unknown }) => n + (Array.isArray(f?.vars) ? f.vars.length : 0), 0) : 0);
    return { repository, files, vars };
  });
}

export function readEnvChecks(path = previewEnvChecksPath()): EnvChecks {
  const raw = (() => { try { return readJson(path); } catch { return {}; } })();
  const out: EnvChecks = {};
  for (const [repo, v] of Object.entries(raw)) {
    const c = v as { commit?: unknown; ignored?: unknown };
    if (typeof c.commit !== "string" || typeof c.ignored !== "object" || c.ignored === null) continue;
    const ignored: Record<string, boolean> = {};
    for (const [k, b] of Object.entries(c.ignored)) if (typeof b === "boolean") ignored[k] = b;
    out[repo] = { commit: c.commit, ignored };
  }
  return out;
}

// Un dépôt dont les variables changent ne garde pas le constat d'avant : il ne dit plus rien de ses emplacements.
export function forgetEnvChecks(repository: string, keep: string[], path = previewEnvChecksPath()): void {
  const all = readEnvChecks(path);
  if (!Object.hasOwn(all, repository)) return;
  const old = all[repository]!;
  const ignored = Object.fromEntries(Object.entries(old.ignored).filter(([k]) => keep.includes(k)));
  if (Object.keys(ignored).length === 0) delete all[repository]; else all[repository] = { commit: old.commit, ignored };
  if (Object.keys(all).length === 0) return void rmSync(path, { force: true });
  writeJson(path, all);
}

const URL_VAR = /\$\{FORGE_PREVIEW_URL_(\d{1,5})\}/g;

/**
 * The value, with `${FORGE_PREVIEW_URL_<port>}` replaced by the preview's address for that port. Only that: no
 * `$(…)`, no other `$VAR`, nothing run. A port the launch list does not forward stays as the text it is. One pass:
 * what replaces is never read again.
 */
export function substituteUrls(value: string, urls: Record<string, string>): string {
  return value.replace(URL_VAR, (whole, port: string) => urls[`FORGE_PREVIEW_URL_${port}`] ?? whole);
}

/** What a file holds once written: NAME=value, one per line, values as they are. */
export function renderEnvFile(vars: PreviewEnv["vars"], urls: Record<string, string>): string {
  return vars.map((v) => `${v.name}=${substituteUrls(v.value, urls)}\n`).join("");
}

/** The variables without a file, ready for every step and service of the repository. */
export function exportedVars(env: PreviewEnv | null, urls: Record<string, string>): Record<string, string> {
  return Object.fromEntries((env?.vars ?? []).map((v) => [v.name, substituteUrls(v.value, urls)]));
}

/**
 * Before the steps: each file written in the preview's copy of the repository, by the container's own writer, in
 * aiuser (principle 7). A location that leaves the clone, follows a link or aims at .git is refused there, and the
 * run stops. Then `git check-ignore` on the previewed commit, for each location: one that git does not ignore is a
 * warning at every launch, never a refusal, with the line to add to the .gitignore (a ticket does it, not forge).
 * The values reach the container on stdin, never an argument, never the terminal.
 */
export async function writePreviewFiles(
  ctx: Context, repository: string, commit: string, env: PreviewEnv | null, urls: Record<string, string>,
): Promise<void> {
  const ignored: Record<string, boolean> = {};
  for (const file of env?.files ?? []) {
    const shown = printableText(file.path);
    const wrote = await execAsAgentArgv(ctx, PREVIEW, [PREVIEW_ENV_WRITER, PREVIEW_DIR, file.path], { input: renderEnvFile(file.vars, urls) });
    if (wrote.code !== 0) {
      throw new ForgeError(`${shown} cannot be written in the preview: ${printableText(wrote.stderr.trim().replace(/^forge-preview-env: /, "")).slice(0, 300) || `exit code ${wrote.code}`}. Nothing run.`);
    }
    if (wrote.stdout.trim() === "replaced") ctx.err(`${shown}: the repository has a file here; the one from the settings replaces it`);
    // Sans exécuter rien du dépôt : check-ignore lit les .gitignore de l'arbre ; ni exclusions globales ni index.
    const check = await execAsAgentArgv(ctx, PREVIEW, ["git", "-c", "core.excludesFile=/dev/null", "-C", PREVIEW_DIR, "check-ignore", "-q", "--no-index", "--", file.path]);
    if (check.code === 0) ignored[file.path] = true;
    else if (check.code === 1) {
      ignored[file.path] = false;
      ctx.err(`warning: ${shown} is not ignored by git in ${printableText(repository)}: it could be committed with its values. Add the line /${shown} to the .gitignore (through a ticket).`);
    } else {
      throw new ForgeError(`git check-ignore failed for ${shown} (exit code ${check.code}): nothing run`);
    }
  }
  if ((env?.files.length ?? 0) > 0) {
    const all = readEnvChecks();
    all[repository] = { commit, ignored };
    writeJson(previewEnvChecksPath(), all);
  }
}

// Ce que le terminal dit avant les étapes, sans une valeur : combien de fichiers et de variables.
export function describeEnv(env: PreviewEnv | null): string | null {
  if (env === null || (env.files.length === 0 && env.vars.length === 0)) return null;
  return `settings variables: ${env.files.length} file${env.files.length === 1 ? "" : "s"}, ${env.vars.length} without a file`;
}
