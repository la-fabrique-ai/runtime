// Les noms et les miroirs d'un projet (forge à tickets) : un container de
// contrôle, N exécuteurs, et par dépôt deux miroirs nus sur l'hôte (l'origine,
// copie de GitHub, et celui des branches des agents).
import type { RunDeps } from "./preview-run.ts";
import { hostPath } from "../config/host-paths.ts";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { ensureBareTeamMirror, ensureEmptyMirror, ensureMirror, fetchMirrorLfs, refreshMirror } from "../git/mirror.ts";
import { isPushed } from "./pushed.ts";
import { requireHostLfs } from "./provision-parts.ts";
import type { Warning } from "../../../../shared/src/workstation-api/envelope.ts";
import { mirrorPath, mirrorsDir } from "../config/paths.ts";
import { EMPTY_REPO, knownBase, learnBase } from "../git/repo-base.ts";
import type { ProjectConfig, ProjectMember } from "../../../../shared/src/config/project-config.ts";
// ProjectMember vit avec la config du projet (shared) : team status le décrit à la machine de dev.
export type { ProjectMember };
import { validateContainerName } from "../../../../shared/src/safe-text/validate.ts";
import type { HeldMission } from "../../../../shared/src/container-api/missions.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";

export const CONTROL = "agent-control";
// Le conteneur de l'orchestrateur (T-75) : sans agent, sans jeton Claude, sans clone. Il n'est pas
// un membre du projet (ni un exécuteur ni le contrôle) : le contrôle le réclame, converge le tient.
export const ORCHESTRATOR = "agent-orchestrator";

export function executorName(n: number): string {
  const name = `agent-executor-${n}`;
  validateContainerName(name);
  return name;
}


// Le contrôle d'abord, puis les exécuteurs de 1 à count.
export function projectMembers(p: ProjectConfig): ProjectMember[] {
  const members: ProjectMember[] = [{ name: CONTROL, kind: "control", index: null }];
  for (let n = 1; n <= p.executors.count; n++) members.push({ name: executorName(n), kind: "executor", index: n });
  return members;
}

// Le membre du projet de ce nom ; refusé quand la config n'a pas de projet ou
// ne le déclare pas (forge-proxy, un container d'un autre usage).
export function projectMemberNamed(p: ProjectConfig | null, name: string): ProjectMember {
  const all = p === null ? [] : projectMembers(p);
  const found = all.find((m) => m.name === name);
  if (!found) throw new ForgeError(`${name} is not a container of the project (declared: ${all.map((m) => m.name).join(", ") || "none"})`);
  return found;
}

export const repoOriginMirror = (name: string) => mirrorPath(`repo-${name}`);
export const repoTeamMirror = (name: string) => join(mirrorsDir(), `repo-${name}.agents.git`);

// Pour chaque dépôt : le miroir d'origine (cloné depuis GitHub par l'agent SSH
// transmis, avec les objets LFS quand `lfs`) puis le miroir des agents. Git ne
// tourne que sur les miroirs, jamais dans un clone.
export async function ensureRepoMirrors(ctx: Context, p: ProjectConfig): Promise<void> {
  for (const [name, { repo, lfs, deployKey }] of Object.entries(p.repositories)) {
    const origin = repoOriginMirror(name);
    // Niveau 2 : l'hôte ne lit rien. Il crée le miroir vide (l'origine qu'il y attend) et la machine de
    // l'humain le remplit : aucun appui, aucune connexion à GitHub, aucun agent transmis.
    if (isPushed(p, name)) {
      await ensureEmptyMirror(ctx, origin, repo);
      if ((await knownBase(ctx, p, name, origin)) === null) ctx.err(`WARNING: ${EMPTY_REPO(name, repo)}`);
      await ensureBareTeamMirror(ctx, repoTeamMirror(name));
      continue;
    }
    // Avec une clé de déploiement, elle seule (décision 51), dès la création.
    const key = deployKey === null ? undefined : hostPath(deployKey);
    await ensureMirror(ctx, origin, repo, undefined, key);
    // La branche par défaut, lue chez le distant seulement quand aucune n'est
    // retenue ou que celle retenue a quitté le miroir (relecture de la PR 226 :
    // aucune touche de clé matérielle par dépôt à chaque converge) ; un dépôt
    // sans commit est dit, et les autres convergent (première installation, §6.1).
    if ((await learnBase(ctx, p, name, repo, origin, { key })) === null) {
      ctx.err(`WARNING: ${EMPTY_REPO(name, repo)}`);
      await ensureBareTeamMirror(ctx, repoTeamMirror(name));
      continue;
    }
    if (lfs) {
      const r = await fetchMirrorLfs(ctx, origin, repo, undefined, key);
      if (r.code !== 0) throw new ForgeError(`fetch LFS objects of ${repo} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
    }
    await ensureBareTeamMirror(ctx, repoTeamMirror(name));
  }
}

// Rafraîchit le miroir d'origine d'un dépôt déclaré (et ses objets LFS) ; un
// échec dit comment faire passer l'agent SSH. `forge pilot` l'appelle aussi.
// `warn` : chaque avertissement et son code (forge rpc les met dans ses données) ;
// sur stderr par défaut.
export async function refreshOriginMirror(
  ctx: Context, p: ProjectConfig, repo: string, warn: (w: Warning) => void = (w) => ctx.err(`WARNING: ${w.message}`),
): Promise<void> {
  const { repo: ownerRepo, lfs, deployKey } = p.repositories[repo];
  // Niveau 2 : la machine de l'humain pousse ce miroir ; l'hôte n'en tente rien.
  if (isPushed(p, repo)) return;
  // Avec une clé de déploiement, elle seule (décision 51) ; sinon l'agent transmis.
  const key = deployKey === null ? undefined : hostPath(deployKey);
  // Avant tout fetch : sans le paquet, l'étape LFS échouerait sur un message de git.
  if (lfs) await requireHostLfs(ctx);
  const hint = `Did your SSH agent reach the host? Run forge team sync ${repo} from your machine: it forwards the agent.`;
  const r = await refreshMirror(ctx, repoOriginMirror(repo), ownerRepo, undefined, key);
  if (r.code !== 0) throw new ForgeError(`refreshing the mirror of ${ownerRepo} failed: ${r.stderr.trim() || `exit code ${r.code}`}\n${hint}`);
  // learnBase n'écrit qu'un avertissement : la branche par défaut non lue.
  const baseCtx: Context = { ...ctx, err: (line: string) => (line.startsWith("WARNING: ")
    ? warn({ code: "pilot-mirror-base", message: line.slice("WARNING: ".length) }) : ctx.err(line)) };
  if ((await learnBase(baseCtx, p, repo, ownerRepo, repoOriginMirror(repo), { key })) === null) {
    warn({ code: "pilot-mirror-empty", message: EMPTY_REPO(repo, ownerRepo) });
    return;
  }
  if (lfs) {
    const l = await fetchMirrorLfs(ctx, repoOriginMirror(repo), ownerRepo, undefined, key);
    if (l.code !== 0) throw new ForgeError(`fetching the LFS objects of ${ownerRepo} failed: ${l.stderr.trim() || `exit code ${l.code}`}\n${hint}`);
    if (l.warning) warn({ code: "pilot-mirror-lfs", message: l.warning });
  }
}

// ---------------------------------------------------------------- forge team (hôte)
// Son usage et ses options, lus par chaque verbe (commands/team/), et ce que plusieurs verbes partagent.
export const TEAM_USAGE = `Usage: forge team converge
       forge team status [--json] [--quick]
       forge team sync <repository>
       forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>]   (the instruction is read from stdin)
       forge team release <executor>
       forge team pause <executor>   (waits until it rests, then stops it; nothing is lost)
       forge team resume <executor>   (starts it again, its agent back in its conversation)
       forge team remove <executor> [--force]   (an executor left after executors.count went down; --force: no question)
       forge team for-repo <owner/repo> | task-base <repository> | upload-pack <repository>   (read by forge fetch and forge ship)
       forge team merge-ticket <ticket> [confirm]   (the human's "this ticket is merged": checks every branch in the repository, says what it undoes, and only with confirm does it)
       forge team chain-ticket <ticket> on|off [confirm]   (the human's "chain" option: starts from the ticket it waits for as soon as its QA passes; without confirm it only says what it would change)
       forge team pass-ticket <ticket> on|off [confirm]   (the human's "pass now": the ticket goes before every rank of the queue; without confirm it only says which mission it would stop, or that it waits)
       forge team pause-ticket <ticket> | resume-ticket <ticket>   (the human's pause of a whole ticket, and its resumption; not the pause of an executor)
       forge team accept-ticket <ticket> [<verdict> confirm]   (the human's "accept despite the QA's refusal" on a ticket held for them: without confirm it reads the verdict and its defects; with the verdict read and confirm it accepts)
       forge team relaunch-ticket <ticket>   (the human's "relaunch with an instruction" on a ticket held after three refusals of the QA; the instruction on stdin)
       forge team ticket <ticket> | shipped <ticket> | shipped-tips | peer-comments <ticket>
         (read by forge fetch, forge ship and forge comments; shipped, shipped-tips and peer-comments read JSON on stdin)
       forge team briefs-push <set> <seen> | briefs-versions <set> | briefs-send <set> | briefs-sent <set> | briefs-list | briefs-changed <change> | briefs-remove <set>
       forge team pr-states <ticket>   (called by forge sync: merged sub-tasks, and their merge commits, as JSON on stdin)
       forge team pr-closed <ticket>   (called by forge sync, ship and cancel: what the workstation did with the pull requests to close, as JSON on stdin)
       forge team receive init|pack|default|end <repository>   (a repository your machine pushes to: pack is what git push --receive-pack runs, default reads a branch name on stdin)
       forge team repositories   (called by forge sync and forge fetch: one JSON line)
       forge team preview start|stop   (the project's preview container: built if needed, reset to its clean state and started; or stopped)
       forge team preview run <ticket> [--ports <c>=<m>,…]   (the launch list run in it, on the commit, until Ctrl-C)
       forge team preview pipe <port>   (one connection to a port the running preview forwards, on stdin and stdout)
       forge team apply install|restart…   (called by forge project: applies a change of the VMs' settings now, to the executors that hold no mission)
       forge team prepare-push | prepare-read [<path>] | prepare-remove   (called by forge project: the project's preparation script; prepare-push reads its archive on stdin)
       forge team project-read | project-write | project-waits | repo-check <repository>…   (called by forge project; project-write and project-waits read the project on stdin)
       forge team studio-write   (called by forge connect studio: the bridge and its token as JSON on stdin)
       forge team relay-key [check]   (called by forge project app-key: the GitHub App's key on stdin, into the relay container; check says whether one is there)
       forge team relay-ready   (called by forge project app-check: {"repository":"<owner>/<name>"} on stdin; says whether the repository is ready for contributor mode, one JSON line)
       forge team contributor   (called by forge project contributor / app-remove: {"action":"on"|"off","repository":"<name>"} or {"action":"remove"} on stdin; one JSON line)
       forge team studio-sync   (called by forge start: a pass of the Studio bridge now; one JSON line)
         (called by forge briefs: an archive on stdin or stdout, never a path on a command line)`;

// `hostMemory` : la RAM de l'hôte, en octets ; les tests la fixent.
export type TeamOptions = {
  json?: boolean; quick?: boolean; repository?: string; base?: string; stdin?: () => Promise<string>; hostMemory?: number;
  // team preview run : la base du projet plutôt qu'un ticket, et les ports du Mac.
  ports?: string;
  // team converge : annonce ses trois phases par des lignes d'un format fixe (shared/src/steps/steps-file.ts), pour le poste qui le suit.
  announceSteps?: boolean;
  // Les tests remplacent les processus suivis et la fin du terminal.
  run?: RunDeps;
  // Le chemin de /dev/kvm, que les tests fixent.
  kvm?: string;
  // forge team remove : sans question (le oui est déjà donné, par forge team remove sur la machine de l'humain).
  force?: boolean;
  // Les octets d'une archive de briefs, lus sur stdin ou écrits sur stdout ; les tests les fixent.
  stdinBytes?: () => Promise<Buffer>; stdoutBytes?: (b: Buffer) => void;
};

export function requireRepository(p: ProjectConfig, name: string | undefined): string {
  if (name === undefined || !Object.hasOwn(p.repositories, name)) {
    throw new ForgeError(`${name === undefined ? "a repository name is required" : `${name} is not a repository of the project`} ` +
      `(declared: ${Object.keys(p.repositories).join(", ")}).\n${TEAM_USAGE}`);
  }
  return name;
}

export function missionLabel(m: ProjectMember, held: HeldMission | null | "unreadable"): string {
  if (m.kind === "control") return "-";
  if (held === "unreadable") return "unreadable";
  if (held === null) return "free";
  // Une mission dev se lit comme avant ; une autre dit son genre (une QA, son
  // ticket ; un correctif, la sous-tâche dont il prend la branche).
  if (held.kind === "qa") return `qa ${held.ticket} (${held.repository})`;
  if (held.kind === "recheck") return `recheck ${held.ticket} (${held.repository})`;
  if (held.kind === "dev" && held.branch !== `agent/${held.subtask}`) {
    return `fix ${held.subtask} of ${held.branch.replace(/^agent\//, "")} (${held.repository})`;
  }
  return `${held.kind === "rebase" ? "rebase " : ""}${held.subtask} (${held.repository})`;
}

export function printTable(ctx: Context, rows: string[][], head = ["NAME", "KIND", "STATUS", "MISSION"]): void {
  const table = rows.map((r) => r.map(printableText));
  const widths = columnWidths([head, ...table]);
  ctx.out(formatRow(head, widths));
  for (const row of table) ctx.out(formatRow(row, widths));
}
