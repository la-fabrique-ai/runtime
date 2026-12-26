// L'état de préparation d'un exécuteur (T-169) : une clé d'instance que l'hôte seul pose (aucun verbe d'un agent ne l'écrit),
// et la sortie du script, dans un fichier de l'état de l'hôte (jamais dans une clé d'instance : elle est lue de partout).
//
// L'état est fermé : `prepared`, `failed`, `redo` (shared/src/workstation-api/prepare-script.ts). L'attribution d'une mission
// et la CI refusent un exécuteur `failed` ou `redo`, comme elles refusent la marque de redémarrage.
import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { cleanCiOutput } from "../../../../shared/src/container-api/ci.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { parsePrepareMark, type PrepareMark } from "../../../../shared/src/workstation-api/prepare-script.ts";
import { prepareOutputDir } from "../config/paths.ts";
import { configSet, configUnset } from "../incus/incus.ts";

export const PREPARE_KEY = "user.forge.prepare";

// La fin de la sortie que la lecture d'état rend, et la sortie entière qu'un verbe de lecture rend : des octets.
export const PREPARE_TAIL_BYTES = 16 * 1024;
export const PREPARE_OUTPUT_BYTES = 1024 * 1024;

export const prepareMark = (config: Record<string, string> | undefined): PrepareMark | "unreadable" | null => parsePrepareMark(config?.[PREPARE_KEY]);

// Pourquoi l'attribution d'une mission et la CI refusent cet exécuteur ; null quand rien ne s'y oppose. Une clé abîmée
// refuse aussi : dans le doute, un exécuteur n'est pas dit préparé.
export function prepareRefusal(name: string, config: Record<string, string> | undefined): string | null {
  const mark = prepareMark(config);
  if (mark === null) return null;
  if (mark === "unreadable") return `${name} has an unreadable ${PREPARE_KEY}: forge team remove ${name}, then forge team converge`;
  if (mark.state === "prepared") return null;
  // T-183 : écarté parce qu'il perdait ses missions, jamais un échec du script : la voie du retour est la même.
  if (mark.state === "failed" && mark.why === "lost") {
    return `${name} is set aside for the human: it lost the first mission it was given after being redone. ` +
      `Look at the machine, then bring it back: forge team remove ${name}, then forge team converge`;
  }
  if (mark.state === "redo" && mark.why === "ordered") {
    return `${name} waits to be redone: it lost two missions in a row. The host redoes it as soon as it is free, and it takes no new mission until then`;
  }
  if (mark.state === "failed") {
    return `${name} is out of service: the project's preparation script failed on it (forge team status shows the end of its output). ` +
      `Fix the script (forge project), or retry the same script: forge team remove ${name}, then forge team converge`;
  }
  return `${name} waits to be redone: the project's preparation script changed. The host redoes it as soon as it is free, ` +
    "and it takes no new mission until then";
}

export async function writePrepareMark(ctx: Context, name: string, mark: PrepareMark): Promise<void> {
  await mustSucceed(`record ${name}'s preparation`, configSet(ctx, name, PREPARE_KEY, JSON.stringify(mark)));
}

export async function clearPrepareMark(ctx: Context, name: string): Promise<void> {
  await mustSucceed(`clear ${name}'s preparation`, configUnset(ctx, name, PREPARE_KEY));
}

// Un nom d'exécuteur est un nom de fichier : celui de forge, rien d'autre.
function outputPath(name: string): string {
  if (!/^agent-executor-[1-9][0-9]*$/.test(name)) throw new ForgeError(`${printableText(name.slice(0, 40))} is not an executor`);
  return join(prepareOutputDir(), `${name}.log`);
}

// La sortie du script d'un exécuteur, nettoyée (caractères de contrôle, secrets connus) et bornée aux derniers octets :
// un texte qui n'est pas de confiance, montré comme une donnée.
export function writePrepareOutput(name: string, raw: string, secrets: readonly string[]): string {
  const clean = cleanCiOutput(raw, secrets, PREPARE_OUTPUT_BYTES);
  const dir = prepareOutputDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(outputPath(name), clean, { mode: 0o600 });
  return clean;
}

export function dropPrepareOutput(name: string): void {
  rmSync(outputPath(name), { force: true });
}

// La sortie entière gardée pour cet exécuteur, ou null ; `tail` : sa fin (PREPARE_TAIL_BYTES).
export function readPrepareOutput(name: string): { text: string; tail: string } | null {
  const path = outputPath(name);
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st === undefined || !st.isFile()) return null;
  // Le fichier est celui de l'hôte, mais il se relit nettoyé et borné : jamais plus que ce qu'on y a écrit.
  const text = cleanCiOutput(readFileSync(path, "utf8").slice(-2 * PREPARE_OUTPUT_BYTES), [], PREPARE_OUTPUT_BYTES);
  return { text, tail: cleanCiOutput(text, [], PREPARE_TAIL_BYTES) };
}
