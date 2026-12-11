// « Ma commande de relecture » (la-fabrique-ai/runtime#335, étape 1) : un réglage de l'utilisateur sur sa machine,
// `<config>/review.json`, `{"command": ["<outil>", "<argument>", …]}`. Un argv, jamais une ligne de shell ; `{clone}`,
// `{base}` et `{head}` y sont remplacés par le clone du ticket, la base du ticket et le haut de sa pile, `{tree}` par un
// dossier où le haut de la pile est sorti (pour un outil qui compare un dossier à une référence, sans intervalle). Aucun outil
// n'est nommé ici : l'utilisateur écrit le sien (docs/commands.md donne la recette).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { laptopStateDir } from "../install/paths.ts";

export const reviewSettingsPath = (): string => join(laptopStateDir(), "review.json");
const PLACEHOLDERS = ["clone", "base", "head", "tree"] as const;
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
  return checkReviewCommand(command, path);
}

/** The command as forge runs it, or a refusal that starts with `where`: a list of arguments, known placeholders only. */
export function checkReviewCommand(command: unknown, where: string): string[] {
  if (!Array.isArray(command) || command.length === 0 || !command.every((a) => typeof a === "string" && a !== "")) {
    throw new ForgeError(`${where}: "command" must be a list of arguments, the program first, such as ["git", "difftool", "{base}...{head}"]`);
  }
  for (const a of command as string[]) {
    for (const m of a.matchAll(/\{([^{}]*)\}/g)) {
      if (!(PLACEHOLDERS as readonly string[]).includes(m[1]!)) throw new ForgeError(`${where}: {${m[1]}} is not {clone}, {base}, {head} nor {tree}`);
    }
  }
  return command as string[];
}

/** The file's text for a command: what `forge review setup` writes, and shows. */
export const reviewSettingsText = (command: string[]): string => `${JSON.stringify({ command })}\n`;

/** The argv to run: each placeholder replaced, inside an argument as well as alone. */
export function reviewArgv(command: string[], place: ReviewPlace): string[] {
  return command.map((a) => a.replace(/\{(clone|base|head|tree)\}/g, (_m, k: keyof ReviewPlace) => place[k]));
}

/** Whether the command asks for the top of the stack checked out in a folder. */
export const wantsTree = (command: string[]): boolean => command.some((a) => a.includes("{tree}"));
