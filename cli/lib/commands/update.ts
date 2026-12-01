// forge update (first install, §6.2, décision 58) : met un hôte installé à jour
// depuis la machine de dev sans rejouer tout le playbook. Le déploiement de
// forge seul (`--tags forge-deploy`), puis `forge setup`, puis ce que fait
// `forge team up`. Le playbook entier reste à forge install, qui apporte aussi
// les mises à jour du système.
import { ForgeError, type Context } from "../context.ts";
import { repoRoot } from "../paths.ts";
import { runSetup } from "../laptop/host-steps.ts";
import { HostUnreachable } from "../laptop/remote.ts";
import { saveHost, selectHost, type LaptopHost } from "../laptop/state.ts";
import { checkoutHead, playbook, resumeCommand, stepsFor } from "./install.ts";
import { up } from "./team-laptop.ts";

export type UpdateOptions = { host?: string; checkout?: string; now?: () => Date };

// Au-delà, le résumé rappelle que forge install met aussi le système à jour.
const SYSTEM_DAYS = 30;
const DAY_MS = 86_400_000;
const short = (sha: string | undefined): string => (sha ? sha.slice(0, 7) : "unknown");

export async function cmdUpdate(ctx: Context, opts: UpdateOptions = {}): Promise<number> {
  const checkout = opts.checkout ?? repoRoot();
  const now = (opts.now ?? (() => new Date()))();
  const host = await selectHost(ctx, opts.host);
  // Avant tout appel : un hôte à moitié installé se reprend par forge install.
  if (!stepsFor(host.kind).every((s) => host.done.includes(s))) {
    throw new ForgeError(`${host.name}'s install is not finished: ${resumeCommand(host)}`);
  }
  try {
    return await update(ctx, host, checkout, now);
  } catch (e) {
    if (!(e instanceof HostUnreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}

async function update(ctx: Context, host: LaptopHost, checkout: string, now: Date): Promise<number> {
  const old = host.deployed;
  const head = await checkoutHead(ctx, checkout);
  // Tout checkout qui ne descend pas de ce que l'hôte fait tourner (plus ancien,
  // divergent, ou d'un commit que ce clone n'a jamais vu) : on demande avant.
  const git = (...args: string[]) => ctx.exec(["git", "-C", checkout, "merge-base", "--is-ancestor", ...args]);
  if (head && old && head !== old && (await git(old, head)).code !== 0) {
    const older = (await git(head, old)).code === 0;
    ctx.out(older
      ? `This checkout is at ${short(head)}, older than what ${host.name} runs (${short(old)}).`
      : `This checkout is at ${short(head)}, which does not contain what ${host.name} runs (${short(old)}).`);
    const question = older ? `Deploy an older forge on ${host.name}?` : `Deploy ${short(head)} on ${host.name} in place of ${short(old)}?`;
    if ((await ctx.prompt.pick(question, ["yes", "no"])) !== 1) {
      ctx.out(`Nothing was deployed on ${host.name}: git pull, then forge update --host ${host.name}.`);
      return 1;
    }
  }
  await playbook(ctx, host, checkout, { tags: ["forge-deploy"] });
  if (head) host.deployed = head; else delete host.deployed;
  saveHost(host);
  const lines = [`${host.name}: forge ${short(old)} → ${short(head || undefined)}`];
  const ran = host.playbookAt === undefined ? NaN : Date.parse(host.playbookAt);
  const days = Math.floor((now.getTime() - ran) / DAY_MS);
  if (!Number.isFinite(ran)) {
    lines.push(`the whole playbook's last run is not recorded: forge install --host ${host.name} also updates the system`);
  } else if (days > SYSTEM_DAYS) {
    lines.push(`the whole playbook last ran ${days} days ago: forge install --host ${host.name} also updates the system`);
  }
  // Un hôte cloud n'a pas de projet : ni forge setup ni converge (forge install
  // ne les y lance pas non plus).
  if (host.kind === "cloud") {
    lines.push(`${host.name} is a cloud host: forge is deployed, and it has no project to converge`);
    for (const l of lines) ctx.out(l);
    return 0;
  }
  await runSetup(ctx, host);
  const code = await up(ctx, host);
  for (const l of lines) ctx.out(l);
  return code;
}
