// `forge start`, sur la machine de l'humain : revenir à sa forge après avoir
// tout fermé (la machine éteinte, Herdr App quitté), sans se demander quoi
// relancer. La VM locale démarrée si elle est arrêtée, l'équipe remise debout
// si elle ne l'est pas (forge team up), le Studio synchronisé (une passe du
// pont tout de suite, puis ses briefs rapatriés), le Pilote démarré, puis la
// console ouverte sur lui (macOS, Linux). Rien ne s'installe ici : une forge qui n'est
// pas faite renvoie à forge init.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { limaInstance, LIMA_NAME } from "../../services/install/lima.ts";
import { consoleReady as realConsoleReady, consoleSupported, hasScreen as realHasScreen, openConsole as realOpenConsole } from "../../services/herdr/console.ts";
import { machineName } from "../../services/herdr/machines.ts";
import { loadHosts, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { stepsFor } from "./install.ts";
import { startPilot } from "./init.ts";
import { cmdTeamLaptop } from "../team/index.ts";
import { teamReady } from "../team/up.ts";
import { cmdBriefs } from "../briefs/index.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";

// La réponse de forge team studio-sync ; null quand l'hôte ne l'a pas donnée.
export type StudioSync = { configured: boolean; done: boolean; problems: string[]; set: string | null };

export type StartDeps = {
  // L'état de la VM locale (Running, Stopped…) ; null si elle n'existe pas.
  limaStatus(ctx: Context): Promise<string | null>;
  startVm(ctx: Context): Promise<number>;
  teamReady(ctx: Context, host: LaptopHost): Promise<boolean>;
  teamUp(ctx: Context, host: LaptopHost): Promise<number>;
  pilot(ctx: Context, host: LaptopHost, fresh?: { fresh?: boolean; yes?: boolean; bypassPermissions?: boolean }): Promise<number>;
  // Une passe du pont du Studio, attendue quelques secondes ; une raison quand elle n'a pas eu lieu.
  studioSync(ctx: Context, host: LaptopHost): Promise<StudioSync | { error: string }>;
  // forge briefs pull dans le dossier des briefs de l'hôte.
  pullBriefs(ctx: Context, host: LaptopHost): Promise<number>;
  consoleReady(): boolean;
  openConsole(): string;
  // S'il y a un écran où ouvrir la console (Linux : DISPLAY ou WAYLAND_DISPLAY).
  hasScreen(): boolean;
};

// `fresh`: the Pilot in a new session, as if nothing ran before (a demo, a clean start).
export type StartOptions = { host?: string; fresh?: boolean; yes?: boolean; bypassPermissions?: boolean; platform?: NodeJS.Platform; deps?: Partial<StartDeps> };

const realDeps: StartDeps = {
  limaStatus: async (ctx) => (await limaInstance(ctx, LIMA_NAME))?.status ?? null,
  // limactl montre sa progression et rend la main une fois SSH prêt.
  startVm: (ctx) => ctx.attach(["limactl", "start", "--tty=false", LIMA_NAME]),
  teamReady: (ctx, host) => teamReady(ctx, host),
  teamUp: (ctx, host) => cmdTeamLaptop(ctx, ["up"], { host: host.name }),
  pilot: (ctx, host, fresh) => startPilot(ctx, host, undefined, fresh),
  studioSync: (ctx, host) => studioSync(ctx, host),
  pullBriefs: (ctx, host) => cmdBriefs(ctx, ["pull"], { host: host.name }),
  consoleReady: () => realConsoleReady(),
  openConsole: () => realOpenConsole(),
  hasScreen: () => realHasScreen(),
};

async function studioSync(ctx: Context, host: LaptopHost): Promise<StudioSync | { error: string }> {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "studio-sync"]);
  if (r.code !== 0) return { error: printableText(r.stderr.trim().split("\n").at(-1) ?? "") || `exit code ${r.code}` };
  try {
    const v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as Partial<StudioSync>;
    if (typeof v.configured === "boolean" && typeof v.done === "boolean" && Array.isArray(v.problems) &&
        v.problems.every((x) => typeof x === "string") && (v.set === null || typeof v.set === "string")) {
      return { configured: v.configured, done: v.done, problems: v.problems, set: v.set };
    }
  } catch {}
  return { error: "an unreadable answer (is forge up to date on the host? forge update)" };
}

// Le Studio avant la console : ce qu'elle montre doit être ce que le Studio a.
// Rien ici n'arrête forge start : un Studio injoignable laisse l'orchestrateur
// rattraper à sa passe suivante, une minute au plus.
async function syncStudio(ctx: Context, deps: StartDeps, host: LaptopHost): Promise<void> {
  const r = await deps.studioSync(ctx, host);
  if ("error" in r) {
    ctx.out(`Studio: not synced now (${r.error}); the orchestrator catches up within a minute.`);
    return;
  }
  if (!r.configured) return;
  if (!r.done) ctx.out("Studio: still syncing; the console catches up within a minute.");
  else if (r.problems.length === 0) ctx.out("Studio: tickets and briefs up to date");
  else {
    ctx.out(`Studio: synced, ${r.problems.length} problem${r.problems.length === 1 ? "" : "s"}:`);
    for (const p of r.problems.slice(0, 5)) ctx.out(`  ${printableText(p)}`);
    if (r.problems.length > 5) ctx.out(`  … and ${r.problems.length - 5} more: forge team status`);
  }
  if (r.set === null) return;
  // Les briefs du Studio sur cette machine, quand le dossier des briefs de
  // l'hôte est celui de ce jeu ; sinon, la commande qui les rapatrie.
  if (host.briefs?.set !== r.set) {
    ctx.out(`Studio briefs: in set ${r.set} on the host; bring them here with forge briefs pull <folder> --name ${r.set}.`);
    return;
  }
  try {
    if ((await deps.pullBriefs(ctx, host)) !== 0) ctx.out("Studio briefs: not pulled: see above.");
  } catch (e) {
    ctx.out(`Studio briefs: not pulled: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// L'hôte : celui nommé, sinon la VM locale, sinon le seul installé. Les VM de
// contributeur ont forge cloud start.
async function chooseHost(ctx: Context, wanted: string | undefined): Promise<LaptopHost> {
  if (wanted !== undefined) return selectHost(ctx, wanted);
  const hosts = loadHosts().filter((h) => h.kind !== "cloud");
  if (hosts.length === 0) throw new ForgeError("No forge on this machine yet: run forge init.");
  return hosts.find((h) => h.name === LIMA_NAME) ?? (hosts.length === 1 ? hosts[0] : selectHost(ctx));
}

export async function cmdStart(ctx: Context, opts: StartOptions = {}): Promise<number> {
  const deps: StartDeps = { ...realDeps, ...opts.deps };
  const platform = opts.platform ?? process.platform;
  const host = await chooseHost(ctx, opts.host);
  if (!stepsFor(host.kind).every((s) => host.done.includes(s))) {
    throw new ForgeError(`${host.name} is not fully installed: run forge init, it resumes where it stopped.`);
  }

  // 1. La VM locale.
  if (host.kind === "lima") {
    const status = await deps.limaStatus(ctx);
    if (status === null) throw new ForgeError(`${LIMA_NAME} no longer exists: run forge init to install it again.`);
    if (status === "Running") ctx.out(`VM: ${LIMA_NAME} running`);
    else {
      ctx.out(`VM: starting ${LIMA_NAME}…`);
      if ((await deps.startVm(ctx)) !== 0) throw new ForgeError(`limactl start ${LIMA_NAME} failed: see its output above.`);
    }
  }

  // 2. L'équipe : forge team up seulement quand elle n'est pas debout.
  if (await deps.teamReady(ctx, host)) ctx.out("Team: every container is up");
  else {
    ctx.out("Team: bringing it up (forge team up)…");
    const code = await deps.teamUp(ctx, host);
    if (code !== 0) {
      ctx.err("forge start stops at the team: fix what it says, then run forge start again.");
      return code;
    }
  }

  // 3. Le Studio, tickets et briefs, avant que la console ne les montre.
  await syncStudio(ctx, deps, host);

  // 4. Le Pilote, puis la console ouverte sur lui — seulement avec un écran :
  // sans session graphique (DISPLAY/WAYLAND_DISPLAY sur Linux), launch.sh
  // s'arrête en 1, forge ne l'annonce pas comme ouvert.
  const code = await deps.pilot(ctx, host, { fresh: opts.fresh, yes: opts.yes, bypassPermissions: opts.bypassPermissions });
  if (code !== 0) return code;
  if (consoleSupported(platform) && deps.consoleReady()) {
    if (deps.hasScreen()) {
      const log = deps.openConsole();
      ctx.out(`Console: opening on the Pilot (the app's output: ${log}).`);
      return 0;
    }
    ctx.out("Console: set up, but not opened: no graphical session (DISPLAY or WAYLAND_DISPLAY).");
    ctx.out(`Pilot: running. Talk to it in this terminal: forge pilot --host ${host.name}.`);
    return 0;
  }
  ctx.out(`Pilot: running. Open Herdr App, machine ${machineName(host.name, "agent-control")}, terminal agent.`);
  if (consoleSupported(platform)) ctx.out("No console set up yet: forge init sets it up.");
  return 0;
}
