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
import { DRAIN_KEY, drainValue, ownerText, PAUSED_KEY, readDrain, readPaused, type PauseOwner } from "./pause-marks.ts";
import { previewLockHolder } from "../services/project/preview-state.ts";
import { projectMembers } from "../services/project/project.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";

// Le regard sur l'exécuteur, toutes les quelques secondes.
export const PAUSE_POLL_MS = 5_000;

// Ce que l'agent lit en premier à la reprise : un texte fixe, jamais un texte d'agent.
export const RESUME_NOTICE =
  "Forge t'a mis en pause (ton container était arrêté pour rendre sa mémoire à l'hôte) et te reprend maintenant. " +
  "Ta mission, ton clone et tes fichiers sont tels que tu les as laissés : reprends là où tu t'étais arrêté.";

// `hostMemory` : la RAM de l'hôte contre laquelle la reprise est vérifiée ; les tests la fixent.
// `by` : qui pose la pause (l'humain par défaut ; le preview qui l'a lancée, par son pid et son identité de démarrage) ; `previewAlive` : si ce preview existe encore.
export type PauseOptions = {
  pollMs?: number; sleep?: (ms: number) => Promise<void>; vmStartMs?: number; hostMemory?: number;
  // La config : le contrôle de mémoire d'une VM que la pause doit relancer (sans elle, une VM ne se relance pas).
  cfg?: ForgeConfig;
  by?: PauseOwner; previewAlive?: (owner: { pid: number; identity?: string }) => boolean;
  lockHolder?: () => { pid: number; identity: string | undefined } | null; // le verrou du preview qui tourne ; les tests le fixent
  // La fin du terminal pendant l'attente de la pause ; les tests la déclenchent.
  onSignal?: (stop: () => void) => () => void;
};

// Un preview existe tant que son verrou est tenu par son processus vivant.
// Même pid, même identité de démarrage : un pid réutilisé après un redémarrage de l'hôte n'est pas ce preview.
const previewExists = (owner: { pid: number; identity?: string }, opts: PauseOptions): boolean =>
  (opts.previewAlive ?? ((o) => {
    const h = (opts.lockHolder ?? previewLockHolder)();
    return h !== null && h.pid === o.pid && (o.identity === undefined || h.identity === undefined || h.identity === o.identity);
  }))(owner);

// Ce qu'un regard décide : l'exécuteur est en pause, ou on attend, pour cette raison.
type Look = { paused: true; session: string | null; already?: true } | { paused: false; waiting: string };

// Refusée parce que l'exécuteur est déjà en pause : la pause n'est pas celle de l'appelant, il n'a rien à défaire.
export class AlreadyPausedError extends ForgeError {}
// Annulée pendant l'attente (forge team resume) : la marque est déjà retirée, rien à défaire.
class PauseCancelledError extends ForgeError {}

// Un geste de pause ou de reprise laisse sa ligne au journal, avec qui l'a fait : l'humain, ou le preview (l'hôte).
function trace(journal: Journal, op: "pause" | "resume", to: string, owner: PauseOwner, outcome: "ok" | "refused", text: string, error: string | null = null): void {
  // La trace ne change pas l'issue du geste : un journal qui ne s'écrit pas ne défait ni ne dément une pause faite.
  try {
    journal.append({ caller: owner.by === "human" ? "human" : "host", op, to, task: null, summary: null, text: `${text} (by ${ownerText(owner)})`, outcome, error }, new Date(), 0);
  } catch { /* le journal est sur le disque de l'hôte : le geste a eu lieu */ }
}

// La fin du terminal pendant l'attente : un signal, qui arrête d'attendre sans défaire la marque.
const waitSignals = (stop: () => void): (() => void) => {
  const sigs: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
  for (const s of sigs) process.on(s, stop);
  return () => { for (const s of sigs) process.off(s, stop); };
};

export async function humanPause(ctx: Context, p: ProjectConfig, journal: Journal, to: string, opts: PauseOptions = {}): Promise<void> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const owner: PauseOwner = opts.by ?? { by: "human" };
  // La marque que CE geste a posée : seule celle-là se défait si la pause échoue.
  let posted = false;
  let cut = false;
  let reported = false;
  let taken = "";
  let said = "";
  let wake: () => void = () => undefined;
  const woken = new Promise<void>((r) => { wake = r; });
  const detach = (opts.onSignal ?? waitSignals)(() => { cut = true; wake(); });
  try {
    requireHumanTarget(p, to);
    await withMissionLock(async () => {
      const inst = await instanceOf(ctx, to);
      const done = readPaused(inst.config[PAUSED_KEY]);
      if (done !== null) {
        // Déjà en pause par un preview : la pause de l'humain la reprend (elle ne se lève plus à la fin du preview, et le dit).
        if (owner.by === "human" && done.by === "preview") {
          await mustSucceed("take over the pause", inTime(`taking over the pause of ${to}`, INCUS_MS,
            configSet(ctx, to, PAUSED_KEY, JSON.stringify({ at: done.at, session: done.session, by: "human" }), { timeoutMs: INCUS_MS })));
          taken = `${to} was paused by a preview: the pause is now yours, it stays after the preview ends. forge team resume ${to} resumes it.`;
          return;
        }
        throw new AlreadyPausedError(`${to} is already paused: forge team resume ${to} resumes it`);
      }
      const marked = readDrain(inst.config[DRAIN_KEY]);
      if (marked !== null && owner.by === "human" && marked.by === "preview") {
        // Elle attend son repos pour un preview : la marque passe à l'humain, que la fin du preview ne lève pas.
        await mustSucceed("take over the pause", inTime(`taking over the pause of ${to}`, INCUS_MS,
          configSet(ctx, to, DRAIN_KEY, drainValue(marked.at, owner), { timeoutMs: INCUS_MS })));
        said = `${to} waits to be paused for a preview: the pause is now yours, it stays after the preview ends. forge team resume ${to} cancels it.`;
        // La marque est désormais celle de ce geste : si la pause échoue ensuite, elle se défait comme celle qu'il aurait posée.
        posted = true;
        ctx.out(said);
      } else if ((inst.config[DRAIN_KEY] ?? "") === "") {
        await mustSucceed("mark the pause", inTime(`marking the pause of ${to}`, INCUS_MS,
          configSet(ctx, to, DRAIN_KEY, drainValue(new Date().toISOString(), owner), { timeoutMs: INCUS_MS })));
        posted = true;
        trace(journal, "pause", to, owner, "ok", "pause requested");
      }
    }, { target: to });
    if (taken !== "") {
      trace(journal, "pause", to, owner, "ok", "pause taken over from a preview");
      ctx.out(taken);
      return;
    }
    if (said !== "") trace(journal, "pause", to, owner, "ok", "pause taken over from a preview");
    said = "";
    for (;;) {
      const look = await withMissionLock(() => lookAndPause(ctx, to, owner, opts), { target: to });
      if (look.paused) {
        // Une autre attente l'a déjà mise en pause, et en a écrit la ligne : une seconde ligne dirait un second arrêt.
        if (!look.already) trace(journal, "pause", to, owner, "ok", look.session === null ? "paused: container stopped" : "paused: container stopped, conversation kept");
        ctx.out(look.session === null
          ? `Paused ${to}: its container is stopped, its memory is back to the host. forge team resume ${to} starts it again.`
          : `Paused ${to}: its container is stopped, its memory is back to the host; its mission and its conversation stay. ` +
            `forge team resume ${to} resumes them.`);
        return;
      }
      if (cut) {
        // Coupée (Ctrl-C, fin du terminal) : la marque reste, l'exécuteur ne reçoit plus de mission ; la ligne le dit.
        trace(journal, "pause", to, owner, "refused", "waiting stopped", `waiting for ${to} to rest was stopped: it stays marked until forge team resume ${to}`);
        reported = true;
        throw new ForgeError(`stopped waiting: ${to} stays marked and gets no mission until forge team resume ${to}`);
      }
      if (look.waiting !== said) {
        ctx.out(`Waiting for ${to} to rest: ${look.waiting}. Ctrl-C stops waiting; ${to} then stays marked, and gets no mission until forge team resume ${to}.`);
        said = look.waiting;
      }
      await Promise.race([sleep(opts.pollMs ?? PAUSE_POLL_MS), woken]);
    }
  } catch (e) {
    if (reported) throw e;
    const why = e instanceof ForgeError ? e.message : "internal error";
    // Une pause qui échoue à moitié est défaite : la marque de CE geste part, sauf si l'instance est arrêtée (alors la marque
    // reste, et `forge team resume` la relance).
    let undone = "";
    if (posted && !(e instanceof AlreadyPausedError) && !(e instanceof PauseCancelledError)) undone = await undoMark(ctx, to);
    trace(journal, "pause", to, owner, "refused", "pause failed", `${why}${undone === "" ? "" : `; ${undone}`}`);
    throw undone === "" ? e : new ForgeError(`${why}; ${undone}`);
  } finally {
    detach();
  }
}

// La marque d'attente retirée d'un exécuteur qui tourne ; arrêté, il garde sa marque (il n'a plus de mission à recevoir)
// et la commande qui le relance est dite. Rend ce que l'appelant ajoute à son message.
async function undoMark(ctx: Context, to: string): Promise<string> {
  try {
    return await withMissionLock(async () => {
      const inst = await instanceOf(ctx, to);
      if (readPaused(inst.config[PAUSED_KEY]) !== null || (inst.config[DRAIN_KEY] ?? "") === "") return "";
      if (inst.status === "Stopped") return `${to} is stopped and marked: forge team resume ${to} starts it again`;
      await unmark(ctx, to, DRAIN_KEY);
      return `the pause was undone: ${to} gets missions again`;
    }, { target: to });
  } catch (e) {
    return `the pause could not be undone (${e instanceof ForgeError ? e.message : "internal error"}): forge team resume ${to} repairs it`;
  }
}

// Les états d'une session que rien ne fait plus travailler.
const DEAD_SESSION: ReadonlySet<string> = new Set(["exited", "lost", "none"]);

// Un regard, sous le verrou : au repos, l'arrêt et la marque de pause ; sinon, ce qu'on attend.
export async function lookAndPause(ctx: Context, to: string, asked: PauseOwner, opts: PauseOptions): Promise<Look> {
  const inst = await instanceOf(ctx, to);
  // Déjà en pause (une autre attente l'a posée entre-temps) : on ne réécrit rien, ni la marque, ni sa date, ni sa conversation.
  const already = readPaused(inst.config[PAUSED_KEY]);
  if (already !== null) return { paused: true, session: already.session, already: true };
  // L'humain a annulé (forge team resume) pendant l'attente.
  if ((inst.config[DRAIN_KEY] ?? "") === "") throw new PauseCancelledError(`the pause of ${to} was cancelled`);
  let owner = asked;
  // Le propriétaire est celui de la marque déjà posée : une pause demandée par l'humain ne passe jamais à un preview.
  const marked = readDrain(inst.config[DRAIN_KEY]);
  if (marked !== null) owner = marked.by === "human" ? { by: "human" } : { by: "preview", pid: marked.pid, identity: marked.identity };
  const held = readHeld(inst.config[MISSION_KEY]);
  if (held === "unreadable") throw new ForgeError(`${to} has an unreadable mission key: release it first`);
  // La conversation à reprendre : la dernière que l'hôte a lancée, si c'était Claude Code.
  const marks = readSessionMarks(inst.config[SESSIONS_KEY]);
  let conversation = held === null ? null : (marks.at(-1)?.id ?? null);
  let dead = false;
  if (inst.status === "Running" && held !== null) {
    // L'état de la session se lit d'abord, quel que soit l'outil : une session morte est au repos même sans conversation.
    const state = await sessionState(ctx, to, { timeoutMs: STATUS_MS });
    // Une session sortie, perdue ou absente est au repos : rien ne travaille, la pause se fait tout de suite. Il n'y a
    // plus de conversation à reprendre : à la reprise, l'orchestrateur relance la mission comme pour une session perdue.
    if (DEAD_SESSION.has(state)) dead = true;
    else if (conversation === null) return { paused: false, waiting: `${held.subtask} in progress, with a tool whose conversation forge cannot resume: it pauses when its mission ends` };
    else if (state !== "idle") return { paused: false, waiting: `${held.subtask} in progress, its session ${state}` };
  }
  if (dead) conversation = null;
  if (inst.status !== "Stopped") await stop(ctx, to);
  try {
    await mustSucceed("record the pause", inTime(`recording the pause of ${to}`, INCUS_MS,
      configSet(ctx, to, PAUSED_KEY, JSON.stringify({ at: new Date().toISOString(), session: conversation, by: ownerText(owner) }), { timeoutMs: INCUS_MS })));
  } catch (e) {
    // Arrêté sans marque de pause : jamais laissé ainsi. Il redémarre (la place qu'il vient de rendre est la sienne) ; sinon
    // il reste marqué à l'attente, et `forge team resume` le relance.
    const why = e instanceof ForgeError ? e.message : "internal error";
    // Une VM arrêtée a rendu sa place : elle ne repart que si la règle de la mémoire la lui garde (sans la config, jamais).
    const back = await restartAfterFailure(ctx, to, inst.type, opts).then(() => true, () => false);
    throw new ForgeError(`the pause of ${to} could not be recorded (${why}); ` +
      (back ? `${to} was started again` : `${to} is stopped and marked: forge team resume ${to} starts it again`));
  }
  return { paused: true, session: conversation };
}

// Le redémarrage d'une pause annulée : le même contrôle de mémoire que la reprise (T-18) pour une VM.
async function restartAfterFailure(ctx: Context, to: string, type: string | undefined, opts: PauseOptions): Promise<void> {
  if (type === "virtual-machine") {
    if (opts.cfg === undefined) throw new ForgeError(`${to} cannot be started without the memory check`);
    const fit = await vmFit(ctx, opts.cfg, await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS }), to, (e) => e.inPlace, opts.hostMemory);
    if (!fit.fits) throw new ForgeError(`${to} does not fit in memory`);
  }
  await ensureRunning(ctx, to, { timeoutMs: INCUS_MS });
}

// Un arrêt propre, borné, puis forcé ; le container reste, avec son disque.
async function stop(ctx: Context, to: string): Promise<void> {
  const clean = await instanceCall(ctx, to, ["stop", to, "--timeout", "60"], { timeoutMs: SERVICE_STOP_MS });
  if (clean.code === 0) return;
  await mustSucceed(`stop ${to}`, instanceCall(ctx, to, ["stop", to, "--force"], { timeoutMs: SERVICE_STOP_MS }));
}

export async function humanResume(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, journal: Journal, to: string, opts: PauseOptions = {}): Promise<string> {
  const who: PauseOwner = opts.by ?? { by: "human" };
  try {
    requireHumanTarget(p, to);
    const said = await withMissionLock(() => resume(ctx, cfg, to, opts), { target: to });
    trace(journal, "resume", to, who, "ok", said);
    return said;
  } catch (e) {
    trace(journal, "resume", to, who, "refused", "resume failed", e instanceof ForgeError ? e.message : "internal error");
    throw e;
  }
}

// La reprise ne laisse jamais un état faux : l'exécuteur tourne sans marque, ou il est en pause avec sa marque. Les marques
// partent avant l'agent (une marque qui ne part pas arrête l'exécuteur de nouveau, l'agent n'a pas démarré) ; un échec
// ensuite laisse un exécuteur sans marque et sans session, que l'orchestrateur relance comme une session perdue.
async function resume(ctx: Context, cfg: ForgeConfig, to: string, opts: PauseOptions): Promise<string> {
  const inst = await instanceOf(ctx, to);
  const paused = readPaused(inst.config[PAUSED_KEY]);
  const draining = (inst.config[DRAIN_KEY] ?? "") !== "";
  if (paused === null && !draining) throw new ForgeError(`${to} is not paused`);
  // La fin d'un preview ne lève que ses propres marques : la pause que l'humain a reprise reste.
  const mark = paused ?? readDrain(inst.config[DRAIN_KEY]);
  if (opts.by?.by === "preview" && mark !== null && !(mark.by === "preview" && mark.pid === opts.by.pid)) {
    return `${to} stays paused: the pause is ${mark.by === "human" ? "the human's" : "another preview's"}. forge team resume ${to} resumes it.`;
  }
  const stopped = inst.status === "Stopped";
  if (paused === null && !stopped) {
    // Il attendait son repos : la pause est annulée, il n'a jamais été arrêté.
    await unmark(ctx, to, DRAIN_KEY);
    return `Cancelled the pause of ${to}: it gets missions again.`;
  }
  const held = readHeld(inst.config[MISSION_KEY]);
  if (held === "unreadable") throw new ForgeError(`${to} has an unreadable mission key: release it first`);
  // Par la règle de la mémoire (T-18, T-37) : une VM en pause a rendu sa place, la reprise la retrouve ou dit
  // qu'elle manque, et ne démarre rien. La pause reste posée ; la reprise se relance quand la place est libre.
  if (stopped && inst.type === "virtual-machine") {
    const fit = await vmFit(ctx, cfg, await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS }), to, (e) => e.inPlace, opts.hostMemory);
    if (!fit.fits) throw new ForgeError(`${to} stays paused: ${missingMessage(to, "resume", fit)}: free memory, then forge team resume ${to} again`);
  }
  await ensureRunning(ctx, to, { timeoutMs: INCUS_MS });
  try {
    if (inst.type === "virtual-machine") await waitAgent(ctx, to, { timeoutMs: opts.vmStartMs ?? VM_START_MS, delayMs: 2000 });
    if (draining) await unmark(ctx, to, DRAIN_KEY);
    if (paused !== null) await unmark(ctx, to, PAUSED_KEY);
  } catch (e) {
    // Une marque qui reste ne laisse pas tourner l'exécuteur : il s'arrête de nouveau, marqué, et la reprise se relance.
    const why = e instanceof ForgeError ? e.message : "internal error";
    const again = stopped ? await stop(ctx, to).then(() => true, () => false) : false;
    throw new ForgeError(`${to} was not resumed (${why}); ` + (again
      ? `it is stopped and marked as before: forge team resume ${to} again`
      : `it runs and keeps its mark: forge team resume ${to} again repairs it`));
  }
  let said = `Resumed ${to}: it is free and gets missions again.`;
  if (held !== null) {
    // L'outil du rôle, relu comme à l'assign : c'est lui qui dit si la conversation se reprend.
    const profile = resolveProfile(readAgentSettings(), roleOfMission(held.kind), held.ticket);
    if (paused?.session != null && profile.agent === "claude") {
      try {
        requireAgentCredential(profile.agent);
        await startSession(ctx, { name: to }, held.subtask, RESUME_NOTICE, {
          cwd: cloneDir(held.repository), timeoutMs: INCUS_MS, permissionMode: "bypassPermissions", profile, resumeId: paused.session,
        });
        said = `Resumed ${to}: its agent goes on with ${held.subtask}, in its own conversation.`;
      } catch (e) {
        said = `Resumed ${to}: its container runs, but its agent did not start (${printableText(e instanceof Error ? e.message : "internal error").slice(0, 200)}); ` +
          `the orchestrator starts a new session on ${held.subtask}.`;
      }
    } else {
      // Rien à reprendre (un autre outil, ou les réglages ont changé) : la
      // mission reste tenue sans session, et l'orchestrateur la relance.
      said = `Resumed ${to}: its container runs; the orchestrator starts a new session on ${held.subtask}.`;
    }
  }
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

// Une pause qu'un preview a posée et qui n'a plus de preview : l'hôte relance l'exécuteur seul, au premier moment où
// il le constate (le démarrage du service, un preview qui démarre, le tour régulier). La pause de l'humain ne se
// relance jamais ici. Chaque exécuteur est décidé sous le verrou des missions, sur l'état relu. Rend les noms relancés.
// Une reprise qui échoue (la mémoire manque) laisse la pause posée et se retente au tour suivant ; la première
// erreur est relancée après les autres exécuteurs.
export async function resumeOrphanedPauses(ctx: Context, cfg: ForgeConfig, journal: Journal, opts: PauseOptions = {}): Promise<string[]> {
  if (cfg.project === null) return [];
  const resumed: string[] = [];
  let failure: unknown = null;
  for (const m of projectMembers(cfg.project)) {
    if (m.kind !== "executor") continue;
    try {
      const said = await withMissionLock(async () => {
        const inst = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === m.name);
        if (inst === undefined) return null;
        const mark = readPaused(inst.config?.[PAUSED_KEY]) ?? readDrain(inst.config?.[DRAIN_KEY]);
        if (mark === null || mark.by !== "preview" || previewExists(mark, opts)) return null;
        const line = await resume(ctx, cfg, m.name, opts);
        // Une trace : un journal qui ne s'écrit pas ne défait pas une reprise faite.
        try {
          journal.append({ caller: "host", op: "resume", to: m.name, task: null, summary: null, text: `its preview (pid ${mark.pid}) is gone`, outcome: "ok", error: null }, new Date(), 0);
        } catch { /* le journal est sur le disque de l'hôte : la reprise a eu lieu */ }
        return line;
      }, { target: m.name });
      if (said !== null) {
        resumed.push(m.name);
        ctx.out(`${m.name}: its preview is gone, the host resumed it (${said})`);
      }
    } catch (e) {
      failure ??= e;
    }
  }
  if (failure !== null) throw failure;
  return resumed;
}
