// `forge start`, sur la machine de l'humain : revenir à sa forge après avoir
// tout fermé (la machine éteinte, Herdr App quitté), sans se demander quoi
// relancer. La VM locale démarrée si elle est arrêtée, l'équipe remise debout
// si elle ne l'est pas (forge team up), le Pilote démarré, puis la console
// ouverte sur lui (macOS). Rien ne s'installe ici : une forge qui n'est pas
// faite renvoie à forge init.
import { ForgeError, type Context } from "../context.ts";
import { limaInstance, LIMA_NAME } from "../laptop/lima.ts";
import { consoleReady as realConsoleReady, openConsole as realOpenConsole } from "../laptop/console.ts";
import { machineName } from "../laptop/machines.ts";
import { loadHosts, selectHost, type LaptopHost } from "../laptop/state.ts";
import { stepsFor } from "./install.ts";
import { startPilot } from "./init.ts";
import { cmdTeamLaptop, teamReady } from "./team-laptop.ts";

export type StartDeps = {
  // L'état de la VM locale (Running, Stopped…) ; null si elle n'existe pas.
  limaStatus(ctx: Context): Promise<string | null>;
  startVm(ctx: Context): Promise<number>;
  teamReady(ctx: Context, host: LaptopHost): Promise<boolean>;
  teamUp(ctx: Context, host: LaptopHost): Promise<number>;
  pilot(ctx: Context, host: LaptopHost, fresh?: { fresh?: boolean; bypassPermissions?: boolean }): Promise<number>;
  consoleReady(): boolean;
  openConsole(): string;
};

// `fresh`: the Pilot in a new session, as if nothing ran before (a demo, a clean start).
export type StartOptions = { host?: string; fresh?: boolean; bypassPermissions?: boolean; platform?: NodeJS.Platform; deps?: Partial<StartDeps> };

const realDeps: StartDeps = {
  limaStatus: async (ctx) => (await limaInstance(ctx, LIMA_NAME))?.status ?? null,
  // limactl montre sa progression et rend la main une fois SSH prêt.
  startVm: (ctx) => ctx.attach(["limactl", "start", "--tty=false", LIMA_NAME]),
  teamReady: (ctx, host) => teamReady(ctx, host),
  teamUp: (ctx, host) => cmdTeamLaptop(ctx, ["up"], { host: host.name }),
  pilot: (ctx, host, fresh) => startPilot(ctx, host, undefined, fresh),
  consoleReady: () => realConsoleReady(),
  openConsole: () => realOpenConsole(),
};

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

  // 3. Le Pilote, puis la console ouverte sur lui.
  const code = await deps.pilot(ctx, host, { fresh: opts.fresh, bypassPermissions: opts.bypassPermissions });
  if (code !== 0) return code;
  if (platform === "darwin" && deps.consoleReady()) {
    const log = deps.openConsole();
    ctx.out(`Console: opening on the Pilot (the app's output: ${log}).`);
    return 0;
  }
  ctx.out(`Pilot: running. Open Herdr App, machine ${machineName(host.name, "agent-control")}, terminal agent.`);
  if (platform === "darwin") ctx.out("No console set up yet: forge init sets it up.");
  return 0;
}
