// The keys of an open list (the « Plus » menu, the priority list): Herdr App has no menu component, so the keyboard of a list that is open is
// written here. Down and up move (and wrap), Home and End jump, Enter chooses the one under the cursor, Escape closes; any other key does nothing.
export type ListKey = { index: number; action: "choose" | "close" | null };

export function listKey(keystroke: string, index: number, length: number): ListKey {
  if (length <= 0) return { index: 0, action: keystroke === "escape" ? "close" : null };
  const last = length - 1;
  switch (keystroke) {
    case "down": return { index: index >= last ? 0 : index + 1, action: null };
    case "up": return { index: index <= 0 ? last : index - 1, action: null };
    case "home": return { index: 0, action: null };
    case "end": return { index: last, action: null };
    case "enter": return { index: Math.min(Math.max(index, 0), last), action: "choose" };
    case "escape": return { index, action: "close" };
    default: return { index, action: null };
  }
}
