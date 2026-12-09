// The engine's dependencies (zod, for the protocol). The screen starts the engine with
// node, not through cli/forge, whose shim checks node_modules: the same check here, so a
// checkout without them says what to run instead of failing on a missing module.
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The sentence to show when the checkout at `root` lacks its dependencies; null when they are there. */
export function missingDependencies(root: string): string | null {
  if (existsSync(join(root, "node_modules", "zod"))) return null;
  return `Les dépendances de forge manquent : lancez pnpm install dans ${root}.`;
}
