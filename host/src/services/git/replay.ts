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
import { mirrorRefreshedAt } from "./mirror-age.ts";
import type { UnprovenReason } from "../../../../shared/src/container-api/merged-proof.ts";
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
  | { kind: "no-object"; onto: string; commits: number }
  // Seulement pour une lecture qui demande l'épreuve (`proof`) : les deux autres valeurs de « fusionnée ? » (`no-object` est la première).
  | { kind: "not-merged"; onto: string; teamAhead: boolean }
  | { kind: "unproven"; onto: string; reason: UnprovenReason; detail: string };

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

// T-220 : « cette branche est-elle fusionnée dans sa base ? », une seule épreuve pour la lecture (`check`) et pour le
// replacement réel, à trois valeurs. Elle remplace le contenu par fichier (`changesInBase`, T-126) et les trois autres
// réponses de l'hôte (`bottomInBase`, `bottomRewritten`, `baseMerged`).
//   - fusionnée : la pointe de la branche est dans la base par ascendance (avec au moins un commit propre, c'est-à-dire
//     au-delà de `builtOn`, la base de départ), ou fusionner la pointe dans la base ne change pas l'arbre de la base
//     (une fusion classique, un squash, un rebase, une pile réécrite : les identifiants des commits n'y comptent pas) ;
//   - non : la base ne contient pas ce changement (la fusion le ferait changer l'arbre de la base) ;
//   - pas prouvé, avec une raison fermée : rien n'a pu être dit (miroir pas à jour, aucun ancêtre commun, épreuve en
//     conflit, branche sans commit propre, base de départ inconnue, borne dépassée, erreur de git). « Pas prouvé » n'est
//     pas « non » : l'appelant ne change rien et réessaie.
// Gardes de l'arbre : base de départ connue et ancêtre de la pointe, au moins un commit propre, arbre de la pointe
// différent de celui de la base de départ (une branche vidée par un agent n'a rien à être fusionnée), et seulement pour
// une base `origin/<b>` (une base `agent/<x>` n'est jamais prouvée par l'arbre : la branche du haut ne l'est pas parce
// que celle du dessous l'est). La branche est celle de l'équipe (ce que forge porte), la base celle du miroir d'origine
// (ce que GitHub a) : une équipe qui porte un correctif pas encore livré a un autre arbre, donc « non ».
// Frontière : lecture seule dans le miroir (`merge-tree --write-tree` n'écrit que des objets, sans réf), sans arbre de
// travail, attributs de l'arbre vide (`GIT_ATTR_SOURCE`), sans filtre ni programme externe. Jamais une preuve venue de
// l'agent : ni message, ni nom de branche, ni compte rendu n'y entrent. Jamais une erreur : un échec de git est « pas prouvé ».
const PROOF_BUDGET_MS = 30_000;
// Un miroir d'origine lu il y a plus longtemps ne dit pas ce que GitHub a : un « non » (ou un conflit) y est « pas prouvé ».
export const MIRROR_FRESH_MS = 30 * 60_000;

export type MergedProof =
  | { kind: "merged"; onto: string; via: "ancestry" | "tree"; commits: number }
  | { kind: "no"; onto: string; teamAhead: boolean }
  | { kind: "unproven"; onto: string; reason: UnprovenReason; detail: string };

class Unproven_ extends Error {
  reason: UnprovenReason;
  constructor(reason: UnprovenReason, detail: string) { super(detail); this.reason = reason; }
}

export async function proveInBase(
  ctx: Context, mirror: string,
  q: { branch: string; tip: string; onto: string; builtOn: string | null; origin?: { mirror: string; ref: string } | null },
): Promise<MergedProof> {
  const unproven = (reason: UnprovenReason, detail: string): MergedProof => ({ kind: "unproven", onto: q.onto, reason, detail });
  if (!isSha(q.tip) || !isSha(q.onto) || (q.builtOn !== null && !isSha(q.builtOn))) return unproven("git-error", "git answered with something that is not a commit id");
  const git = gitIn(ctx, mirror);
  const started = Date.now();
  // Chaque appel : null quand git répond non (code 1, pour `--is-ancestor` et `merge-base`), « pas prouvé » quand il échoue ou dépasse la borne.
  const run = async (what: string, args: string[], extra: Parameters<typeof git>[2] = {}, okCodes: number[] = [0]) => {
    const timeoutMs = Math.min(GIT_MS, PROOF_BUDGET_MS - (Date.now() - started));
    if (timeoutMs <= 0) throw new Unproven_("over-limit", `the proof took longer than its budget (${PROOF_BUDGET_MS / 1000} s)`);
    const r = await git(timeoutMs, args, extra);
    if (r.timedOut || r.tooLarge === true) throw new Unproven_("over-limit", `${what} took longer than its limit`);
    if (!okCodes.includes(r.code)) throw new Unproven_("git-error", `${what}: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r;
  };
  const isAncestor = async (a: string, b: string) => (await run("merge-base --is-ancestor", ["merge-base", "--is-ancestor", a, b], {}, [0, 1])).code === 0;
  try {
    // Les commits propres : ceux de `builtOn` à la pointe. `null` : un `builtOn` inutilisable (absent ou pas un ancêtre).
    const ownCount = async (): Promise<number | null> => {
      if (q.builtOn === null) return null;
      const counted = await git(GIT_MS, ["rev-list", "--count", q.tip, "--not", q.builtOn]);
      return counted.code === 0 && !counted.timedOut && /^\d+$/.test(counted.stdout.trim()) ? Number(counted.stdout.trim()) : null;
    };
    // La pointe est dans la base : fusionnée si elle y a mis quelque chose (sans commit propre, c'est une sous-tâche
    // qui vient d'être donnée : dans le socle sans y avoir été fusionnée). Un `builtOn` inutilisable ne dit pas qu'il
    // n'y a pas de commit propre : l'ascendance seule fait foi (la fusion se reconnaît quoi que dise la fiche).
    if (await isAncestor(q.tip, q.onto)) {
      if (q.builtOn === null) return unproven("no-start-base", "the branch has no record of the base it stands on");
      const own = await ownCount();
      if (own === 0) return unproven("no-own-commit", "the branch has no commit of its own");
      return { kind: "merged", onto: q.onto, via: "ancestry", commits: own ?? 0 };
    }
    // Hors de la base par ascendance : l'arbre ne se prouve que contre `origin/<b>`.
    if (q.origin === undefined || q.origin === null) return { kind: "no", onto: q.onto, teamAhead: false };
    if (q.builtOn === null) return unproven("no-start-base", "the branch has no record of the base it stands on");
    // Une base de départ absente du miroir (git répond 128) ou qui n'est plus dans la branche : inconnue, jamais une erreur.
    const built = await run("merge-base --is-ancestor", ["merge-base", "--is-ancestor", q.builtOn, q.tip], {}, [0, 1, 128]);
    if (built.code !== 0) return unproven("no-start-base", `the branch no longer contains ${q.builtOn.slice(0, 12)}, the base it was built on`);
    const own = await ownCount();
    if (own === null) return unproven("git-error", "the commits of the branch could not be counted");
    if (own === 0) return unproven("no-own-commit", "the branch has no commit of its own");
    const trees = (await run("rev-parse of the trees", ["rev-parse", `${q.tip}^{tree}`, `${q.builtOn}^{tree}`, `${q.onto}^{tree}`])).stdout.trim().split("\n");
    const [tipTree, builtTree, ontoTree] = trees;
    if (trees.length !== 3 || ![tipTree, builtTree, ontoTree].every((t) => t !== undefined && isSha(t))) return unproven("git-error", "git answered with something that is not a tree id");
    if (tipTree === builtTree) return unproven("no-own-commit", "the commits of the branch change nothing");
    const emptyTree = (await run("empty tree", ["hash-object", "-t", "tree", "--stdin"], { input: "" })).stdout.trim();
    if (!isSha(emptyTree)) return unproven("git-error", "git answered with something that is not a tree id");
    // Aucun ancêtre commun : `merge-base` rend 1 sans rien dire (la fusion refuserait des histoires sans lien).
    if ((await run("merge-base", ["merge-base", q.tip, q.onto], {}, [0, 1])).code === 1) return stale(unproven("no-common-ancestor", "the branch and its base share no history"));
    const merged = await run("merge-tree", ["merge-tree", "--write-tree", "--no-messages", q.onto, q.tip], { env: { GIT_ATTR_SOURCE: emptyTree } }, [0, 1]);
    if (merged.code === 1) return stale(unproven("conflict", "merging the branch into its base conflicts"));
    if (merged.stdout.split("\n", 1)[0]!.trim() === ontoTree) return { kind: "merged", onto: q.onto, via: "tree", commits: own };
    return stale({ kind: "no", onto: q.onto, teamAhead: await teamAhead(tipTree!) });
  } catch (e) {
    if (e instanceof Unproven_) return unproven(e.reason, e.message);
    return unproven("git-error", "git failed");
  }

  // Un miroir d'origine lu il y a longtemps : ce que GitHub a n'est pas ce qu'il dit, aucune réponse négative ne vaut.
  function stale(answer: MergedProof): MergedProof {
    if (answer.kind === "merged" || q.origin === undefined || q.origin === null) return answer;
    const at = mirrorRefreshedAt(q.origin.mirror);
    if (at === null || Date.now() - Date.parse(at) <= MIRROR_FRESH_MS) return answer;
    return unproven("mirror-stale", `the origin mirror was last read on ${at}`);
  }
  // Le miroir d'origine porte la branche, avec un autre arbre : l'équipe porte des commits que GitHub n'a pas.
  async function teamAhead(tipTree: string): Promise<boolean> {
    if (q.origin === undefined || q.origin === null) return false;
    try {
      const r = await gitIn(ctx, q.origin.mirror)(GIT_MS, ["rev-parse", "--verify", "--quiet", `refs/heads/${q.branch}^{tree}`]);
      const theirs = r.stdout.trim();
      return r.code === 0 && !r.timedOut && isSha(theirs) && theirs !== tipTree;
    } catch {
      return false;
    }
  }
}

// La même épreuve pour une branche et une base nommées, sans replacer rien : lit la pointe de la branche (miroir de
// l'équipe) et celle de la base, fait entrer les objets de la base dans le miroir de l'équipe (fetch local), puis prouve.
// Pour le replacement d'une pile, qui prouve la branche du bas fusionnée. Jamais une erreur : « pas prouvé ».
export async function proveBranchMerged(ctx: Context, repository: string, branch: string, base: string): Promise<MergedProof> {
  try {
    const tips = await readTips(ctx, repository, branch, base);
    return await proveInBase(ctx, repoTeamMirror(repository), {
      branch, tip: tips.oldTip, onto: tips.onto, builtOn: branchRecord(repository, branch)?.builtOn ?? null, origin: originOf(repository, base),
    });
  } catch (e) {
    if (e instanceof ForgeError) return { kind: "unproven", onto: "", reason: "git-error", detail: e.message };
    throw e;
  }
}

const originOf = (repository: string, base: string) =>
  base.startsWith("origin/") ? { mirror: repoOriginMirror(repository), ref: `refs/heads/${base.slice("origin/".length)}` } : null;

// La pointe de la branche et celle de sa base, lues dans le miroir où chacune vit ; les objets d'une base `origin/<b>`
// entrent dans le miroir de l'équipe (les commits rejoués y auraient sinon un parent absent) par un fetch local, qui
// vérifie chaque objet reçu et ne prend que cette branche. Une base absente ou un git en échec : une ForgeError.
async function readTips(ctx: Context, repository: string, branch: string, base: string): Promise<{ oldTip: string; onto: string }> {
  const team = repoTeamMirror(repository);
  const git = gitIn(ctx, team);
  const must = async (what: string, p: ReturnType<typeof git>) => {
    const r = await p;
    if (r.timedOut) throw new ForgeError(`cannot replace ${branch}: ${what} timed out`);
    if (r.code !== 0) throw new ForgeError(`cannot replace ${branch}: ${what}: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r.stdout;
  };
  const oldTip = (await must("rev-parse", git(GIT_MS, ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`]))).trim();
  let onto: string;
  if (base.startsWith("origin/")) {
    const origin = repoOriginMirror(repository);
    const ref = `refs/heads/${base.slice("origin/".length)}`;
    onto = (await must("rev-parse of the base", gitIn(ctx, origin)(GIT_MS, ["rev-parse", "--verify", `${ref}^{commit}`]))).trim();
    await must(`fetching the base (at most ${FETCH_MS / 1000} s)`, git(FETCH_MS, ["-c", "fetch.fsckObjects=true", "fetch", "--no-tags", "--no-write-fetch-head",
      "--no-recurse-submodules", "--no-auto-gc", origin, ref]));
  } else {
    onto = (await must("rev-parse of the base", git(GIT_MS, ["rev-parse", "--verify", `refs/heads/${base}^{commit}`]))).trim();
  }
  if (!isSha(onto) || !isSha(oldTip)) throw new ForgeError(`cannot replace ${branch}: git answered with something that is not a commit id`);
  await must("the base is in the team mirror", git(GIT_MS, ["cat-file", "-e", `${onto}^{commit}`]));
  return { oldTip, onto };
}

// Replace `branch` (de `repository`) sur la pointe de sa base `base`
// (`origin/<b>` ou `agent/<x>`), sans exécuteur. Les commits propres à la
// branche sont ceux de `builtOn` (la pointe de la base sur laquelle sa fiche dit
// qu'elle était posée) à sa pointe. Une base qui n'est pas dans son miroir, ou
// un git qui échoue autrement que par un conflit, est une ForgeError : rien n'a bougé.
// `dryRun` (T-72) : la même lecture sans rien écrire (ni réf, ni fiche) ; `replaced` y dit « pas dans le socle ».
export async function replayBranch(
  ctx: Context, repository: string, branch: string, base: string, opts: { dryRun?: boolean; proof?: boolean; linked?: boolean } = {},
): Promise<ReplayOutcome> {
  const team = repoTeamMirror(repository);
  const git = gitIn(ctx, team);
  const must = async (what: string, p: ReturnType<typeof git>) => {
    const r = await p;
    if (r.timedOut) throw new ForgeError(`cannot replace ${branch}: ${what} timed out`);
    if (r.code !== 0) throw new ForgeError(`cannot replace ${branch}: ${what}: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r.stdout;
  };

  const { oldTip, onto } = await readTips(ctx, repository, branch, base);

  const record = branchRecord(repository, branch);
  // L'épreuve unique (T-220) : la même réponse en lecture et en replacement réel. Une lecture qui la demande (`proof`) rend
  // ses trois valeurs et ne rejoue rien. Sinon, ce qu'elle dit fusionné est tenu pour fusionné (sans objet, sans rejeu ni
  // mission) ; « non » et « pas prouvé » gardent le rejeu, comme avant.
  const prove = () => proveInBase(ctx, team, { branch, tip: oldTip, onto, builtOn: record?.builtOn ?? null, origin: originOf(repository, base) });
  if (opts.proof === true) {
    const proof = await prove();
    if (proof.kind === "merged") return { kind: "no-object", onto, commits: proof.commits };
    // T-239 : un lien de pull request existe et n'est pas encore lu : l'arbre peut dire « fusionnée », jamais « non » ni « conflit » contre lui.
    if (opts.linked === true && (proof.kind === "no" || (proof.kind === "unproven" && proof.reason === "conflict"))) {
      return { kind: "unproven", onto, reason: "pr-not-read", detail: "the pull request is not read yet by forge sync" };
    }
    if (proof.kind === "no") return { kind: "not-merged", onto, teamAhead: proof.teamAhead };
    return { kind: "unproven", onto, reason: proof.reason, detail: proof.detail };
  }
  // Déjà posée sur la base (un rejeu interrompu entre `update-ref` et la fiche,
  // ou une base qui n'a pas bougé) : rien à rejouer, la fiche est mise à jour.
  if ((await git(GIT_MS, ["merge-base", "--is-ancestor", onto, oldTip])).code === 0) {
    if (record !== null && record.builtOn !== onto && opts.dryRun !== true) setBuiltOn(repository, branch, onto);
    return { kind: "current", onto };
  }
  const proof = await prove();
  if (proof.kind === "merged") return { kind: "no-object", onto, commits: proof.commits };
  // « Non » et « pas prouvé » (dont la branche sans commit propre : une sous-tâche qui vient d'être donnée, que le rejeu dit
  // sans commit à elle) gardent le rejeu, comme avant.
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
