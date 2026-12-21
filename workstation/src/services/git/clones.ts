// The working clone of each repository, in this machine's configuration (first
// install, §6.1, decision 62): `forge ship`, `forge fetch <ticket>` and
// `forge comments` work in it, whatever the current directory. A configured
// path is the authority: one that is no longer a clone of its repository is an
// error, never a silent fallback to the current directory.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { openClone, originRefusal } from "./clone.ts";
import { loadHosts, saveHost, type LaptopHost } from "../host/state.ts";

export type Repository = { name: string; repo: string };

// The clone `dir` is in, and its GitHub repository; null when it is not one.
async function cloneAt(ctx: Context, dir: string): Promise<{ root: string; ownerRepo: string; url: string } | null> {
  try {
    return await openClone(ctx, dir);
  } catch (e) {
    if (e instanceof ForgeError) return null;
    throw e;
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The main working tree of a clone (`git worktree list --porcelain`, its first
// entry): a linked worktree is never recorded, it goes away with its task
// (relecture de la PR 226). A bare main entry, or an answer it cannot read: the clone itself.
async function mainTree(ctx: Context, root: string): Promise<string> {
  const r = await ctx.exec(["git", "worktree", "list", "--porcelain"], { cwd: root });
  if (r.code !== 0) return root;
  const [first, ...rest] = r.stdout.split("\n\n")[0]!.split("\n");
  if (!first?.startsWith("worktree ") || rest.includes("bare")) return root;
  return first.slice("worktree ".length);
}

const linked = (main: string, here: string) => (main === here ? "" : ` (the main working tree of ${here})`);

export function setClone(hostName: string, name: string, path: string): void {
  const host = loadHosts().find((h) => h.name === hostName);
  if (!host) throw new ForgeError(`no host ${hostName} on this machine`);
  saveHost({ ...host, clones: { ...host.clones, [name]: path } });
}

export async function workingClone(
  ctx: Context, host: LaptopHost, repository: Repository, cwd: string,
): Promise<{ root: string; note: string | null }> {
  const configured = host.clones?.[repository.name];
  if (configured !== undefined) {
    const at = await cloneAt(ctx, configured);
    if (at === null || at.root !== configured || !same(at.ownerRepo, repository.repo)) {
      // Run from a clone of the repository: that one replaces the stale path, and it is said.
      const here = await cloneAt(ctx, cwd);
      if (here !== null && same(here.ownerRepo, repository.repo)) {
        const main = await mainTree(ctx, here.root);
        setClone(host.name, repository.name, main);
        return { root: main, note: `${configured} is no longer a clone of ${repository.repo}: recorded ${main} in its place${linked(main, here.root)}` };
      }
      const gone = `${configured} is no longer a clone of ${repository.repo}`;
      const named = at !== null && at.root === configured ? at : here;
      if (named !== null) throw new ForgeError(`${gone}: ${originRefusal(named, repository.repo)}`);
      throw new ForgeError(`${gone}: run this from a clone of it, or set its path with forge project --host ${host.name}`);
    }
    const here = await cloneAt(ctx, cwd);
    return { root: configured, note: here?.root === configured ? null : `working in ${configured}` };
  }
  const here = await cloneAt(ctx, cwd);
  if (here !== null && same(here.ownerRepo, repository.repo)) {
    const main = await mainTree(ctx, here.root);
    setClone(host.name, repository.name, main);
    return { root: main, note: `recorded ${main} as the clone of ${repository.name}${linked(main, here.root)}` };
  }
  if (here !== null) throw new ForgeError(`${repository.name} (${repository.repo}): ${originRefusal(here, repository.repo)}`);
  throw new ForgeError(`${repository.name} (${repository.repo}) has no clone set on this machine: run this from a clone of it, or set its path with forge project --host ${host.name}`);
}
