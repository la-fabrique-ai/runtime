// T-246.1: the `Marker` of the decide store, over the engine's actions (`marker.begin`, `marker.read`, `marker.address`): the engine draws the token, writes nothing but its own folder and reads the
// small file the terminal's script wrote. The screen sees a path to hand to the script (opaque), a state and the terminal's address; it reads no file and builds no path.
import type { Marker, MarkerReading } from "./decide-store.ts";
import type { Reader } from "./shell-store.ts";

const STATES = ["none", "running", "finished", "unknown"];

export function engineMarker(read: Reader, write: Reader): Marker {
  return {
    async begin(slot) {
      const reply = await write("marker.begin", { slot });
      if ("error" in reply) return null;
      const path = (reply.data as { path?: unknown } | undefined)?.path;
      return typeof path === "string" && path.startsWith("/") && !path.includes("\n") ? path : null;
    },
    async read(slot): Promise<MarkerReading | null> {
      const reply = await read("marker.read", { slot });
      if ("error" in reply) return null;
      const d = reply.data as { state?: unknown; address?: unknown } | undefined;
      if (typeof d?.state !== "string" || !STATES.includes(d.state)) return null;
      return { state: d.state as MarkerReading["state"], ...(typeof d.address === "string" ? { address: d.address } : {}) };
    },
    async address(slot, address) { await write("marker.address", { slot, address }); },
  };
}
