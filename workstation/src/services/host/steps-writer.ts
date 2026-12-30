// Ce que `forge update` et `forge install` annoncent à un programme (`--steps-file <chemin>`) : une ligne d'un format
// fixe par évènement d'étape (shared/src/steps/steps-file.ts), écrite dans le fichier que l'appelant donne, jamais sur
// la sortie que l'humain lit. Sans l'option, l'écrivain ne fait rien et la sortie de la commande est celle d'avant.
//
// FICHIER CRITIQUE : il écrit un fichier choisi par l'appelant. Le chemin est absolu, jamais un dossier ; le fichier
// est créé en 0600 s'il n'existe pas, et complété à la suite ; on n'y écrit que les lignes du format, avec des
// identifiants d'une liste fermée : aucun texte de l'hôte ou d'un agent n'y entre.
import { appendFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import {
  CONVERGE_PHASES, INSTALL_STEP_IDS, parseConvergeMark, stepsLine, UPDATE_STEPS, type StepEvent, type StepsKind,
} from "../../../../shared/src/steps/steps-file.ts";

export type StepsWriter = {
  // Vrai quand un fichier d'étapes est donné : `converge` annonce alors ses phases, et le poste les relit.
  enabled: boolean;
  begin(step: string): void;
  end(step: string): void;
  fail(step: string): void;
  // La fin de la commande : l'étape qui court finit (réussite) ou échoue.
  finish(ok: boolean): void;
  // Une ligne de `converge` : vraie quand c'est une annonce de phase (elle est alors retirée de la sortie).
  converge(line: string): boolean;
};

const NONE: StepsWriter = { enabled: false, begin() {}, end() {}, fail() {}, finish() {}, converge: () => false };

export function stepsWriter(file: string | undefined, kind: StepsKind): StepsWriter {
  if (file === undefined) return NONE;
  if (!isAbsolute(file)) throw new ForgeError(`--steps-file takes an absolute path, not ${file.slice(0, 80)}`);
  try {
    // Only a regular file: a folder, or a pipe that nobody reads, would stop the command.
    const there = statSync(file, { throwIfNoEntry: false });
    if (there !== undefined && !there.isFile()) throw new Error("it is not a regular file");
    appendFileSync(file, "", { mode: 0o600 });
  } catch (e) {
    throw new ForgeError(`--steps-file ${file.slice(0, 120)} cannot be written: ${(e as Error).message}`);
  }
  const known: readonly string[] = kind === "update" ? UPDATE_STEPS : INSTALL_STEP_IDS;
  let open: string | null = null;
  // Une étape hors liste n'est jamais écrite ; une écriture qui échoue en route ne coupe pas la commande.
  const write = (event: StepEvent, step: string): void => {
    if (!known.includes(step)) return;
    try { appendFileSync(file, stepsLine(event, step)); } catch { /* le suivi se perd, la commande continue */ }
  };
  const close = (event: "end" | "fail", step: string): void => {
    if (open !== step) return;
    open = null;
    write(event, step);
  };
  const w: StepsWriter = {
    enabled: true,
    begin(step) {
      if (open === step) return;
      // Une seule étape court à la fois : la précédente, si elle l'est encore, est finie avant.
      if (open !== null) close("end", open);
      open = step;
      write("begin", step);
    },
    end: (step) => close("end", step),
    fail: (step) => close("fail", step),
    finish(ok) { if (open !== null) close(ok ? "end" : "fail", open); },
    converge(line) {
      const mark = parseConvergeMark(line);
      if (mark === null || kind !== "update" || !CONVERGE_PHASES.includes(mark.phase)) return false;
      if (mark.event === "begin") w.begin(mark.phase);
      else if (mark.event === "end") w.end(mark.phase);
      else w.fail(mark.phase);
      return true;
    },
  };
  return w;
}
