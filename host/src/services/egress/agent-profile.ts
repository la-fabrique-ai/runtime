// The `agent-forge` profile's card, the last thing the passage changes. Until every container that still has
// the old direct rule has been moved behind the proxy, the profile keeps that rule: changing it would switch
// all of them at once, a running mission included. Once none is left, the profile's card is the proxy's rule
// (the proxy and DHCP), so that no container made from the profile without its own card can ever go out directly.
// A container that cannot be read (a failed `incus list`) counts as one that still needs the old card.
import type { Context } from "../../../../shared/src/system/context.ts";
import { converge, type Outcome } from "../incus/converge.ts";
import type { ForgeConfig } from "../config/config.ts";
import { forgeProject, listInstancesOrFail, listObjects, type Instance } from "../incus/incus.ts";
import {
  BUILD_INSTANCE, PROFILE, desiredProfile, effectiveEgress, egressNames, lowLevelAllowed, proxyInstance, relayInstance,
} from "../incus/objects.ts";

// The containers whose eth0 is still the old direct rule: what the passage has left to move. The proxy, the
// relay, the image build instance (kept after a failed build) and the VMs have their own cards and are never in it.
export function stillOpen(instances: Instance[]): string[] {
  const names = egressNames(forgeProject());
  return instances
    .filter((i) => i.type === "container" && ![proxyInstance(), relayInstance(), BUILD_INSTANCE].includes(i.name))
    .filter((i) => effectiveEgress(i.expandedDevices, names) === "open")
    .map((i) => i.name);
}

export type ProfileResult = { outcome: Outcome; waiting: string[] | null };

// Converges the profile: with the proxy's card when no container is left on the old one, with the old one
// (everything else of the profile still converging) otherwise. `waiting` : the containers that keep the old
// card, null when it could not be read and the old card was kept to be safe.
export async function convergeAgentProfile(
  ctx: Context, cfg: ForgeConfig, ids: { uid: number; gid: number }, opts: { lowLevel?: boolean } = {},
): Promise<ProfileResult> {
  const projectConfig = (await listObjects(ctx, "project")).find((p) => p.name === forgeProject())?.config ?? {};
  const lowLevel = opts.lowLevel ?? lowLevelAllowed(projectConfig);
  const hasProfile = (await listObjects(ctx, "profile")).some((p) => p.name === PROFILE);
  let waiting: string[] | null;
  try {
    waiting = stillOpen(await listInstancesOrFail(ctx));
  } catch {
    // A profile that does not exist yet has no container to switch; an existing one is left on its old card.
    waiting = hasProfile ? null : [];
  }
  const proxyCard = waiting !== null && waiting.length === 0;
  const result = await converge(ctx, "profile", PROFILE,
    desiredProfile(cfg, ids, { lowLevel, ...(proxyCard ? { names: egressNames(forgeProject()) } : {}) }));
  return { outcome: result.outcome, waiting };
}
