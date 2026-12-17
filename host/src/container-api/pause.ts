// forge team pause | resume <exécuteur> : la main de l'humain pour rendre la
// mémoire d'un exécuteur à l'hôte sans rien détruire (spec
// docs/superpowers/specs/2026-12-14-host-preview-design.md, §6.1).
//
// La pause attend le repos de l'exécuteur, jamais pendant qu'il travaille :
// libre, ou sa mission finie, ou (Claude Code) sa session `idle`, son tour fini.
// Elle arrête alors le container, sans le supprimer ni libérer la mission : le
// disque garde le clone, ses fichiers non commités, la mission et la
// conversation. La reprise le redémarre et relance l'agent sur sa conversation
// (`claude --resume <id>`, l'id que l'hôte avait choisi à l'assign).
//
// Pendant l'attente, l'exécuteur est marqué (`user.forge.drain`) : l'API ne lui
// confie plus rien. Chaque décision se prend sous le verrou des missions, comme
// assign et release : l'orchestrateur ne peut pas lui confier une mission entre
// le regard et l'arrêt.
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError, inTime, mustSucceed } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import type { ForgeConfig } from "../services/config/config.ts";
import { cloneDir } from "../../../shared/src/config/project-config.ts";
import { configSet, configUnset, instanceCall, listInstancesOrFail, SERVICE_STOP_MS, waitAgent } from "../services/incus/incus.ts";
import { ensureRunning } from "../services/incus/session.ts";
import { sessionState, startSession } from "../services/sessions/hc-session.ts";
import { readAgentSettings, resolveProfile, roleOfMission } from "../services/project/agents.ts";
import { requireAgentCredential } from "../services/project/provision-parts.ts";
import { missingMessage, vmFit } from "../services/project/team-memory.ts";
import type { Journal } from "./journal.ts";
import { withMissionLock } from "./mission-lock.ts";
import { asHuman, INCUS_MS, MISSION_KEY, readHeld, readSessionMarks, requireHumanTarget, SESSIONS_KEY, STATUS_MS, VM_START_MS } from "./missions.ts";
import { DRAIN_KEY, PAUSED_KEY, readPaused } from "./pause-marks.ts";

// Le regard sur l'exécuteur, toutes les quelques secondes.
export const PAUSE_POLL_MS = 5_000;

// Ce que l'agent lit en premier à la reprise : un texte fixe, jamais un texte d'agent.
export const RESUME_NOTICE =
  "Forge t'a mis en pause (ton container était arrêté pour rendre sa mémoire à l'hôte) et te reprend maintenant. " +
  "Ta mission, ton clone et tes fichiers sont tels que tu les as laissés : reprends là où tu t'étais arrêté.";

// `hostMemory` : la RAM de l'hôte contre laquelle la reprise est vérifiée ; les tests la fixent.
export type PauseOptions = { pollMs?: number; sleep?: (ms: number) => Promise<void>; vmStartMs?: number; hostMemory?: number };

// Ce qu'un regard décide : l'exécuteur est en pause, ou on attend, pour cette raison.
type Look = { paused: true; session: string | null } | { paused: false; waiting: string };

export async function humanPause(ctx: Context, p: ProjectConfig, journal: Journal, to: string, opts: PauseOptions = {}): Promise<void> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  await asHuman(journal, { op: "pause", to, task: null, summary: null, text: null }, async () => {
    requireHumanTarget(p, to);
    await withMissionLock(async () => {
      const inst = await instanceOf(ctx, to);
      if (readPaused(inst.config[PAUSED_KEY]) !== null) throw new ForgeError(`${to} is already paused: forge team resume ${to} resumes it`);
      if ((inst.config[DRAIN_KEY] ?? "") === "") {
        await mustSucceed("mark the pause", inTime(`marking the pause of ${to}`, INCUS_MS,
          configSet(ctx, to, DRAIN_KEY, new Date().toISOString(), { timeoutMs: INCUS_MS })));
      }
    }, { target: to });
    let said = "";
    for (;;) {
      const look = await withMissionLock(() => lookAndPause(ctx, to), { target: to });
      if (look.paused) {
        ctx.out(look.session === null
          ? `Paused ${to}: its container is stopped, its memory is back to the host. forge team resume ${to} starts it again.`
          : `Paused ${to}: its container is stopped, its memory is back to the host; its mission and its conversation stay. ` +
            `forge team resume ${to} resumes them.`);
        return;
      }
      if (look.waiting !== said) {
        ctx.out(`Waiting for ${to} to rest: ${look.waiting}. Ctrl-C stops waiting; ${to} then stays marked, and gets no mission until forge team resume ${to}.`);
        said = look.waiting;
      }
      await sleep(opts.pollMs ?? PAUSE_POLL_MS);
    }
  });
}

// Un regard, sous le verrou : au repos, l'arrêt et la marque de pause ; sinon, ce qu'on attend.
async function lookAndPause(ctx: Context, to: string): Promise<Look> {
  const inst = await instanceOf(ctx, to);
  // L'humain a annulé (forge team resume) pendant l'attente.
  if ((inst.config[DRAIN_KEY] ?? "") === "") throw new ForgeError(`the pause of ${to} was cancelled`);
  const held = readHeld(inst.config[MISSION_KEY]);
  if (held === "unreadable") throw new ForgeError(`${to} has an unreadable mission key: release it first`);
  // La conversation à reprendre : la dernière que l'hôte a lancée, si c'était Claude Code.
  const marks = readSessionMarks(inst.config[SESSIONS_KEY]);
  const conversation = held === null ? null : (marks.at(-1)?.id ?? null);
  if (inst.status === "Running" && held !== null) {
    if (conversation === null) return { paused: false, waiting: `${held.subtask} in progress, with a tool whose conversation forge cannot resume: it pauses when its mission ends` };
    const state = await sessionState(ctx, to, { timeoutMs: STATUS_MS });
    if (state !== "idle") return { paused: false, waiting: `${held.subtask} in progress, its session ${state}` };
  }
  if (inst.status !== "Stopped") await stop(ctx, to);
  await mustSucceed("record the pause", inTime(`recording the pause of ${to}`, INCUS_MS,
    configSet(ctx, to, PAUSED_KEY, JSON.stringify({ at: new Date().toISOString(), session: conversation }), { timeoutMs: INCUS_MS })));
  return { paused: true, session: conversation };
}

// Un arrêt propre, borné, puis forcé ; le container reste, avec son disque.
async function stop(ctx: Context, to: string): Promise<void> {
  const clean = await instanceCall(ctx, to, ["stop", to, "--timeout", "60"], { timeoutMs: SERVICE_STOP_MS });
  if (clean.code === 0) return;
  await mustSucceed(`stop ${to}`, instanceCall(ctx, to, ["stop", to, "--force"], { timeoutMs: SERVICE_STOP_MS }));
}

export async function humanResume(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, journal: Journal, to: string, opts: PauseOptions = {}): Promise<string> {
  let said = "";
  await asHuman(journal, { op: "resume", to, task: null, summary: null, text: null }, async () => {
    requireHumanTarget(p, to);
    said = await withMissionLock(() => resume(ctx, cfg, to, opts), { target: to });
  });
  return said;
}

async function resume(ctx: Context, cfg: ForgeConfig, to: string, opts: PauseOptions): Promise<string> {
  const inst = await instanceOf(ctx, to);
  const paused = readPaused(inst.config[PAUSED_KEY]);
  const draining = (inst.config[DRAIN_KEY] ?? "") !== "";
  if (paused === null && !draining) throw new ForgeError(`${to} is not paused`);
  if (paused === null) {
    // Il attendait son repos : la pause est annulée, il n'a jamais été arrêté.
    await unmark(ctx, to, DRAIN_KEY);
    return `Cancelled the pause of ${to}: it gets missions again.`;
  }
  // Par la règle de la mémoire (T-18, T-37) : une VM en pause a rendu sa place, la reprise la retrouve ou dit
  // qu'elle manque, et ne démarre rien. La pause reste posée ; la reprise se relance quand la place est libre.
  if (inst.type === "virtual-machine") {
    const fit = await vmFit(ctx, cfg, await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS }), to, (e) => e.inPlace, opts.hostMemory);
    if (!fit.fits) throw new ForgeError(`${to} stays paused: ${missingMessage(to, "resume", fit)}: free memory, then forge team resume ${to} again`);
  }
  await ensureRunning(ctx, to, { timeoutMs: INCUS_MS });
  if (inst.type === "virtual-machine") await waitAgent(ctx, to, { timeoutMs: opts.vmStartMs ?? VM_START_MS, delayMs: 2000 });
  const held = readHeld(inst.config[MISSION_KEY]);
  if (held === "unreadable") throw new ForgeError(`${to} has an unreadable mission key: release it first`);
  let said = `Resumed ${to}: it is free and gets missions again.`;
  if (held !== null) {
    // L'outil du rôle, relu comme à l'assign : c'est lui qui dit si la conversation se reprend.
    const profile = resolveProfile(readAgentSettings(), roleOfMission(held.kind), held.ticket);
    if (paused.session !== null && profile.agent === "claude") {
      requireAgentCredential(profile.agent);
      await startSession(ctx, { name: to }, held.subtask, RESUME_NOTICE, {
        cwd: cloneDir(held.repository), timeoutMs: INCUS_MS, permissionMode: "bypassPermissions", profile, resumeId: paused.session,
      });
      said = `Resumed ${to}: its agent goes on with ${held.subtask}, in its own conversation.`;
    } else {
      // Rien à reprendre (un autre outil, ou les réglages ont changé) : la
      // mission reste tenue sans session, et l'orchestrateur la relance.
      said = `Resumed ${to}: its container runs; the orchestrator starts a new session on ${held.subtask}.`;
    }
  }
  await unmark(ctx, to, PAUSED_KEY);
  if (draining) await unmark(ctx, to, DRAIN_KEY);
  return said;
}

// Une clé que l'appelant a vue présente.
async function unmark(ctx: Context, to: string, key: string): Promise<void> {
  await mustSucceed(`clear ${key}`, inTime(`clearing ${key} of ${to}`, INCUS_MS, configUnset(ctx, to, key, { timeoutMs: INCUS_MS })));
}

async function instanceOf(ctx: Context, to: string): Promise<{ status: string; type?: string; config: Record<string, string> }> {
  const inst = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to);
  if (inst === undefined) throw new ForgeError(`${to} does not exist: converge the project first`);
  return { status: inst.status, type: inst.type, config: inst.config ?? {} };
}
