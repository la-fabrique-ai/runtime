// Le fichier d'étapes d'une commande longue (`forge update --steps-file`, `forge install --steps-file`) : ce que la
// commande annonce à un programme, une ligne par évènement, d'un format fixe et versionné. Le programme qui la suit
// (le moteur de la console) ne lit jamais le texte libre de la commande : il lit ces lignes, et seulement elles.
//
//   steps/1 <begin|end|fail> <étape>
//
// Une étape est un identifiant d'une liste fermée par genre de commande ; une ligne qui n'est pas de ce format, une
// étape hors liste ou un évènement hors ordre n'inventent rien : la ligne est comptée dans `rejected` et ignorée.
// `forge-host team converge --announce-steps` annonce ses phases par la même ligne, préfixée `@@forge-step`
// (voir parseConvergeMark) : le poste les relit, les retire de la sortie, et les écrit dans ce fichier.
export const STEPS_VERSION = 1;

export type StepsKind = "update" | "install";
export type StepEvent = "begin" | "end" | "fail";
export type StepStatus = "pending" | "running" | "done" | "failed";

// Les étapes de `forge update`, dans l'ordre : vérifier, déployer forge, puis les trois phases de `converge`.
export const UPDATE_STEPS = ["verify", "deploy", "orchestrator-control", "executors", "pilot"] as const;
// Celles de `forge install` : les étapes que la commande a (INSTALL_STEPS du poste). Une étape déjà faite n'est pas annoncée.
export const INSTALL_STEP_IDS = ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"] as const;
// Les phases de `forge-host team converge`, que le poste range sous les étapes de `forge update`.
export const CONVERGE_PHASES = ["orchestrator-control", "executors", "pilot"] as const;
export type ConvergePhase = (typeof CONVERGE_PHASES)[number];

const STEPS: Record<StepsKind, readonly string[]> = { update: UPDATE_STEPS, install: INSTALL_STEP_IDS };
const LINE = /^steps\/1 (begin|end|fail) ([a-z][a-z-]{0,31})$/;
const MARK = /^@@forge-step 1 (begin|end|fail) ([a-z][a-z-]{0,31})$/;
// Un fichier d'étapes ne porte jamais plus de lignes que cela : au-delà, le reste est ignoré.
export const STEPS_MAX_LINES = 200;

export const stepsLine = (event: StepEvent, step: string): string => `steps/${STEPS_VERSION} ${event} ${step}\n`;
export const convergeMark = (event: StepEvent, phase: ConvergePhase): string => `@@forge-step ${STEPS_VERSION} ${event} ${phase}`;

// La ligne d'annonce de `converge`, ou null : le format exact, une phase connue, rien d'autre.
export function parseConvergeMark(line: string): { event: StepEvent; phase: ConvergePhase } | null {
  const m = MARK.exec(line);
  if (m === null || !(CONVERGE_PHASES as readonly string[]).includes(m[2])) return null;
  return { event: m[1] as StepEvent, phase: m[2] as ConvergePhase };
}

export type StepsRead = { steps: { id: string; status: StepStatus }[]; current: string | null; rejected: number };

// Ce que le fichier dit. Toute étape de la liste du genre y figure (en attente tant qu'elle n'est pas annoncée) ;
// `current` est celle qui court. Un texte illisible rend toutes les étapes en attente et le nombre de lignes refusées.
export function readSteps(text: string, kind: StepsKind): StepsRead {
  const ids = STEPS[kind];
  const status = new Map<string, StepStatus>(ids.map((id) => [id, "pending"]));
  let rejected = 0;
  for (const line of text.split("\n").slice(0, STEPS_MAX_LINES)) {
    if (line === "") continue;
    const m = LINE.exec(line);
    if (m === null || !status.has(m[2])) { rejected++; continue; }
    const now = status.get(m[2])!;
    if (m[1] === "begin" && now === "pending") status.set(m[2], "running");
    else if (m[1] === "end" && now === "running") status.set(m[2], "done");
    else if (m[1] === "fail" && now === "running") status.set(m[2], "failed");
    else rejected++;
  }
  const steps = ids.map((id) => ({ id, status: status.get(id)! }));
  return { steps, current: steps.find((s) => s.status === "running")?.id ?? null, rejected };
}
