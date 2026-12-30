// forge update (first install, §6.2, décision 58) : met un hôte installé à jour
// depuis la machine de dev sans rejouer tout le playbook. Le déploiement de
// forge seul (`--tags forge-deploy`), puis `forge setup`, puis ce que fait
// `forge team up`. Le playbook entier reste à forge install, qui apporte aussi
// les mises à jour du système.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { incusRefusal } from "../../../../shared/src/system/incus-version.ts";
import { repoRoot } from "../../services/install/paths.ts";
import { hostImages, imageDecision, imageName, runSetup } from "../../services/install/host-steps.ts";
import { HostUnreachable, remoteExec } from "../../services/host/remote.ts";
import { closeAdminConnections } from "../../services/host/admin-connection.ts";
import { askHello, ownStamp, stampText } from "../../services/host/capability.ts";
import { ensureConnection } from "../../services/host/connection.ts";
import { saveHost, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { checkoutHead, INSTALL_STEPS, playbook, resumeCommand } from "./install.ts";
import { hostForgeCommit, relation, short } from "../../services/host/behind.ts";
import { captureOutput, writeLastUpdate, type LeftInstance } from "../../services/host/last-update.ts";
import { up } from "../team/up.ts";
import { takeHostLock } from "../../services/host/update-lock.ts";
import { stepsWriter, type StepsWriter } from "../../services/host/steps-writer.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";

// Les questions que `forge update --force` pose, et que la carte de la console peut couvrir : une réponse donnée d'avance
// (`--answer <question>`) vaut oui à cette question seule, sans --force. Liste fermée : toute autre valeur est refusée.
//   deploy-without-version : déployer sans savoir ce que l'hôte fait tourner ;
//   go-back-or-diverge     : revenir en arrière, ou diverger du commit que l'hôte fait tourner.
export const UPDATE_ANSWERS = ["deploy-without-version", "go-back-or-diverge"] as const;
export type UpdateAnswer = (typeof UPDATE_ANSWERS)[number];
export const isUpdateAnswer = (v: string): v is UpdateAnswer => (UPDATE_ANSWERS as readonly string[]).includes(v);

export type UpdateOptions = {
  host?: string; checkout?: string; now?: () => Date; force?: boolean;
  // Où la commande annonce ses étapes à un programme (shared/src/steps/steps-file.ts) ; absent : rien n'est écrit.
  stepsFile?: string;
  answers?: readonly string[];
};

// Au-delà, le résumé rappelle que forge install met aussi le système à jour.
const SYSTEM_DAYS = 30;
const DAY_MS = 86_400_000;

// Les dossiers d'Ansible, le plus récent d'abord : le déplacement (étape C du plan des sous-projets) ajoute
// host/ansible, et garde l'ancien dans le pathspec, pour qu'un renommage de l'un à l'autre se lise comme un seul fichier.
const ANSIBLE_DIRS: readonly string[] = ["host/ansible", "ansible"];

// Ce que le tag forge-deploy déploie, ou qui ne touche pas l'hôte (tests,
// docs, le template Lima d'une VM neuve), relatif au dossier d'Ansible. L'image
// a sa propre comparaison.
const DEPLOYED = [
  "roles/forge_users/tasks/forge.yml", "roles/forge_users/tasks/legacy_entrypoints.yml", "roles/forge_users/tasks/api.yml",
  "roles/forge_users/handlers/",
  "roles/forge_users/templates/forge-api.service.j2", "preflight/", "tests/", "lima/",
  "README.md", "inventory.example.yml", "inventory.lima.example.yml", "image.yml", "roles/forge_image/",
];
// Ce que le retrait de l'ancien modèle contributeur a ôté d'Ansible : aucun hôte ne le déployait (ni l'un ni
// l'autre ne tournait sur un hôte ordinaire), le dire d'une release qui le supprime serait un faux bruit.
const RETIRED = ["contributor.yml", "relay.yml", "roles/forge_contributor/", "roles/forge_relay/"];

const listed = (rest: string, list: readonly string[]): boolean => list.some((p) => rest === p || (p.endsWith("/") && rest.startsWith(p)));
// Le dossier d'Ansible d'un chemin, et le reste ; null hors de lui.
function rooted(f: string, ansibleDirs: readonly string[]): { root: string; rest: string } | null {
  const root = ansibleDirs.find((d) => f.startsWith(`${d}/`));
  return root === undefined ? null : { root, rest: f.slice(root.length + 1) };
}

// Le dossier d'un fichier, pour une ligne courte : <ansible>/roles/<rôle>, sinon son dossier.
function area(f: string, ansibleDirs: readonly string[]): string {
  const r = rooted(f, ansibleDirs);
  if (r === null) return f;
  const parts = r.rest.split("/");
  return parts[0] === "roles" && parts.length > 2 ? `${r.root}/roles/${parts[1]}` : parts.length > 1 ? `${r.root}/${parts[0]}` : f;
}

// Les dossiers que la sortie de `git diff --name-status -M` nomme hors du tag : un fichier déplacé sans
// changement (R100) n'en est pas un ; un fichier déplacé et changé compte à son nouveau chemin.
export function outsideAreas(nameStatus: string, ansibleDirs = ANSIBLE_DIRS): string[] {
  const files = nameStatus.split("\n").filter((l) => l !== "" && !l.startsWith("R100\t")).map((l) => l.split("\t").at(-1)!);
  const outside = files.filter((f) => {
    const r = rooted(f, ansibleDirs);
    return r !== null && !listed(r.rest, DEPLOYED) && !listed(r.rest, RETIRED);
  });
  return [...new Set(outside.map((f) => area(f, ansibleDirs)))];
}

// Les dossiers changés entre deux commits que forge update ne déploie pas.
// null : le checkout ne sait pas le dire (un commit qu'il ne connaît pas).
async function outsideDeploy(ctx: Context, checkout: string, from: string, to: string): Promise<string[] | null> {
  const r = await ctx.exec(["git", "-C", checkout, "diff", "--name-status", "-M", from, to, "--", ...ANSIBLE_DIRS]);
  if (r.code !== 0) return null;
  return outsideAreas(r.stdout);
}

function answersOf(list: readonly string[] | undefined): ReadonlySet<UpdateAnswer> {
  const given = new Set<UpdateAnswer>();
  for (const a of list ?? []) {
    if (!isUpdateAnswer(a)) throw new ForgeError(`--answer takes one of ${UPDATE_ANSWERS.join(", ")}, not ${a.slice(0, 60)}`);
    given.add(a);
  }
  return given;
}

export async function cmdUpdate(ctx: Context, opts: UpdateOptions = {}): Promise<number> {
  const checkout = opts.checkout ?? repoRoot();
  const now = (opts.now ?? (() => new Date()))();
  const host = await selectHost(ctx, opts.host);
  // Un hôte rattaché n'a ni inventaire ni compte d'admin sur ce poste : Ansible n'y tourne pas.
  if (host.attached) {
    throw new ForgeError(`${host.name} was installed from another computer and attached here: update it from the computer that installed it (forge update there). ` +
      "Only that computer does the change-over (the Incus version, forge setup): an attached computer does not.");
  }
  // Avant tout appel : un hôte à moitié installé se reprend par forge install.
  if (!INSTALL_STEPS.every((s) => host.done.includes(s))) {
    throw new ForgeError(`${host.name}'s install is not finished: ${resumeCommand(host)}`);
  }
  const steps = stepsWriter(opts.stepsFile, "update");
  // A value outside the list is refused before anything is asked of the host, the lock included.
  const answers = answersOf(opts.answers);
  // Avant le premier geste sur l'hôte : un autre poste qui le change le refuse (host.update-lock) ; sans la capacité, rien.
  let lock: Awaited<ReturnType<typeof takeHostLock>> | undefined;
  try {
    lock = await takeHostLock(ctx, host, "update");
    const code = await update(ctx, host, checkout, now, { force: opts.force === true, answers }, steps);
    steps.finish(code === 0);
    return code;
  } catch (e) {
    steps.finish(false);
    if (!(e instanceof HostUnreachable)) throw e;
    ctx.err(e.message);
    return 2;
  } finally {
    await lock?.release();
    // The admin's connection the playbook opened once.
    await closeAdminConnections(ctx);
  }
}

// What the host's Incus is, read with `incus query /1.0` (the call forge-host itself makes), before anything is
// deployed: forge setup refuses an Incus too old for forge-proxy, and a deploy that ran first would leave the
// host half changed. Only this call is made on a host still running the old forge: no new verb is needed.
export async function requireIncusBeforeDeploy(ctx: Context, host: LaptopHost): Promise<void> {
  const r = await remoteExec(ctx, host, ["incus", "query", "/1.0"]);
  // 255: ssh did not reach the host (the caller turns it into "does not answer", exit 2).
  if (r.code === 255) throw new HostUnreachable(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)`);
  let version = "unknown";
  if (r.code === 0) {
    try {
      const v = (JSON.parse(r.stdout) as { environment?: { server_version?: unknown } }).environment?.server_version;
      if (typeof v === "string") version = v;
    } catch { /* unreadable: refused below */ }
  }
  const refusal = incusRefusal(version);
  if (refusal !== null) {
    throw new ForgeError(`${refusal} Nothing was deployed on ${host.name}.`);
  }
}

type Consent = { force: boolean; answers: ReadonlySet<UpdateAnswer> };

async function update(realCtx: Context, host: LaptopHost, checkout: string, now: Date, consent: Consent, steps: StepsWriter): Promise<number> {
  // A question is open to a yes given in advance for it (--answer), or to --force, which asks it; --force alone never answers.
  const open = (q: UpdateAnswer): boolean => consent.force || consent.answers.has(q);
  const yes = async (q: UpdateAnswer, label: string): Promise<boolean> => consent.answers.has(q) || (await ctx.prompt.confirm(label)) === true;
  steps.begin("verify");
  // What the command says is kept (bounded) in last-update.json, once it has run to its end.
  const captured = captureOutput(realCtx);
  const ctx = captured.ctx;
  await requireIncusBeforeDeploy(ctx, host);
  // What the host runs: what it says (a second machine never deployed it), else what this machine deployed.
  const asked = await hostForgeCommit(ctx, host);
  const head = await checkoutHead(ctx, checkout);
  // L'hôte n'a pas dit son commit : sans lui, rien ne prouve qu'on avance. Refus, sauf --force après un oui.
  if (asked.kind === "failed") {
    ctx.out(`${host.name} did not say which commit it runs: ${asked.why}`);
    if (!open("deploy-without-version")) {
      ctx.out(`Nothing was deployed on ${host.name}: fix that, then forge update --host ${host.name}. To deploy this checkout anyway: forge update --host ${host.name} --force.`);
      return 1;
    }
    if (!(await yes("deploy-without-version", `Deploy ${short(head || undefined)} on ${host.name} without knowing what it runs?`))) {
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
      if (!open("go-back-or-diverge")) {
        ctx.out(`Nothing was deployed on ${host.name}: git pull, then forge update --host ${host.name}. To deploy this checkout anyway: forge update --host ${host.name} --force.`);
        return 1;
      }
      const question = rel === "behind"
        ? `Go back: deploy ${short(head)} on ${host.name} in place of the newer ${short(old)}?`
        : `Diverge: deploy ${short(head)} on ${host.name} in place of ${short(old)}, which it does not contain?`;
      if (!(await yes("go-back-or-diverge", question))) {
        ctx.out(`Nothing was deployed on ${host.name}.`);
        return 1;
      }
    }
  }
  steps.begin("deploy");
  await playbook(ctx, host, checkout, { tags: ["forge-deploy"] });
  if (head) host.deployed = head; else delete host.deployed;
  saveHost(host);
  const lines = [head && head === old
    ? `${host.name}: forge ${short(head)}, already up to date`
    : `${host.name}: forge ${short(old)} → ${short(head || undefined)}`];
  // Le commit et la date des deux côtés, tels que `hello` les rend : ce que l'hôte dit de lui, pas ce que ce poste a noté.
  const said = await askHello(ctx, host);
  lines.push(`this machine: forge ${stampText(await ownStamp(ctx, checkout))}; ${host.name}: ${said.state === "answered" ? `forge ${stampText(said.stamp)}` : "does not say its version yet"}`);
  const whole = `forge install --host ${host.name}`;
  // Ce qui reste à faire : un seul `forge install`, avec toutes ses raisons, en bloc final.
  const todo: NextAction[] = [];
  const install = (why: string, cost?: string) =>
    todo.push({ todo: "run the whole playbook", command: whole, why: [why], cost, canWait: true });
  // Ce que la release change hors du tag, depuis le dernier playbook entier (#230).
  const since = host.playbookDeployed ?? old;
  if (head && since && head !== since) {
    const outside = await outsideDeploy(ctx, checkout, since, head);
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
  // The shared connection, opened once and without the agent, for what follows.
  await ensureConnection(ctx, host);
  await runSetup(ctx, host);
  steps.end("deploy");
  // L'image n'est construite que par forge install (#230).
  for (const kind of hostImages(host)) {
    const image = await imageDecision(ctx, host, checkout, kind);
    const name = imageName(kind);
    if (image === "build") install(`${name} is older than what builds it in this release`, `rebuilds ${name}: long`);
    else if (image === "ask") install(`${name} was built from a commit this checkout does not know`, `asks whether to rebuild ${name}`);
  }
  const left: LeftInstance[] = [];
  // The three phases of converge: the host announces them (team converge --announce-steps), the first one from here.
  steps.begin("orchestrator-control");
  const code = await up(ctx, host, todo, left, steps);
  for (const l of lines) ctx.out(l);
  // A command that stopped before here (a refusal, a host that does not answer) wrote nothing: the old file stays.
  if (code === 0) {
    try {
      writeLastUpdate(host.name, { at: now, from: old, to: head || undefined, redo: todo, left, output: captured.lines });
    } catch (e) {
      realCtx.err(`NOTE: what this update left could not be kept on this computer (${(e as Error).message}).`);
    }
  }
  printNextSteps(ctx, todo);
  return code;
}
