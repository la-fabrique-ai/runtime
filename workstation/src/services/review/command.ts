// « Ma commande de relecture » (la-fabrique-ai/runtime#335, étape 1) : un réglage de l'utilisateur sur sa machine,
// `<config>/review.json`, `{"command": ["<outil>", "<argument>", …]}`. Un argv, jamais une ligne de shell ; `{clone}`,
// `{base}` et `{head}` y sont remplacés par le clone du ticket, la base du ticket et le haut de sa pile. Aucun outil
// n'est nommé ici : l'utilisateur écrit le sien (docs/commands.md donne la recette).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { laptopStateDir } from "../install/paths.ts";

export const reviewSettingsPath = (): string => join(laptopStateDir(), "review.json");
const PLACEHOLDERS = ["clone", "base", "head"] as const;
export type ReviewPlace = Record<(typeof PLACEHOLDERS)[number], string>;

/** The command set by the user, or null when there is none (no file). A file that is not one is said. */
export function loadReviewCommand(path = reviewSettingsPath()): string[] | null {
  if (!existsSync(path)) return null;
  let command: unknown;
  try {
    command = (JSON.parse(readFileSync(path, "utf8")) as { command?: unknown }).command;
  } catch (e) {
    throw new ForgeError(`${path} is not JSON: ${(e as Error).message}`);
  }
  if (!Array.isArray(command) || command.length === 0 || !command.every((a) => typeof a === "string" && a !== "")) {
    throw new ForgeError(`${path}: "command" must be a list of arguments, the program first, such as ["git", "difftool", "{base}...{head}"]`);
  }
  for (const a of command as string[]) {
    for (const m of a.matchAll(/\{([^{}]*)\}/g)) {
      if (!(PLACEHOLDERS as readonly string[]).includes(m[1]!)) throw new ForgeError(`${path}: {${m[1]}} is not {clone}, {base} nor {head}`);
    }
  }
  return command as string[];
}

/** The argv to run: each placeholder replaced, inside an argument as well as alone. */
export function reviewArgv(command: string[], place: ReviewPlace): string[] {
  return command.map((a) => a.replace(/\{(clone|base|head)\}/g, (_m, k: keyof ReviewPlace) => place[k]));
}
