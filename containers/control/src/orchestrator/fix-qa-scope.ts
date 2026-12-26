// La portée d'une QA après un correctif (la-fabrique-ai/runtime, ticket T-148) : la QA d'un ticket refusé puis corrigé ne revoit
// que ce qui a changé depuis la QA d'avant, et c'est l'hôte qui le dit, par la même comparaison de commits qu'après un
// replacement (`compare`, T-118). Un agent ne la réduit pas : la mission la lui donne.
//
// Ce que `scopeOf` (replacement-qa.ts) compare : après un replacement, la pile d'avant lue dans les notes `Before:` de chaque
// branche replacée, contre celle d'après. Il ne sert pas tel quel ici : un correctif ajoute un commit à la branche qu'il corrige
// sans qu'aucune note `Before:` la nomme, et les branches du dessus sont replacées (notes `Before:`) après lui. La pile « d'avant »
// est donc celle que l'orchestrateur a lue au départ de la QA, gardée dans une note (`[forge qa] stack at start`) : pour
// chaque branche, la base sur laquelle elle était posée et sa pointe. `compare` rend le changement de chaque branche contre elle.
//
// Un doute vaut la QA entière, à chaque étape : tout ce qui n'est pas prouvé ici est « full » avec sa raison.
import type { Comment, Run, SubtaskKind } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_LINE } from "../../../../shared/src/ticket/verdicts.ts";
import type { StackComparison } from "../../../../shared/src/ticket/stack-comparison.ts";
import { first, isProgramNote, isReplacementNote, mine, SHA, type ScopedBranch } from "./replacement-qa.ts";

export const STACK_NOTE = "[forge qa] stack at start";

// La borne d'un delta : au-delà, un humain ne relirait pas « ce qui a changé » mais le ticket, et la QA est entière.
// Les commits changés ou à relire, toutes branches ensemble, et les fichiers qu'ils touchent.
export const DELTA_MAX_COMMITS = 30;
export const DELTA_MAX_FILES = 150;

export type RecordedBranch = { subtask: string; branch: string; base: string; tip: string };

const SUBTASK = "[A-Za-z0-9.-]{1,40}";
const LINE = new RegExp(`^Stack: (${SUBTASK}) (agent/${SUBTASK}) (${SHA}) (${SHA})$`);

// La note du départ d'une QA : la pile telle que l'hôte la donne (`builtOn` et pointe de chaque branche). Une branche dont
// l'hôte ne donne pas l'une ou l'autre rend null : rien ne s'écrit, et la QA qui suit un correctif est entière.
export function stackNoteText(
  stack: { subtask: string; branch: string }[], states: { branch: string; builtOn: string | null; tip?: string }[],
): string | null {
  if (stack.length === 0 || states.length !== stack.length) return null;
  const lines: string[] = [];
  for (const [i, s] of stack.entries()) {
    const st = states[i]!;
    if (st.branch !== s.branch || st.builtOn === null || st.tip === undefined) return null;
    const line = `Stack: ${s.subtask} ${s.branch} ${st.builtOn} ${st.tip}`;
    if (!LINE.test(line)) return null;
    lines.push(line);
  }
  return `${STACK_NOTE}\n${lines.join("\n")}\n`;
}

// Les branches d'une note ; null quand une ligne n'est pas de la forme (le doute vaut « pas de note »).
export function parseStackNote(c: Comment): RecordedBranch[] | null {
  if (!mine(c) || first(c) !== STACK_NOTE) return null;
  const out: RecordedBranch[] = [];
  for (const l of c.text.split("\n").slice(1)) {
    if (l.trim() === "") continue;
    const m = LINE.exec(l);
    if (m === null) return null;
    out.push({ subtask: m[1]!, branch: m[2]!, base: m[3]!, tip: m[4]! });
  }
  return out.length === 0 ? null : out;
}

export type FixScope =
  | { kind: "not-a-fix" }
  | { kind: "full"; why: string }
  // `baseMoved` (T-148) : la base du ticket a bougé depuis la QA d'avant, ou l'hôte ne l'a pas dit : les fichiers que la base a changés
  // ne sont dans aucun commit de la pile, le delta ne les nomme donc pas.
  | { kind: "fix"; since: string; branches: ScopedBranch[]; baseMoved: boolean };

export type FixScopeInput = {
  comments: Comment[]; runs: Run[];
  // Toutes les sous-tâches du ticket : un passage de développement est un correctif quand sa sous-tâche en est un.
  subtasks: { id: string; kind: SubtaskKind; fixes: string | null }[];
  // La pile du ticket, de bas en haut.
  stack: { subtask: string; branch: string }[];
  // T-148, optionnel : la base sur laquelle l'hôte lit chaque branche de la pile (`builtOn`), dans l'ordre de la pile.
  // Sans elle (ou pour une base illisible), la base est tenue pour bougée.
  builtOn?: (string | null)[];
  compare: (branch: string, before: { oldBase: string; oldTip: string; byProgram?: boolean }) => Promise<StackComparison>;
};

const full = (why: string): FixScope => ({ kind: "full", why });

export async function fixScopeOf(input: FixScopeInput): Promise<FixScope> {
  const { comments } = input;
  const at = comments.reduce((n, c, i) => (mine(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  // Sans verdict d'avant, ce n'est pas la QA d'après un correctif : le chemin d'avant décide (QA entière).
  if (at < 0) return { kind: "not-a-fix" };
  const verdictAt = Date.parse(comments[at]!.at);
  const kinds = new Map(input.subtasks.map((s) => [s.id, s]));
  // Les passages de développement partis après le verdict ; une heure illisible les compte tous (le doute est tranché plus bas).
  const since = input.runs.filter((r) => r.kind === "dev" && !(Date.parse(r.startedAt) <= verdictAt));
  const fixRuns = since.filter((r) => kinds.get(r.subtask)?.kind === "fix");
  if (fixRuns.length === 0) return { kind: "not-a-fix" };
  if (Number.isNaN(verdictAt)) return full("the time of the last QA cannot be read");
  // Un développement d'une sous-tâche (refaite, ajoutée) depuis le verdict n'est pas un correctif : le plan a bougé (T-146).
  if (since.some((r) => kinds.get(r.subtask)?.kind !== "fix")) return full("a sub-task was developed again since the last QA, not only fixed");

  // La pile que la QA d'avant a testée : la dernière note de départ avant son verdict.
  let recorded: RecordedBranch[] | null = null;
  for (let i = at - 1; i >= 0 && recorded === null; i--) if (mine(comments[i]!) && first(comments[i]!) === STACK_NOTE) {
    recorded = parseStackNote(comments[i]!);
    if (recorded === null) return full("the stack noted at the start of the last QA cannot be read");
  }
  if (recorded === null) return full("no stack was noted at the start of the last QA");
  if (recorded.length !== input.stack.length || recorded.some((r, i) => r.subtask !== input.stack[i]!.subtask || r.branch !== input.stack[i]!.branch)) {
    return full("the stack is not the one the last QA covered (a sub-task was added, removed or replaced)");
  }
  // Le commit que la relecture de la QA dit avoir couvert (un ko n'en porte pas toujours) doit être le sommet noté.
  const named = new RegExp(`^Commit: (${SHA})\\.$`, "m").exec(comments[at]!.text)?.[1];
  if (named !== undefined && named !== recorded.at(-1)!.tip) return full("the last QA covered another commit than the top of the stack noted at its start");

  // Qui a changé quelle branche depuis le verdict : un correctif (la sous-tâche qu'il corrige), un replacement (les notes de l'orchestrateur).
  const fixed = new Set(fixRuns.map((r) => kinds.get(r.subtask)!.fixes).filter((x): x is string => x !== null));
  const byProgram = new Map<string, boolean>();
  for (const c of comments.slice(at + 1).filter(isReplacementNote)) {
    const sub = c.subtask ?? null;
    if (sub === null || !input.stack.some((s) => s.subtask === sub)) return full("a replacement note names a sub-task that is not in the stack");
    byProgram.set(sub, (byProgram.get(sub) ?? true) && isProgramNote(c));
  }

  const branches: ScopedBranch[] = [];
  for (const r of recorded) {
    const program = byProgram.get(r.subtask) === true;
    const replaced = byProgram.has(r.subtask);
    let comparison: StackComparison;
    try {
      comparison = await input.compare(r.branch, { oldBase: r.base, oldTip: r.tip, ...(program && { byProgram: true }) });
    } catch (e) {
      return full(`the host could not compare ${r.branch}: ${(e as Error).message.split("\n", 1)[0]!.slice(0, 120)}`);
    }
    if (comparison.kind !== "known") return full(`the host could not establish the list for ${r.branch}: ${comparison.reason.slice(0, 120)}`);
    const moved = comparison.changed.length > 0 || comparison.reread.length > 0;
    // Une branche réécrite sans correspondance : ni un correctif (qui n'ajoute que des commits) ni un replacement noté ne l'explique.
    if (!replaced && comparison.changed.some((x) => x.change !== "added")) return full(`${r.branch} was rewritten, and no replacement is noted for it`);
    if (moved && !replaced && !fixed.has(r.subtask)) return full(`${r.branch} changed, and neither a fix nor a replacement is noted for it`);
    branches.push({ subtask: r.subtask, branch: r.branch, comparison, byProgram: program });
  }

  const commits = branches.reduce((n, b) => n + b.comparison.changed.length + b.comparison.reread.length, 0);
  if (commits === 0) return full("the host found no changed commit since the last QA");
  if (commits > DELTA_MAX_COMMITS) return full(`${commits} commits changed since the last QA, more than the ${DELTA_MAX_COMMITS} a delta may hold`);
  const files = new Set(branches.flatMap((b) => [...b.comparison.changed, ...b.comparison.reread].flatMap((x) => x.files)));
  if (files.size > DELTA_MAX_FILES) return full(`${files.size} files changed since the last QA, more than the ${DELTA_MAX_FILES} a delta may hold`);
  const baseMoved = input.builtOn === undefined || input.builtOn[0] === null || input.builtOn[0] !== recorded[0]!.base;
  return { kind: "fix", since: recorded.at(-1)!.tip, branches, baseMoved };
}
