// The order of what is shown holds: what was shown stays where it was (what left is dropped), and what is new is added after it, so a
// row arriving never pushes down a button the person is aiming at. The first time, the order is the one given.
export function keepOrder(shown: readonly string[], incoming: readonly string[]): string[] {
  const now = new Set(incoming);
  const kept = shown.filter((key) => now.has(key));
  const known = new Set(kept);
  return [...kept, ...incoming.filter((key) => !known.has(key))];
}
