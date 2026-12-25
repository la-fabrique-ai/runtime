// Le contrôle de la visite guidée d'une QA (T-156), par des règles fixes, sans agent, dans l'hôte : au `done` de la QA, hors de
// l'instance de l'agent qui l'a écrite, à partir du miroir des branches `agent/*` (aucun clone, aucun arbre de travail, la
// configuration de git coupée, la sortie bornée) et jamais d'après ce que la QA dit. L'orchestrateur n'a ni clone ni git : il ne
// refait rien de ceci, il garde ce que l'hôte rend.
//
// Ce que le contrôle fait :
// - la forme : des étapes bornées, chacune un titre, un texte, des fichiers, une sensibilité de la liste fermée (`high`,
//   `normal`, `low`) et sa raison, sans secret ;
// - chaque chemin cité existe au sommet testé comme un fichier ordinaire (ni lien symbolique, ni sous-module, ni dossier), ne sort
//   pas du dépôt ; une plage tient dans les lignes du fichier ; un fichier que le ticket supprime se cite par son chemin, lu à la base ;
// - ce que le ticket change et qu'aucune étape ne couvre (`uncovered`, par morceau de diff) ;
// - les sous-tâches que chaque étape touche (un fichier que leur branche change).
// Une visite en défaut revient à la QA dans sa session (`done` refusé, ce qu'il faut corriger et couvrir en liste exacte), deux fois
// au plus : au `done` d'après, le programme retire ce qui ne passe pas, range ce qui manque dans une dernière étape et marque la
// visite « pas complète ». Jamais un refus de la QA après cela, jamais une raison de retenir le ticket.
import { ForgeError, type ExecResult } from "../../../shared/src/system/context.ts";
import {
  highest, isSensitivity, SENSITIVITIES, TOUR_BYTES_MAX, TOUR_FILES_MAX, TOUR_PATH_MAX, TOUR_PATHS_MAX, TOUR_RANGES_MAX, TOUR_REASON_MAX, TOUR_RETURNS_MAX,
  TOUR_STEPS_MAX, TOUR_TEXT_MAX, TOUR_TITLE_MAX, type QaTour, type TourFile, type TourRange, type TourStep,
} from "../../../shared/src/container-api/qa-tour.ts";
import {
  citationsOf, describeMissing, filesOfMissing, isRegularMode, needsPatch, parseNumstat, parseRaw, readPatch, uncovered, type FileChange, type Missing,
} from "../../../shared/src/container-api/qa-tour-coverage.ts";
import type { TourUncheckedCause } from "../../../shared/src/container-api/qa-tour-state.ts";
import { prSecretProblems } from "../../../shared/src/safe-text/pr-secrets.ts";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FULL_SHA = /^[0-9a-f]{40}$/;

// ---------------------------------------------------------------- la forme

export type TourShape = { commit: string | null; steps: TourStep[]; problems: string[]; dropped: number };

// Un chemin d'un fichier du dépôt, écrit comme git le garde : relatif, des segments non vides, ni `.` ni `..` ni `.git`, aucun
// caractère de contrôle, aucune barre oblique inverse, pas de `/` final. Un refus dit pourquoi, jamais ce qui l'a écrit.
export function pathProblem(path: string): string | null {
  if (path === "" || Buffer.byteLength(path, "utf8") > TOUR_PATH_MAX) return `a path is empty or longer than ${TOUR_PATH_MAX} bytes`;
  if (path.startsWith("/")) return "a path is absolute: it is relative to the repository";
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f\\]/.test(path)) return "a path holds a control character or a backslash";
  const segments = path.split("/");
  if (segments.some((s) => s === "")) return "a path has an empty segment or ends with a slash: it names a file";
  if (segments.some((s) => s === "." || s === ".." || s.toLowerCase() === ".git")) return "a path leaves the repository or names its git directory";
  return null;
}

function parseRanges(v: unknown, at: string, out: string[]): TourRange[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length === 0 || v.length > TOUR_RANGES_MAX) { out.push(`${at}.ranges must be 1 to ${TOUR_RANGES_MAX} ranges (leave it out for the whole file)`); return undefined; }
  const ranges: TourRange[] = [];
  for (const [i, r] of v.entries()) {
    if (!isObj(r) || Object.keys(r).some((k) => k !== "from" && k !== "to") || !Number.isInteger(r.from) || !Number.isInteger(r.to) ||
      (r.from as number) < 1 || (r.to as number) < (r.from as number)) {
      out.push(`${at}.ranges[${i}] must be {from, to}: whole numbers, from 1, to at least from`);
      return undefined;
    }
    ranges.push({ from: r.from as number, to: r.to as number });
  }
  return ranges;
}

// La forme de la visite, étape par étape : une étape qui ne passe pas est écartée avec la raison, les autres restent (le renvoi
// dit tout d'un coup). Les textes sont bornés et passés à la recherche de secrets (les formes d'un texte de pull request et les
// valeurs que forge a données) ; un refus dit la règle et l'étape, jamais la valeur.
export function parseTourShape(raw: unknown, secrets: readonly string[]): TourShape {
  const problems: string[] = [];
  if (!isObj(raw)) return { commit: null, steps: [], problems: ["qa.tour must be an object {commit, steps}"], dropped: 0 };
  for (const k of Object.keys(raw)) if (k !== "commit" && k !== "steps") problems.push(`qa.tour.${k} is not a field of the walkthrough`);
  const commit = typeof raw.commit === "string" && FULL_SHA.test(raw.commit) ? raw.commit : null;
  if (commit === null) problems.push("qa.tour.commit must be the 40 hexadecimal digits of the top of the stack that was tested");
  if (!Array.isArray(raw.steps)) return { commit, steps: [], problems: [...problems, "qa.tour.steps must be a list of steps"], dropped: 0 };
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > TOUR_BYTES_MAX) {
    return { commit, steps: [], problems: [...problems, `qa.tour is longer than ${TOUR_BYTES_MAX} bytes: fewer and shorter steps`], dropped: raw.steps.length };
  }
  const steps: TourStep[] = [];
  let dropped = 0;
  let paths = new Set<string>();
  if (raw.steps.length > TOUR_STEPS_MAX) problems.push(`qa.tour.steps holds at most ${TOUR_STEPS_MAX} steps`);
  for (const [i, s] of raw.steps.slice(0, TOUR_STEPS_MAX).entries()) {
    const at = `qa.tour.steps[${i}]`;
    const bad: string[] = [];
    if (!isObj(s)) { problems.push(`${at} must be an object`); dropped++; continue; }
    for (const k of Object.keys(s)) if (!["title", "text", "files", "sensitivity", "reason"].includes(k)) bad.push(`${at}.${k} is not a field of a step`);
    const text = (field: "title" | "text" | "reason", max: number, oneLine: boolean): string => {
      const v = s[field];
      if (typeof v !== "string" || v.trim() === "") { bad.push(`${at}.${field} must be a text`); return ""; }
      if (Buffer.byteLength(v, "utf8") > max) bad.push(`${at}.${field} is longer than ${max} bytes`);
      if (oneLine && /[\r\n]/.test(v)) bad.push(`${at}.${field} must be one line`);
      const found = prSecretProblems(v, secrets);
      if (found.length > 0) bad.push(`${at}.${field}: ${found.join("; ")}: name the variable, never its value`);
      return v;
    };
    const title = text("title", TOUR_TITLE_MAX, true);
    const body = text("text", TOUR_TEXT_MAX, false);
    const reason = text("reason", TOUR_REASON_MAX, true);
    if (!isSensitivity(s.sensitivity)) bad.push(`${at}.sensitivity must be one of ${SENSITIVITIES.join(", ")}`);
    const files: TourFile[] = [];
    if (!Array.isArray(s.files) || s.files.length === 0 || s.files.length > TOUR_FILES_MAX) bad.push(`${at}.files must be 1 to ${TOUR_FILES_MAX} files`);
    else {
      for (const [j, f] of s.files.entries()) {
        const where = `${at}.files[${j}]`;
        if (!isObj(f) || Object.keys(f).some((k) => k !== "path" && k !== "ranges") || typeof f.path !== "string") { bad.push(`${where} must be {path, ranges?}`); continue; }
        const why = pathProblem(f.path);
        if (why !== null) { bad.push(`${where}: ${why}`); continue; }
        const ranges = parseRanges(f.ranges, where, bad);
        files.push(ranges === undefined ? { path: f.path } : { path: f.path, ranges });
      }
    }
    // Un nombre de chemins distincts borné : l'hôte lit chacun dans git.
    const next = new Set(paths);
    for (const f of files) next.add(f.path);
    if (next.size > TOUR_PATHS_MAX) bad.push(`${at}: the walkthrough cites more than ${TOUR_PATHS_MAX} different files`);
    if (bad.length > 0) { problems.push(...bad); dropped++; continue; }
    paths = next;
    steps.push({ title, text: body, files, sensitivity: s.sensitivity as TourStep["sensitivity"], reason });
  }
  dropped += Math.max(0, raw.steps.length - TOUR_STEPS_MAX);
  return { commit, steps, problems, dropped };
}

// ---------------------------------------------------------------- git

// Une visite que l'hôte n'a pas pu contrôler, et pourquoi : la cause est d'une liste fermée (jamais un texte), le message va au journal.
export class TourUncheckedError extends ForgeError {
  readonly cause: TourUncheckedCause;
  constructor(cause: TourUncheckedCause, message: string) { super(message); this.cause = cause; }
}
// Au plus ce nombre de fichiers changés : le contrôle lit le patch de chacun (un appel de git par fichier) ; au-delà, « trop de fichiers ».
export const TOUR_DIFF_FILES_MAX = 200;

// Ce que le contrôle lit : git du miroir d'équipe (aucune config, des chemins littéraux, la sortie bornée) ; il lève une `ForgeError`
// quand git ne répond pas (le contrôle ne juge pas alors : la visite n'est pas gardée, jamais un refus).
export type TourGit = (label: string, ...args: string[]) => Promise<ExecResult>;
// Ce que le contrôle sait du dépôt : le sommet testé, le commit de la base du ticket, et chaque sous-tâche à livrer avec les
// deux commits entre lesquels sa branche change des fichiers (`from` : là où elle se sépare de sa base).
export type TourEnv = { git: TourGit; tip: string; baseTip: string; ships: { id: string; tip: string; baseTip: string }[] };

const names = (stdout: string): string[] => stdout.split("\0").filter((x) => x !== "");

async function mergeBase(git: TourGit, a: string, b: string): Promise<string> {
  const r = await git("merge-base", "merge-base", a, b);
  const out = r.stdout.trim();
  if (r.code !== 0 || !FULL_SHA.test(out)) throw new ForgeError(`git merge-base exited with code ${r.code}`);
  return out;
}

type Entry = { mode: string; type: string; oid: string };
// Ce qu'est chaque chemin cité à un commit : `git ls-tree` avec des chemins littéraux ; un chemin que le commit n'a pas n'a pas d'entrée.
async function entriesAt(git: TourGit, commit: string, paths: string[]): Promise<Map<string, Entry>> {
  const out = new Map<string, Entry>();
  if (paths.length === 0) return out;
  const r = await git("ls-tree", "ls-tree", "-z", commit, "--", ...paths);
  if (r.code !== 0) throw new ForgeError(`git ls-tree exited with code ${r.code}`);
  for (const line of names(r.stdout)) {
    const m = /^(\d{6}) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(line);
    if (m !== null) out.set(m[4]!, { mode: m[1]!, type: m[2]!, oid: m[3]! });
  }
  return out;
}

// Le nombre de lignes d'un fichier ordinaire, ou null s'il est binaire.
async function linesOf(git: TourGit, oid: string): Promise<number | null> {
  const r = await git("cat-file", "cat-file", "blob", oid);
  if (r.code !== 0) throw new ForgeError(`git cat-file exited with code ${r.code}`);
  if (r.stdout.includes("\0")) return null;
  if (r.stdout === "") return 0;
  return r.stdout.split("\n").length - (r.stdout.endsWith("\n") ? 1 : 0);
}

// Ce qu'une branche change, par chemin (la liste des fichiers entre sa séparation d'avec sa base et sa pointe).
async function changedBy(git: TourGit, base: string, tip: string): Promise<Set<string>> {
  const from = await mergeBase(git, base, tip);
  const r = await git("diff", "diff", "--name-only", "--no-renames", "-z", from, tip);
  if (r.code !== 0) throw new ForgeError(`git diff exited with code ${r.code}`);
  return new Set(names(r.stdout));
}

// ---------------------------------------------------------------- le contrôle

export type TourOutcome =
  | { kind: "none" }
  // La visite n'a pas pu être contrôlée (git ne répond pas, un diff illisible) : rien n'est gardé, la QA n'est jamais refusée pour cela.
  | { kind: "unchecked"; cause: TourUncheckedCause; why: string }
  | { kind: "refused"; message: string }
  | { kind: "checked"; tour: QaTour };

const SHOWN_MAX = 50;
const GENERATED_FILES_MAX = 500;

// `returns` : combien de fois la visite est déjà revenue à la QA dans cette session (le compteur de l'instance de la mission).
export async function controlTour(raw: unknown, env: TourEnv, secrets: readonly string[], returns: number): Promise<TourOutcome> {
  if (raw === undefined) return { kind: "none" };
  const shape = parseTourShape(raw, secrets);
  const problems = [...shape.problems];
  let dropped = shape.dropped;
  let steps = shape.steps;
  if (shape.commit !== null && shape.commit !== env.tip) {
    problems.push(`qa.tour.commit is ${shape.commit.slice(0, 12)}, not the top of the stack that was tested (${env.tip.slice(0, 12)})`);
  }
  let changes: FileChange[];
  const kept: TourStep[] = [];
  try {
    const fork = await mergeBase(env.git, env.baseTip, env.tip);
    const rawDiff = await env.git("diff", "diff", "--raw", "-z", "--no-renames", fork, env.tip);
    const numstat = await env.git("diff", "diff", "--numstat", "-z", "--no-renames", fork, env.tip);
    if (rawDiff.code !== 0 || numstat.code !== 0) throw new TourUncheckedError("git-error", "git diff did not answer");
    try {
      changes = parseRaw(rawDiff.stdout);
      if (changes.length > TOUR_DIFF_FILES_MAX) throw new TourUncheckedError("too-many-files", `the ticket changes more than ${TOUR_DIFF_FILES_MAX} files`);
      const counts = parseNumstat(numstat.stdout);
      if (counts.size !== changes.length) throw new Error("git diff --numstat and --raw do not list the same files");
      for (const c of changes) {
        const n = counts.get(c.path);
        if (n === "binary") c.binary = true;
        if (!needsPatch(c, n)) continue;
        // Le patch de ce seul fichier (chemin littéral : l'environnement de git le pose) : son contenu ne coupe rien d'autre.
        const one = await env.git("diff", "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", fork, env.tip, "--", c.path);
        if (one.code !== 0) throw new TourUncheckedError("git-error", "git diff did not answer");
        readPatch(c, one.stdout, n);
      }
    } catch (e) {
      if (e instanceof ForgeError) throw e;
      throw new TourUncheckedError("unreadable-diff", `cannot read the diff: ${(e as Error).message}`);
    }
    const deleted = new Set(changes.filter((c) => c.status === "D").map((c) => c.path));
    const cited = [...new Set(steps.flatMap((s) => s.files.map((f) => f.path)))];
    const atTip = await entriesAt(env.git, env.tip, cited);
    const gone = cited.filter((p) => !atTip.has(p) && deleted.has(p));
    const atFork = await entriesAt(env.git, fork, gone);
    const lineCount = new Map<string, number | null>();
    for (const [i, step] of steps.entries()) {
      const why: string[] = [];
      for (const f of step.files) {
        const here = atTip.get(f.path);
        const there = here === undefined ? atFork.get(f.path) : undefined;
        const e = here ?? there;
        if (e === undefined) { why.push(`${f.path} does not exist at the tested commit`); continue; }
        if (e.type !== "blob" || !isRegularMode(e.mode)) {
          why.push(`${f.path} is ${e.type === "tree" ? "a directory" : e.mode === "120000" ? "a symbolic link" : e.type === "commit" ? "a submodule" : "not a regular file"}: only a regular file is cited`);
          continue;
        }
        if (f.ranges === undefined) continue;
        if (there !== undefined) { why.push(`${f.path} is deleted by the ticket: cite its path without ranges`); continue; }
        if (!lineCount.has(f.path)) lineCount.set(f.path, await linesOf(env.git, e.oid));
        const n = lineCount.get(f.path)!;
        if (n === null) { why.push(`${f.path} is binary: cite its path without ranges`); continue; }
        const past = f.ranges.find((r) => r.to > n);
        if (past !== undefined) why.push(`${f.path} has ${n} lines at the tested commit: a range goes to line ${past.to}`);
      }
      if (why.length > 0) { problems.push(...why.map((w) => `qa.tour.steps[${i}] "${step.title.slice(0, 60)}": ${w}`)); dropped++; } else kept.push(step);
    }
    steps = kept;
  } catch (e) {
    if (e instanceof ForgeError) return { kind: "unchecked", cause: e instanceof TourUncheckedError ? e.cause : "git-error", why: e.message };
    throw e;
  }
  const missing = uncovered(changes, citationsOf(steps.flatMap((s) => s.files)));
  const shown = missing.slice(0, SHOWN_MAX).map(describeMissing);
  const more = missing.length > SHOWN_MAX ? [`... and ${missing.length - SHOWN_MAX} more`] : [];
  if ((problems.length > 0 || missing.length > 0) && returns < TOUR_RETURNS_MAX) {
    const parts = [
      ...(problems.length > 0 ? [`to fix: ${problems.slice(0, SHOWN_MAX).join("; ")}`] : []),
      ...(missing.length > 0 ? [`not covered by any step (cite each file, with ranges for part of one; a "Miscellaneous" step may hold the rest): ${[...shown, ...more].join("; ")}`] : []),
    ];
    return { kind: "refused", message: `done: qa.tour goes back to you (${returns + 1} of ${TOUR_RETURNS_MAX} times at most; after that forge puts together what is missing and marks the walkthrough not complete): ${parts.join(" | ")}; correct the file, then report done again` };
  }
  const out: TourStep[] = [...steps];
  if (missing.length > 0) {
    // Ce que personne n'a décrit ne prend jamais un niveau sous celui des autres étapes (normal seulement sans aucune autre étape) : la
    // visite ne peut pas baisser la sensibilité en laissant un fichier sans description. Aucune liste de fichiers sensibles n'est lisible
    // par un programme (la configuration d'un dépôt n'en a pas) : cette règle est la seule.
    // The paths come from the diff, not from the QA, but they are a developer's file names: one that cannot be shown safely (control character, backslash, too long) is counted, never listed.
    const files = filesOfMissing(missing).filter((f) => pathProblem(f.path) === null);
    const listed = files.slice(0, GENERATED_FILES_MAX);
    out.push({
      title: "Not covered by the walkthrough",
      text: `Put together by forge: no step described these ${missing.length} changes${files.length > listed.length ? ` (${files.length - listed.length} more files are not listed)` : ""}.`,
      files: listed, sensitivity: highest(steps.map((s) => s.sensitivity)) ?? "normal", reason: "no one described these changes: read them with care", generated: true,
    });
  }
  // Les sous-tâches que chaque étape touche : un fichier cité que la branche de la sous-tâche change, calculé par git.
  let touched: Map<string, Set<string>>;
  try {
    touched = new Map();
    for (const s of env.ships) touched.set(s.id, await changedBy(env.git, s.baseTip, s.tip));
  } catch (e) {
    if (e instanceof ForgeError) return { kind: "unchecked", cause: e instanceof TourUncheckedError ? e.cause : "git-error", why: e.message };
    throw e;
  }
  const placed = out.map((s): TourStep => {
    const subtasks = [...touched].filter(([, files]) => s.files.some((f) => files.has(f.path))).map(([id]) => id).sort();
    return subtasks.length === 0 ? s : { ...s, subtasks };
  });
  const complete = problems.length === 0 && dropped === 0 && missing.length === 0;
  return { kind: "checked", tour: { commit: env.tip, steps: placed, ...(complete ? {} : { complete: false }) } };
}
