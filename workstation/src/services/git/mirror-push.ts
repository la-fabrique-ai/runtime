// Niveau 2 d'un dépôt (clé matérielle, partie 2) : la machine de l'humain lit GitHub avec l'identifiant de
// `gh`, puis pousse le résultat au miroir d'origine de l'hôte (`forge-host team receive`, par la connexion
// partagée de l'alias). L'hôte ne reçoit que des objets git ; aucun identifiant ne part d'ici.
//   - la lecture : HTTPS, `gh` comme assistant d'identifiants, quel que soit le protocole du clone ; elle ne
//     range ses références que sous refs/forge/mirror/ du clone connu : ni l'arbre de travail, ni une
//     branche ou une étiquette locale, ni la configuration du clone ne bougent ;
//   - la poussée : branches et étiquettes (retraits compris), jamais la branche `agent` ni une `agent/*` (l'hôte les
//     refuse), puis la branche par défaut du dépôt distant.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { REPO_NAME } from "../../../../shared/src/ticket/model.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { openClone, originRefusal } from "./clone.ts";
import { remoteCommand, remoteExec } from "../host/remote.ts";
import type { LaptopHost } from "../host/state.ts";
import { attended, type Interrupts } from "./mirror-wait.ts";

export type Level = 1 | 2 | 3;

// Ce que l'hôte dit d'un dépôt (`forge team repositories`) ; `lfs` et `pushed` sont facultatifs : un hôte qui
// ne les connaît pas est un hôte d'avant le niveau 2.
export type DeclaredRepository = { name: string; repo: string; deployKey: boolean; lfs?: boolean; pushed?: boolean; pushedAt?: string | null };

// Le choix, par dépôt : une clé de déploiement, niveau 1 ; sinon `gh` connecté et un clone de travail connu
// (jamais pour un dépôt avec LFS, que la poussée de git ne porte pas), niveau 2 ;
// sinon niveau 3, à la demande.
export function chooseLevel(
  r: Pick<DeclaredRepository, "deployKey" | "lfs">, env: { ghReady: boolean; clone: boolean },
): Level {
  if (r.deployKey) return 1;
  return env.ghReady && env.clone && r.lfs !== true ? 2 : 3;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Le clone de travail que le projet connaît déjà (`hosts.json`) pour ce dépôt, ou null : un chemin qui n'est
// plus un clone de ce dépôt GitHub ne sert pas. Le dépôt que l'hôte nomme doit être celui du clone : un hôte
// ne fait pas lire, avec l'identifiant de l'humain, un autre dépôt que ceux que l'humain a clonés.
export async function knownClone(ctx: Context, host: LaptopHost, r: DeclaredRepository): Promise<string | null> {
  // Le nom vient de l'hôte : une forme de nom de dépôt, et une clé propre de la table (jamais « constructor »).
  if (!REPO_NAME.test(r.name) || host.clones === undefined || !Object.hasOwn(host.clones, r.name)) return null;
  const path = host.clones[r.name];
  if (typeof path !== "string") return null;
  try {
    const at = await openClone(ctx, path);
    if (at.root !== path) return null;
    if (same(at.ownerRepo, r.repo)) return path;
    // Said, not taken: the mirror is pushed some other way (level 3), and origin stays as it is.
    ctx.err(`${r.name}: ${originRefusal(at, r.repo)}`);
    return null;
  } catch (e) {
    if (e instanceof ForgeError) return null;
    throw e;
  }
}

const NS = "refs/forge/mirror";
const said = (stderr: string, code: number) => printableText(stderr.trim().split("\n").at(-1) ?? "") || `exit code ${code}`;

// The same context, whose commands share one budget: past it, a command is not started and answers as a
// timeout (code 124), and one running is cut at what is left.
export function withinBudget(ctx: Context, budgetMs: number): Context {
  const end = Date.now() + budgetMs;
  const bounded = Object.create(ctx) as Context;
  bounded.exec = async (argv, opts = {}) => {
    const left = end - Date.now();
    if (left <= 0) return { code: 124, stdout: "", stderr: "the time given to push the mirrors is spent\n", timedOut: true };
    return ctx.exec(argv, { ...opts, timeoutMs: Math.min(opts.timeoutMs ?? left, left) });
  };
  return bounded;
}

// Each command of a repository's push is cut after this time: a command that hangs (a stalled connection,
// a host that does not answer) ends as a failure that says so, instead of holding the pass (`forge sync
// --watch`, `forge pilot`, `forge team up`) for ever.
export const COMMAND_TIMEOUT_MS = 5 * 60_000;
// The push itself has longer: a first push of a big repository over a slow link, cut at 5 minutes, would start
// again from zero on each pass and never end.
export const PUSH_TIMEOUT_MS = 30 * 60_000;

// The same context, whose every command is cut after `limitMs` (a shorter limit of the caller stays).
export function eachWithin(ctx: Context, limitMs: number): Context {
  const bounded = Object.create(ctx) as Context;
  bounded.exec = (argv, opts = {}) => ctx.exec(argv, { ...opts, timeoutMs: Math.min(opts.timeoutMs ?? limitMs, limitMs) });
  return bounded;
}

// Why a command failed: the time when it was cut, else the last line of its error.
const why = (r: { stderr: string; code: number; timedOut?: boolean }) =>
  r.timedOut === true ? `timed out (${r.stderr.trim() ? said(r.stderr, r.code) : "the time given to the command is spent"})` : said(r.stderr, r.code);

// A git run in the human's clone never runs a hook of that clone (a hook, a reference-transaction one
// included, is code the clone's owner or a checkout could have planted) nor its file-system monitor.
// It never asks a program for a password either (core.askPass, and so SSH_ASKPASS, are emptied).
const safe = (...args: string[]): string[] => ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.askPass=", ...args];

// `gh` sert l'identifiant à git ; la liste est remise à zéro avant (un assistant du clone ne reçoit rien) ;
// HTTPS seulement ; aucune question au terminal ; aucun hook d'entretien en fond.
const readOptions = (): string[] => [
  "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
  "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "gc.auto=0", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
  // No program asks for a password, and no extra header of the clone's configuration goes to GitHub with `gh`'s token.
  "-c", "core.askPass=", "-c", "http.extraHeader=",
];
const READ_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1", GIT_ASKPASS: "" };

// Le dépôt vient de l'hôte : le texte qui devient une adresse ne sort pas de la forme owner/repo.
const urlOf = (ownerRepo: string): string => {
  validateRepo(ownerRepo);
  return `https://github.com/${ownerRepo}.git`;
};

// Le repli d'avant le niveau 2 : la clé de l'humain par l'agent transmis, un appui (`forge team sync`).
const fallback = (name: string) => `refresh it once with your SSH key instead: forge team sync ${name}`;

// Une lecture qui échoue : la cause quand elle est de celles qui reviennent à chaque passe, et le remède.
// Un clone dont la configuration réécrit https en ssh (`insteadOf`), un `gh` connecté sans accès à ce dépôt ;
// sinon la dernière ligne de git.
async function readFailure(ctx: Context, clone: string, url: string, r: DeclaredRepository, stderr: string, code: number): Promise<string> {
  const prefix = `reading ${printableText(r.repo)} with gh failed`;
  // `--get-url` applique les réécritures de la configuration : une adresse qui n'est plus https est un `insteadOf`.
  const resolved = await ctx.exec(["git", ...readOptions(), "ls-remote", "--get-url", url], { cwd: clone, env: READ_ENV });
  if (resolved.code === 0 && !resolved.stdout.trim().startsWith("https://")) {
    return `${prefix}: the git configuration of ${printableText(clone)} rewrites https://github.com/ to ssh (an insteadOf rule), and this read is HTTPS only; remove that rule ` +
      `(git config --show-origin --get-regexp 'url\\..*\\.insteadof'), or ${fallback(r.name)}`;
  }
  const line = said(stderr, code);
  if (/repository '[^']*' not found|repository not found|returned error: 40[13]|HTTP 40[13]|authentication failed|could not read (username|password)|denied to /i.test(stderr)) {
    return `${prefix}: ${line}; the account gh is logged in with cannot read this repository: run gh auth login with an account that can ` +
      `(gh auth status shows the current one), or ${fallback(r.name)}`;
  }
  return `${prefix}: ${line}`;
}

// La branche par défaut du dépôt distant ; "" pour un dépôt sans commit.
async function defaultBranch(ctx: Context, clone: string, url: string): Promise<{ branch: string } | { error: string }> {
  const r = await ctx.exec(["git", ...readOptions(), "ls-remote", "--symref", url, "HEAD"], { cwd: clone, env: READ_ENV });
  if (r.code !== 0) return { error: why(r) };
  const m = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(r.stdout);
  return { branch: m?.[1] ?? "" };
}

// Rafraîchit le miroir de l'hôte d'un dépôt de niveau 2 ; null quand c'est fait, sinon pourquoi pas.
// A wait is told (what, since when) and one Ctrl-C skips the repository (mirror-wait.ts): it is then said late.
export async function pushRepository(
  outer: Context, host: LaptopHost, r: DeclaredRepository, clone: string, wait: { interrupts?: Interrupts; afterMs?: number } = {},
): Promise<string | null> {
  const watched = attended(outer, r.name, wait.interrupts, wait.afterMs);
  try {
    const result = await pushOne(watched.ctx, host, r, clone);
    const waited = watched.waited();
    return watched.skipped() ? `skipped by you while waiting for ${waited ?? "a command"}; the next pass starts it again` : result;
  } finally {
    watched.stop();
  }
}

async function pushOne(outer: Context, host: LaptopHost, r: DeclaredRepository, clone: string): Promise<string | null> {
  const ctx = eachWithin(outer, COMMAND_TIMEOUT_MS);
  const pushCtx = eachWithin(outer, PUSH_TIMEOUT_MS);
  const url = urlOf(r.repo);
  // Le miroir vide et la note de l'hôte (une fois : « kept » ensuite).
  const init = await remoteExec(ctx, host, ["forge-host", "team", "receive", "init", r.name]);
  if (init.code !== 0) return why(init);

  const fetched = await ctx.exec(["git", ...readOptions(), "fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--prune", "--no-write-fetch-head", url,
    `+refs/heads/*:${NS}/heads/*`, `+refs/tags/*:${NS}/tags/*`], { cwd: clone, env: READ_ENV });
  if (fetched.timedOut === true) return `reading ${printableText(r.repo)} with gh failed: ${why(fetched)}`;
  if (fetched.code !== 0) return readFailure(ctx, clone, url, r, fetched.stderr, fetched.code);

  // Les branches des agents sont à l'hôte (son miroir d'équipe) : elles ne sont jamais poussées. Une branche
  // nommée exactement `agent` a le même sort que `agent/*` : l'hôte la refuse aussi.
  const agent = await ctx.exec(safe("for-each-ref", "--format=%(refname)", `${NS}/heads/agent`), { cwd: clone });
  if (agent.code !== 0) return why(agent);
  for (const ref of agent.stdout.split("\n").filter((l) => l === `${NS}/heads/agent` || l.startsWith(`${NS}/heads/agent/`))) {
    await ctx.exec(safe("update-ref", "-d", ref), { cwd: clone });
  }

  const head = await defaultBranch(ctx, clone, url);
  if ("error" in head) return readFailure(ctx, clone, url, r, head.error, 1);

  // La poussée : par l'alias de l'hôte, donc sa connexion partagée, sans agent ; `--receive-pack` lance la
  // commande de l'hôte (git y ajoute un chemin, qu'elle ignore). Forcée : le miroir suit GitHub.
  // An `insteadOf` rule of the clone's configuration would send what was read with the human's credential to
  // another address: the push goes only where the host's alias says.
  const target = `ssh://${host.name}/${r.name}`;
  const resolved = await ctx.exec(safe("ls-remote", "--get-url", target), { cwd: clone });
  if (resolved.code !== 0) return why(resolved);
  // `ls-remote --get-url` applies `insteadOf` only; `git push <url>` applies `pushInsteadOf` as well.
  // `-z` gives `<key>\n<value>\0`: a space in the key (the base address of the rule) or in the value cannot shift the split.
  const pushRules = await ctx.exec(safe("config", "-z", "--get-regexp", "^url\\..*\\.pushinsteadof$"), { cwd: clone });
  const pushRewritten = pushRules.code === 0 && pushRules.stdout.split("\0").some((record) => {
    const newline = record.indexOf("\n");
    return newline !== -1 && target.startsWith(record.slice(newline + 1));
  });
  if (resolved.stdout.trim() !== target || pushRewritten) {
    return `pushing to ${host.name} failed: the git configuration of ${printableText(clone)} rewrites ${printableText(target)} (an insteadOf rule); ` +
      `remove that rule (git config --show-origin --get-regexp 'url\\..*\\.insteadof'), or ${fallback(r.name)}`;
  }
  const pushed = await pushCtx.exec([...safe("push"), "--quiet", "--prune", "--force", "--no-verify", "--no-recurse-submodules",
    `--receive-pack=${remoteCommand(["forge-host", "team", "receive", "pack", r.name])}`, target,
    `${NS}/heads/*:refs/heads/*`, `${NS}/tags/*:refs/tags/*`],
  { cwd: clone, env: { GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ForwardAgent=no", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "" } });
  if (pushed.code !== 0) {
    if (pushed.timedOut === true) return `pushing to ${host.name} failed: ${why(pushed)}`;
    // Un clone superficiel n'a pas les objets d'un historique entier : l'hôte refuse la mise à jour.
    const shallow = await ctx.exec(safe("rev-parse", "--is-shallow-repository"), { cwd: clone });
    if (shallow.code === 0 && shallow.stdout.trim() === "true") {
      return `pushing to ${host.name} failed: the clone ${printableText(clone)} is shallow, so its history cannot be pushed; run git -C ${printableText(clone)} fetch --unshallow, ` +
        `or ${fallback(r.name)} (git said: ${said(pushed.stderr, pushed.code)})`;
    }
    return `pushing to ${host.name} failed: ${said(pushed.stderr, pushed.code)}`;
  }

  const def = await remoteExec(ctx, host, ["forge-host", "team", "receive", "default", r.name], head.branch);
  if (def.code !== 0) return why(def);
  return null;
}

// Un dépôt que l'hôte note poussé par cette machine, et qui n'a plus de voie 2 (`gh` déconnecté, clone perdu) :
// la note tombe, l'hôte le relit lui-même (clé de déploiement) ou à la demande.
export async function endPushed(ctx: Context, host: LaptopHost, name: string): Promise<string | null> {
  const r = await remoteExec(eachWithin(ctx, COMMAND_TIMEOUT_MS), host, ["forge-host", "team", "receive", "end", name]);
  return r.code === 0 ? null : why(r);
}
