// The working clone of each repository, in this machine's configuration (first
// install, §6.1, decision 62): `forge ship`, `forge fetch <ticket>` and
// `forge comments` work in it, whatever the current directory. A configured
// path is the authority: one that is no longer a clone of its repository is an
// error, never a silent fallback to the current directory.
import { ForgeError, type Context } from "../context.ts";
import { openClone } from "./clone.ts";
import { loadHosts, saveHost, type LaptopHost } from "./state.ts";

export type Repository = { name: string; repo: string };

// The clone `dir` is in, and its GitHub repository; null when it is not one.
async function cloneAt(ctx: Context, dir: string): Promise<{ root: string; ownerRepo: string } | null> {
  try {
    return await openClone(ctx, dir);
  } catch (e) {
    if (e instanceof ForgeError) return null;
    throw e;
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function setClone(hostName: string, name: string, path: string): void {
  const host = loadHosts().find((h) => h.name === hostName);
  if (!host) throw new ForgeError(`no host ${hostName} on this machine`);
  saveHost({ ...host, clones: { ...host.clones, [name]: path } });
}

export async function workingClone(
  ctx: Context, host: LaptopHost, repository: Repository, cwd: string,
): Promise<{ root: string; note: string | null }> {
  const set = `forge project --host ${host.name}`;
  const configured = host.clones?.[repository.name];
  if (configured !== undefined) {
    const at = await cloneAt(ctx, configured);
    if (at === null || at.root !== configured || !same(at.ownerRepo, repository.repo)) {
      // Run from a clone of the repository: that one replaces the stale path, and it is said.
      const here = await cloneAt(ctx, cwd);
      if (here !== null && same(here.ownerRepo, repository.repo)) {
        setClone(host.name, repository.name, here.root);
        return { root: here.root, note: `${configured} is no longer a clone of ${repository.repo}: recorded ${here.root} in its place` };
      }
      throw new ForgeError(`${configured} is no longer a clone of ${repository.repo}: run this from a clone of it, or set it again with ${set}`);
    }
    const here = await cloneAt(ctx, cwd);
    return { root: configured, note: here?.root === configured ? null : `working in ${configured}` };
  }
  const here = await cloneAt(ctx, cwd);
  if (here !== null && same(here.ownerRepo, repository.repo)) {
    setClone(host.name, repository.name, here.root);
    return { root: here.root, note: `recorded ${here.root} as the clone of ${repository.name}` };
  }
  throw new ForgeError(`${repository.name} (${repository.repo}) has no clone set on this machine: ` +
    `run this from a clone of it, or set its path with ${set}`);
}
