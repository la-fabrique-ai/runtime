// The order the list « Par priorité » shows, kept from one read to the next so nothing jumps under the cursor: what was shown stays where it was, a ticket that arrives
// comes after, one that left is dropped (`state/stable-order.ts`). A ticket whose priority or group changed is a real change of situation: the model's order is taken.
import { keepOrder } from "../state/stable-order.ts";

export type OrderEntry = { key: string; priority: number; group: "running" | "waiting" };
export type Shown = { keys: string[]; marks: Record<string, string> };

export function keepQueueOrder(shown: Shown | undefined, entries: readonly OrderEntry[]): Shown {
  const marks: Record<string, string> = {};
  for (const e of entries) marks[e.key] = `${e.group}:${e.priority}`;
  const changed = shown !== undefined && entries.some((e) => shown.marks[e.key] !== undefined && shown.marks[e.key] !== marks[e.key]);
  const incoming = entries.map((e) => e.key);
  // The running ones are always above the waiting ones: the groups are kept apart even when the order inside them is kept.
  if (shown === undefined || changed) return { keys: incoming, marks };
  const group = new Map(entries.map((e) => [e.key, e.group]));
  const kept = keepOrder(shown.keys, incoming);
  return { keys: [...kept.filter((k) => group.get(k) === "running"), ...kept.filter((k) => group.get(k) !== "running")], marks };
}
