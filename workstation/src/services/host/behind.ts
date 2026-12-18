// Où en est le clone de ce poste par rapport à la forge de l'hôte (T-40.3). L'hôte dit son commit par
// `hello` (une lecture, sans projet) : le poste n'a pas besoin de l'avoir gardé de son installation, un
// poste rattaché ne l'a jamais eu. Le poste dit si ce commit est un ancêtre du sien avec git ; s'il ne
// l'a pas en local, un `git fetch` (une lecture de l'origine) le lui apporte, sinon il ne sait pas.
import type { Context } from "../../../../shared/src/system/context.ts";
import { callHost } from "./rpc-client.ts";
import { repoRoot } from "../install/paths.ts";
import type { LaptopHost } from "./state.ts";
import type { NextAction } from "../../ui/next-steps.ts";

export const short = (sha: string | undefined): string => (sha ? sha.slice(0, 7) : "unknown");

// descendant: le clone contient le commit de l'hôte (ou le même) ; behind: le clone est un ancêtre du commit de
// l'hôte (en retard) ; diverged: ni l'un ni l'autre ; unknown: ce clone n'a pas ce commit, même après un fetch.
export type Relation = "descendant" | "behind" | "diverged" | "unknown";

// Le commit que l'hôte fait tourner. L'hôte répond avec un commit : c'est lui. Il répond sans commit (une forge
// plus ancienne que `hello`) : le dernier que ce poste y a déployé, ou undefined. Tout autre échec (hôte muet,
// refus, forge trop ancienne pour `hello`) est `failed` : on ne se rabat pas sur un commit que ce poste a peut-être
// gardé d'avant, l'hôte a pu changer depuis.
export type HostCommit = { kind: "known"; commit: string | undefined } | { kind: "failed"; why: string };

export async function hostForgeCommit(ctx: Context, host: LaptopHost): Promise<HostCommit> {
  const a = await callHost(ctx, host, "hello", {});
  if (!a.ok) return { kind: "failed", why: a.error.message };
  return { kind: "known", commit: a.data.commit || host.deployed };
}

export async function relation(ctx: Context, checkout: string, head: string, theirs: string): Promise<Relation> {
  if (head === theirs) return "descendant";
  const is = (a: string, b: string) => ctx.exec(["git", "-C", checkout, "merge-base", "--is-ancestor", a, b]);
  let mine = await is(theirs, head);
  if (mine.code === 0) return "descendant";
  if (mine.code === 128) {
    // Un commit que ce clone n'a jamais vu : peut-être plus récent que lui. Une lecture de l'origine, sans rien changer.
    await ctx.exec(["git", "-C", checkout, "fetch", "--quiet", "origin"]);
    mine = await is(theirs, head);
    if (mine.code === 0) return "descendant";
    if (mine.code === 128) return "unknown";
  }
  return (await is(head, theirs)).code === 0 ? "behind" : "diverged";
}

// Pour le bloc « à faire ensuite » : le clone est en retard sur l'hôte. Rien d'autre n'est bloqué. Un hôte qui
// ne répond pas, ou un clone sans git, ne dit rien ici.
export async function behindAction(ctx: Context, host: LaptopHost, checkout = repoRoot()): Promise<NextAction | null> {
  try {
    const r = await ctx.exec(["git", "-C", checkout, "rev-parse", "HEAD"]);
    const head = r.code === 0 ? r.stdout.trim() : "";
    const asked = head ? await hostForgeCommit(ctx, host) : undefined;
    const theirs = asked?.kind === "known" ? asked.commit : undefined;
    if (!head || !theirs || head === theirs) return null;
    const rel = await relation(ctx, checkout, head, theirs);
    if (rel !== "behind" && rel !== "unknown") return null;
    return {
      todo: "bring this clone up to date",
      command: `git -C ${checkout} pull`,
      why: [rel === "behind" ? `${host.name} runs ${short(theirs)}, newer than this clone (${short(head)})` : `${host.name} runs ${short(theirs)}, which this clone does not have`],
      canWait: true,
    };
  } catch {
    return null;
  }
}
