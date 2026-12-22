// Comparer la pile d'une branche avant et après un replacement (la-fabrique-ai/runtime, ticket T-118), par le
// programme, sans agent : la liste des commits changés avec leurs fichiers, et les fichiers que la pile a en
// commun avec ce qui est arrivé sur la base. La forme rendue est dans shared/src/ticket/stack-comparison.ts.
//
// Mêmes précautions que replay.ts : le miroir des agents de l'hôte seulement, jamais un clone ni un arbre de
// travail ; aucun fichier n'est extrait ; `gitIn` coupe la configuration de l'hôte et aucun crochet ne peut tourner ;
// pas de pilote de diff externe ni de conversion de texte (`--no-ext-diff`, `--no-textconv`). Lecture seule : rien
// n'est écrit, ni réf ni fiche.
//
// « Identique » (le sens exact, que les tests tiennent) : le commit d'après a les mêmes auteur (date comprise) et
// message que celui d'avant, les mêmes fichiers, les mêmes modes et statuts, et les mêmes lignes ajoutées et
// retirées dans le même ordre, comparées octet pour octet : espaces, fins de ligne et lignes blanches comptent.
// Les numéros de ligne et les lignes de contexte ne comptent pas (une base qui a bougé autour les change sans que
// le commit change). Un fichier binaire n'est identique que si son ancien et son nouveau contenu le sont. Ce que
// git ne permet pas de comparer sûrement (une sortie qui n'est pas de l'UTF-8 valide, un commit à plusieurs
// parents, une sortie trop grande) rend le commit « changé », ou la liste « inconnue » : un doute vaut le chemin long.
//
// T-125 : « identique » demande davantage. Pour chaque fichier du commit que la base n'a pas changé en arrivant, le
// blob d'avant et le blob d'après du commit sont les mêmes dans les deux piles (un rejeu fidèle le passe toujours) :
// une ligne posée ailleurs change le blob, donc le commit est « changé ». Dans un fichier que la base a changé, les blobs
// diffèrent forcément et la place des lignes ne se prouve pas : seul un rejeu du programme (`byProgram`, dit par
// l'appelant d'après les notes de l'orchestrateur ; absent = un agent) y fait croire « mêmes lignes = identique » ; sinon
// le commit aux mêmes lignes est « à relire » (`reread`), dans ces fichiers communs. Un doute vaut « changé ».
//
// Limite connue, dans le sens sûr ou presque : deux commits qui ajoutent les mêmes lignes à des endroits différents
// d'un fichier sont dits identiques (le contexte ne compte pas), c'est le sens demandé ; un déplacement de blocs
// qui change aussi le découpage des hunks est dit changé.
import { createHash } from "node:crypto";
import type { Context } from "../../../../shared/src/system/context.ts";
import { COMPARISON_MAX_CHANGED, COMPARISON_MAX_FILES, type ChangedCommit, type RereadCommit, type StackComparison } from "../../../../shared/src/ticket/stack-comparison.ts";
import { repoTeamMirror } from "../project/project.ts";
import { gitIn, isSha, REPLAY_MAX_COMMITS } from "./replay.ts";

const GIT_MS = 20_000;
const BUDGET_MS = 60_000;
const OUT_MAX = 16 * 1024 * 1024;
const unknown = (reason: string): StackComparison => ({ kind: "unknown", reason });

class Doubt extends Error {}

type Entry = { sha: string; parent: string; key: string; subject: string; files: string[]; print: string | null; blobs: Map<string, string> };

// Une sortie de git qui ne tient pas dans une chaîne sans perte (un octet invalide devient U+FFFD : deux octets
// différents se confondraient) ne prouve rien.
const lossy = (s: string) => s.includes("�");

export async function compareStacks(
  ctx: Context, repository: string,
  stacks: { oldBase: string; oldTip: string; newBase: string; newTip: string },
  opts: { byProgram?: boolean } = {},
): Promise<StackComparison> {
  try {
    return await compare(ctx, repository, stacks, opts.byProgram === true);
  } catch (e) {
    // Aucune panne ne devient un verdict : la liste est inconnue, et l'appelant prend le chemin long.
    return unknown(e instanceof Doubt ? e.message : `the comparison failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
  }
}

async function compare(
  ctx: Context, repository: string, s: { oldBase: string; oldTip: string; newBase: string; newTip: string }, byProgram: boolean,
): Promise<StackComparison> {
  for (const v of [s.oldBase, s.oldTip, s.newBase, s.newTip]) if (!isSha(v)) throw new Doubt("a commit id is not a commit id");
  const git = gitIn(ctx, repoTeamMirror(repository));
  const started = Date.now();
  const run = async (args: string[]): Promise<string> => {
    if (Date.now() - started > BUDGET_MS) throw new Doubt("the comparison took longer than its budget");
    const r = await git(GIT_MS, args, { maxOutputBytes: OUT_MAX });
    if (r.timedOut) throw new Doubt("git timed out");
    if (r.tooLarge) throw new Doubt("git answered with too much");
    if (r.code !== 0) throw new Doubt(`git ${args[0]} failed: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`.slice(0, 200));
    return r.stdout;
  };
  for (const v of [s.oldBase, s.oldTip, s.newBase, s.newTip]) await run(["cat-file", "-e", `${v}^{commit}`]);

  const read = async (base: string, tip: string): Promise<Entry[]> => {
    const listed = (await run(["rev-list", "--reverse", "--topo-order", "--parents", `--max-count=${REPLAY_MAX_COMMITS + 1}`, tip, "--not", base]))
      .split("\n").filter((l) => l !== "");
    if (listed.length > REPLAY_MAX_COMMITS) throw new Doubt(`a stack has more than ${REPLAY_MAX_COMMITS} commits`);
    const out: Entry[] = [];
    for (const line of listed) {
      const [sha, ...parents] = line.split(" ");
      if (!isSha(sha!) || parents.length !== 1 || !isSha(parents[0]!)) throw new Doubt("a commit of a stack is not a commit with one parent");
      out.push(await entryOf(run, sha!, parents[0]!));
    }
    return out;
  };
  const before = await read(s.oldBase, s.oldTip);
  const after = await read(s.newBase, s.newTip);

  // Ce que la base a changé en arrivant (l'arbre d'avant contre l'arbre d'après).
  const arrived = new Set(names(await run(["diff-tree", "-r", "--name-only", "-z", "--no-renames", s.oldBase, s.newBase])));

  // Appariement : à chaque commit d'après, le premier commit d'avant, pas déjà pris, de mêmes auteur (date) et
  // message. Un message ou un auteur changé, un commit coupé, ajouté, retiré : sans équivalent, donc changé.
  const taken = new Set<number>();
  const changed: ChangedCommit[] = [];
  const reread: RereadCommit[] = [];
  let identical = 0;
  // Un commit qui passe avant un commit d'avant déjà apparié a changé de place : ses états intermédiaires diffèrent.
  let last = -1;
  for (const n of after) {
    const i = before.findIndex((o, j) => !taken.has(j) && o.key === n.key);
    if (i < 0) { changed.push(item("added", null, n)); continue; }
    taken.add(i);
    const o = before[i]!;
    const inOrder = i > last;
    last = Math.max(last, i);
    // Hors des fichiers de la base, le contenu d'avant et d'après doit être le même octet pour octet (le blob).
    const sameBlobs = n.files.every((f) => arrived.has(f) || (o.blobs.get(f) !== undefined && o.blobs.get(f) === n.blobs.get(f)));
    if (inOrder && sameBlobs && o.print !== null && o.print === n.print) {
      const common = n.files.filter((f) => arrived.has(f));
      if (common.length === 0 || byProgram) identical++;
      else reread.push({ old: o.sha, new: n.sha, subject: n.subject, files: common });
    } else changed.push({ change: "changed", old: o.sha, new: n.sha, subject: n.subject, files: [...new Set([...o.files, ...n.files])].sort() });
  }
  before.forEach((o, j) => { if (!taken.has(j)) changed.push(item("removed", o, null)); });
  if (changed.length + reread.length > COMPARISON_MAX_CHANGED) throw new Doubt(`more than ${COMPARISON_MAX_CHANGED} commits changed`);

  // Les fichiers que la base a changés, contre ceux que la pile change, avant ou après.
  const own = new Set([...before, ...after].flatMap((e) => e.files));
  const shared = [...arrived].filter((f) => own.has(f)).sort();
  if (shared.length > COMPARISON_MAX_FILES) throw new Doubt(`more than ${COMPARISON_MAX_FILES} files in common`);
  return { kind: "known", before: before.length, after: after.length, identical, changed, reread, shared };
}

function item(change: "added" | "removed", o: Entry | null, n: Entry | null): ChangedCommit {
  const e = (o ?? n)!;
  return { change, old: o?.sha ?? null, new: n?.sha ?? null, subject: e.subject, files: e.files };
}

// `-z` : des noms séparés par NUL, sans guillemets ni échappements.
const names = (out: string): string[] => out.split("\0").filter((f) => f !== "");

async function entryOf(run: (args: string[]) => Promise<string>, sha: string, parent: string): Promise<Entry> {
  const text = await run(["cat-file", "commit", sha]);
  const cut = text.indexOf("\n\n");
  const head = (cut < 0 ? text : text.slice(0, cut)).split("\n");
  const message = cut < 0 ? "" : text.slice(cut + 2);
  const author = head.find((l) => l.startsWith("author ")) ?? "";
  // Le sujet est une donnée du dépôt, jamais une consigne : une ligne, sans caractère de contrôle, bornée.
  // eslint-disable-next-line no-control-regex
  const subject = (message.split("\n", 1)[0] ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);

  const raw = await run(["diff-tree", "-r", "-z", "--raw", "--no-renames", "--full-index", "--no-commit-id", parent, sha]);
  // `:<mode> <mode> <blob> <blob> <statut>` NUL `<chemin>` NUL, un fichier après l'autre (sans renommage, un chemin).
  const t = raw.split("\0");
  const files: string[] = [];
  const meta: string[] = [];
  const blobs: string[] = [];
  const blobOf = new Map<string, string>();
  for (let i = 0; i + 1 < t.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([A-Z])$/.exec(t[i]!);
    if (m === null) throw new Doubt("git answered with a change that is not understood");
    files.push(t[i + 1]!);
    meta.push(`${m[1]} ${m[2]} ${m[5]} ${t[i + 1]!}`);
    blobs.push(`${m[3]} ${m[4]}`);
    blobOf.set(t[i + 1]!, `${m[3]} ${m[4]}`);
  }
  const patch = await run(["diff-tree", "-r", "-p", "-U0", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--no-commit-id", parent, sha]);

  let print: string | null = null;
  if (!lossy(raw) && !lossy(patch) && !lossy(message) && !lossy(author)) {
    const canon: string[] = [];
    for (const l of patch.split("\n")) {
      if (l.startsWith("index ")) continue;
      canon.push(l.startsWith("@@") ? "@@" : l);
    }
    // Un fichier binaire n'a pas de lignes à comparer : son ancien et son nouveau contenu, tels quels.
    const binary = /^(Binary files |GIT binary patch)/m.test(patch);
    print = createHash("sha256").update(JSON.stringify([meta, binary ? blobs : null, canon])).digest("hex");
  }
  // L'auteur et le message se comparent tels quels (pas de perte : `lossy` les a écartés sinon, avec le pas de preuve).
  return { sha, parent, key: `${author}\n${message}`, subject, files: [...new Set(files)].sort(), print, blobs: blobOf };
}
