// forge update (first install, §6.2, décision 58) : met un hôte installé à jour
// depuis la machine de dev sans rejouer tout le playbook. Le déploiement de
// forge seul (`--tags forge-deploy`), puis `forge setup`, puis ce que fait
// `forge team up`. Le playbook entier reste à forge install, qui apporte aussi
// les mises à jour du système.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { repoRoot } from "../../services/install/paths.ts";
import { hostImages, imageDecision, imageName, runSetup } from "../../services/install/host-steps.ts";
import { HostUnreachable } from "../../services/host/remote.ts";
import { closeAdminConnections } from "../../services/host/admin-connection.ts";
import { askHello, ownStamp, stampText } from "../../services/host/capability.ts";
import { ensureConnection } from "../../services/host/connection.ts";
import { saveHost, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { checkoutHead, playbook, resumeCommand, stepsFor } from "./install.ts";
import { hostForgeCommit, relation, short } from "../../services/host/behind.ts";
import { up } from "../team/up.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";

export type UpdateOptions = { host?: string; checkout?: string; now?: () => Date; force?: boolean };

// Au-delà, le résumé rappelle que forge install met aussi le système à jour.
const SYSTEM_DAYS = 30;
const DAY_MS = 86_400_000;

// Les dossiers d'Ansible et de l'infrastructure, le plus récent d'abord : le déplacement (étape C du plan
// des sous-projets) ajoute host/ansible et contributor/infra, et garde les anciens dans le pathspec, pour
// qu'un renommage de l'un à l'autre se lise comme un seul fichier.
const ANSIBLE_DIRS: readonly string[] = ["host/ansible", "ansible"];
const INFRA_DIRS: readonly string[] = ["contributor/infra", "infra"];

// Ce que le tag forge-deploy déploie, ou qui ne touche pas l'hôte (tests,
// docs, le template Lima d'une VM neuve), relatif au dossier d'Ansible. L'image
// a sa propre comparaison.
const DEPLOYED = [
  "roles/forge_users/tasks/forge.yml", "roles/forge_users/tasks/legacy_entrypoints.yml", "roles/forge_users/tasks/api.yml",
  "roles/forge_users/handlers/",
  "roles/forge_users/templates/forge-api.service.j2", "preflight/", "tests/", "lima/",
  "README.md", "inventory.example.yml", "inventory.lima.example.yml", "image.yml", "roles/forge_image/",
];
// Seulement pour un hôte cloud : sa VM et son relais (tout le dossier de l'infrastructure, et ceci d'Ansible).
const CLOUD_ONLY = ["contributor.yml", "relay.yml", "roles/forge_contributor/", "roles/forge_relay/"];

const listed = (rest: string, list: readonly string[]): boolean => list.some((p) => rest === p || (p.endsWith("/") && rest.startsWith(p)));
// Le dossier d'Ansible ou de l'infrastructure d'un chemin, et le reste ; null hors d'eux.
function rooted(f: string, ansibleDirs: readonly string[], infraDirs: readonly string[]): { root: string; infra: boolean; rest: string } | null {
  for (const [dirs, infra] of [[ansibleDirs, false], [infraDirs, true]] as const) {
    const root = dirs.find((d) => f.startsWith(`${d}/`));
    if (root !== undefined) return { root, infra, rest: f.slice(root.length + 1) };
  }
  return null;
}

// Le dossier d'un fichier, pour une ligne courte : <ansible>/roles/<rôle>, sinon son dossier.
function area(f: string, ansibleDirs: readonly string[], infraDirs: readonly string[]): string {
  const r = rooted(f, ansibleDirs, infraDirs);
  if (r === null) return f;
  const parts = r.rest.split("/");
  return parts[0] === "roles" && parts.length > 2 ? `${r.root}/roles/${parts[1]}` : parts.length > 1 ? `${r.root}/${parts[0]}` : f;
}

// Les dossiers que la sortie de `git diff --name-status -M` nomme hors du tag : un fichier déplacé sans
// changement (R100) n'en est pas un ; un fichier déplacé et changé compte à son nouveau chemin.
export function outsideAreas(nameStatus: string, cloud: boolean, ansibleDirs = ANSIBLE_DIRS, infraDirs = INFRA_DIRS): string[] {
  const files = nameStatus.split("\n").filter((l) => l !== "" && !l.startsWith("R100\t")).map((l) => l.split("\t").at(-1)!);
  const outside = files.filter((f) => {
    const r = rooted(f, ansibleDirs, infraDirs);
    if (r === null) return false;
    if (r.infra) return cloud;
    return !listed(r.rest, DEPLOYED) && (cloud || !listed(r.rest, CLOUD_ONLY));
  });
  return [...new Set(outside.map((f) => area(f, ansibleDirs, infraDirs)))];
}

// Les dossiers changés entre deux commits que forge update ne déploie pas.
// null : le checkout ne sait pas le dire (un commit qu'il ne connaît pas).
async function outsideDeploy(ctx: Context, host: LaptopHost, checkout: string, from: string, to: string): Promise<string[] | null> {
  const r = await ctx.exec(["git", "-C", checkout, "diff", "--name-status", "-M", from, to, "--", ...ANSIBLE_DIRS, ...INFRA_DIRS]);
  if (r.code !== 0) return null;
  return outsideAreas(r.stdout, host.kind === "cloud");
}

export async function cmdUpdate(ctx: Context, opts: UpdateOptions = {}): Promise<number> {
  const checkout = opts.checkout ?? repoRoot();
  const now = (opts.now ?? (() => new Date()))();
  const host = await selectHost(ctx, opts.host);
  // Un hôte rattaché n'a ni inventaire ni compte d'admin sur ce poste : Ansible n'y tourne pas.
  if (host.attached) {
    throw new ForgeError(`${host.name} was installed from another computer and attached here: update it from the computer that installed it (forge update there)`);
  }
  // Avant tout appel : un hôte à moitié installé se reprend par forge install.
  if (!stepsFor(host.kind).every((s) => host.done.includes(s))) {
    throw new ForgeError(`${host.name}'s install is not finished: ${resumeCommand(host)}`);
  }
  try {
    return await update(ctx, host, checkout, now, opts.force === true);
  } catch (e) {
    if (!(e instanceof HostUnreachable)) throw e;
    ctx.err(e.message);
    return 2;
  } finally {
    // The admin's connection the playbook opened once.
    await closeAdminConnections(ctx);
  }
}

async function update(ctx: Context, host: LaptopHost, checkout: string, now: Date, force: boolean): Promise<number> {
  // What the host runs: what it says (a second machine never deployed it), else what this machine deployed.
  const asked = await hostForgeCommit(ctx, host);
  const head = await checkoutHead(ctx, checkout);
  // L'hôte n'a pas dit son commit : sans lui, rien ne prouve qu'on avance. Refus, sauf --force après un oui.
  if (asked.kind === "failed") {
    ctx.out(`${host.name} did not say which commit it runs: ${asked.why}`);
    if (!force) {
      ctx.out(`Nothing was deployed on ${host.name}: fix that, then forge update --host ${host.name}. To deploy this checkout anyway: forge update --host ${host.name} --force.`);
      return 1;
    }
    if ((await ctx.prompt.confirm(`Deploy ${short(head || undefined)} on ${host.name} without knowing what it runs?`)) !== true) {
      ctx.out(`Nothing was deployed on ${host.name}.`);
      return 1;
    }
  }
  const old = asked.kind === "known" ? asked.commit : undefined;
  // forge update goes forward: a checkout that does not contain what the host runs (older, divergent, or a
  // commit this clone never saw even after a fetch) is refused, and --force goes on after a yes.
  if (head && old && head !== old) {
    const rel = await relation(ctx, checkout, head, old);
    if (rel !== "descendant") {
      const what = rel === "behind"
        ? `This checkout is at ${short(head)}, older than what ${host.name} runs (${short(old)}).`
        : rel === "diverged"
          ? `This checkout is at ${short(head)}, which does not contain what ${host.name} runs (${short(old)}): the two have diverged.`
          : `This checkout is at ${short(head)}, and does not have what ${host.name} runs (${short(old)}) even after git fetch.`;
      ctx.out(what);
      if (!force) {
        ctx.out(`Nothing was deployed on ${host.name}: git pull, then forge update --host ${host.name}. To deploy this checkout anyway: forge update --host ${host.name} --force.`);
        return 1;
      }
      const question = rel === "behind"
        ? `Go back: deploy ${short(head)} on ${host.name} in place of the newer ${short(old)}?`
        : `Diverge: deploy ${short(head)} on ${host.name} in place of ${short(old)}, which it does not contain?`;
      if ((await ctx.prompt.confirm(question)) !== true) {
        ctx.out(`Nothing was deployed on ${host.name}.`);
        return 1;
      }
    }
  }
  await playbook(ctx, host, checkout, { tags: ["forge-deploy"] });
  if (head) host.deployed = head; else delete host.deployed;
  saveHost(host);
  const lines = [head && head === old
    ? `${host.name}: forge ${short(head)}, already up to date`
    : `${host.name}: forge ${short(old)} → ${short(head || undefined)}`];
  // Le commit et la date des deux côtés, tels que `hello` les rend : ce que l'hôte dit de lui, pas ce que ce poste a noté.
  const said = await askHello(ctx, host);
  lines.push(`this machine: forge ${stampText(await ownStamp(ctx, checkout))}; ${host.name}: ${said.state === "answered" ? `forge ${stampText(said.stamp)}` : "does not say its version yet"}`);
  const whole = host.kind === "cloud" ? resumeCommand(host) : `forge install --host ${host.name}`;
  // Ce qui reste à faire : un seul `forge install`, avec toutes ses raisons, en bloc final.
  const todo: NextAction[] = [];
  const install = (why: string, cost?: string) =>
    todo.push({ todo: "run the whole playbook", command: whole, why: [why], cost, canWait: true });
  // Ce que la release change hors du tag, depuis le dernier playbook entier (#230).
  const since = host.playbookDeployed ?? old;
  if (head && since && head !== since) {
    const outside = await outsideDeploy(ctx, host, checkout, since, head);
    if (outside === null) {
      install(`forge cannot tell what changed since its last run (${short(since)})`);
    } else if (outside.length > 0) {
      install(`this release changes what forge update does not deploy: ${outside.join(", ")}`);
    }
  }
  const ran = host.playbookAt === undefined ? NaN : Date.parse(host.playbookAt);
  const days = Math.floor((now.getTime() - ran) / DAY_MS);
  if (!Number.isFinite(ran)) {
    // Dit une fois : il ne change qu'au prochain forge install.
    if (!host.playbookUnrecordedSaid) {
      install("the whole playbook's last run is not recorded: it also updates the system");
      host.playbookUnrecordedSaid = true;
      saveHost(host);
    }
  } else if (days > SYSTEM_DAYS) {
    install(`the whole playbook last ran ${days} days ago: it also updates the system`);
  }
  // Un hôte cloud n'a pas de projet : ni forge setup ni converge (forge install
  // ne les y lance pas non plus).
  if (host.kind === "cloud") {
    lines.push(`${host.name} is a cloud host: forge is deployed, and it has no project to converge`);
    for (const l of lines) ctx.out(l);
    printNextSteps(ctx, todo);
    return 0;
  }
  // The shared connection, opened once and without the agent, for what follows.
  await ensureConnection(ctx, host);
  await runSetup(ctx, host);
  // L'image n'est construite que par forge install (#230).
  for (const kind of hostImages(host)) {
    const image = await imageDecision(ctx, host, checkout, kind);
    const name = imageName(kind);
    if (image === "build") install(`${name} is older than what builds it in this release`, `rebuilds ${name}: long`);
    else if (image === "ask") install(`${name} was built from a commit this checkout does not know`, `asks whether to rebuild ${name}`);
  }
  const code = await up(ctx, host, todo);
  for (const l of lines) ctx.out(l);
  printNextSteps(ctx, todo);
  return code;
}
