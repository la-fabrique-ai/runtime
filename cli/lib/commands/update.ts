// forge update (first install, §6.2, décision 58) : met un hôte installé à jour
// depuis la machine de dev sans rejouer tout le playbook. Le déploiement de
// forge seul (`--tags forge-deploy`), puis `forge setup`, puis ce que fait
// `forge team up`. Le playbook entier reste à forge install, qui apporte aussi
// les mises à jour du système.
import { ForgeError, type Context } from "../context.ts";
import { repoRoot } from "../laptop/paths.ts";
import { imageDecision, runSetup } from "../laptop/host-steps.ts";
import { HostUnreachable } from "../laptop/remote.ts";
import { saveHost, selectHost, type LaptopHost } from "../laptop/state.ts";
import { checkoutHead, playbook, resumeCommand, stepsFor } from "./install.ts";
import { up } from "./team-laptop/up.ts";

export type UpdateOptions = { host?: string; checkout?: string; now?: () => Date };

// Au-delà, le résumé rappelle que forge install met aussi le système à jour.
const SYSTEM_DAYS = 30;
const DAY_MS = 86_400_000;
const short = (sha: string | undefined): string => (sha ? sha.slice(0, 7) : "unknown");

// Ce que le tag forge-deploy déploie, ou qui ne touche pas l'hôte (tests,
// docs, le template Lima d'une VM neuve). L'image a sa propre comparaison.
const DEPLOYED = [
  "ansible/roles/forge_users/tasks/forge.yml", "ansible/roles/forge_users/tasks/legacy_entrypoints.yml", "ansible/roles/forge_users/tasks/api.yml",
  "ansible/roles/forge_users/handlers/",
  "ansible/roles/forge_users/templates/forge-api.service.j2", "ansible/preflight/", "ansible/tests/", "ansible/lima/",
  "ansible/README.md", "ansible/inventory.example.yml", "ansible/inventory.lima.example.yml", "ansible/image.yml", "ansible/roles/forge_image/",
];
// Seulement pour un hôte cloud : sa VM et son relais.
const CLOUD_ONLY = ["infra/", "ansible/contributor.yml", "ansible/relay.yml", "ansible/roles/forge_contributor/", "ansible/roles/forge_relay/"];

// Les fichiers changés entre deux commits que forge update ne déploie pas.
// null : le checkout ne sait pas le dire (un commit qu'il ne connaît pas).
async function outsideDeploy(ctx: Context, host: LaptopHost, checkout: string, from: string, to: string): Promise<string[] | null> {
  const r = await ctx.exec(["git", "-C", checkout, "diff", "--name-only", from, to, "--", "ansible", "infra"]);
  if (r.code !== 0) return null;
  return r.stdout.split("\n").filter((f) => (f.startsWith("ansible/") || f.startsWith("infra/")) && !DEPLOYED.some((p) => f === p || (p.endsWith("/") && f.startsWith(p))) &&
    (host.kind === "cloud" || !CLOUD_ONLY.some((p) => f === p || (p.endsWith("/") && f.startsWith(p)))));
}

// Le dossier d'un fichier, pour une ligne courte : ansible/roles/<rôle>, sinon son dossier.
const area = (f: string): string => {
  const parts = f.split("/");
  return parts[1] === "roles" ? parts.slice(0, 3).join("/") : parts.length > 2 ? parts.slice(0, 2).join("/") : f;
};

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
  const lines = [head && head === old
    ? `${host.name}: forge ${short(head)}, already up to date`
    : `${host.name}: forge ${short(old)} → ${short(head || undefined)}`];
  const whole = host.kind === "cloud" ? resumeCommand(host) : `forge install --host ${host.name}`;
  // Ce que la release change hors du tag, depuis le dernier playbook entier (#230).
  const since = host.playbookDeployed ?? old;
  if (head && since && head !== since) {
    const outside = await outsideDeploy(ctx, host, checkout, since, head);
    if (outside === null) {
      lines.push(`forge cannot tell what changed since the whole playbook's last run (${short(since)}): ${whole} deploys all of it`);
    } else if (outside.length > 0) {
      lines.push(`this release also changes what forge update does not deploy (${[...new Set(outside.map(area))].join(", ")}): ${whole} deploys it`);
    }
  }
  const ran = host.playbookAt === undefined ? NaN : Date.parse(host.playbookAt);
  const days = Math.floor((now.getTime() - ran) / DAY_MS);
  if (!Number.isFinite(ran)) {
    // Dit une fois : il ne change qu'au prochain forge install.
    if (!host.playbookUnrecordedSaid) {
      lines.push(`the whole playbook's last run is not recorded: ${whole} also updates the system`);
      host.playbookUnrecordedSaid = true;
      saveHost(host);
    }
  } else if (days > SYSTEM_DAYS) {
    lines.push(`the whole playbook last ran ${days} days ago: ${whole} also updates the system`);
  }
  // Un hôte cloud n'a pas de projet : ni forge setup ni converge (forge install
  // ne les y lance pas non plus).
  if (host.kind === "cloud") {
    lines.push(`${host.name} is a cloud host: forge is deployed, and it has no project to converge`);
    for (const l of lines) ctx.out(l);
    return 0;
  }
  await runSetup(ctx, host);
  // L'image n'est construite que par forge install (#230).
  const image = await imageDecision(ctx, host, checkout);
  if (image === "build") lines.push(`agent-base is older than what builds it in this release: ${whole} rebuilds it`);
  else if (image === "ask") lines.push(`agent-base was built from a commit this checkout does not know: ${whole} asks whether to rebuild it`);
  const code = await up(ctx, host);
  for (const l of lines) ctx.out(l);
  return code;
}
