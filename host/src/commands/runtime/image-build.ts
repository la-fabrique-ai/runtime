// forge image build | commit (spec "Image → forge image build"). forge drives the
// lifecycle (launch, publish, stamp); host/ansible/image.yml only configures the
// one instance it is given. Ansible's output streams live, as v1's
// v1's image script did.
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { loadConfig } from "../../services/config/config.ts";
import { BASE_IMAGE, buildCommit } from "../../services/incus/containers.ts";
import { checkHost, checkIpForward, checkStoragePool, type ProcPaths } from "../../services/incus/host-contract.ts";
import { deleteInstance, forgeProject, imageExists, imageFingerprint, incus, instanceExists, listObjects, waitReady } from "../../services/incus/incus.ts";
import { PROFILE } from "../../services/incus/objects.ts";
import { configPath, repoRoot } from "../../services/config/paths.ts";
import { imageCommit } from "./image-commit.ts";

// Not "agent-…": `forge list` never shows it.
// Appended to every failure after the launch: the instance stays for debugging.
const keptHint = (project: string): string =>
  `${BUILD_INSTANCE} is left for debugging (incus --project ${project} exec ${BUILD_INSTANCE} -- bash); ` +
  `the next build removes it. ${BASE_IMAGE} is unchanged.`;

export const BUILD_INSTANCE = "forge-image-build";
// No cloud-init: with it, every instance would recreate the ubuntu account and
// its passwordless sudo (spec "Decisions").
export const SOURCE_IMAGE = "images:ubuntu/26.04";
const USAGE = "Usage: forge image build | commit";

export type ImageOptions = { proc?: ProcPaths; root?: string };

export async function cmdImage(
  ctx: Context, sub: string | undefined, extra?: string, opts: ImageOptions = {},
): Promise<number> {
  if ((sub !== "build" && sub !== "commit") || extra !== undefined) throw new ForgeError(USAGE);
  if (sub === "commit") return imageCommit(ctx);
  const root = opts.root ?? repoRoot();
  const project = forgeProject();

  // 1. Preconditions, and the commit (step 7), before anything is created.
  await checkHost(ctx, { proc: opts.proc });
  const file = configPath();
  await checkStoragePool(ctx, loadConfig(file).storagePool, file);
  checkIpForward(opts.proc);
  const hasProject = (await listObjects(ctx, "project")).some((p) => p.name === project);
  if (!hasProject || !(await listObjects(ctx, "profile")).some((p) => p.name === PROFILE)) {
    throw new ForgeError(`profile ${PROFILE} not found in Incus project ${project}. Run 'forge setup' first.`);
  }
  if ((await ctx.exec(["ansible-playbook", "--version"])).code !== 0) {
    throw new ForgeError(
      "ansible-playbook not found. On an agent-forge VM the host playbook installs it; " +
      "in local Linux mode, install your distribution's ansible package.");
  }
  if ((await ctx.exec(["ansible-doc", "-t", "connection", "community.general.incus"])).code !== 0) {
    throw new ForgeError(
      "Ansible's community.general.incus connection plugin is missing. Ubuntu's ansible package ships it; " +
      "with ansible-core alone, run: ansible-galaxy collection install community.general");
  }
  const commit = await buildCommit(ctx, root);

  // 2. A leftover from a failed build: kept for debugging, removed now.
  if (await instanceExists(ctx, BUILD_INSTANCE)) {
    ctx.out(`Removing ${BUILD_INSTANCE}, left by a failed build...`);
    await mustSucceed(`delete ${BUILD_INSTANCE}`, deleteInstance(ctx, BUILD_INSTANCE));
  }

  // 3-4. The profile brings nesting (rootless Docker starts its daemon during
  // the build), the network and the ACL.
  ctx.out(`Launching ${BUILD_INSTANCE} from ${SOURCE_IMAGE}...`);
  await mustSucceed(`launch ${BUILD_INSTANCE}`,
    ctx.exec(incus("launch", SOURCE_IMAGE, BUILD_INSTANCE, "--profile", PROFILE)));
  try {
    await waitReady(ctx, BUILD_INSTANCE);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    throw new ForgeError(`${e.message} ${keptHint(project)}`);
  }

  // 5. Configure. Nothing is written in the repo directory, which is
  // read-only on an Ansible host.
  const code = await ctx.attach(ansibleArgv(project, root));
  if (code !== 0) {
    throw new ForgeError(
      `ansible-playbook failed (exit code ${code}). ${keptHint(project)}`);
  }

  // 6. Publish. On Incus 7.0, publish --reuse already removes the image that
  // held the alias; the probe below covers an Incus that keeps it. Either way
  // the previous image goes only once the new one carries the alias and the
  // stamp, so an agent-base exists at every moment.
  // The publish lasts minutes: attached, not captured, Incus shows on a
  // terminal the packed size and the throughput, where exec would leave the
  // screen silent after the PLAY RECAP.
  const previous = await imageFingerprint(ctx, BASE_IMAGE);
  ctx.out(`Publishing ${BASE_IMAGE}: Incus stops ${BUILD_INSTANCE}, then packs and compresses ` +
    "its filesystem (several minutes)...");
  await mustSucceed(`stop ${BUILD_INSTANCE}`, ctx.exec(incus("stop", BUILD_INSTANCE)));
  const published = await ctx.attach(incus("publish", BUILD_INSTANCE, "--alias", BASE_IMAGE, "--reuse"));
  if (published !== 0) {
    throw new ForgeError(`publish ${BASE_IMAGE} failed (exit code ${published}). ${keptHint(project)}`);
  }
  await mustSucceed(`stamp ${BASE_IMAGE}`,
    ctx.exec(incus("image", "set-property", BASE_IMAGE, "user.forge.commit", commit)));
  const current = await imageFingerprint(ctx, BASE_IMAGE);
  if (previous && previous !== current && (await imageExists(ctx, previous))) {
    await mustSucceed(`delete the previous ${BASE_IMAGE}`, ctx.exec(incus("image", "delete", previous)));
  }
  await mustSucceed(`delete ${BUILD_INSTANCE}`, deleteInstance(ctx, BUILD_INSTANCE));
  ctx.out(`Image ${BASE_IMAGE} published (build ${commit}).`);
  return 0;
}

export function ansibleArgv(project: string, root: string): string[] {
  return [
    "ansible-playbook",
    "-i", `${BUILD_INSTANCE},`,
    "-e", "ansible_connection=community.general.incus",
    "-e", `ansible_incus_project=${project}`,
    "-e", "ansible_pipelining=true",
    join(root, "host", "ansible", "image.yml"),
  ];
}

