// La vérification de CI (T-127.2) : lancer la commande du réglage `ci` d'un dépôt sur le sommet d'une branche, dans un
// exécuteur libre, sans agent, et en établir le résultat (vert, rouge, non vérifié) sur le code de sortie.
//
// Le véhicule est un appel de l'hôte dans un exécuteur libre, pas un genre de mission : une mission suppose une session
// d'agent, une consigne et un retour par `forge-team done`, rien de ce qu'il faut ici. Deux verbes du contrôle seul :
//   * `ci-run {to, repository, branch}` : lance (sans attendre) ; rend l'état (`running`, ou `done` si le résultat est gardé) ;
//   * `ci-result {repository, branch}` : lecture seule de l'état.
// La commande ne vient que du réglage du projet (`project.repositories.<dépôt>.ci`), jamais de la requête. Elle tourne
// sous l'utilisateur de l'agent dans l'exécuteur, jamais sur l'hôte.
//
// Le résultat se range sur l'hôte (`ci-results.json` du dossier de données de l'API, à l'utilisateur forge), jamais dans
// un fichier qu'un exécuteur écrit ; il est clé par (dépôt, commit, réglage) : un autre commit, une autre commande ou un
// autre temps ne reprennent pas un résultat. Le résultat d'une base est un résultat comme un autre : il reste tant que la
// base garde son commit.
//
// Un exécuteur qui lance la commande porte la marque `user.forge.ci` (jusqu'à `until`) : `assign` le refuse alors, un
// `ci-run` aussi. La marque d'un hôte tombé s'éteint d'elle-même à son échéance.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../shared/src/system/context.ts";
import type { Context } from "../../../shared/src/system/context.ts";
import { cleanCiOutput, cleanCiOutputWithFailures, parseCiResult, type CiOutcome, type CiReason, type CiResult, type CiState } from "../../../shared/src/container-api/ci.ts";
import { cloneDir, type ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { shellQuote } from "../../../shared/src/safe-text/shell.ts";
import { apiDataDir } from "../services/config/paths.ts";
import { HOST_GIT_CWD } from "../services/git/mirror.ts";
import { configSet, configUnset, execAsAgent, listInstancesOrFail, waitAgent } from "../services/incus/incus.ts";
import { ensureRunning } from "../services/incus/session.ts";
import { projectMembers, repoOriginMirror, repoTeamMirror } from "../services/project/project.ts";
import { missingMessage, vmFit } from "../services/project/team-memory.ts";
import { pauseMarked } from "./pause-marks.ts";
import { RESTART_KEY } from "../services/incus/containers.ts";
import { prepareRefusal } from "../services/project/prepare-state.ts";
import { withMissionLock } from "./mission-lock.ts";
import { bounded, clearStaleLocks, CloneFault, exclusive, gitIn, INCUS_MS, MISSION_KEY, readHeld, VM_START_MS, type ApiDeps } from "./missions.ts";

export const CI_KEY = "user.forge.ci";
// Le dossier de la branche vérifiée dans l'exécuteur : à côté des clones, jamais dans un clone (l'arbre d'un clone n'est pas touché).
export const CI_DIR = "/workspace/.forge-ci";
// L'écart que l'hôte laisse à `timeout` (qui tue l'arbre de la commande) avant de couper lui-même.
const KILL_GRACE_S = 20;
const FAILURES_BYTES = 12000; // ce que le filtre d'échecs rend au plus à l'hôte, avant son nettoyage
const HOST_SLACK_S = 60;
// Ce que la préparation (git, arbre de travail) ajoute au temps de la commande dans la marque d'un exécuteur.
const PREPARE_S = 300;
const GIT_MS = 20_000;
const FETCH_MS = 60_000;
const RESULTS_KEPT = 300;
const ATTEMPTS = 2;

// Les verbes, tels que parseMissionRequest les rend.
export type CiRunRequest = { op: "ci-run"; to: string; repository: string; branch: string };
export type CiResultRequest = { op: "ci-result"; repository: string; branch: string };

// ------------------------------------------------------------------ le réglage et le commit

function settingOf(p: ProjectConfig, repository: string) {
  const r = p.repositories[repository];
  if (r === undefined) throw new ForgeError(`repository ${repository} is not declared in the project`);
  if (r.ci === undefined) throw new ForgeError(`repository ${repository} has no ci setting: forge project sets one`);
  return r.ci;
}

// La branche à vérifier : `agent/<sous-tâche>` (le miroir d'équipe) ou `origin/<branche>` (la base, le miroir d'origine).
async function tipOf(ctx: Context, repository: string, branch: string): Promise<string> {
  const fromOrigin = branch.startsWith("origin/");
  const mirror = fromOrigin ? repoOriginMirror(repository) : repoTeamMirror(repository);
  const ref = `refs/heads/${fromOrigin ? branch.slice("origin/".length) : branch}`;
  const r = await ctx.exec(["git", `--git-dir=${mirror}`, "rev-parse", "--verify", "--quiet", ref], { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: GIT_MS });
  if (r.timedOut) throw new ForgeError(`git rev-parse in ${mirror} timed out after ${GIT_MS / 1000} s`);
  const tip = r.stdout.trim();
  if (r.code !== 0 || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(tip)) {
    throw new ForgeError(`${branch} is not in the ${fromOrigin ? "origin" : "team"} mirror of ${repository}`);
  }
  return tip;
}

const keyOf = (repository: string, tip: string, command: string, timeoutSeconds: number): string =>
  `${repository}@${tip}@${createHash("sha256").update(`${command}\0${timeoutSeconds}`).digest("hex").slice(0, 16)}`;

// ------------------------------------------------------------------ les résultats gardés

type Stored = CiResult & { key: string };
const resultsPath = (): string => join(apiDataDir(), "ci-results.json");

// Un fichier absent ou abîmé ne rend rien : la vérification repasse, elle ne se croit jamais verte.
function readResults(path = resultsPath()): Stored[] {
  if (!existsSync(path)) return [];
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    const list = (data as { version?: unknown; results?: unknown })?.results;
    if (!Array.isArray(list)) return [];
    return list.flatMap((r: unknown) => {
      const { key, ...rest } = (r ?? {}) as Record<string, unknown>;
      const result = parseCiResult(rest);
      return typeof key === "string" && result !== null ? [{ ...result, key }] : [];
    });
  } catch {
    return [];
  }
}

function storeResult(r: Stored, path = resultsPath()): void {
  const all = [...readResults(path).filter((x) => x.key !== r.key), r].slice(-RESULTS_KEPT);
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const tmp = join(dir, `.ci-results-${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify({ version: 1, results: all })}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Les vérifications en cours dans ce processus, par clé.
const running = new Map<string, Promise<void>>();
// Pour les tests : résout quand plus aucune vérification ne tourne.
export async function ciIdle(): Promise<void> {
  while (running.size > 0) await Promise.all([...running.values()]);
}

function stateOf(key: string): CiState {
  const kept = readResults().find((r) => r.key === key);
  if (kept !== undefined) { const { key: _k, ...result } = kept; return { state: "done", result }; }
  return running.has(key) ? { state: "running" } : { state: "none" };
}

// ------------------------------------------------------------------ les verbes

export async function ciResult(d: ApiDeps, p: ProjectConfig, req: CiResultRequest): Promise<CiState> {
  const ci = settingOf(p, req.repository);
  const tip = await tipOf(d.ctx, req.repository, req.branch);
  return stateOf(keyOf(req.repository, tip, ci.command, ci.timeoutSeconds));
}

// T-142 : le réglage `ci` d'un dépôt déclaré, tel que l'humain l'a écrit (la commande et son temps), ou null sans réglage.
// Lecture seule : la mission d'un développeur le nomme.
export function ciSetting(p: ProjectConfig, req: { repository: string }): { command: string; timeoutSeconds: number } | null {
  const r = p.repositories[req.repository];
  if (r === undefined) throw new ForgeError(`repository ${req.repository} is not declared in the project`);
  return r.ci === undefined ? null : { command: r.ci.command, timeoutSeconds: r.ci.timeoutSeconds };
}

// La marque d'un exécuteur qui lance la commande, vivante tant que `until` n'est pas passé.
export function ciBusy(value: string | undefined, nowMs: number): { repository: string; branch: string } | null {
  if (value === undefined || value.trim() === "") return null;
  try {
    const m = JSON.parse(value) as { repository?: unknown; branch?: unknown; until?: unknown };
    return typeof m.until === "number" && m.until > nowMs && typeof m.repository === "string" && typeof m.branch === "string"
      ? { repository: m.repository, branch: m.branch } : null;
  } catch {
    return null;
  }
}

export async function ciRun(d: ApiDeps, p: ProjectConfig, req: CiRunRequest): Promise<CiState> {
  const ci = settingOf(p, req.repository);
  if (!projectMembers(p).some((m) => m.kind === "executor" && m.name === req.to)) throw new ForgeError(`${req.to} is not an executor of this project`);
  const tip = await tipOf(d.ctx, req.repository, req.branch);
  const key = keyOf(req.repository, tip, ci.command, ci.timeoutSeconds);
  const known = stateOf(key);
  if (known.state !== "none") return known;
  const mark = (until: number) => JSON.stringify({ repository: req.repository, branch: req.branch, until });
  const lifetimeMs = (ci.timeoutSeconds + PREPARE_S) * 1000;
  // Choisir l'exécuteur et le marquer se fait sous le verrou des missions : un `assign` ne le voit pas libre entre-temps.
  await exclusive(() => withMissionLock(async () => {
    const instances = await listInstancesOrFail(bounded(d.ctx), { timeoutMs: INCUS_MS });
    const target = instances.find((i) => i.name === req.to);
    if (target === undefined) throw new ForgeError(`${req.to} does not exist: converge the project first`);
    if (pauseMarked(target.config)) throw new ForgeError(`${req.to} is paused: forge team resume ${req.to} first`);
    const mine = readHeld(target.config[MISSION_KEY]);
    if (mine === "unreadable") throw new ForgeError(`${req.to} has an unreadable mission key: release it first`);
    if (mine !== null) throw new ForgeError(`${req.to} holds ${mine.subtask}: a CI check needs a free executor`);
    if (target.config[RESTART_KEY] !== undefined) throw new ForgeError(`${req.to} waits for a restart: the host restarts it when it is free`);
    const unprepared = prepareRefusal(req.to, target.config);
    if (unprepared !== null) throw new ForgeError(unprepared);
    const busy = ciBusy(target.config[CI_KEY], Date.now());
    if (busy !== null) throw new ForgeError(`${req.to} already runs a CI check (${busy.branch}): one at a time`);
    if (target.type === "virtual-machine" && target.status === "Stopped") {
      const fit = await vmFit(d.ctx, d.cfg, instances, req.to, (e) => e.inPlace, d.hostMemory);
      if (!fit.fits) throw new ForgeError(`${req.to} is stopped and ${missingMessage(req.to, "start", fit)}: free memory, then retry`);
    }
    const set = await configSet(bounded(d.ctx), req.to, CI_KEY, mark(Date.now() + lifetimeMs), { timeoutMs: INCUS_MS });
    if (set.code !== 0) throw new ForgeError(`${req.to}: could not record the CI check: ${set.stderr.trim() || `exit code ${set.code}`}`);
  }, { target: req.to }));
  const job = runJob(d, req, ci, tip, key, lifetimeMs).catch((e) => {
    d.ctx.err(`forge api: ci-run ${req.branch}: ${e instanceof Error ? e.message : String(e)}`);
  }).finally(() => { running.delete(key); });
  running.set(key, job);
  return { state: "running" };
}

// ------------------------------------------------------------------ la vérification

type Attempt =
  | { kind: "ran"; code: number; seconds: number; output: string; failures?: string }
  | { kind: "timeout"; seconds: number; output: string; failures?: string }
  | { kind: "breakdown"; why: string };

async function runJob(d: ApiDeps, req: CiRunRequest, ci: { command: string; timeoutSeconds: number }, tip: string, key: string, lifetimeMs: number): Promise<void> {
  const ctx = bounded(d.ctx);
  let last: Attempt = { kind: "breakdown", why: "no attempt" };
  try {
    for (let n = 1; n <= ATTEMPTS; n++) {
      if (n > 1) await configSet(ctx, req.to, CI_KEY, JSON.stringify({ repository: req.repository, branch: req.branch, until: Date.now() + lifetimeMs }), { timeoutMs: INCUS_MS }).catch(() => {});
      last = await attempt(d, ctx, req, ci, tip).catch((e): Attempt => ({ kind: "breakdown", why: e instanceof Error ? e.message : String(e) }));
      if (last.kind !== "breakdown") break;
      d.ctx.err(`forge api: ci-run ${req.branch} in ${req.to}: attempt ${n} broke down: ${last.why}`);
    }
  } finally {
    await configUnset(ctx, req.to, CI_KEY, { timeoutMs: INCUS_MS }).catch(() => {});
  }
  const outcome: CiOutcome = last.kind === "timeout" || last.kind === "breakdown" ? "unverified" : last.code === 0 ? "green" : "red";
  const reason: CiReason | null = last.kind === "ran" ? null : last.kind;
  const output = last.kind === "breakdown" ? cleanCiOutput(last.why, d.secrets, 600) : outcome === "green" ? "" : cleanCiOutputWithFailures(last.output, last.failures ?? "", d.secrets);
  storeResult({
    key, repository: req.repository, branch: req.branch, tip, outcome, reason,
    exitCode: last.kind === "ran" ? last.code : null, output, seconds: last.kind === "breakdown" ? 0 : last.seconds, finishedAt: d.now().toISOString(),
  });
}

// Lancée dans bash, sous l'utilisateur de l'agent ; chaque valeur est un argument, jamais du texte de script. `timeout`
// tue l'arbre de la commande ; la sortie entière va dans un fichier de l'exécuteur (retiré à la sortie), d'où l'on tire
// les lignes des tests en échec (le rapport du lanceur de tests de Node : une ligne `✖` par test, et le bloc
// `✖ failing tests:` avec les messages) puis la fin, bornée par `tail`. Un échec très haut dans une longue sortie
// n'est ainsi pas perdu avant le nettoyage de l'hôte. La dernière ligne, au nonce de cette tentative, dit le code et la
// durée : sans elle (incus, `su` ou bash ont failli), il n'y a pas de résultat.
const FAIL_FILTER = `/^[ \t]*✖ failing tests:/ { blk = 1; n = 0; print; next }
blk && /^test at / { n = 0; print; next }
blk && /^$/ { next }
blk && /^[ \t]/ { if (n++ < 8) print; next }
blk && /^[ \t]*✖/ { print; next }
blk { blk = 0 }
/^[ \t]*✖/ { print }`;
export const WRAPPER = `cd "$1" || exit 97
f=$(mktemp) || exit 98
trap 'rm -f "$f"' EXIT
timeout -k ${KILL_GRACE_S} "$2" sh -c "$3" </dev/null >"$f" 2>&1
rc=$?
printf '\n%s-failures\n' "$5"
awk ${shellQuote(FAIL_FILTER)} "$f" | head -c ${FAILURES_BYTES}
printf '\n%s-tail\n' "$5"
tail -c "$4" "$f"
printf '\n%s %s %s\n' "$5" "$rc" "$SECONDS"
exit "$rc"`;

async function attempt(d: ApiDeps, ctx: Context, req: CiRunRequest, ci: { command: string; timeoutSeconds: number }, tip: string): Promise<Attempt> {
  const { to, repository, branch } = req;
  const target = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to);
  if (target === undefined) return { kind: "breakdown", why: `${to} does not exist` };
  await ensureRunning(ctx, to, { timeoutMs: INCUS_MS });
  if (target.type === "virtual-machine") await waitAgent(ctx, to, { timeoutMs: d.vmStartMs ?? VM_START_MS, delayMs: 2000 });
  try {
    await clearStaleLocks(ctx, to, repository);
    const git = gitIn(ctx, to, repository);
    const remote = branch.startsWith("origin/") ? "origin" : "team";
    const fetched = await git(FETCH_MS, "fetch", remote);
    if (fetched.code !== 0) return { kind: "breakdown", why: `git fetch ${remote} failed: ${fetched.stderr.trim().slice(0, 300)}` };
    const name = branch.startsWith("origin/") ? branch.slice("origin/".length) : branch;
    const seen = await git(GIT_MS, "rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${name}`);
    if (seen.code !== 0 || seen.stdout.trim() !== tip) return { kind: "breakdown", why: `${branch} in the executor's clone is not at ${tip.slice(0, 12)}` };
    const dir = `${CI_DIR}/${repository}`;
    await git(GIT_MS, "worktree", "prune");
    await execAsAgent(ctx, to, `rm -rf ${shellQuote(dir)} && mkdir -p ${shellQuote(CI_DIR)}`, { timeoutMs: 60_000 });
    const tree = await git(FETCH_MS, "worktree", "add", "--detach", "--force", dir, tip);
    if (tree.code !== 0) return { kind: "breakdown", why: `git worktree add failed: ${tree.stderr.trim().slice(0, 300)}` };
    const nonce = `forge-ci-${randomBytes(12).toString("hex")}`;
    const script = `bash -c ${shellQuote(WRAPPER)} _ ${[dir, String(ci.timeoutSeconds), ci.command, "20000", nonce].map(shellQuote).join(" ")}`;
    const r = await execAsAgent(ctx, to, script, { timeoutMs: (ci.timeoutSeconds + KILL_GRACE_S + HOST_SLACK_S) * 1000 });
    if (r.timedOut) return { kind: "timeout", seconds: ci.timeoutSeconds, output: r.stdout };
    return readOutcome(r.stdout, nonce, ci.timeoutSeconds, r.code);
  } catch (e) {
    if (e instanceof CloneFault) return { kind: "breakdown", why: e.message };
    throw e;
  } finally {
    // L'arbre de travail est retiré dans tous les cas, au mieux : le suivant le refait de toute façon.
    await execAsAgent(ctx, to, `rm -rf ${shellQuote(`${CI_DIR}/${repository}`)}; git -C ${shellQuote(cloneDir(repository))} worktree prune`, { timeoutMs: 60_000 }).catch(() => {});
  }
}

// Le résultat d'après la dernière ligne du nonce, qui s'accorde avec le code de l'appel ; sans elle, une panne. 124 (temps) et 137 (tué par `timeout -k`) valent
// « temps dépassé » seulement quand la durée mesurée atteint le temps : une commande qui rend 124 d'elle-même est rouge.
export function readOutcome(stdout: string, nonce: string, timeoutSeconds: number, execCode: number): Attempt {
  const lines = stdout.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = new RegExp(`^${nonce} (\\d{1,3}) (\\d{1,9})$`).exec(lines[i]!);
    if (m === null) continue;
    const code = Number(m[1]);
    // Le code que rend l'appel est celui du script (`exit "$rc"`) : une ligne qu'un code de la branche aurait écrite après
    // avoir tué le script (le nonce se lit dans la table des processus) ne s'accorde pas avec lui, et n'est pas un résultat.
    if (code !== execCode) return { kind: "breakdown", why: "the executor's exit code does not match the line the script wrote" };
    const seconds = Number(m[2]);
    let output = lines.slice(0, i).join("\n");
    let failures: string | undefined;
    // Le script écrit d'abord les lignes d'échec, puis la fin de la sortie, chacune après sa ligne au nonce.
    const f = lines.indexOf(`${nonce}-failures`);
    const t = lines.indexOf(`${nonce}-tail`);
    if (f >= 0 && t > f && t < i) {
      failures = lines.slice(f + 1, t).join("\n");
      output = lines.slice(t + 1, i).join("\n");
    }
    if (code === 97) return { kind: "breakdown", why: "the branch's work folder is missing in the executor" };
    if ((code === 124 || code === 137) && seconds >= timeoutSeconds - 1) return { kind: "timeout", seconds, output, failures };
    return { kind: "ran", code, seconds, output, failures };
  }
  return { kind: "breakdown", why: "the executor gave no exit code for the command (the call failed or was cut)" };
}
