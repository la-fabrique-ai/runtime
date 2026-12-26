// Rejouer une branche sans conflit, par un programme, sans mission ni exécuteur
// (la-fabrique-ai/runtime, ticket T-42). Constat de sécurité :
// docs/superpowers/specs/2026-12-16-replay-without-agent-security.md.
//
// Où et sur quoi : sur l'hôte, dans le miroir des agents d'un dépôt (un dépôt
// nu que forge remplit et que les containers montent en lecture seule), jamais
// dans un clone ni un arbre de travail. Aucun fichier d'un dépôt n'est extrait :
// `merge-tree` fait la fusion sur les objets, `commit-tree` écrit le commit.
// Aucun crochet, filtre ou pilote de fusion ne peut tourner : la configuration
// globale et système de l'hôte est coupée, celle du miroir est celle de forge
// (l'agent n'y écrit pas), et rien ici n'extrait un fichier.
//
// Ce que le programme ne fait jamais : résoudre un conflit, changer ce que fait
// une sous-tâche, signer. Quand un commit ne se rejoue pas tel quel, il rend
// `needs-agent` avec la raison, et la branche reste intacte.
//
// Atomique : les objets nouveaux s'écrivent d'abord, sans réf (un échec n'en
// laisse que des objets sans réf) ; la branche ne bouge que par un seul
// `update-ref` avec l'ancienne valeur attendue : à l'ancien état, ou replacée en entier.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { branchRecord, setBuiltOn } from "./branch-records.ts";
import { HOST_GIT_CWD } from "./mirror.ts";
import { repoOriginMirror, repoTeamMirror } from "../project/project.ts";

const GIT_MS = 20_000;
// Le fetch de la base tourne dans la section exclusive de l'hôte (missions.ts), où
// `assign` et `done` attendent : il y tient 30 s au plus. Avec le budget du rejeu
// (60 s) et les git courts (GIT_MS chacun), la section dure en pratique moins que
// le délai du client de l'orchestrateur (120 s) ; ce n'est pas une garantie
// stricte (le budget du rejeu ne se lit qu'entre deux commits). Sortir le fetch de la section l'aurait fait lire une base qui
// peut bouger avant le rejeu ; un fetch trop lent échoue, et le tour suivant réessaie.
const FETCH_MS = 30_000;
// Une branche plus longue, ou un rejeu plus long, va à un agent.
export const REPLAY_MAX_COMMITS = 100;
const REPLAY_BUDGET_MS = 60_000;
const SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
export const isSha = (s: string) => SHA.test(s) || SHA256.test(s);
// La ligne d'identité d'un commit : `Nom <adresse> <secondes> <fuseau>`.
const IDENT = /^([^<>\n]*) <([^<>\n]*)> (\d{1,12}) ([+-]\d{4})$/;

export type ReplayReason =
  | "no-base-record" | "base-not-ancestor" | "too-many-commits" | "too-slow" | "merge-commit" | "conflict"
  | "empty-commit" | "odd-commit" | "branch-moved";

export type ReplayOutcome =
  | { kind: "current"; onto: string }
  | { kind: "replaced"; onto: string; oldTip: string; tip: string; commits: number }
  | { kind: "needs-agent"; reason: ReplayReason; detail: string }
  | { kind: "no-object"; onto: string; commits: number };

const needs = (reason: ReplayReason, detail: string): ReplayOutcome => ({ kind: "needs-agent", reason, detail });

// Chaque appel de git : miroir nommé, aucune config de l'hôte, aucun crochet,
// aucune question, rien d'hérité qui redirige git (GIT_DIR, GIT_EXEC_PATH…).
const UNSET = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_EXEC_PATH", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_NAMESPACE", "GIT_SSH_COMMAND",
  "GIT_EXTERNAL_DIFF", "GIT_REPLACE_REF_BASE"]
// GIT_ATTR_SOURCE n'est pas ici : `unsetEnv` s'applique après `env`, et la fusion le fixe elle-même.
const SAFE_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_NO_REPLACE_OBJECTS: "1" };
const CONFIG = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "core.fsmonitor=false"];

export function gitIn(ctx: Context, mirror: string) {
  return (timeoutMs: number, args: string[], extra: { input?: string; env?: Record<string, string>; maxOutputBytes?: number; inputFile?: string; stdoutFile?: string } = {}) =>
    ctx.exec(["git", `--git-dir=${mirror}`, ...CONFIG, ...args], {
      // `unsetEnv` s'applique après `env` : un appelant qui pose lui-même les objets en lecture seule d'un autre miroir
      // (`changesInBase`) les garde.
      cwd: HOST_GIT_CWD, timeoutMs, env: { ...SAFE_ENV, ...extra.env },
      unsetEnv: extra.env?.GIT_ALTERNATE_OBJECT_DIRECTORIES === undefined ? UNSET : UNSET.filter((v) => v !== "GIT_ALTERNATE_OBJECT_DIRECTORIES"),
      ...(extra.input === undefined ? {} : { input: extra.input }),
      ...(extra.maxOutputBytes === undefined ? {} : { maxOutputBytes: extra.maxOutputBytes }),
      ...(extra.inputFile === undefined ? {} : { inputFile: extra.inputFile }),
      ...(extra.stdoutFile === undefined ? {} : { stdoutFile: extra.stdoutFile }),
    });
}

// Un commit lu : ses parents, son arbre, son auteur, son committer, son message
// exact. null : un commit que le programme ne rejoue pas tel quel.
export type Commit = { tree: string; parents: string[]; author: RegExpExecArray; committer: RegExpExecArray; message: string };

export function parseCommit(text: string): Commit | "encoding" | null {
  const cut = text.indexOf("\n\n");
  if (cut < 0) return null;
  const head = text.slice(0, cut).split("\n");
  const message = text.slice(cut + 2);
  if (message.includes("�") || message.includes("\0")) return "encoding";
  let tree = "";
  const parents: string[] = [];
  let author: RegExpExecArray | null = null;
  let committer: RegExpExecArray | null = null;
  // `gpgsig` (la signature que `forge ship` a posée, et que l'alignement a fait entrer dans la branche de
  // l'équipe) et ses lignes de suite (une espace en tête) : le commit rejoué est de toute façon non signé (la
  // signature ne couvrirait plus rien : autre parent, autre arbre) et `forge ship` le re-signe. Seul cet en-tête
  // s'écarte : tout autre en-tête inconnu va toujours à un agent.
  let inSignature = false;
  for (const line of head) {
    if (inSignature && line.startsWith(" ")) continue;
    inSignature = false;
    if (line.startsWith("gpgsig ") || line.startsWith("gpgsig-sha256 ")) inSignature = true;
    else if (line.startsWith("tree ")) tree = line.slice(5);
    else if (line.startsWith("parent ")) parents.push(line.slice(7));
    else if (line.startsWith("author ") && author === null) author = IDENT.exec(line.slice(7));
    else if (line.startsWith("committer ") && committer === null) committer = IDENT.exec(line.slice(10));
    else if (line.startsWith("encoding ")) return "encoding";
    // Tout autre en-tête (mergetag, ligne de suite hors signature…) se perdrait au rejeu : un agent.
    else if (!line.startsWith("author ") && !line.startsWith("committer ")) return null;
  }
  if (!isSha(tree) || author === null || committer === null || parents.some((p) => !isSha(p))) return null;
  return { tree, parents, author, committer, message };
}

// La voie « chaque commit a son pareil » (T-126) : une pile fusionnée une pull request après l'autre est réécrite
// par GitHub, les commits de la base ne sont plus ceux du miroir (l'ascendance échoue) et un commit retouché
// plus haut dans la même pile entre en conflit avec sa propre suite (le rejeu échoue). Chaque commit propre de la
// branche (`builtOn` à sa pointe) doit avoir, dans ce que la base a reçu depuis que la branche en est partie
// (du meilleur ancêtre commun à la pointe de la base), un commit au même identifiant de changement
// (`git patch-id --verbatim` : au caractère près, espaces compris, binaires compris). Un seul commit sans pareil, un
// commit propre vide ou de fusion, aucun commit propre, un historique ou un temps au-delà des bornes : faux, et la
// suite (le rejeu) décide. Jamais une erreur : un échec de git est « pas prouvé ».
// Frontière : en lecture seule dans le miroir (aucune réf, aucun objet écrit), sans arbre de travail, sans
// attributs des arbres comparés (`GIT_ATTR_SOURCE` = arbre vide : un `-diff` ou un pilote posé par un agent ne
// change pas le texte du changement), sans filtre ni programme externe (`--no-ext-diff --no-textconv`).
// Jamais une preuve venue de l'agent : ni message, ni nom de branche, ni compte rendu n'y entrent.
export const EQUIVALENT_BASE_MAX_COMMITS = 1000;
const EQUIVALENT_BUDGET_MS = 30_000;
const PATCHES_MAX_BYTES = 32 * 1024 * 1024;

export async function changesInBase(
  ctx: Context, mirror: string,
  q: { tip: string; onto: string; builtOn: string | null; alternates?: string[] },
): Promise<{ proved: boolean; commits: number }> {
  const no = { proved: false, commits: 0 };
  if (!isSha(q.tip) || !isSha(q.onto) || (q.builtOn !== null && !isSha(q.builtOn))) return no;
  const git = gitIn(ctx, mirror);
  const started = Date.now();
  const left = () => Math.min(GIT_MS, EQUIVALENT_BUDGET_MS - (Date.now() - started));
  const alt: Record<string, string> = q.alternates === undefined || q.alternates.length === 0 ? {} : { GIT_ALTERNATE_OBJECT_DIRECTORIES: q.alternates.join(":") };
  const run = async (args: string[], extra: Parameters<typeof git>[2] = {}) => {
    const timeoutMs = left();
    if (timeoutMs <= 0) return null;
    const r = await git(timeoutMs, args, { ...extra, env: { ...alt, ...extra.env } });
    return r.timedOut || r.code !== 0 || r.tooLarge === true ? null : r;
  };
  try {
    const empty = await run(["hash-object", "-t", "tree", "--stdin"], { input: "" });
    const emptyTree = empty?.stdout.trim() ?? "";
    if (!isSha(emptyTree)) return no;
    const env = { GIT_ATTR_SOURCE: emptyTree };
    // Où la branche est partie de la base : le meilleur ancêtre commun (absent : rien ne se prouve).
    const fork = await run(["merge-base", q.tip, q.onto]);
    const forkAt = fork?.stdout.trim() ?? "";
    if (!isSha(forkAt)) return no;
    // Les commits propres : ceux de `builtOn` à la pointe (sans `builtOn`, tous ceux que la base n'a pas).
    let own: string[];
    if (q.builtOn !== null) {
      if ((await run(["merge-base", "--is-ancestor", q.builtOn, q.tip])) === null) return no;
      own = ["--not", q.builtOn];
    } else own = ["--not", q.onto];
    const ownRange = [q.tip, ...own];
    const listed = await run(["rev-list", `--max-count=${REPLAY_MAX_COMMITS + 1}`, ...ownRange]);
    const ownCommits = listed?.stdout.split("\n").filter((l) => l !== "") ?? [];
    if (ownCommits.length === 0 || ownCommits.length > REPLAY_MAX_COMMITS || !ownCommits.every(isSha)) return no;
    const merges = await run(["rev-list", "--merges", "--max-count=1", ...ownRange]);
    if (merges === null || merges.stdout.trim() !== "") return no;
    const received = await run(["rev-list", `--max-count=${EQUIVALENT_BASE_MAX_COMMITS + 1}`, q.onto, "--not", forkAt]);
    const receivedCount = received?.stdout.split("\n").filter((l) => l !== "").length ?? 0;
    if (received === null || receivedCount > EQUIVALENT_BASE_MAX_COMMITS) return no;
    // Ce que chaque commit fait à chaque chemin : « mode avant, mode après, blob avant, blob après, état, chemin ».
    // Un `patch-id` ne regarde pas où le changement s'applique : le même bloc ajouté à deux endroits d'un fichier
    // donne le même. Les blobs avant et après le disent.
    const touches = async (range: string[]): Promise<Map<string, Set<string>> | null> => {
      const log = await run(["log", "--raw", "--no-abbrev", "--no-renames", "--no-merges", "--no-color", "--no-ext-diff", "--no-textconv",
        "--format=commit %H", ...range], { env, maxOutputBytes: PATCHES_MAX_BYTES });
      if (log === null) return null;
      const byCommit = new Map<string, Set<string>>();
      let current: Set<string> | null = null;
      for (const line of log.stdout.split("\n")) {
        if (line.startsWith("commit ")) {
          const sha = line.slice(7);
          if (!isSha(sha)) return null;
          current = new Set();
          byCommit.set(sha, current);
        } else if (line.startsWith(":") && current !== null) current.add(line);
      }
      return byCommit;
    };
    const mine = await touches(ownRange);
    if (mine === null) return no;
    const theirs = await touches([q.onto, "--not", forkAt]);
    if (theirs === null) return no;
    const there = new Set<string>();
    for (const lines of theirs.values()) for (const l of lines) there.add(l);
    // Un commit propre sans chemin touché (vide) n'a pas de pareil : pas prouvé. Chaque chemin touché doit être
    // touché de même (mêmes blobs avant et après) par un commit que la base a reçu.
    return ownCommits.every((c) => { const t = mine.get(c); return t !== undefined && t.size > 0 && [...t].every((l) => there.has(l)); })
      ? { proved: true, commits: ownCommits.length } : no;
  } catch {
    return no;
  }
}

// T-190 : « le contenu de la branche est dans la base », prouvé par l'arbre, quels que soient les identifiants des
// commits. La fusion de la pointe dans la base ne change rien à l'arbre de la base. Une pile rejouée (copies des
// commits) puis fusionnée avec les commits d'origine, ou écrasée en un seul, n'a ni les mêmes identifiants ni les
// mêmes changements commit par commit : seul l'arbre le dit. Gardes : la branche a au moins un commit propre
// (`builtOn` à la pointe) et son arbre diffère de celui de `builtOn` (une branche vide, ou dont les commits ne
// changent rien, n'a rien à être fusionnée). Sans `builtOn`, rien ne se prouve. Jamais une erreur : un échec de git,
// un conflit ou une histoire sans ancêtre commun est « pas prouvé ». Frontière de `changesInBase` : lecture seule
// (`merge-tree --write-tree` n'écrit que des objets, sans réf), sans arbre de travail, attributs de l'arbre vide.
export async function treeInBase(
  ctx: Context, mirror: string, q: { tip: string; onto: string; builtOn: string | null },
): Promise<boolean> {
  if (!isSha(q.tip) || !isSha(q.onto) || q.builtOn === null || !isSha(q.builtOn)) return false;
  const git = gitIn(ctx, mirror);
  const run = async (args: string[], extra: Parameters<typeof git>[2] = {}) => {
    const r = await git(GIT_MS, args, extra);
    return r.timedOut || r.code !== 0 || r.tooLarge === true ? null : r;
  };
  try {
    if ((await run(["merge-base", "--is-ancestor", q.builtOn, q.tip])) === null) return false;
    const counted = await run(["rev-list", "--count", q.tip, "--not", q.builtOn]);
    if (counted === null || !/^[1-9]\d*$/.test(counted.stdout.trim())) return false;
    const trees = await run(["rev-parse", `${q.tip}^{tree}`, `${q.builtOn}^{tree}`, `${q.onto}^{tree}`]);
    const [tipTree, builtTree, ontoTree] = trees?.stdout.trim().split("\n") ?? [];
    if (![tipTree, builtTree, ontoTree].every((t) => t !== undefined && isSha(t)) || tipTree === builtTree) return false;
    const empty = await run(["hash-object", "-t", "tree", "--stdin"], { input: "" });
    const emptyTree = empty?.stdout.trim() ?? "";
    if (!isSha(emptyTree)) return false;
    const merged = await run(["merge-tree", "--write-tree", "--no-messages", q.onto, q.tip], { env: { GIT_ATTR_SOURCE: emptyTree } });
    return merged !== null && merged.stdout.split("\n", 1)[0]!.trim() === ontoTree;
  } catch {
    return false;
  }
}

// Replace `branch` (de `repository`) sur la pointe de sa base `base`
// (`origin/<b>` ou `agent/<x>`), sans exécuteur. Les commits propres à la
// branche sont ceux de `builtOn` (la pointe de la base sur laquelle sa fiche dit
// qu'elle était posée) à sa pointe. Une base qui n'est pas dans son miroir, ou
// un git qui échoue autrement que par un conflit, est une ForgeError : rien n'a bougé.
// `dryRun` (T-72) : la même lecture sans rien écrire (ni réf, ni fiche) ; `replaced` y dit « pas dans le socle ».
export async function replayBranch(
  ctx: Context, repository: string, branch: string, base: string, opts: { dryRun?: boolean } = {},
): Promise<ReplayOutcome> {
  const team = repoTeamMirror(repository);
  const git = gitIn(ctx, team);
  const must = async (what: string, p: ReturnType<typeof git>) => {
    const r = await p;
    if (r.timedOut) throw new ForgeError(`cannot replace ${branch}: ${what} timed out`);
    if (r.code !== 0) throw new ForgeError(`cannot replace ${branch}: ${what}: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r.stdout;
  };

  const oldTip = (await must("rev-parse", git(GIT_MS, ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`]))).trim();
  // La pointe de la base, lue dans le miroir où elle vit.
  let onto: string;
  if (base.startsWith("origin/")) {
    const origin = repoOriginMirror(repository);
    const ref = `refs/heads/${base.slice("origin/".length)}`;
    onto = (await must("rev-parse of the base", gitIn(ctx, origin)(GIT_MS, ["rev-parse", "--verify", `${ref}^{commit}`]))).trim();
    // Les objets de la base entrent dans le miroir des agents (les commits
    // rejoués y auraient sinon un parent absent) : par un fetch local, qui
    // vérifie chaque objet reçu et ne prend que cette branche.
    await must(`fetching the base (at most ${FETCH_MS / 1000} s)`, git(FETCH_MS, ["-c", "fetch.fsckObjects=true", "fetch", "--no-tags", "--no-write-fetch-head",
      "--no-recurse-submodules", "--no-auto-gc", origin, ref]));
  } else {
    onto = (await must("rev-parse of the base", git(GIT_MS, ["rev-parse", "--verify", `refs/heads/${base}^{commit}`]))).trim();
  }
  if (!isSha(onto) || !isSha(oldTip)) throw new ForgeError(`cannot replace ${branch}: git answered with something that is not a commit id`);
  await must("the base is in the team mirror", git(GIT_MS, ["cat-file", "-e", `${onto}^{commit}`]));

  const record = branchRecord(repository, branch);
  // Déjà posée sur la base (un rejeu interrompu entre `update-ref` et la fiche,
  // ou une base qui n'a pas bougé) : rien à rejouer, la fiche est mise à jour.
  if ((await git(GIT_MS, ["merge-base", "--is-ancestor", onto, oldTip])).code === 0) {
    if (record !== null && record.builtOn !== onto && opts.dryRun !== true) setBuiltOn(repository, branch, onto);
    return { kind: "current", onto };
  }
  // Une fusion se reconnaît par l'ascendance : la pointe de la branche est dans sa base, il n'y a rien à
  // replacer ni à rendre à un agent (une fusion par écrasement, qui n'a pas ce lien, passe par le rejeu
  // ci-dessous, où chaque commit devenu vide tombe). `commits: 0` : rien n'a été compté.
  // Une branche sans commit propre (une sous-tâche qui vient d'être donnée : sa pointe est l'ancienne pointe
  // de la base) est dans le socle sans y avoir été fusionnée : la preuve demande au moins un commit au-delà de
  // `builtOn`. Sans fiche, ou sans `builtOn`, rien ne le prouve : la suite décide.
  if (record !== null && record.builtOn !== null && (await git(GIT_MS, ["merge-base", "--is-ancestor", oldTip, onto])).code === 0) {
    // Un `builtOn` inutilisable (un objet absent du miroir après un gc ou un force-push) ne peut pas dire que la
    // branche n'a pas de commit propre : jamais une erreur, et l'ascendance seule (la fusion se reconnaît
    // quoi que dise la fiche) fait foi.
    const counted = await git(GIT_MS, ["rev-list", "--count", oldTip, "--not", record.builtOn]);
    const usable = counted.code === 0 && !counted.timedOut;
    if (!usable || counted.stdout.trim() !== "0") return { kind: "no-object", onto, commits: 0 };
  }
  // Une fusion que GitHub a réécrite (T-126) : chaque commit propre a son pareil dans ce que la base a reçu.
  // Sans objet comme la fusion par écrasement ci-dessous, mais sans rejouer rien : la branche ne bouge pas.
  // Seulement pour une base `origin/<b>` : sur une base `agent/<x>`, la preuve par pareil pourrait rendre une sous-tâche du haut sans objet à tort.
  const equivalent = base.startsWith("origin/") ? await changesInBase(ctx, team, { tip: oldTip, onto, builtOn: record?.builtOn ?? null }) : null;
  if (equivalent?.proved === true) return { kind: "no-object", onto, commits: equivalent.commits };
  // T-190 : la lecture seule (`check`) reconnaît aussi une branche dont la fusion ne change rien à l'arbre de la base.
  // Le vrai replacement n'y change rien : il rejoue comme avant (rien ne l'a demandé).
  if (opts.dryRun === true && base.startsWith("origin/") && await treeInBase(ctx, team, { tip: oldTip, onto, builtOn: record?.builtOn ?? null })) {
    return { kind: "no-object", onto, commits: 0 };
  }
  // Demandé ici, pas avant : une branche déjà sur son socle ne rejoue rien et n'interroge pas git là-dessus.
  // Constat (git 2.53) : `merge-tree` d'un dépôt nu ne lit pas le `.gitattributes`
  // des arbres fusionnés. Une autre version de git pourrait le lire ; un
  // `merge=union` posé par un agent résoudrait alors un conflit en silence. La
  // source d'attributs est donc fixée à l'arbre vide (git ≥ 2.40 ; ignorée avant).
  const emptyTree = (await must("empty tree", git(GIT_MS, ["hash-object", "-t", "tree", "--stdin"], { input: "" }))).trim();
  if (!isSha(emptyTree)) throw new ForgeError(`cannot replace ${branch}: git answered with something that is not a tree id`);
  const mergeEnv = { GIT_ATTR_SOURCE: emptyTree };

  const upstream = record?.builtOn ?? null;
  if (upstream === null) return needs("no-base-record", `${branch} has no record of the base it stands on`);
  if ((await git(GIT_MS, ["merge-base", "--is-ancestor", upstream, oldTip])).code !== 0) {
    return needs("base-not-ancestor", `${branch} no longer contains ${upstream.slice(0, 12)}, the base it was built on`);
  }

  const listed = (await must("rev-list", git(GIT_MS, ["rev-list", "--reverse", "--topo-order", "--parents",
    // `onto` aussi : un commit que la base a déjà (la fusion de la branche d'en dessous, un commit de cette
    // branche que la base porte sous le même identifiant) ne se rejoue pas, il ne peut donc pas entrer en conflit avec lui-même.
    `--max-count=${REPLAY_MAX_COMMITS + 1}`, oldTip, "--not", upstream, onto]))).split("\n").filter((l) => l !== "");
  if (listed.length === 0) return needs("odd-commit", `${branch} has no commit of its own`);
  if (listed.length > REPLAY_MAX_COMMITS) return needs("too-many-commits", `${branch} has more than ${REPLAY_MAX_COMMITS} commits of its own`);

  const started = Date.now();
  let parent = onto;
  // Les commits du début devenus vides : tant qu'aucun commit n'a été refait, `parent` est `onto`.
  let emptied = 0;
  for (const line of listed) {
    if (Date.now() - started > REPLAY_BUDGET_MS) return needs("too-slow", "the replay took longer than its budget");
    const [sha, ...parents] = line.split(" ");
    if (!isSha(sha!)) throw new ForgeError(`cannot replace ${branch}: git answered with something that is not a commit id`);
    if (parents.length !== 1) return needs("merge-commit", `${sha!.slice(0, 12)} is not a commit with one parent`);
    const commit = parseCommit(await must(`reading ${sha!.slice(0, 12)}`, git(GIT_MS, ["cat-file", "commit", sha!])));
    if (commit === null) return needs("odd-commit", `${sha!.slice(0, 12)} has a header that is not replayed as it is`);
    if (commit === "encoding") return needs("odd-commit", `${sha!.slice(0, 12)} has a message that is not plain UTF-8`);

    // La fusion à trois voies de ce commit sur le nouveau parent, la base étant
    // son parent d'origine : ce que `git rebase` fait, sans arbre de travail.
    const merged = await git(GIT_MS, ["merge-tree", "--write-tree", "--no-messages", `--merge-base=${parents[0]!}`, parent, sha!], { env: mergeEnv });
    if (merged.timedOut) throw new ForgeError(`cannot replace ${branch}: merge-tree timed out`);
    if (merged.code === 1) return needs("conflict", `${sha!.slice(0, 12)} conflicts with ${parent.slice(0, 12)}`);
    if (merged.code !== 0) throw new ForgeError(`cannot replace ${branch}: merge-tree: ${merged.stderr.trim().split("\n")[0] || `exit code ${merged.code}`}`);
    const tree = merged.stdout.split("\n", 1)[0]!.trim();
    if (!isSha(tree)) throw new ForgeError(`cannot replace ${branch}: merge-tree answered with something that is not a tree id`);
    const parentTree = (await must("rev-parse tree", git(GIT_MS, ["rev-parse", `${parent}^{tree}`]))).trim();
    // Un commit devenu vide (ce qu'il change y est déjà) : un rebase le
    // lâcherait. Si tous le sont (T-48), la branche n'a plus rien à livrer : la
    // sous-tâche est sans objet, sans agent. Un seul vide parmi d'autres change
    // la sous-tâche : un agent le juge.
    if (tree === parentTree) {
      if (parent === onto) {
        emptied++;
        continue;
      }
      return needs("empty-commit", `${sha!.slice(0, 12)} changes nothing on ${parent.slice(0, 12)}`);
    }
    if (emptied > 0) return needs("empty-commit", `${emptied} commit${emptied === 1 ? "" : "s"} before ${sha!.slice(0, 12)} change nothing on ${onto.slice(0, 12)}`);

    // Mêmes auteur (date comprise), committer (identité) et message, octet pour
    // octet ; jamais signé. L'identité va dans l'environnement, jamais dans une option.
    const [, an, ae, at, az] = commit.author;
    const [, cn, ce] = commit.committer;
    parent = (await must("commit-tree", git(GIT_MS, ["commit-tree", tree, "-p", parent, "-F", "-"], {
      input: commit.message,
      env: {
        GIT_AUTHOR_NAME: an!, GIT_AUTHOR_EMAIL: ae!,
        // `@` : sans lui, git lit un nombre court (avant 1973) comme une date écrite.
        GIT_AUTHOR_DATE: `@${at} ${az}`,
        GIT_COMMITTER_NAME: cn!, GIT_COMMITTER_EMAIL: ce!,
      },
    }))).trim();
    if (!isSha(parent)) throw new ForgeError(`cannot replace ${branch}: commit-tree answered with something that is not a commit id`);
  }

  if (emptied === listed.length) return { kind: "no-object", onto, commits: emptied };
  // Une lecture (T-72, le geste « ce ticket est fusionné ») : la branche n'est pas dans le socle, rien ne bouge.
  if (opts.dryRun === true) return { kind: "replaced", onto, oldTip, tip: parent, commits: listed.length };

  // Le seul geste qui change quelque chose : la réf avance si, et seulement si,
  // elle est encore à `oldTip` (un `done` qui l'a copiée entre-temps l'emporte).
  const moved = await git(GIT_MS, ["update-ref", `refs/heads/${branch}`, parent, oldTip]);
  if (moved.timedOut) throw new ForgeError(`cannot replace ${branch}: update-ref timed out`);
  if (moved.code !== 0) return needs("branch-moved", `${branch} changed while it was being replayed`);
  if (record !== null) setBuiltOn(repository, branch, onto);
  return { kind: "replaced", onto, oldTip, tip: parent, commits: listed.length };
}
